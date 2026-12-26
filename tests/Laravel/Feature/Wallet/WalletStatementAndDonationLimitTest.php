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
use App\Services\TenantSettingsService;
use App\Services\TransactionExportService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/** The downloaded statement, and the community's limit on giving credits to a member. */
final class WalletStatementAndDonationLimitTest extends TestCase
{
    use DatabaseTransactions;

    private User $me;
    private User $other;

    protected function setUp(): void
    {
        parent::setUp();
        $this->me = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => 1, 'balance' => 900]);
        $this->other = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => 1, 'balance' => 0, 'first_name' => 'Tom', 'last_name' => 'Secretsurname']);
        TenantContext::setById($this->testTenantId);
    }

    public function test_amounts_are_plain_numbers_a_spreadsheet_can_add_up(): void
    {
        $this->row(['amount' => 1234.5]);

        $rows = $this->statement();
        $this->assertSame('1234.50', $rows[1][4]);
        $this->assertSame('', $rows[1][5]);
        $this->assertSame('Tom', $rows[1][3]);
    }

    public function test_headings_kinds_and_states_are_in_the_viewers_language(): void
    {
        $this->row(['sender_id' => 0, 'receiver_id' => $this->me->id, 'transaction_type' => 'starting_balance', 'description' => 'Starting balance credit']);

        $english = $this->statement();
        $this->assertSame(['Date', 'Type', 'Description', 'Other Party', 'Debit', 'Credit', 'Status'], $english[0]);
        $this->assertSame('Starting balance', $english[1][1]);
        $this->assertSame('Completed', $english[1][6]);

        $french = $this->statement([], 'fr');
        $this->assertCount(7, $french[0]);
        foreach ([0, 3, 4, 5, 6] as $column) {
            $this->assertNotSame($english[0][$column], $french[0][$column]);
        }
        foreach ([1, 2, 6] as $column) {
            $this->assertNotSame($english[1][$column], $french[1][$column]);
        }
    }

    /** An administrator's change is stored as one type, whichever way the credits went. */
    public function test_credits_an_administrator_took_off_are_not_called_a_grant(): void
    {
        $this->row(['receiver_id' => null, 'transaction_type' => 'admin_grant', 'description' => '[Admin Adjustment] Entered twice', 'amount' => 4]);

        $row = $this->statement()[1];
        $this->assertSame(['Change made by an administrator', '4.00', ''], [$row[1], $row[4], $row[5]]);
    }

    /** The hours were given back, so the line must not take them off the total. */
    public function test_credits_a_partner_refused_net_to_nothing(): void
    {
        $this->row(['status' => 'cancelled', 'description' => 'refused by partner', 'amount' => 4]);

        $this->assertSame(['4.00', '4.00'], array_slice($this->statement()[1], 4, 2));
    }

    public function test_it_holds_every_source_and_honours_type_and_dates(): void
    {
        $tenantId = (int) DB::table('tenants')->insertGetId(['name' => 'Cork Timebank', 'slug' => 'w-' . uniqid(), 'is_active' => 1, 'created_at' => now()]);
        $aoife = User::factory()->forTenant($tenantId)->create(['first_name' => 'Aoife', 'last_name' => 'Hiddenname']);
        $this->row(['description' => 'mine', 'created_at' => '2026-05-01 10:00:00']);
        $this->row([
            'tenant_id' => $tenantId, 'sender_id' => $aoife->id, 'receiver_id' => $this->me->id, 'is_federated' => 1,
            'sender_tenant_id' => $tenantId, 'receiver_tenant_id' => $this->testTenantId, 'description' => 'abroad', 'created_at' => '2026-05-02 23:59:59',
        ]);
        DB::table('federation_transactions')->insert([
            'sender_tenant_id' => 0, 'sender_user_id' => 0, 'receiver_tenant_id' => $this->testTenantId, 'receiver_user_id' => $this->me->id,
            'amount' => 2, 'description' => 'partner', 'status' => 'completed', 'external_receiver_name' => 'Pat', 'created_at' => '2026-05-03 00:00:00',
        ]);

        $this->assertSame(['partner', 'abroad', 'mine'], array_column(array_slice($this->statement(), 1), 2));
        $this->assertSame('Aoife (Cork Timebank)', $this->statement()[2][3]);
        $this->assertSame(['mine'], array_column(array_slice($this->statement(['type' => 'sent']), 1), 2));
        $this->assertSame(['partner', 'abroad'], array_column(array_slice($this->statement(['type' => 'received']), 1), 2));
        $this->assertSame(['abroad', 'mine'], array_column(array_slice($this->statement(['startDate' => '2026-05-01', 'endDate' => '2026-05-02']), 1), 2));
        $this->assertCount(4, $this->statement(['type' => 'all']));
    }

    public function test_more_rows_than_one_read_are_all_written_once(): void
    {
        $rows = [];
        for ($i = 0; $i < 1100; $i++) {
            $rows[] = ['tenant_id' => $this->testTenantId, 'sender_id' => $this->me->id, 'receiver_id' => $this->other->id, 'amount' => 1, 'description' => "n{$i}", 'status' => 'completed', 'transaction_type' => 'transfer', 'created_at' => '2026-05-01 10:00:00'];
        }
        DB::table('transactions')->insert($rows);

        $seen = array_column(array_slice($this->statement(), 1), 2);
        $this->assertCount(1100, $seen);
        $this->assertCount(1100, array_unique($seen));
    }

    public function test_the_download_refuses_a_date_that_is_not_one(): void
    {
        Sanctum::actingAs($this->me, ['*']);

        $this->apiGet('/v2/wallet/statement?start_date=' . rawurlencode('"; x'))->assertStatus(400);
        $this->apiGet('/v2/wallet/statement?end_date=2026-02-31')->assertStatus(400);
    }

    // ── giving credits to a member ──────────────────────────────────────────

    public function test_giving_to_a_member_obeys_the_communitys_limit(): void
    {
        $this->limit(5);
        Sanctum::actingAs($this->me, ['*']);

        $refused = $this->apiPost('/v2/wallet/donate', ['recipient_type' => 'user', 'recipient_id' => $this->other->id, 'amount' => 6]);
        $refused->assertStatus(400);
        $this->assertSame('VALIDATION_ERROR', $refused->json('errors.0.code'));
        $this->assertStringContainsString('5', (string) $refused->json('errors.0.message'));
        $this->assertSame(0.0, (float) DB::table('users')->where('id', $this->other->id)->value('balance'));

        $this->apiPost('/v2/wallet/donate', ['recipient_type' => 'user', 'recipient_id' => $this->other->id, 'amount' => 5])->assertStatus(201);
        $this->apiPost('/v2/wallet/donate', ['recipient_type' => 'community_fund', 'amount' => 6])->assertStatus(201);
    }

    public function test_repeating_a_finished_donation_still_succeeds_after_the_limit_is_lowered(): void
    {
        Sanctum::actingAs($this->me, ['*']);
        $body = ['recipient_type' => 'user', 'recipient_id' => $this->other->id, 'amount' => 6, 'idempotency_key' => 'k-' . uniqid()];
        $this->apiPost('/v2/wallet/donate', $body)->assertStatus(201);
        $fingerprint = (string) DB::table('credit_donations')->where('donor_id', $this->me->id)->value('idempotency_fingerprint');

        $this->limit(5);
        $this->apiPost('/v2/wallet/donate', $body)->assertStatus(201);

        TenantContext::setById($this->testTenantId);
        DB::table('users')->where('id', $this->other->id)->update(['status' => 'suspended']);
        $again = app(\App\Services\CreditDonationService::class)->donateToMember((int) $this->me->id, (int) $this->other->id, 6, '', $fingerprint);
        $this->assertTrue($again['success']);
        $this->assertSame(6.0, (float) DB::table('users')->where('id', $this->other->id)->value('balance'), 'moved once');
    }

    // ── helpers ─────────────────────────────────────────────────────────────

    private function limit(float $hours): void
    {
        app(TenantSettingsService::class)->set($this->testTenantId, 'wallet.max_transfer', (string) $hours);
    }

    /** @param array<string, mixed> $with */
    private function row(array $with): void
    {
        DB::table('transactions')->insert(array_merge([
            'tenant_id' => $this->testTenantId, 'sender_id' => $this->me->id, 'receiver_id' => $this->other->id, 'amount' => 1,
            'description' => 'note', 'status' => 'completed', 'transaction_type' => 'transfer', 'created_at' => '2026-05-01 10:00:00',
        ], $with));
    }

    /**
     * @param array<string, string> $filters
     * @return list<list<string>>
     */
    private function statement(array $filters = [], string $locale = 'en'): array
    {
        TenantContext::setById($this->testTenantId);
        $result = LocaleContext::withLocale($locale, fn () => app(TransactionExportService::class)->exportPersonalStatementCSV((int) $this->me->id, $filters));
        $this->assertTrue($result['success']);
        $this->assertStringStartsWith("\xEF\xBB\xBF", $result['csv']);

        return array_map(
            static fn (string $line): array => array_map('strval', str_getcsv($line, ',', '"', '')),
            array_values(array_filter(explode("\r\n", substr($result['csv'], 3))))
        );
    }
}
