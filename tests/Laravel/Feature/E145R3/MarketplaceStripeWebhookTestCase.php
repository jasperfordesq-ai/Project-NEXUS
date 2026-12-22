<?php

// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\EmailDispatchService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Stripe\ApiRequestor;
use Stripe\HttpClient\ClientInterface;
use Tests\Laravel\TestCase;

/**
 * Signed Stripe webhooks against marketplace orders, with every Stripe HTTP
 * call answered by an in-memory fake that keeps transfer balances: like the
 * real API, it refuses to reverse more than a transfer still holds.
 */
abstract class MarketplaceStripeWebhookTestCase extends TestCase
{
    use DatabaseTransactions;

    private const SECRET = 'whsec_test_only_marketplace';

    protected object $stripe;

    protected function setUp(): void
    {
        parent::setUp();
        config([
            'services.stripe.secret' => 'sk_test_not_a_real_key',
            'services.stripe.marketplace_webhook_secret' => self::SECRET,
        ]);
        $this->stripe = new class implements ClientInterface {
            /** @var list<string> */
            public array $posts = [];
            /** @var array<string,array<string,mixed>> */
            public array $intents = [];
            /** @var array<string,int> remaining minor units per transfer */
            public array $transfers = [];

            public function request($method, $absUrl, $headers, $params, $hasFile, $apiMode = 'v1', $maxNetworkRetries = null): array
            {
                $path = (string) parse_url((string) $absUrl, PHP_URL_PATH);
                if (strtolower((string) $method) === 'get') {
                    if (preg_match('#/payment_intents/([^/]+)$#', $path, $m)) {
                        return isset($this->intents[$m[1]])
                            ? [json_encode($this->intents[$m[1]]), 200, []]
                            : [json_encode(['error' => ['message' => 'No such payment_intent']]), 404, []];
                    }

                    return [json_encode(['object' => 'list', 'data' => [], 'has_more' => false, 'url' => $path]), 200, []];
                }

                $amount = (int) ($params['amount'] ?? 0);
                $this->posts[] = "{$path} {$amount}";
                $id = 'fake_' . count($this->posts);
                if (preg_match('#/transfers/([^/]+)/reversals$#', $path, $m)) {
                    if (($this->transfers[$m[1]] ?? 0) < $amount) {
                        return [json_encode(['error' => [
                            'type' => 'invalid_request_error',
                            'message' => 'Reversal amount is greater than the unreversed amount',
                        ]]), 400, []];
                    }
                    $this->transfers[$m[1]] -= $amount;

                    return [json_encode(['id' => 'trr_' . $id, 'object' => 'transfer_reversal', 'amount' => $amount]), 200, []];
                }
                if (str_ends_with($path, '/transfers')) {
                    $this->transfers['tr_' . $id] = $amount;

                    return [json_encode(['id' => 'tr_' . $id, 'object' => 'transfer', 'amount' => $amount]), 200, []];
                }

                return [json_encode(['id' => 'obj_' . $id, 'object' => 'refund', 'amount' => $amount]), 200, []];
            }
        };
        ApiRequestor::setHttpClient($this->stripe);
        app()->instance(EmailDispatchService::class, new class extends EmailDispatchService {
            public function send(string $to, string $subject, string $body, array $options = []): bool
            {
                return true;
            }
        });
    }

    protected function tearDown(): void
    {
        ApiRequestor::setHttpClient(null);
        TenantContext::reset();
        parent::tearDown();
    }

