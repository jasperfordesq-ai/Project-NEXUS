<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Unit\Services;

use App\Core\TenantContext;
use App\Exceptions\NewsletterSegmentRuleException;
use App\Models\Tenant;
use App\Models\User;
use App\Services\NewsletterService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/**
 * E-145 data-01: a newsletter audience rule must never be silently dropped.
 *
 * Root cause: NewsletterService::buildConditionClause() returned null for any
 * field (or operator) it did not implement, and the recipient query skipped a
 * null clause. A segment whose only rule was "Email open rate > 50" therefore
 * selected every opted-in member. These tests pin both halves of the fix:
 *
 *  - every rule the admin form offers produces a real condition that selects
 *    exactly the right members, and
 *  - a rule the server cannot apply is REFUSED (fail closed), for preview,
 *    count and send alike — never widened into "everyone".
 */
class NewsletterSegmentRuleFieldsTest extends TestCase
{
    use DatabaseTransactions;

    private int $tenantId;

    protected function setUp(): void
    {
        parent::setUp();

        $tenant = Tenant::factory()->create([
            'slug' => 'nl-rules-' . uniqid('', true),
            'domain' => null,
        ]);
        $this->tenantId = (int) $tenant->id;
        $this->withTenant($this->tenantId);
    }

    private function member(string $email, array $extra = []): User
    {
        return User::factory()->forTenant($this->tenantId)->create(array_merge([
            'email' => $email,
            'status' => 'active',
            'is_approved' => 1,
            'newsletter_opt_in' => 1,
        ], $extra));
    }

    /**
     * @param array<int, array{field: string, operator: string, value: mixed}> $rules
     * @return list<string> matching emails, sorted
     */
    private function matchingEmails(array $rules, string $matchType = 'all'): array
    {
        $segmentId = (int) DB::table('newsletter_segments')->insertGetId([
            'tenant_id' => $this->tenantId,
            'name' => 'Rule test ' . uniqid('', true),
            'rules' => json_encode($rules),
            'match_type' => $matchType,
            'is_active' => 1,
        ]);

        $recipients = TenantContext::runForTenant(
            $this->tenantId,
            fn () => NewsletterService::getSegmentRecipients($segmentId)
        );
        $emails = array_map(fn ($r) => (string) $r['email'], $recipients);
        sort($emails);

        $count = TenantContext::runForTenant(
            $this->tenantId,
            fn () => NewsletterService::countRecipientsByRules($matchType, $rules)
        );
        $this->assertSame(count($emails), $count, 'The preview count must agree with the send list.');

        return $emails;
    }

    private function transaction(int $senderId, int $receiverId, string $status = 'completed', string $type = 'transfer'): void
    {
        DB::table('transactions')->insert([
            'tenant_id' => $this->tenantId,
            'sender_id' => $senderId,
            'receiver_id' => $receiverId,
            'amount' => 1,
            'description' => 'Segment rule test',
            'status' => $status,
            'transaction_type' => $type,
            'created_at' => now(),
        ]);
    }

    private function newsletter(int $createdBy, string $subject): int
    {
        return (int) DB::table('newsletters')->insertGetId([
            'tenant_id' => $this->tenantId,
            'name' => $subject,
            'subject' => $subject,
            'content' => '<p>Hello</p>',
            'status' => 'sent',
            'target_audience' => 'all_members',
            'created_by' => $createdBy,
            'created_at' => now(),
        ]);
    }

    private function sent(int $newsletterId, User $user, string $status = 'sent'): void
    {
        DB::table('newsletter_queue')->insert([
            'tenant_id' => $this->tenantId,
            'newsletter_id' => $newsletterId,
            'user_id' => $user->id,
            'email' => $user->email,
            'status' => $status,
            'created_at' => now(),
        ]);
    }

    private function opened(int $newsletterId, User $user): void
    {
        DB::table('newsletter_opens')->insert([
            'tenant_id' => $this->tenantId,
            'newsletter_id' => $newsletterId,
            'email' => $user->email,
        ]);
    }

    private function clicked(int $newsletterId, User $user): void
    {
        DB::table('newsletter_clicks')->insert([
            'tenant_id' => $this->tenantId,
            'newsletter_id' => $newsletterId,
            'email' => $user->email,
            'url' => 'https://example.test/',
            'link_id' => 'l1',
        ]);
    }

    // ================================================================
    // Fields the form offers select the right members
    // ================================================================

