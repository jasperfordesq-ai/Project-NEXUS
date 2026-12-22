<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Marketplace\HeldPayments;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\EmailDispatchService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/**
 * O-353 — fixtures for card payments held until delivery. Stripe is a small
 * stateful stand-in that records transfers and does not honour idempotency
 * keys, so a second payout would show up as a second transfer.
 */
abstract class HeldPaymentTestCase extends TestCase
{
    use DatabaseTransactions;

    /** @var object{transfers: list<array>, refuse: bool} */
    protected object $stripe;

    /** @var object{sent: list<array{to:string,subject:string,body:string}>, works: bool} */
    protected object $mail;

    protected User $buyer;
    protected User $seller;

    protected function setUp(): void
    {
        parent::setUp();
        $features = json_decode((string) DB::table('tenants')->where('id', $this->testTenantId)->value('features'), true) ?: [];
        $features['marketplace'] = true;
        DB::table('tenants')->where('id', $this->testTenantId)->update(['features' => json_encode($features), 'is_active' => 1]);
        TenantContext::setById($this->testTenantId);
        config(['services.stripe.secret' => 'sk_test_held_payments']);

        $this->stripe = new class implements \Stripe\HttpClient\ClientInterface {
            /** @var list<array> */
            public array $transfers = [];
            public bool $refuse = false;
            /** Stripe takes the transfer but its answer never comes back. */
            public bool $loseAnswer = false;

            public function request($method, $absUrl, $headers, $params, $hasFile, $apiMode = 'v1'): array
            {
                $path = (string) parse_url((string) $absUrl, PHP_URL_PATH);
                $params = is_array($params) ? $params : [];
                if ($this->refuse) {
                    return [json_encode(['error' => ['type' => 'invalid_request_error', 'message' => 'refused']]), 400, []];
                }
                if (strtolower((string) $method) === 'post' && $path === '/v1/transfers') {
                    $transfer = ['id' => 'tr_held_' . (count($this->transfers) + 1), 'object' => 'transfer'] + $params;
                    $this->transfers[] = $transfer;
                    if ($this->loseAnswer) {
                        throw new \Stripe\Exception\ApiConnectionException('timed out');
                    }

                    return [json_encode($transfer), 200, []];
                }
                if (strtolower((string) $method) === 'post' && $path === '/v1/refunds') {
                    return [json_encode(['id' => 're_' . uniqid(), 'object' => 'refund', 'status' => 'succeeded'] + $params), 200, []];
                }

                return [json_encode(['object' => 'list', 'data' => $path === '/v1/transfers' ? $this->transfers : [], 'has_more' => false, 'url' => $path]), 200, []];
            }
        };
        \Stripe\ApiRequestor::setHttpClient($this->stripe);

        $this->mail = new class extends EmailDispatchService {
            /** @var list<array{to:string,subject:string,body:string}> */
            public array $sent = [];
            public bool $works = true;

            public function send(string $to, string $subject, string $body, array $options = []): bool
            {
                if ($this->works) {
                    $this->sent[] = ['to' => $to, 'subject' => $subject, 'body' => $body];
                }

                return $this->works;
            }
        };
        app()->instance(EmailDispatchService::class, $this->mail);

        $this->buyer = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
        $this->seller = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
        DB::table('marketplace_seller_profiles')->insert([
            'tenant_id' => $this->testTenantId, 'user_id' => $this->seller->id, 'seller_type' => 'private',
            'stripe_account_id' => 'acct_held', 'stripe_onboarding_complete' => 1,
            'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    protected function tearDown(): void
    {
        \Stripe\ApiRequestor::setHttpClient(null);
        $this->travelBack();
        parent::tearDown();
    }

    /** @return array{order:int,payment:int,escrow:int} */
    protected function heldOrder(string $status, array $order = [], array $payment = []): array
    {
        $listingId = (int) DB::table('marketplace_listings')->insertGetId([
            'tenant_id' => $this->testTenantId, 'user_id' => $this->seller->id, 'title' => 'Oak chair',
            'description' => 'A chair.', 'price' => 10, 'price_currency' => 'EUR', 'price_type' => 'fixed',
            'quantity' => 1, 'inventory_count' => 0, 'status' => 'sold', 'moderation_status' => 'approved',
            'seller_type' => 'private', 'created_at' => now(), 'updated_at' => now(),
        ]);
        $orderId = (int) DB::table('marketplace_orders')->insertGetId(array_merge([
            'tenant_id' => $this->testTenantId, 'order_number' => 'MKT-' . strtoupper(uniqid('', true)),
            'buyer_id' => $this->buyer->id, 'seller_id' => $this->seller->id, 'marketplace_listing_id' => $listingId,
            'quantity' => 1, 'unit_price' => 10, 'total_price' => 10, 'currency' => 'EUR', 'status' => $status,
            'seller_confirmed_at' => $status === 'paid' ? null : now(),
            'payment_intent_id' => 'pi_' . uniqid(), 'created_at' => now(), 'updated_at' => now(),
        ], $order));
        $paymentId = (int) DB::table('marketplace_payments')->insertGetId(array_merge([
            'tenant_id' => $this->testTenantId, 'order_id' => $orderId,
            'stripe_payment_intent_id' => DB::table('marketplace_orders')->where('id', $orderId)->value('payment_intent_id'),
            'stripe_charge_id' => 'ch_' . uniqid(), 'funds_flow' => 'separate_charge_transfer', 'amount' => 10,
            'currency' => 'EUR', 'platform_fee' => 0.50, 'seller_payout' => 9.50, 'status' => 'succeeded',
            'payout_status' => 'pending', 'created_at' => now(), 'updated_at' => now(),
        ], $payment));
        $escrowId = (int) DB::table('marketplace_escrow')->insertGetId([
            'tenant_id' => $this->testTenantId, 'order_id' => $orderId, 'payment_id' => $paymentId, 'amount' => 9.50,
            'currency' => 'EUR', 'status' => 'held', 'held_at' => now(), 'release_after' => now()->addDays(14),
            'created_at' => now(), 'updated_at' => now(),
        ]);

        return ['order' => $orderId, 'payment' => $paymentId, 'escrow' => $escrowId];
    }

    protected function admin(): User
    {
        return User::factory()->forTenant($this->testTenantId)->admin()->create(['status' => 'active', 'is_approved' => true]);
    }

    protected function orderStatus(int $orderId): string
    {
        return (string) DB::table('marketplace_orders')->where('id', $orderId)->value('status');
    }

    protected function escrowStatus(int $escrowId): string
    {
        return (string) DB::table('marketplace_escrow')->where('id', $escrowId)->value('status');
    }
}