    /**
     * An order of 10.00 (fee 0.50, seller 9.50).
     *
     * @param string|null $state null: not paid yet; held: paid, seller money
     *                           held; paid_out: seller already paid;
     *                           destination: default direct payment type.
     */
    protected function order(?string $state, string $orderStatus = 'shipped'): object
    {
        $tenantId = $this->testTenantId;
        TenantContext::setById($tenantId);
        $buyer = User::factory()->forTenant($tenantId)->create(['status' => 'active']);
        $seller = User::factory()->forTenant($tenantId)->create(['status' => 'active']);
        $listingId = (int) DB::table('marketplace_listings')->insertGetId([
            'tenant_id' => $tenantId, 'user_id' => $seller->id, 'title' => 'Chair', 'description' => 'Oak chair',
            'price' => 10, 'price_currency' => 'EUR', 'price_type' => 'fixed', 'quantity' => 1, 'inventory_count' => 0,
            'status' => 'active', 'moderation_status' => 'approved', 'seller_type' => 'private',
            'created_at' => now(), 'updated_at' => now(),
        ]);
        $key = str_replace('.', '', uniqid('', true));
        $orderId = (int) DB::table('marketplace_orders')->insertGetId([
            'tenant_id' => $tenantId, 'order_number' => 'E145-' . strtoupper($key), 'buyer_id' => $buyer->id,
            'seller_id' => $seller->id, 'marketplace_listing_id' => $listingId, 'quantity' => 1, 'unit_price' => 10,
            'total_price' => 10, 'currency' => 'EUR', 'status' => $state === null ? 'pending_payment' : $orderStatus,
            'payment_intent_id' => "pi_{$key}", 'created_at' => now(), 'updated_at' => now(),
        ]);
        DB::table('marketplace_seller_profiles')->insert([
            'tenant_id' => $tenantId, 'user_id' => $seller->id, 'seller_type' => 'private',
            'stripe_account_id' => "acct_{$key}", 'stripe_onboarding_complete' => 1,
            'created_at' => now(), 'updated_at' => now(),
        ]);
        $metadata = [
            'nexus_type' => 'marketplace', 'nexus_order_id' => (string) $orderId, 'nexus_tenant_id' => (string) $tenantId,
            'nexus_buyer_id' => (string) $buyer->id, 'nexus_seller_id' => (string) $seller->id, 'nexus_currency' => 'EUR',
            'nexus_amount_minor' => '1000', 'nexus_platform_fee_minor' => '50', 'nexus_seller_payout_minor' => '950',
            'nexus_funds_flow' => 'separate_charge_transfer',
        ];
        $this->stripe->intents["pi_{$key}"] = [
            'id' => "pi_{$key}", 'object' => 'payment_intent', 'status' => 'succeeded', 'amount' => 1000,
            'amount_received' => 1000, 'currency' => 'eur', 'latest_charge' => "ch_{$key}",
            'payment_method_types' => ['card'], 'metadata' => $metadata,
        ];

        $order = (object) [
            'id' => $orderId, 'key' => $key, 'pi' => "pi_{$key}", 'charge' => "ch_{$key}",
            'transfer' => "tr_{$key}", 'metadata' => $metadata,
        ];
        if ($state !== null) {
            $paidOut = $state !== 'held';
            $paymentId = (int) DB::table('marketplace_payments')->insertGetId([
                'tenant_id' => $tenantId, 'order_id' => $orderId, 'stripe_payment_intent_id' => $order->pi,
                'stripe_charge_id' => $order->charge,
                'funds_flow' => $state === 'destination' ? 'destination_charge' : 'separate_charge_transfer',
                'amount' => 10, 'currency' => 'EUR', 'platform_fee' => 0.5, 'seller_payout' => 9.5,
                'status' => 'succeeded', 'payout_status' => $paidOut ? 'paid' : 'pending',
                'payout_id' => $state === 'paid_out' ? $order->transfer : null,
                'paid_out_at' => $paidOut ? now() : null, 'created_at' => now(), 'updated_at' => now(),
            ]);
            if ($state === 'paid_out') {
                $this->stripe->transfers[$order->transfer] = 950;
            }
            if ($state !== 'destination') {
                DB::table('marketplace_escrow')->insert([
                    'tenant_id' => $tenantId, 'order_id' => $orderId, 'payment_id' => $paymentId, 'amount' => 9.5,
                    'currency' => 'EUR', 'status' => $paidOut ? 'released' : 'held', 'held_at' => now(),
                    'release_after' => now()->addDays(14)->startOfSecond(), 'created_at' => now(), 'updated_at' => now(),
                ]);
            }
        }
        TenantContext::reset();

        return $order;
    }

    /** @param array<string,mixed> $object */
    protected function webhook(string $type, array $object, ?string $eventId = null): int
    {
        $body = (string) json_encode([
            'id' => $eventId ?? 'evt_' . str_replace('.', '', uniqid('', true)), 'object' => 'event', 'type' => $type,
            'created' => time(), 'data' => ['object' => $object],
        ]);
        $timestamp = time();
        $signature = "t={$timestamp},v1=" . hash_hmac('sha256', "{$timestamp}.{$body}", self::SECRET);
        $response = $this->call('POST', '/api/v2/marketplace/webhooks/stripe', [], [], [], [
            'HTTP_STRIPE_SIGNATURE' => $signature,
            'CONTENT_TYPE' => 'application/json',
            'HTTP_ACCEPT' => 'application/json',
        ], $body);
        TenantContext::reset();

        return $response->getStatusCode();
    }

    protected function dispute(object $order, string $status, int $amountMinor = 1000): void
    {
        $type = in_array($status, ['won', 'lost', 'warning_closed'], true)
            ? 'charge.dispute.closed'
            : 'charge.dispute.updated';
        $this->assertSame(200, $this->webhook($type, [
            'id' => "dp_{$order->key}", 'object' => 'dispute', 'charge' => $order->charge,
            'amount' => $amountMinor, 'currency' => 'eur', 'status' => $status,
        ]), "Stripe dispute message {$status} was not accepted.");
    }

    /**
     * @param array<string,mixed> $extra
     * @return array<string,mixed>
     */
    protected function refundedCharge(object $order, int $amountMinor = 1000, array $extra = []): array
    {
        return $extra + [
            'id' => $order->charge, 'object' => 'charge', 'payment_intent' => $order->pi, 'amount' => 1000,
            'amount_refunded' => $amountMinor, 'refunded' => $amountMinor === 1000, 'metadata' => $order->metadata,
            'refunds' => ['object' => 'list', 'data' => [
                ['id' => "re_{$order->key}", 'object' => 'refund', 'amount' => $amountMinor],
            ]],
        ];
    }

    protected function orderStatus(object $order): string
    {
        return (string) DB::table('marketplace_orders')->where('id', $order->id)->value('status');
    }

    protected function payment(object $order): ?object
    {
        return DB::table('marketplace_payments')->where('order_id', $order->id)->first();
    }

    protected function escrow(object $order): ?object
    {
        return DB::table('marketplace_escrow')->where('order_id', $order->id)->first();
    }
}
