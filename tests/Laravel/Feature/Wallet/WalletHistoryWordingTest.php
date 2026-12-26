<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Wallet;

use App\Core\TenantContext;
use App\I18n\LocaleContext;
use App\Models\User;
use App\Services\CreditDonationService;
use App\Services\WalletService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/**
 * Who a wallet row is with, what it says, and whose spending it counts as.
 *
 * Text the platform wrote is put into the reader's language when it is read;
 * the stored rows are never rewritten and a member's own words never change.
 */
final class WalletHistoryWordingTest extends TestCase
{
    use DatabaseTransactions;

    private User $me;
    private User $other;

    protected function setUp(): void
    {
        parent::setUp();
        $this->me = $this->member(['first_name' => 'Mary', 'balance' => 50]);
        $this->other = $this->member(['first_name' => 'Tom', 'last_name' => 'Secretsurname']);
        TenantContext::setById($this->testTenantId);
    }

    // ── who the row is with ─────────────────────────────────────────────────

    public function test_credits_sent_to_another_community_name_the_member_and_the_community(): void
    {
        $tenantId = $this->otherTenant('Cork Timebank');
        $aoife = User::factory()->forTenant($tenantId)->create(['first_name' => 'Aoife', 'last_name' => 'Hiddenname', 'status' => 'active']);
        $id = $this->row([
            'receiver_id' => $aoife->id, 'is_federated' => 1, 'description' => 'Thanks for the lift',
            'sender_tenant_id' => $this->testTenantId, 'receiver_tenant_id' => $tenantId,
        ]);

        foreach ([$this->listed($id), $this->detail($id)] as $row) {
            $this->assertSame('Aoife (Cork Timebank)', $row['other_user']['name']);
            $this->assertFalse($row['other_user']['profile_available']);
            $this->assertSame('debit', $row['type']);
            $this->assertSame('Thanks for the lift', $row['description']);
            $this->assertSame('Thanks for the lift', $row['subject']);
            $this->assertSame('Cork Timebank', $row['federation']['partner_name']);
        }
    }

    public function test_credits_sent_to_an_outside_partner_name_the_partner_and_nobody_else(): void
    {
        $partnerId = (int) DB::table('federation_external_partners')->insertGetId([
            'tenant_id' => $this->testTenantId, 'name' => 'Far Away Bank', 'base_url' => 'https://x-' . uniqid() . '.example.org', 'created_at' => now(),
        ]);
        // The partner's member number happens to be Tom's id here.
        $id = $this->row([
            'receiver_id' => $this->other->id, 'is_federated' => 1, 'sender_tenant_id' => $this->testTenantId,
            'receiver_tenant_id' => $partnerId, 'federation_partner_idempotency_key' => 'k-' . uniqid(),
        ]);

        $name = $this->detail($id)['other_user']['name'];
        $this->assertStringContainsString('Far Away Bank', $name);
        $this->assertStringNotContainsString('Tom', $name);
        $this->assertFalse($this->detail($id)['other_user']['profile_available']);
    }

    public function test_a_deposit_to_an_organisation_names_the_organisation(): void
    {
        $orgId = $this->organisation('Tidy Towns');
        $plain = $this->deposit($orgId, 'Deposit confirmed — Tidy Towns', 'Deposit from Mary', '2026-05-01 10:00:00');
        $noted = $this->deposit($orgId, 'For the new shed', 'For the new shed', '2026-05-02 10:00:00');

        $row = $this->detail($plain, 'fr');
        $this->assertSame('Tidy Towns', $row['other_user']['name']);
        $this->assertFalse($row['other_user']['profile_available']);
        $this->assertStringContainsString('Tidy Towns', $row['subject']);
        $this->assertStringNotContainsString('Deposit confirmed', $row['description']);

        $this->assertSame('For the new shed', $this->detail($noted, 'fr')['subject']);
        $this->assertSame('Tidy Towns', $this->detail($noted)['other_user']['name']);
    }

    public function test_the_profile_link_is_offered_only_for_an_active_member_here(): void
    {
        $gone = $this->member(['status' => 'suspended']);
        $open = $this->row(['receiver_id' => $this->other->id]);
        $closed = $this->row(['receiver_id' => $gone->id]);
        $system = $this->row(['sender_id' => 0, 'receiver_id' => $this->me->id, 'transaction_type' => 'starting_balance', 'description' => 'Starting balance credit']);

        $this->assertTrue($this->detail($open)['other_user']['profile_available']);
        $this->assertSame('Tom', $this->detail($open)['other_user']['name'], 'no surname for a member');
        $this->assertFalse($this->detail($closed)['other_user']['profile_available']);
        $this->assertFalse($this->detail($system)['other_user']['profile_available']);
    }

