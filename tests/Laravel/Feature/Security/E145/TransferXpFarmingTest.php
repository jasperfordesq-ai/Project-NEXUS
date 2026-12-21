<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E145;

use App\Core\TenantContext;
use App\Events\TransactionCompleted;
use App\Listeners\UpdateWalletBalance;
use App\Models\User;
use App\Services\GamificationService;
use App\Services\WalletService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Tests\Laravel\TestCase;

/**
 * F-652 (E-145 money-02) — points farming by back-and-forth transfers.
 *
 * Every wallet transfer paid the sender 10 XP and the receiver 5 XP, keyed only
 * to the transaction id, so two members sending 0.01 back and forth earned
 * unlimited points, badges and leaderboard places while both balances ended
 * where they started. Transfer XP is now paid at most once per member, per
 * counterparty, per calendar day (of the transaction), enforced by the
 * user_xp_log unique source reference, so a retried event cannot double-award.
 */
final class TransferXpFarmingTest extends TestCase
{
    use DatabaseTransactions;

    protected function setUp(): void
    {
        parent::setUp();
        TenantContext::setById($this->testTenantId);
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        parent::tearDown();
    }

    public function test_ping_pong_transfers_earn_transfer_xp_only_once_per_counterparty_per_day(): void
    {
        $alice = $this->member();
        $bob = $this->member();

        for ($i = 1; $i <= 4; $i++) {
            $this->transfer($alice, $bob, "ping {$i}");
            $this->transfer($bob, $alice, "pong {$i}");
        }

        // Balances end exactly where they started.
        $this->assertEqualsWithDelta(1.00, $this->balance($alice), 0.001);
        $this->assertEqualsWithDelta(1.00, $this->balance($bob), 0.001);

        // One send award and one receive award each — not four.
        $this->assertSame(1, $this->rowCount($alice, 'send_credits'));
        $this->assertSame(1, $this->rowCount($alice, 'receive_credits'));
        $this->assertSame(1, $this->rowCount($bob, 'send_credits'));
        $this->assertSame(1, $this->rowCount($bob, 'receive_credits'));

        $perDay = GamificationService::XP_VALUES['send_credits'] + GamificationService::XP_VALUES['receive_credits'];
        $this->assertSame($perDay, $this->transferXp($alice));
        $this->assertSame($perDay, $this->transferXp($bob));
    }

    public function test_a_different_counterparty_on_the_same_day_still_earns_transfer_xp(): void
    {
        $alice = $this->member();
        $bob = $this->member();
        $carol = $this->member();

        $this->transfer($alice, $bob, 'to bob');
        $this->transfer($alice, $carol, 'to carol');

        $this->assertSame(2, $this->rowCount($alice, 'send_credits'));
        $this->assertSame(1, $this->rowCount($bob, 'receive_credits'));
        $this->assertSame(1, $this->rowCount($carol, 'receive_credits'));
    }

    public function test_the_same_counterparty_earns_transfer_xp_again_on_the_next_day(): void
    {
        $alice = $this->member();
        $bob = $this->member();

        Carbon::setTestNow(Carbon::parse('2026-12-20 12:00:00'));
        $this->transfer($alice, $bob, 'day one');

        Carbon::setTestNow(Carbon::parse('2026-12-21 12:00:00'));
        $this->transfer($alice, $bob, 'day two');

        $this->assertSame(2, $this->rowCount($alice, 'send_credits'));
        $this->assertSame(2, $this->rowCount($bob, 'receive_credits'));
    }

    public function test_a_redelivered_event_for_the_same_transaction_does_not_award_twice(): void
    {
        $alice = $this->member();
        $bob = $this->member();

        $event = $this->transfer($alice, $bob, 'once');

        // Simulate a re-delivery after the one-hour cache claim has gone.
        Cache::flush();
        (new UpdateWalletBalance())->handle($event);

        $this->assertSame(1, $this->rowCount($alice, 'send_credits'));
        $this->assertSame(1, $this->rowCount($bob, 'receive_credits'));
    }

    /**
     * A real transfer through WalletService, then the real XP listener run on
     * the event it dispatched. Only TransactionCompleted is faked, so the
     * notification and federation listeners (irrelevant here, and slow in the
     * test container) do not run.
     */
    private function transfer(User $from, User $to, string $description): TransactionCompleted
    {
        TenantContext::setById($this->testTenantId);
        Event::fake([TransactionCompleted::class]);
        app(WalletService::class)->transfer((int) $from->id, [
            'recipient' => (int) $to->id,
            'amount' => 0.01,
            'description' => $description,
        ]);

        $dispatched = Event::dispatched(TransactionCompleted::class);
        $this->assertCount(1, $dispatched, 'The transfer must dispatch TransactionCompleted once.');
        $event = $dispatched[0][0];
        (new UpdateWalletBalance())->handle($event);

        return $event;
    }

    private function member(): User
    {
        return User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active',
            'is_approved' => true,
            'onboarding_completed' => true,
            'balance' => 1.00,
            'xp' => 0,
            'level' => 1,
        ]);
    }

    private function balance(User $user): float
    {
        return (float) DB::table('users')->where('id', $user->id)->value('balance');
    }

    private function rowCount(User $user, string $action): int
    {
        return DB::table('user_xp_log')
            ->where('tenant_id', $this->testTenantId)
            ->where('user_id', $user->id)
            ->where('action', $action)
            ->count();
    }

    private function transferXp(User $user): int
    {
        return (int) DB::table('user_xp_log')
            ->where('tenant_id', $this->testTenantId)
            ->where('user_id', $user->id)
            ->whereIn('action', ['send_credits', 'receive_credits'])
            ->sum('xp_amount');
    }
}