    public function test_transaction_count_counts_completed_exchanges_in_the_members_community(): void
    {
        $busy = $this->member('busy@rules.test');
        $once = $this->member('once@rules.test');
        $none = $this->member('none@rules.test');

        $this->transaction($busy->id, $once->id);                                  // counts for both
        $this->transaction($once->id, $busy->id);                                  // counts for both
        $this->transaction($busy->id, $none->id, 'cancelled');                     // never happened
        $this->transaction($none->id, $busy->id, 'pending');                       // not completed
        $this->transaction($busy->id, $none->id, 'completed', 'opening_balance');  // not an exchange

        // busy = 2 completed exchanges, once = 2, none = 0.
        $this->assertSame(['busy@rules.test', 'once@rules.test'], $this->matchingEmails([
            ['field' => 'transaction_count', 'operator' => 'greater_than', 'value' => '1'],
        ]));
        $this->assertSame(['none@rules.test'], $this->matchingEmails([
            ['field' => 'transaction_count', 'operator' => 'less_than', 'value' => '1'],
        ]));
        $this->assertSame([], $this->matchingEmails([
            ['field' => 'transaction_count', 'operator' => 'equals', 'value' => '1'],
        ]));
    }

    public function test_transaction_count_ignores_other_communities(): void
    {
        $member = $this->member('local@rules.test');
        $otherTenant = Tenant::factory()->create(['slug' => 'nl-rules-other-' . uniqid('', true), 'domain' => null]);

        DB::table('transactions')->insert([
            'tenant_id' => (int) $otherTenant->id,
            'sender_id' => $member->id,
            'receiver_id' => $member->id,
            'amount' => 1,
            'description' => 'Elsewhere',
            'status' => 'completed',
            'transaction_type' => 'transfer',
            'created_at' => now(),
        ]);

        $this->assertSame([], $this->matchingEmails([
            ['field' => 'transaction_count', 'operator' => 'greater_than', 'value' => '0'],
        ]));
    }

    public function test_email_open_and_click_rates_are_a_percentage_of_newsletters_sent_to_the_member(): void
    {
        $admin = User::factory()->forTenant($this->tenantId)->admin()->create();
        $keen = $this->member('keen@rules.test');      // 2 sent, 2 opened, 1 clicked: 100% / 50%
        $half = $this->member('half@rules.test');      // 2 sent, 1 opened, 0 clicked: 50% / 0%
        $quiet = $this->member('quiet@rules.test');    // 1 sent, 0 opened: 0% / 0%
        $this->member('new@rules.test');               // nothing sent: no rate at all

        $n1 = $this->newsletter($admin->id, 'First');
        $n2 = $this->newsletter($admin->id, 'Second');
        $n3 = $this->newsletter($admin->id, 'Failed one');

        foreach ([$n1, $n2] as $n) {
            $this->sent($n, $keen);
            $this->opened($n, $keen);
            $this->sent($n, $half);
        }
        $this->clicked($n1, $keen);
        $this->opened($n1, $half);
        $this->sent($n1, $quiet);
        // A delivery that failed is not a newsletter the member received.
        $this->sent($n3, $quiet, 'failed');

        $this->assertSame(['keen@rules.test'], $this->matchingEmails([
            ['field' => 'email_open_rate', 'operator' => 'greater_than', 'value' => '60'],
        ]));
        $this->assertSame(['half@rules.test', 'quiet@rules.test'], $this->matchingEmails([
            ['field' => 'email_open_rate', 'operator' => 'less_than', 'value' => '60'],
        ]));
        $this->assertSame(['keen@rules.test'], $this->matchingEmails([
            ['field' => 'email_click_rate', 'operator' => 'greater_than', 'value' => '40'],
        ]));
        $this->assertSame(['half@rules.test', 'quiet@rules.test'], $this->matchingEmails([
            ['field' => 'email_click_rate', 'operator' => 'less_than', 'value' => '40'],
        ]));
    }

    public function test_login_recency_operators_offered_by_the_form_are_applied(): void
    {
        $this->member('recent@rules.test', ['last_login_at' => now()->subDays(5)]);
        $this->member('lapsed@rules.test', ['last_login_at' => now()->subDays(90)]);
        $this->member('never@rules.test', ['last_login_at' => null]);

        $this->assertSame(['recent@rules.test'], $this->matchingEmails([
            ['field' => 'login_recency', 'operator' => 'less_than', 'value' => '30'],
        ]));
        $this->assertSame(['lapsed@rules.test'], $this->matchingEmails([
            ['field' => 'login_recency', 'operator' => 'greater_than', 'value' => '30'],
        ]));
    }