    // ── whose spending it is ────────────────────────────────────────────────

    public function test_an_admins_grant_is_not_the_admins_own_spending(): void
    {
        $id = $this->row(['receiver_id' => $this->other->id, 'transaction_type' => 'admin_grant', 'description' => 'Admin credit grant', 'amount' => 7]);
        $own = $this->row(['receiver_id' => $this->other->id, 'amount' => 2]);

        $balance = $this->service()->getBalance((int) $this->me->id);
        $this->assertSame(2.0, $balance['total_spent']);
        $this->assertSame(1, $balance['transaction_count']);
        $this->assertSame([$own], array_column($this->service()->getTransactions((int) $this->me->id)['items'], 'id'));
        $this->assertSame([$own], array_column($this->service()->getTransactions((int) $this->me->id, ['type' => 'sent'])['items'], 'id'));

        // The row itself stays, and the member who was given the hours sees them.
        $this->assertDatabaseHas('transactions', ['id' => $id, 'sender_id' => $this->me->id, 'transaction_type' => 'admin_grant']);
        $theirs = $this->service()->getTransaction($id, (int) $this->other->id);
        $this->assertSame('credit', $theirs['type']);
        $this->assertSame(9.0, $this->service()->getBalance((int) $this->other->id)['total_earned']);
    }

    public function test_an_admin_who_grants_themselves_credits_sees_them_arrive(): void
    {
        $id = $this->row(['receiver_id' => $this->me->id, 'transaction_type' => 'admin_grant', 'description' => 'Top up', 'amount' => 3]);

        $this->assertSame('credit', $this->listed($id)['type']);
        $balance = $this->service()->getBalance((int) $this->me->id);
        $this->assertSame([3.0, 0.0], [$balance['total_earned'], $balance['total_spent']]);
    }

    public function test_credits_an_admin_took_off_a_member_still_count_for_that_member(): void
    {
        $id = $this->row(['receiver_id' => null, 'transaction_type' => 'admin_grant', 'description' => '[Admin Adjustment] Entered twice', 'amount' => 4]);

        $row = $this->listed($id);
        $this->assertSame('debit', $row['type']);
        $this->assertSame('Entered twice', $row['subject']);
        $this->assertSame(4.0, $this->service()->getBalance((int) $this->me->id)['total_spent']);
    }

    /** The hours come out of the organisation's wallet, never the manager's own. */
    public function test_hours_paid_by_an_organisation_are_not_its_managers_spending(): void
    {
        $orgId = $this->organisation('Tidy Towns');
        $text = 'Auto-payment for 2 h volunteered';
        DB::table('vol_org_transactions')->insert([
            'tenant_id' => $this->testTenantId, 'vol_organization_id' => $orgId, 'user_id' => $this->other->id,
            'type' => 'volunteer_payment', 'amount' => -2, 'balance_after' => 0, 'description' => $text, 'created_at' => '2026-05-01 10:00:00',
        ]);
        $id = $this->row(['receiver_id' => $this->other->id, 'transaction_type' => 'volunteer', 'description' => $text, 'amount' => 2, 'created_at' => '2026-05-01 10:00:00']);

        $this->assertSame(0.0, $this->service()->getBalance((int) $this->me->id)['total_spent']);
        $this->assertSame([], $this->service()->getTransactions((int) $this->me->id)['items']);

        $theirs = LocaleContext::withLocale('fr', fn () => $this->service()->getTransaction($id, (int) $this->other->id));
        $this->assertSame('Tidy Towns', $theirs['other_user']['name']);
        $this->assertStringNotContainsString('Auto-payment', $theirs['description']);
    }

