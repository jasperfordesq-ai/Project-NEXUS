<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Integration;

use App\Core\TenantContext;
use App\Services\MarketplaceOrderService;
use App\Services\MarketplaceSellerService;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/** Two real database connections claim one free item at the same moment. */
final class MarketplaceFreeItemConcurrentClaimTest extends TestCase
{
    public function test_two_members_at_once_get_one_claim_and_one_refusal(): void
    {
        [$results, $orders] = $this->claimAtOnce(twoMembers: true);

        self::assertSame(1, $orders);
        self::assertCount(1, array_filter(array_column($results, 'id')));
        self::assertSame(
            [__('api.marketplace_listing_unavailable_for_purchase')],
            array_values(array_filter(array_column($results, 'refused'))),
        );
    }

    public function test_one_request_sent_twice_at_once_gives_the_same_claim_twice(): void
    {
        [$results, $orders] = $this->claimAtOnce(twoMembers: false);

        self::assertSame(1, $orders);
        self::assertSame([], array_filter(array_column($results, 'refused')), json_encode($results));
        self::assertSame($results[0]['id'], $results[1]['id']);
    }

    /** @return array{0:list<array<string,mixed>>,1:int} What each was told, and how many orders were saved. */
    private function claimAtOnce(bool $twoMembers): array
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
            'password_hash' => 'x', 'balance' => 0, 'role' => 'member', 'status' => 'active', 'is_active' => true,
            'is_approved' => true, 'preferred_language' => 'en', 'created_at' => now(), 'updated_at' => now(),
        ]), ['giver', 'first', 'second']);
        [$giver, $first, $second] = $users;
        TenantContext::reset();
        TenantContext::setById($tenantId);
        MarketplaceSellerService::getOrCreateProfile($giver);
        $listingId = (int) DB::table('marketplace_listings')->insertGetId([
            'tenant_id' => $tenantId, 'user_id' => $giver, 'title' => "Only one {$suffix}", 'description' => 'One item.',
            'price' => 0, 'price_currency' => 'EUR', 'price_type' => 'free', 'quantity' => 1, 'inventory_count' => null,
            'local_pickup' => 1, 'delivery_method' => 'pickup', 'seller_type' => 'private', 'status' => 'active',
            'moderation_status' => 'approved', 'created_at' => now(), 'updated_at' => now(),
        ]);
        $workers = [];

        try {
            DB::purge();
            foreach ([$first, $twoMembers ? $second : $first] as $index => $buyer) {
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
                        $waiting = true;
                        DB::connection()->beforeExecuting(function (string $query) use (&$waiting, $sockets): void {
                            $sql = strtolower($query);
                            if ($waiting && str_contains($sql, 'from `marketplace_listings`') && str_contains($sql, 'for update')) {
                                $waiting = false;
                                fwrite($sockets[1], "ready\n");
                                if (trim((string) fgets($sockets[1])) !== 'go') {
                                    throw new \RuntimeException('The other claim never arrived');
                                }
                            }
                        });
                        try {
                            $answer = ['id' => (int) MarketplaceOrderService::createDirectPurchase($buyer, $listingId, [
                                'listing_id' => $listingId, 'quantity' => 1, 'shipping_method' => 'pickup',
                                'idempotency_key' => $twoMembers ? "claim-number-{$index}-{$suffix}" : "one-claim-sent-twice-{$suffix}",
                            ])->id];
                        } catch (\InvalidArgumentException $refusal) {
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
            $results = [];
            foreach ($workers as $worker) {
                $result = json_decode((string) fgets($worker['socket']), true);
                self::assertIsArray($result);
                self::assertArrayNotHasKey('error', $result, json_encode($result));
                $results[] = $result;
            }
            DB::reconnect();
            $listing = DB::table('marketplace_listings')->where('id', $listingId)->first();
            self::assertSame(['sold', 0], [$listing->status, (int) $listing->inventory_count]);

            return [$results, DB::table('marketplace_orders')->where('marketplace_listing_id', $listingId)->count()];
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
            $orderIds = DB::table('marketplace_orders')->where('marketplace_listing_id', $listingId)->pluck('id')->all();
            DB::table('marketplace_order_notification_deliveries')->whereIn('order_id', $orderIds)->delete();
            DB::table('marketplace_orders')->whereIn('id', $orderIds)->delete();
            DB::table('marketplace_listings')->where('id', $listingId)->delete();
            DB::table('marketplace_seller_profiles')->where('user_id', $giver)->delete();
            DB::table('notifications')->whereIn('user_id', $users)->delete();
            DB::table('users')->whereIn('id', $users)->delete();
        }
    }
}
