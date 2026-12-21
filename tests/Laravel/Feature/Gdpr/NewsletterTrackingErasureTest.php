<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Gdpr;

use App\Models\User;
use App\Services\Enterprise\GdprService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/**
 * F-660 (E-145 privacy-05) — newsletter open and click records kept the erased
 * member's email address, internet address and device.
 *
 * NewsletterAnalytics writes email, ip_address and user_agent into
 * newsletter_opens / newsletter_clicks. Erasure step 3d-ter (F-274) handled
 * newsletter_subscribers and newsletter_queue only.
 *
 * The rows are KEPT, anonymised the same way as the member's sent queue rows
 * (email → deleted_{id}@anonymized.local), so open and click totals and the
 * per-member unique counts stay right. ip_address and user_agent are blanked.
 * Another member's rows are untouched. Every value is synthetic.
 */
final class NewsletterTrackingErasureTest extends TestCase
{
    use DatabaseTransactions;

    private ?string $originalStoragePath = null;

    protected function setUp(): void
    {
        parent::setUp();
        $this->originalStoragePath = getenv('STORAGE_PATH') ?: null;
        putenv('STORAGE_PATH=' . rtrim(sys_get_temp_dir(), '/\\') . '/f660-erasure-' . getmypid());
    }

    protected function tearDown(): void
    {
        if ($this->originalStoragePath === null) {
            putenv('STORAGE_PATH');
        } else {
            putenv('STORAGE_PATH=' . $this->originalStoragePath);
        }
        parent::tearDown();
    }

    public function test_erasure_anonymises_open_and_click_records_and_keeps_the_totals(): void
    {
        $email = 'f660-erased-' . bin2hex(random_bytes(6)) . '@example.test';
        $otherEmail = 'f660-other-' . bin2hex(random_bytes(6)) . '@example.test';
        $member = $this->member($email);
        $other = $this->member($otherEmail);
        $newsletterId = $this->newsletter((int) $other->id);

        $queueId = $this->sentQueueRow($newsletterId, (int) $member->id, $email);

        // Linked to the member's queue row, and one matched only by address
        // (a forwarded copy or an older pixel without a queue id).
        $this->open($newsletterId, $queueId, $email, '203.0.113.10');
        $this->open($newsletterId, null, $email, '203.0.113.11');
        $this->click($newsletterId, $queueId, $email, '203.0.113.12');
        $otherOpen = $this->open($newsletterId, null, $otherEmail, '198.51.100.7');
        $otherClick = $this->click($newsletterId, null, $otherEmail, '198.51.100.8');

        $totalsBefore = $this->totals($newsletterId);

        (new GdprService($this->testTenantId))->executeAccountDeletion((int) $member->id);

        $this->assertSame('Deleted User', DB::table('users')->where('id', $member->id)->value('name'), 'precondition: erasure ran');

        foreach (['newsletter_opens', 'newsletter_clicks'] as $table) {
            $this->assertSame(
                0,
                DB::table($table)->where('tenant_id', $this->testTenantId)->where('email', $email)->count(),
                "the erased member's real address must not survive in {$table}"
            );
            $this->assertSame(
                0,
                DB::table($table)->where('tenant_id', $this->testTenantId)->where('newsletter_id', $newsletterId)
                    ->where(fn ($q) => $q->where('ip_address', 'like', '203.0.113.%')->orWhere('user_agent', 'F660 erased device'))
                    ->count(),
                "the erased member's internet address and device must not survive in {$table}"
            );
        }

        $anonymised = "deleted_{$member->id}@anonymized.local";
        $this->assertSame(2, DB::table('newsletter_opens')->where('newsletter_id', $newsletterId)->where('email', $anonymised)->count());
        $this->assertSame(1, DB::table('newsletter_clicks')->where('newsletter_id', $newsletterId)->where('email', $anonymised)->count());

        $this->assertSame($totalsBefore, $this->totals($newsletterId), 'open and click totals, and unique counts, must not change');

        $this->assertSame($otherEmail, DB::table('newsletter_opens')->where('id', $otherOpen)->value('email'));
        $this->assertSame('198.51.100.7', DB::table('newsletter_opens')->where('id', $otherOpen)->value('ip_address'));
        $this->assertSame('198.51.100.8', DB::table('newsletter_clicks')->where('id', $otherClick)->value('ip_address'));
    }

    /**
     * @return array<string, int>
     */
    private function totals(int $newsletterId): array
    {
        $out = [];
        foreach (['newsletter_opens', 'newsletter_clicks'] as $table) {
            $row = DB::selectOne(
                "SELECT COUNT(*) AS total, COUNT(DISTINCT email) AS uniq FROM {$table} WHERE newsletter_id = ? AND tenant_id = ?",
                [$newsletterId, $this->testTenantId]
            );
            $out[$table . '.total'] = (int) $row->total;
            $out[$table . '.unique'] = (int) $row->uniq;
        }

        return $out;
    }

    private function member(string $email): User
    {
        return User::factory()->forTenant($this->testTenantId)->create([
            'email' => $email,
            'status' => 'active',
            'is_approved' => true,
        ]);
    }

    private function newsletter(int $createdBy): int
    {
        return (int) DB::table('newsletters')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'subject' => 'F-660 fixture newsletter',
            'content' => '<p>fixture</p>',
            'created_by' => $createdBy,
        ]);
    }

    private function sentQueueRow(int $newsletterId, int $userId, string $email): int
    {
        return (int) DB::table('newsletter_queue')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'newsletter_id' => $newsletterId,
            'user_id' => $userId,
            'email' => $email,
            'name' => 'Fixture Name',
            'first_name' => 'Fixture',
            'last_name' => 'Name',
            'status' => 'sent',
            'sent_at' => now(),
        ]);
    }

    private function open(int $newsletterId, ?int $queueId, string $email, string $ip): int
    {
        return (int) DB::table('newsletter_opens')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'newsletter_id' => $newsletterId,
            'queue_id' => $queueId,
            'email' => $email,
            'user_agent' => str_starts_with($ip, '203.') ? 'F660 erased device' : 'F660 other device',
            'ip_address' => $ip,
        ]);
    }

    private function click(int $newsletterId, ?int $queueId, string $email, string $ip): int
    {
        return (int) DB::table('newsletter_clicks')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'newsletter_id' => $newsletterId,
            'queue_id' => $queueId,
            'email' => $email,
            'url' => 'https://example.test/f660',
            'link_id' => 'f660-link',
            'user_agent' => str_starts_with($ip, '203.') ? 'F660 erased device' : 'F660 other device',
            'ip_address' => $ip,
        ]);
    }
}
