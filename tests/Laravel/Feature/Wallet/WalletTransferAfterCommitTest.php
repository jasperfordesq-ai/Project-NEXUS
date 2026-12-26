<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Wallet;

use App\Core\TenantContext;
use App\Events\TransactionCompleted;
use App\Models\User;
use App\Services\WalletService;
use Illuminate\Database\Events\TransactionCommitted;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Tests\Laravel\TestCase;

/**
 * Once the credits have moved, a transfer is a success. A database fault a
 * moment later must not tell the sender it failed: they would send it again,
 * and the recipient would never be told about the first one.
 */
final class WalletTransferAfterCommitTest extends TestCase
{
    use DatabaseTransactions;

    /** @dataProvider keys */
    public function test_a_database_fault_right_after_the_credits_moved_is_not_a_failed_transfer(?string $key): void
    {
        $with = ['status' => 'active', 'is_approved' => 1, 'balance' => 10];
        $sender = User::factory()->forTenant($this->testTenantId)->create($with + ['first_name' => 'Mary']);
        $receiver = User::factory()->forTenant($this->testTenantId)->create($with + ['first_name' => 'Tom', 'last_name' => 'Secretsurname']);
        TenantContext::setById($this->testTenantId);
        Event::fake([TransactionCompleted::class]);

        $faults = $this->failFirstQueryAfterCommit();
        $data = ['recipient' => $receiver->id, 'amount' => 2, 'description' => 'Thanks for the lift'];
        if ($key !== null) {
            $data['idempotency_key'] = $key . uniqid();
        }

        $sent = app(WalletService::class)->transfer((int) $sender->id, $data);

        $this->assertSame(1, $faults->count, 'the fault must really have happened');
        $this->assertSame('debit', $sent['type']);
        $this->assertSame(2.0, $sent['amount']);
        $this->assertSame('Thanks for the lift', $sent['subject']);
        $this->assertSame((int) $receiver->id, $sent['other_user']['id']);
        $this->assertSame('Tom', $sent['other_user']['name']);
        $this->assertTrue($sent['other_user']['profile_available']);
        Event::assertDispatchedTimes(TransactionCompleted::class, 1);

        // Sending the same thing again gives back the first one and moves nothing.
        $again = app(WalletService::class)->transfer((int) $sender->id, $data);
        $this->assertSame($sent, $again);
        $this->assertSame(8.0, (float) DB::table('users')->where('id', $sender->id)->value('balance'));
        $this->assertSame(12.0, (float) DB::table('users')->where('id', $receiver->id)->value('balance'));
        $this->assertSame(1, DB::table('transactions')->where('sender_id', $sender->id)->count());
        Event::assertDispatchedTimes(TransactionCompleted::class, 1);
    }

    /** @return array<string, array{0: string|null}> */
    public static function keys(): array
    {
        return ['the app sends a key' => ['k-'], 'an older client sends none' => [null]];
    }

    /** The answer given straight after sending says the same as the page opened later. */
    public function test_the_answer_matches_the_detail_page(): void
    {
        $sender = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => 1, 'balance' => 10]);
        $receiver = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active', 'is_approved' => 1, 'profile_type' => 'organisation', 'organization_name' => 'Tidy Towns',
        ]);
        TenantContext::setById($this->testTenantId);

        $sent = app(WalletService::class)->transfer((int) $sender->id, ['recipient' => $receiver->id, 'amount' => 1.5]);

        $this->assertSame('Tidy Towns', $sent['other_user']['name']);
        $this->assertSame(app(WalletService::class)->getTransaction($sent['id'], (int) $sender->id), $sent);
    }

    /** Throws, once, on the first query after the outermost transaction the service opens has committed. */
    private function failFirstQueryAfterCommit(): object
    {
        $state = (object) ['armed' => false, 'count' => 0];
        $outside = DB::transactionLevel();
        Event::listen(TransactionCommitted::class, static function () use ($state, $outside): void {
            if ($state->count === 0 && DB::transactionLevel() === $outside) {
                $state->armed = true;
            }
        });
        DB::connection()->beforeExecuting(static function () use ($state): void {
            if ($state->armed) {
                $state->armed = false;
                $state->count++;
                throw new \PDOException('SQLSTATE[HY000] [2006] MySQL server has gone away');
            }
        });

        return $state;
    }
}