    /**
     * Welcome credits were once stored as a transfer from the member to themselves.
     * They arrived; nobody spent them.
     */
    public function test_older_welcome_credits_read_as_credits_that_arrived(): void
    {
        $stored = '[Welcome Bonus] New member welcome credits (approved by admin #7)';
        $id = $this->row(['receiver_id' => $this->me->id, 'description' => $stored, 'amount' => 5]);

        $balance = $this->service()->getBalance((int) $this->me->id);
        $this->assertSame([5.0, 0.0, 1], [$balance['total_earned'], $balance['total_spent'], $balance['transaction_count']]);
        $this->assertSame([], $this->service()->getTransactions((int) $this->me->id, ['type' => 'sent'])['items']);
        $this->assertSame([$id], array_column($this->service()->getTransactions((int) $this->me->id, ['type' => 'received'])['items'], 'id'));

        $listed = LocaleContext::withLocale('de', fn () => $this->listed($id));
        $detail = $this->detail($id, 'de');
        $this->assertSame($listed, $detail);
        $this->assertSame('credit', $detail['type']);
        $this->assertSame('starting_balance', $detail['transaction_type']);
        $this->assertSame(__('wallet_history.line.welcome_credits', [], 'de'), $detail['subject']);
        $this->assertSame($detail['subject'], $detail['description']);
        $this->assertNotSame($detail['subject'], $this->detail($id, 'en')['subject']);
        $this->assertSame(['id' => 0, 'name' => __('api.wallet_counterparty_system', [], 'de'), 'avatar' => null, 'profile_available' => false], $detail['other_user']);
        $this->assertDatabaseHas('transactions', ['id' => $id, 'sender_id' => $this->me->id, 'transaction_type' => 'transfer', 'description' => $stored]);
    }

    /** Only the platform could write the old row; a member typing its words changes nothing. */
    public function test_a_member_who_types_the_welcome_words_still_spent_the_credits(): void
    {
        $words = '[Welcome Bonus] have a nice day';
        $id = $this->row(['receiver_id' => $this->other->id, 'description' => $words, 'amount' => 3]);
        // An outside partner's member number can equal the sender's own id.
        $partner = $this->row([
            'receiver_id' => $this->me->id, 'description' => $words, 'amount' => 2, 'is_federated' => 1,
            'sender_tenant_id' => $this->testTenantId, 'receiver_tenant_id' => 1, 'federation_partner_idempotency_key' => 'k-' . uniqid(),
        ]);

        foreach ([$id, $partner] as $sent) {
            $this->assertSame(['debit', $words], [$this->listed($sent)['type'], $this->listed($sent)['subject']]);
        }
        $this->assertSame(5.0, $this->service()->getBalance((int) $this->me->id)['total_spent']);
    }

    // ── what it says ────────────────────────────────────────────────────────

    public function test_an_exchange_is_titled_with_its_listing_and_links_to_it(): void
    {
        $listing = (int) DB::table('listings')->insertGetId(['tenant_id' => $this->testTenantId, 'user_id' => $this->other->id, 'title' => 'Help in the garden', 'description' => 'x', 'type' => 'offer', 'created_at' => now()]);
        $id = $this->row(['receiver_id' => $this->other->id, 'transaction_type' => 'exchange', 'description' => 'Exchange #9 for listing: Help in the garden']);
        $reversal = $this->row(['sender_id' => $this->other->id, 'receiver_id' => $this->me->id, 'transaction_type' => 'exchange_reversal', 'description' => '[Exchange Reversal] #9: Wrong hours']);
        $exchange = (int) DB::table('exchange_requests')->insertGetId([
            'tenant_id' => $this->testTenantId, 'listing_id' => $listing, 'requester_id' => $this->me->id, 'provider_id' => $this->other->id,
            'proposed_hours' => 1, 'status' => 'completed', 'transaction_id' => $id, 'reversal_transaction_id' => $reversal, 'reversal_reason' => 'Wrong hours',
        ]);

        $row = $this->detail($id, 'de');
        $this->assertSame('Help in the garden', $row['subject']);
        $this->assertSame(['type' => 'exchange', 'id' => $exchange], $row['related']);
        $this->assertStringNotContainsString('for listing', $row['description']);
        $this->assertStringContainsString('Help in the garden', $row['description']);

        $back = $this->detail($reversal, 'de');
        $this->assertStringNotContainsString('[Exchange Reversal]', $back['description']);
        $this->assertStringContainsString('Wrong hours', $back['description']);
        $this->assertSame($exchange, $back['related']['id']);
    }

    public function test_an_exchange_the_viewer_cannot_open_is_not_linked(): void
    {
        $id = $this->row(['receiver_id' => $this->other->id, 'transaction_type' => 'exchange', 'description' => 'Exchange #9 for listing: Old listing']);

        $row = $this->detail($id);
        $this->assertSame('Old listing', $row['subject']);
        $this->assertNull($row['related']);
    }

