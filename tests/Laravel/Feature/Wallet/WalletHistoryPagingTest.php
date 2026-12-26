<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Wallet;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\WalletService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * The wallet history is one list: this community's rows, credits from members of
 * other communities on the platform, and credits from outside partners. The last
 * two used to be laid over page 1 only and the result cut to the page size, so
 * rows were lost for good, or shown twice, as soon as there was a second page.
 */
final class WalletHistoryPagingTest extends TestCase
{
    use DatabaseTransactions;

    private User $me;
    private User $other;
    private User $abroad;
    private int $otherTenantId;

    protected function setUp(): void
    {
        parent::setUp();
        $this->otherTenantId = (int) DB::table('tenants')->where('id', '!=', $this->testTenantId)->where('id', '>', 1)->value('id')
            ?: (int) DB::table('tenants')->insertGetId([
                'name' => 'Paging Other', 'slug' => 'paging-other-' . uniqid(), 'is_active' => 1, 'created_at' => now(),
            ]);
        $this->me = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'balance' => 50]);
        $this->other = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active']);
        $this->abroad = User::factory()->forTenant($this->otherTenantId)->create(['status' => 'active', 'first_name' => 'Aoife', 'last_name' => 'Hiddenname']);
        TenantContext::setById($this->testTenantId);
    }

    public function test_page_one_does_not_drop_native_rows_when_other_sources_are_newer(): void
    {
        $expected = [];
        for ($i = 0; $i < 30; $i++) {
            $expected[] = $this->native("2026-01-01 10:00:{$this->pad($i)}");
        }
        for ($i = 0; $i < 5; $i++) {
            $expected[] = $this->inbound("2026-02-01 10:00:{$this->pad($i)}");
            $expected[] = $this->external("2026-02-02 10:00:{$this->pad($i)}");
        }

        $this->assertEveryRowOnce($expected, 20);
    }

    public function test_older_rows_from_other_sources_appear_on_later_pages(): void
    {
        $expected = [];
        for ($i = 0; $i < 25; $i++) {
            $expected[] = $this->native("2026-03-01 10:00:{$this->pad($i)}");
        }
        $expected[] = $this->inbound('2025-12-01 09:00:00');
        $expected[] = $this->external('2025-11-01 09:00:00');

        $this->assertEveryRowOnce($expected, 20);
    }

    public function test_more_cross_community_rows_than_a_page_are_all_reachable(): void
    {
        $expected = [];
        for ($i = 0; $i < 28; $i++) {
            $expected[] = $this->external("2026-03-01 10:00:{$this->pad($i)}");
            $expected[] = $this->inbound("2026-03-01 11:00:{$this->pad($i)}");
        }

        $this->assertEveryRowOnce($expected, 20);
    }

    /** @return array<string, array{0: int}> */
    public static function pageSizes(): array
    {
        return ['1' => [1], '7' => [7], '20' => [20], '50' => [50]];
    }

    /** @dataProvider pageSizes */
    public function test_equal_timestamps_across_every_source_are_paged_once_each(int $size): void
    {
        $expected = [];
        for ($i = 0; $i < 25; $i++) {
            $expected[] = $this->native('2026-04-01 12:00:00');
            $expected[] = $this->external('2026-04-01 12:00:00');
            $expected[] = $this->inbound('2026-04-01 12:00:00');
        }
        $expected[] = $this->native('2026-04-02 12:00:00');
        $expected[] = $this->external('2026-03-31 12:00:00');

        $this->assertEveryRowOnce($expected, $size);
    }

    public function test_an_old_integer_cursor_still_continues_the_list(): void
    {
        $ids = [];
        for ($i = 0; $i < 6; $i++) {
            $ids[] = $this->native("2026-05-01 10:00:0{$i}");
        }
        $old = $this->inbound('2026-04-01 10:00:00');

        $page = $this->service()->getTransactions((int) $this->me->id, ['limit' => 20, 'cursor' => base64_encode((string) $ids[3])]);

        $this->assertSame([$ids[2], $ids[1], $ids[0], $old], array_column($page['items'], 'id'));
        $this->assertFalse($page['has_more']);
    }

    public function test_an_unreadable_cursor_never_errors(): void
    {
        $this->native('2026-05-01 10:00:00');

        foreach (['%%%', base64_encode('hello'), base64_encode('v2|x|y|z'), base64_encode('-4')] as $cursor) {
            $this->assertIsArray($this->service()->getTransactions((int) $this->me->id, ['cursor' => $cursor])['items']);
        }
    }

    public function test_sent_and_received_split_every_row_between_them(): void
    {
        $sent = [$this->native('2026-05-01 10:00:00', true), $this->native('2026-05-03 10:00:00', true)];
        $received = [$this->native('2026-05-02 10:00:00'), $this->inbound('2026-05-04 10:00:00'), $this->external('2026-05-05 10:00:00')];
        $takenBack = $this->external('2026-05-06 10:00:00', 'cancelled');

        $this->assertEqualsCanonicalizing([...$sent, $takenBack], $this->walk(2, 'sent'));
        $this->assertEqualsCanonicalizing($received, $this->walk(2, 'received'));
    }

    public function test_pending_lists_only_pending_rows(): void
    {
        $this->native('2026-05-01 10:00:00');
        $this->external('2026-05-02 10:00:00');
        $pending = $this->native('2026-05-03 10:00:00', true, ['status' => 'pending']);

        $this->assertSame([$pending], $this->walk(20, 'pending'));
    }

    public function test_the_api_pages_through_the_same_list(): void
    {
        $expected = [];
        for ($i = 0; $i < 12; $i++) {
            $expected[] = $this->native("2026-05-01 10:00:{$this->pad($i)}");
            $expected[] = $this->external("2026-05-01 10:00:{$this->pad($i)}");
        }
        Sanctum::actingAs($this->me, ['*']);
        $seen = [];
        $cursor = null;
        do {
            $body = $this->apiGet('/v2/wallet/transactions?per_page=5' . ($cursor ? '&cursor=' . rawurlencode($cursor) : ''))->assertOk()->json();
            $seen = [...$seen, ...array_column($body['data'], 'id')];
            $cursor = $body['meta']['cursor'] ?? null;
        } while (($body['meta']['has_more'] ?? false) && count($seen) < 100);

        $this->assertCount(count($expected), $seen);
        $this->assertEqualsCanonicalizing($expected, $seen);
    }

    /**
     * An outside partner's member id is stored in receiver_id as a bare number, so
     * it can equal the id of somebody here who has nothing to do with the row.
     */
    public function test_a_row_sent_to_an_outside_partner_never_shows_for_a_local_member_with_the_same_number(): void
    {
        $this->native('2026-05-01 10:00:00', false, [
            'sender_id' => $this->other->id,
            'is_federated' => 1,
            'sender_tenant_id' => $this->testTenantId,
            'receiver_tenant_id' => 987654,
            'federation_partner_idempotency_key' => 'k-' . uniqid(),
        ]);

        $this->assertSame([], $this->walk(20));
        $this->assertSame(0.0, $this->service()->getBalance((int) $this->me->id)['total_earned']);
    }

    public function test_a_page_does_not_run_more_queries_when_it_holds_more_rows(): void
    {
        $count = function (): int {
            DB::flushQueryLog();
            DB::enableQueryLog();
            $this->service()->getTransactions((int) $this->me->id, ['limit' => 50]);
            DB::disableQueryLog();

            return count(DB::getQueryLog());
        };
        $seed = function (int $n): void {
            for ($i = 0; $i < $n; $i++) {
                $someone = User::factory()->forTenant($this->testTenantId)->create();
                $this->native('2026-05-01 10:00:00', false, ['sender_id' => $someone->id]);
                $this->native('2026-05-01 10:00:00', false, ['sender_id' => $someone->id, 'transaction_type' => 'exchange', 'description' => 'Exchange #1 for listing: Garden']);
                $this->native('2026-05-01 10:00:00', false, ['sender_id' => $someone->id, 'transaction_type' => 'donation', 'description' => 'Donation: hi']);
                $this->inbound('2026-05-01 10:00:00');
                $this->external('2026-05-01 10:00:00');
            }
        };

        $seed(1);
        $count(); // warm any once-per-process lookup
        $few = $count();
        $seed(8);

        $this->assertSame($few, $count());
    }

    // ── helpers ─────────────────────────────────────────────────────────────

    private function service(): WalletService
    {
        return app(WalletService::class);
    }

    private function pad(int $n): string
    {
        return str_pad((string) $n, 2, '0', STR_PAD_LEFT);
    }

    /** @param list<int> $expected */
    private function assertEveryRowOnce(array $expected, int $size): void
    {
        $seen = $this->walk($size);
        $this->assertSame(count($seen), count(array_unique($seen)), 'no row is repeated');
        $this->assertEqualsCanonicalizing($expected, $seen, 'no row is lost');
    }

    /** @return list<int> */
    private function walk(int $size, string $type = 'all'): array
    {
        $seen = [];
        $dates = [];
        $cursor = null;
        for ($guard = 0; $guard < 200; $guard++) {
            $page = $this->service()->getTransactions((int) $this->me->id, array_filter(['limit' => $size, 'type' => $type, 'cursor' => $cursor]));
            $this->assertLessThanOrEqual($size, count($page['items']));
            $seen = [...$seen, ...array_column($page['items'], 'id')];
            $dates = [...$dates, ...array_column($page['items'], 'created_at')];
            $cursor = $page['cursor'];
            if (! $page['has_more']) {
                $sorted = $dates;
                rsort($sorted);
                $this->assertSame($sorted, $dates, 'newest first across pages');

                return $seen;
            }
            $this->assertNotNull($cursor);
        }
        $this->fail('paging never ended');
    }

    /** @param array<string, mixed> $extra */
    private function native(string $at, bool $sent = false, array $extra = []): int
    {
        return (int) DB::table('transactions')->insertGetId(array_merge([
            'tenant_id' => $this->testTenantId,
            'sender_id' => $sent ? $this->me->id : $this->other->id,
            'receiver_id' => $sent ? $this->other->id : $this->me->id,
            'amount' => 1, 'description' => 'note', 'status' => 'completed',
            'transaction_type' => 'transfer', 'created_at' => $at,
        ], $extra));
    }

    private function inbound(string $at): int
    {
        return (int) DB::table('transactions')->insertGetId([
            'tenant_id' => $this->otherTenantId, 'sender_id' => $this->abroad->id, 'receiver_id' => $this->me->id,
            'sender_tenant_id' => $this->otherTenantId, 'receiver_tenant_id' => $this->testTenantId, 'is_federated' => 1,
            'amount' => 1, 'description' => 'from abroad', 'status' => 'completed', 'created_at' => $at,
        ]);
    }

    private function external(string $at, string $status = 'completed'): int
    {
        return -1 * (int) DB::table('federation_transactions')->insertGetId([
            'sender_tenant_id' => 0, 'sender_user_id' => 0,
            'receiver_tenant_id' => $this->testTenantId, 'receiver_user_id' => $this->me->id,
            'amount' => 1, 'description' => 'from a partner', 'status' => $status,
            'external_receiver_name' => 'Pat', 'created_at' => $at,
        ]);
    }
}