    public function test_group_membership_not_in_excludes_the_groups_members(): void
    {
        $inGroup = $this->member('in-group@rules.test');
        $this->member('outside@rules.test');

        $groupId = (int) DB::table('groups')->insertGetId([
            'tenant_id' => $this->tenantId,
            'owner_id' => $inGroup->id,
            'name' => 'Rule test group',
            'slug' => 'rule-test-' . uniqid('', true),
            'visibility' => 'public',
            'created_at' => now(),
        ]);
        DB::table('group_members')->insert([
            'tenant_id' => $this->tenantId,
            'group_id' => $groupId,
            'user_id' => $inGroup->id,
            'status' => 'active',
            'created_at' => now(),
        ]);

        $this->assertSame(['in-group@rules.test'], $this->matchingEmails([
            ['field' => 'group_membership', 'operator' => 'in', 'value' => (string) $groupId],
        ]));
        $this->assertSame(['outside@rules.test'], $this->matchingEmails([
            ['field' => 'group_membership', 'operator' => 'not_in', 'value' => (string) $groupId],
        ]));
    }

    // ================================================================
    // Rules the server cannot apply are refused, never dropped
    // ================================================================

    /**
     * @return array<string, array{0: array<string, mixed>}>
     */
    public static function unsupportedRuleProvider(): array
    {
        return [
            'field nobody implements' => [['field' => 'community_rank', 'operator' => 'greater_than', 'value' => '1']],
            // E-145 data-03: read a user_metrics table that does not exist, so it
            // threw a QueryException (500) instead of a clear refusal.
            'activity score (no single source in the data)' => [['field' => 'activity_score', 'operator' => 'greater_than', 'value' => '1']],
            'invented field' => [['field' => 'shoe_size', 'operator' => 'equals', 'value' => '9']],
            'empty field' => [['field' => '', 'operator' => 'equals', 'value' => '1']],
            'known field, unknown operator' => [['field' => 'listing_count', 'operator' => 'around', 'value' => '3']],
            'location rule with no value' => [['field' => 'county', 'operator' => 'contains', 'value' => '']],
        ];
    }

    /**
     * @dataProvider unsupportedRuleProvider
     * @param array<string, mixed> $rule
     */
    public function test_a_rule_the_server_cannot_apply_is_refused_not_dropped(array $rule): void
    {
        $this->member('everyone@rules.test');

        $this->expectException(NewsletterSegmentRuleException::class);

        TenantContext::runForTenant(
            $this->tenantId,
            fn () => NewsletterService::countRecipientsByRules('all', [$rule])
        );
    }

    public function test_an_unsupported_rule_is_refused_even_alongside_valid_rules_in_an_any_match(): void
    {
        $this->member('everyone@rules.test');

        $this->expectException(NewsletterSegmentRuleException::class);

        TenantContext::runForTenant($this->tenantId, fn () => NewsletterService::countRecipientsByRules('any', [
            ['field' => 'listing_count', 'operator' => 'greater_than', 'value' => '99999'],
            ['field' => 'community_rank', 'operator' => 'greater_than', 'value' => '1'],
        ]));
    }

    public function test_a_saved_segment_with_an_unsupported_rule_is_never_sent_to_everyone(): void
    {
        $admin = User::factory()->forTenant($this->tenantId)->admin()->create();
        $this->member('everyone@rules.test');
        $this->member('everyone-else@rules.test');

        $segmentId = (int) DB::table('newsletter_segments')->insertGetId([
            'tenant_id' => $this->tenantId,
            'name' => 'Legacy community rank segment',
            'rules' => json_encode([['field' => 'community_rank', 'operator' => 'less_than', 'value' => '10']]),
            'match_type' => 'all',
            'is_active' => 1,
        ]);
        $newsletterId = (int) DB::table('newsletters')->insertGetId([
            'tenant_id' => $this->tenantId,
            'name' => 'Top ten only',
            'subject' => 'Top ten only',
            'content' => '<p>Hello</p>',
            'status' => 'draft',
            'target_audience' => 'segment',
            'segment_id' => $segmentId,
            'created_by' => $admin->id,
            'created_at' => now(),
        ]);

        try {
            TenantContext::runForTenant(
                $this->tenantId,
                fn () => NewsletterService::sendNow($newsletterId, 'segment', $segmentId)
            );
            $this->fail('A segment with a rule the server cannot apply must not be sent.');
        } catch (NewsletterSegmentRuleException $e) {
            $this->assertSame('community_rank', $e->field);
        }

        $this->assertSame(0, DB::table('newsletter_queue')->where('newsletter_id', $newsletterId)->count());
        $this->assertSame('draft', DB::table('newsletters')->where('id', $newsletterId)->value('status'));
    }
}