    public function test_a_group_exchange_links_only_when_there_is_exactly_one_match(): void
    {
        $features = json_decode((string) DB::table('tenants')->where('id', $this->testTenantId)->value('features'), true) ?: [];
        DB::table('tenants')->where('id', $this->testTenantId)->update(['features' => json_encode(['group_exchanges' => true] + $features)]);
        TenantContext::reset();
        TenantContext::setById($this->testTenantId);
        $make = function (): int {
            $gid = (int) DB::table('group_exchanges')->insertGetId([
                'tenant_id' => $this->testTenantId, 'title' => 'Choir day', 'organizer_id' => $this->other->id,
                'status' => 'completed', 'completed_at' => '2026-05-01 10:00:00',
            ]);
            DB::table('group_exchange_participants')->insert(['group_exchange_id' => $gid, 'user_id' => $this->me->id, 'role' => 'receiver', 'hours' => 1]);

            return $gid;
        };
        $gid = $make();
        $id = $this->row(['receiver_id' => $this->other->id, 'transaction_type' => 'exchange', 'description' => 'Gruppenaustausch: Choir day', 'created_at' => '2026-05-01 10:00:01']);

        $row = $this->detail($id, 'es');
        $this->assertSame('Choir day', $row['subject']);
        $this->assertStringNotContainsString('Gruppenaustausch', $row['description']);
        $this->assertSame(['type' => 'group_exchange', 'id' => $gid], $row['related']);

        $make();
        $this->assertNull($this->detail($id)['related'], 'two possible exchanges: no guess');
    }

    public function test_a_donation_reads_in_each_persons_own_language_without_none(): void
    {
        $german = $this->member(['preferred_language' => 'de']);
        $svc = app(CreditDonationService::class);
        $this->assertTrue($svc->donateToMember((int) $this->me->id, (int) $german->id, 2, '')['success']);
        $this->assertTrue($svc->donateToMember((int) $this->me->id, (int) $german->id, 1, 'Good luck!')['success']);
        TenantContext::setById($this->testTenantId);
        [$plain, $worded] = DB::table('transactions')->where('sender_id', $this->me->id)->orderBy('id')->pluck('id')->all();

        $this->assertSame('Donation', $this->detail((int) $plain, 'en')['subject']);
        foreach (['en', 'de', 'fr'] as $locale) {
            $text = $this->detail((int) $plain, $locale)['description'];
            $this->assertStringNotContainsString('(', $text);
            $this->assertSame('Good luck!', $this->detail((int) $worded, $locale)['subject']);
            $this->assertStringContainsString('Good luck!', $this->detail((int) $worded, $locale)['description']);
        }
        $this->assertStringNotContainsString('Spende', $this->detail((int) $worded, 'en')['description']);
    }

    /** @return array<string, array{0: string, 1: string, 2: bool}> */
    public static function systemRows(): array
    {
        return [
            'starting balance' => ['starting_balance', 'Starting balance credit', true],
            'welcome credits' => ['starting_balance', '[Welcome Bonus] New member welcome credits (approved by admin #77)', true],
            'fund grant' => ['community_fund', 'Community fund grant', true],
            'admin grant, no reason' => ['admin_grant', 'Admin credit grant', true],
            'fund donation' => ['donation', 'Donation to community fund', false],
            'job' => ['job_completion', 'Time credits earned: Baker', true],
            'event reward' => ['event_attendance_reward', 'Attendance reward: Picnic', true],
            'marketplace' => ['marketplace_purchase', 'Marketplace purchase for order #12', false],
        ];
    }

    /** @dataProvider systemRows */
    public function test_text_the_platform_wrote_is_read_in_the_viewers_language(string $type, string $stored, bool $credit): void
    {
        $id = $this->row($credit
            ? ['sender_id' => null, 'receiver_id' => $this->me->id, 'transaction_type' => $type, 'description' => $stored]
            : ['receiver_id' => null, 'transaction_type' => $type, 'description' => $stored]);

        $english = $this->detail($id, 'en');
        $this->assertStringNotContainsString('#77', $english['description'] . $english['subject'], 'the approving admin is not the member\'s business');
        $this->assertStringNotContainsString('[', $english['description']);
        foreach (['de', 'es', 'fr', 'ga', 'it', 'pt'] as $locale) {
            $row = $this->detail($id, $locale);
            $this->assertNotSame($stored, $row['description'], $locale);
            $this->assertNotSame($english['description'], $row['description'], $locale);
            $this->assertNotEmpty($row['subject']);
        }
        $this->assertDatabaseHas('transactions', ['id' => $id, 'description' => $stored]);
    }

