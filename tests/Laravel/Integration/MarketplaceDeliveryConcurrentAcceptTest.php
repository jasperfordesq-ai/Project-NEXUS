<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Integration;

use App\Core\TenantContext;
use App\Services\MarketplaceCommunityDeliveryService;
use App\Services\SafeguardingInteractionPolicy;
use Illuminate\Support\Facades\DB;
use Mockery;
use Tests\Laravel\TestCase;

/** Two real database connections accept two different helpers for one order at the same moment. */
final class MarketplaceDeliveryConcurrentAcceptTest extends TestCase
{
    public function test_two_accepts_at_once_leave_one_chosen_helper(): void
    {
        foreach (['pcntl_fork', 'pcntl_waitpid', 'stream_socket_pair', 'posix_kill'] as $function) {
            if (! function_exists($function)) {
                self::markTestSkipped("{$function} is required for concurrent marketplace verification.");
            }
        }
        self::assertSame('nexus_test', DB::connection()->getDatabaseName());

        $tenantId = $this->testTenantId;
        $suffix = bin2hex(random_bytes(6));
        $users = array_map(fn (string $name): int => (int) DB::table('users')->insertGetId([
            'tenant_id' => $tenantId, 'name' => $name, 'first_name' => $name, 'email' => "{$name}-{$suffix}@example.test",
            'password_hash' => 'x', 'balance' => 10, 'role' => 'member', 'status' => 'active', 'is_active' => true,
            'is_approved' => true, 'preferred_language' => 'en', 'created_at' => now(), 'updated_at' => now(),
        ]), ['buyer', 'seller', 'one', 'two']);
        [$buyer, $seller, $one, $two] = $users;
        $listingId = (int) DB::table('marketplace_listings')->insertGetId([
            'tenant_id' => $tenantId, 'user_id' => $seller, 'title' => "Parcel {$suffix}", 'description' => 'One parcel.',
            'price' => 10, 'price_currency' => 'EUR', 'price_type' => 'fixed', 'quantity' => 1,
            'delivery_method' => 'community_delivery', 'seller_type' => 'private', 'status' => 'active',
            'moderation_status' => 'approved', 'created_at' => now(), 'updated_at' => now(),
        ]);
        $orderId = (int) DB::table('marketplace_orders')->insertGetId([
            'tenant_id' => $tenantId, 'order_number' => "TEST-{$suffix}", 'buyer_id' => $buyer, 'seller_id' => $seller,
            'marketplace_listing_id' => $listingId, 'quantity' => 1, 'unit_price' => 10, 'total_price' => 10,
            'currency' => 'EUR', 'shipping_method' => 'community_delivery', 'status' => 'paid',
            'created_at' => now(), 'updated_at' => now(),
        ]);
        $offer = static fn (int $helper): bool => DB::table('marketplace_delivery_offers')->insert([
            'tenant_id' => $tenantId, 'order_id' => $orderId, 'deliverer_id' => $helper, 'time_credits' => 2,
            'status' => 'pending', 'created_at' => now(), 'updated_at' => now(),
        ]);
        $offer($one);
        $offer($two);
        $workers = [];

        try {
            DB::purge();
            foreach ([$one, $two] as $helper) {
                $sockets = stream_socket_pair(STREAM_PF_UNIX, STREAM_SOCK_STREAM, STREAM_IPPROTO_IP);
                self::assertNotFalse($sockets);
                $pid = pcntl_fork();
                self::assertNotSame(-1, $pid);
                if ($pid === 0) {
                    fclose($sockets[0]);
                    stream_set_timeout($sockets[1], 20);
                    try {
                        DB::reconnect();
                        TenantContext::reset();
                        TenantContext::setById($tenantId);
                        $policy = Mockery::mock(SafeguardingInteractionPolicy::class);
                        $policy->shouldIgnoreMissing();
                        app()->instance(SafeguardingInteractionPolicy::class, $policy);
                        $waiting = true;
                        DB::connection()->beforeExecuting(function (string $query) use (&$waiting, $sockets): void {
                            $sql = strtolower($query);
                            if ($waiting && str_contains($sql, 'from `marketplace_orders`') && str_contains($sql, 'for update')) {
                                $waiting = false;
                                fwrite($sockets[1], "ready\n");
                                if (trim((string) fgets($sockets[1])) !== 'go') {
                                    throw new \LogicException('The other accept never arrived');
                                }
                            }
                        });
                        try {
                            MarketplaceCommunityDeliveryService::acceptDeliveryOffer($orderId, $helper, $buyer);
                            $answer = ['accepted' => true];
                        } catch (\RuntimeException $refusal) {
                            $answer = ['refused' => $refusal->getMessage()];
                        }
                        fwrite($sockets[1], json_encode($answer, JSON_THROW_ON_ERROR) . "\n");
                    } catch (\Throwable $error) {
                        fwrite($sockets[1], json_encode(['error' => $error::class . ': ' . $error->getMessage()]) . "\n");
                    }
                    fclose($sockets[1]);
                    posix_kill(posix_getpid(), 9);
                }
                fclose($sockets[1]);
                stream_set_timeout($sockets[0], 20);
                $workers[] = ['pid' => $pid, 'socket' => $sockets[0]];
            }

            foreach ($workers as $worker) {
                self::assertSame('ready', trim((string) fgets($worker['socket'])));
            }
            foreach ($workers as $worker) {
                fwrite($worker['socket'], "go\n");
            }
            $results = array_map(static fn (array $worker) => json_decode((string) fgets($worker['socket']), true), $workers);

            self::assertCount(1, array_filter(array_column($results, 'accepted')), json_encode($results));
            self::assertSame([__('api.marketplace_delivery_offer_unavailable')], array_column($results, 'refused'), json_encode($results));
            DB::reconnect();
            self::assertSame(['accepted' => 1, 'declined' => 1], DB::table('marketplace_delivery_offers')
                ->where('order_id', $orderId)->orderBy('status')->groupBy('status')
                ->selectRaw('status, COUNT(*) AS total')->pluck('total', 'status')->map(static fn ($total): int => (int) $total)->all());
        } finally {
            foreach ($workers as $worker) {
                if (pcntl_waitpid($worker['pid'], $status, WNOHANG) === 0) {
                    posix_kill($worker['pid'], 9);
                    pcntl_waitpid($worker['pid'], $status);
                }
                fclose($worker['socket']);
            }
            DB::purge();
            DB::reconnect();
            DB::table('marketplace_delivery_offers')->where('order_id', $orderId)->delete();
            DB::table('marketplace_orders')->where('id', $orderId)->delete();
            DB::table('marketplace_listings')->where('id', $listingId)->delete();
            DB::table('notifications')->whereIn('user_id', $users)->delete();
            DB::table('users')->whereIn('id', $users)->delete();
        }
    }
}
