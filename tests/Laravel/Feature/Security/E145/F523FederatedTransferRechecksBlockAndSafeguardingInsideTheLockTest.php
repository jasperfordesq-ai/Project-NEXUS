<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E145;

use Illuminate\Support\Facades\DB;
use Tests\Laravel\Feature\Security\E065\Concerns\RacesFederatedTransfer;
use Tests\Laravel\TestCase;

/**
 * F-523 (re-tested in E-145 round 2 as r2-federation-08) — the block check and
 * the safeguarding decision for a cross-community transfer were made only
 * before the money transaction opened. Inside it, sendTransaction() re-checks
 * the partnership (F-344), the partner's switches, the sender (F-395) and the
 * receiver (F-376), but not those two. So a block, or a contact restriction
 * recorded for the receiver, that committed while the transfer was past its
 * pre-checks did not stop it.
 *
 * Reproduced with the E-065 rig: a real pcntl_fork() child parked before
 * sendTransaction()'s first `users … FOR UPDATE`, i.e. after every unlocked
 * pre-check, while the parent commits the block or the restriction.
 *
 * 🔴 Honest limit (as F-344/F-395): the barrier holds the window open, so this
 * proves the re-check exists, not how wide the production window is.
 */
final class F523FederatedTransferRechecksBlockAndSafeguardingInsideTheLockTest extends TestCase
{
    use RacesFederatedTransfer;

    /** @var list<int> */
    private array $safeguardingOptionIds = [];

    protected function setUp(): void
    {
        parent::setUp();
        $this->requireForking();
        $this->setUpFederatedTransferFixture();
    }

    protected function tearDown(): void
    {
        DB::purge();
        DB::reconnect();
        if ($this->racedUsers !== []) {
            DB::table('user_blocks')->whereIn('user_id', $this->racedUsers)->delete();
            DB::table('user_blocks')->whereIn('blocked_user_id', $this->racedUsers)->delete();
            DB::table('user_safeguarding_preferences')->whereIn('user_id', $this->racedUsers)->delete();
        }
        if ($this->safeguardingOptionIds !== []) {
            DB::table('tenant_safeguarding_options')->whereIn('id', $this->safeguardingOptionIds)->delete();
        }
        $this->tearDownFederatedTransferFixture();
        parent::tearDown();
    }

    public function test_control_an_uncontested_transfer_completes(): void
    {
        $sender = $this->makeFederatedUser($this->sourceTenantId, 30);
        $receiver = $this->makeFederatedUser($this->destTenantId, 0);

        $response = $this->callSendTransaction($sender, $receiver, $this->destTenantId, 10, 'F523 control', 'f523-ctl-' . bin2hex(random_bytes(6)));

        self::assertSame(201, $response->getStatusCode(), (string) $response->getContent());
        self::assertSame(20, $this->balance($sender));
        self::assertSame(10, $this->balance($receiver));
    }

    public function test_credits_do_not_cross_after_the_receiver_blocks_the_sender(): void
    {
        $sender = $this->makeFederatedUser($this->sourceTenantId, 30);
        $receiver = $this->makeFederatedUser($this->destTenantId, 0);

        $report = $this->raceAgainst(
            $sender,
            $receiver,
            $this->destTenantId,
            10,
            'F523 block race',
            'f523-blk-' . bin2hex(random_bytes(6)),
            function () use ($sender, $receiver): void {
                // A cross-community block carries the BLOCKER's community (F-284).
                DB::table('user_blocks')->insert([
                    'tenant_id' => $this->destTenantId,
                    'user_id' => $receiver,
                    'blocked_user_id' => $sender,
                    'created_at' => now(),
                ]);
                self::assertSame(1, (int) DB::table('user_blocks')->where('user_id', $receiver)->count(),
                    'the block must have committed first');
            }
        );

        $this->assertNothingCrossed($sender, $receiver, $report);
        self::assertSame('BLOCKED', $this->errorCode($report), json_encode($report));
    }

    public function test_credits_do_not_cross_after_contact_with_the_receiver_is_restricted(): void
    {
        $sender = $this->makeFederatedUser($this->sourceTenantId, 30);
        $receiver = $this->makeFederatedUser($this->destTenantId, 0);

        $report = $this->raceAgainst(
            $sender,
            $receiver,
            $this->destTenantId,
            10,
            'F523 safeguarding race',
            'f523-sg-' . bin2hex(random_bytes(6)),
            function () use ($receiver): void {
                // The receiver's community records a contact restriction for
                // them (options and preferences are the RECIPIENT's tenant's).
                $optionId = (int) DB::table('tenant_safeguarding_options')->insertGetId([
                    'tenant_id' => $this->destTenantId,
                    'option_key' => 'f523_restricted_' . bin2hex(random_bytes(4)),
                    'option_type' => 'checkbox',
                    'label' => 'F523 restricted contact',
                    'description' => 'F523 restricted contact',
                    'sort_order' => 0,
                    'is_active' => 1,
                    'is_required' => 0,
                    'triggers' => json_encode(['restricts_messaging' => true]),
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
                $this->safeguardingOptionIds[] = $optionId;
                DB::table('user_safeguarding_preferences')->insert([
                    'tenant_id' => $this->destTenantId,
                    'user_id' => $receiver,
                    'option_id' => $optionId,
                    'selected_value' => '1',
                    'consent_given_at' => now(),
                    'consent_ip' => '127.0.0.1',
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
                \App\Services\SafeguardingTriggerService::invalidateCache($receiver, $this->destTenantId);
                self::assertSame(1, (int) DB::table('user_safeguarding_preferences')->where('user_id', $receiver)->count(),
                    'the restriction must have committed first');
            }
        );

        $this->assertNothingCrossed($sender, $receiver, $report);
        self::assertSame('SAFEGUARDING_CONTACT_RESTRICTED', $this->errorCode($report), json_encode($report));
    }

    /** @param array<string,mixed> $report */
    private function assertNothingCrossed(int $sender, int $receiver, array $report): void
    {
        self::assertTrue($report['reached_barrier'] ?? false, json_encode($report));
        self::assertSame(30, $this->balance($sender), 'the sender must not be debited: ' . json_encode($report));
        self::assertSame(0, $this->balance($receiver), 'the receiver must not be credited');
        self::assertSame(0, $this->federatedRowCount($sender), 'no federated ledger row may be written');
        self::assertSame(403, $report['status'] ?? null, 'the raced transfer must be refused: ' . json_encode($report));
    }

    /** @param array<string,mixed> $report */
    private function errorCode(array $report): ?string
    {
        $body = json_decode((string) ($report['body'] ?? ''), true);

        return is_array($body) ? ($body['errors'][0]['code'] ?? null) : null;
    }
}