    public function test_a_members_own_words_are_never_changed(): void
    {
        foreach (['Starting balance credit', 'Donation: (none)', "  Merci à toi\nMary  ", '[Admin Adjustment] joke'] as $words) {
            $row = $this->detail($this->row(['receiver_id' => $this->other->id, 'description' => $words]), 'fr');
            $this->assertSame($words, $row['description']);
            $this->assertSame(trim($words), $row['subject']);
        }
        $empty = $this->detail($this->row(['receiver_id' => $this->other->id, 'description' => '']));
        $this->assertNull($empty['subject']);
        $this->assertNull($empty['related']);
        $this->assertNull($empty['balance_after']);
    }

    public function test_an_admins_own_reason_is_kept(): void
    {
        $id = $this->row(['sender_id' => $this->other->id, 'receiver_id' => $this->me->id, 'transaction_type' => 'admin_grant', 'description' => 'Thank you for the open day']);

        $this->assertSame('Thank you for the open day', $this->detail($id, 'fr')['subject']);
    }

    // ── who can be picked ───────────────────────────────────────────────────

    public function test_search_offers_only_people_who_can_receive_credits(): void
    {
        $word = 'Zq' . substr(uniqid(), -6);
        $keep = [];
        foreach (['active', 'pending', 'suspended', 'banned', 'inactive', 'rejected'] as $status) {
            $u = $this->member(['first_name' => $word, 'status' => $status]);
            if (in_array($status, ['active', 'pending'], true)) {
                $keep[] = (int) $u->id;
            }
        }
        $blocker = $this->member(['first_name' => $word]);
        DB::table('user_blocks')->insert(['tenant_id' => $this->testTenantId, 'user_id' => $blocker->id, 'blocked_user_id' => $this->me->id, 'created_at' => now()]);

        $this->assertEqualsCanonicalizing($keep, array_column($this->service()->searchUsers((int) $this->me->id, $word, 20), 'id'));
    }

    // ── helpers ─────────────────────────────────────────────────────────────

    private function service(): WalletService
    {
        return app(WalletService::class);
    }

    /** @param array<string, mixed> $with */
    private function member(array $with = []): User
    {
        return User::factory()->forTenant($this->testTenantId)->create(array_merge(['status' => 'active', 'is_approved' => 1, 'balance' => 0], $with));
    }

    private function otherTenant(string $name): int
    {
        return (int) DB::table('tenants')->insertGetId(['name' => $name, 'slug' => 'w-' . uniqid(), 'is_active' => 1, 'created_at' => now()]);
    }

    private function organisation(string $name): int
    {
        return (int) DB::table('vol_organizations')->insertGetId(['tenant_id' => $this->testTenantId, 'user_id' => $this->me->id, 'name' => $name, 'status' => 'approved', 'created_at' => now()]);
    }

    private function deposit(int $orgId, string $memberText, string $orgText, string $at): int
    {
        DB::table('vol_org_transactions')->insert([
            'tenant_id' => $this->testTenantId, 'vol_organization_id' => $orgId, 'user_id' => $this->me->id,
            'type' => 'deposit', 'amount' => 1, 'balance_after' => 1, 'description' => $orgText, 'created_at' => $at,
        ]);

        return $this->row(['receiver_id' => null, 'transaction_type' => 'volunteer', 'description' => $memberText, 'created_at' => $at]);
    }

    /** @param array<string, mixed> $with */
    private function row(array $with): int
    {
        return (int) DB::table('transactions')->insertGetId(array_merge([
            'tenant_id' => $this->testTenantId, 'sender_id' => $this->me->id, 'receiver_id' => null, 'amount' => 1,
            'description' => 'note', 'status' => 'completed', 'transaction_type' => 'transfer', 'created_at' => '2026-05-01 10:00:00',
        ], $with));
    }

    /** @return array<string, mixed> */
    private function detail(int $id, string $locale = 'en'): array
    {
        $row = LocaleContext::withLocale($locale, fn () => $this->service()->getTransaction($id, (int) $this->me->id));
        $this->assertNotNull($row);

        return $row;
    }

    /** @return array<string, mixed> */
    private function listed(int $id): array
    {
        foreach ($this->service()->getTransactions((int) $this->me->id, ['limit' => 50])['items'] as $row) {
            if ($row['id'] === $id) {
                return $row;
            }
        }
        $this->fail("row {$id} is not in the list");
    }
}
