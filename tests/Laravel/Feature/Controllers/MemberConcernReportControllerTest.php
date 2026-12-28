<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Controllers;

use App\Core\TenantContext;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * A member can tell their community's coordinators about another member, or
 * about a message they received (safeguarding gap found 26 Oct 2026: members
 * could report listings and posts but not a person or a message).
 *
 * Covers:
 *  - POST /v2/users/{id}/report
 *  - POST /v2/messages/{id}/report
 *  - POST /v2/ideation-ideas/{id}/report
 *  - POST /v2/ideation-comments/{id}/report
 */
class MemberConcernReportControllerTest extends TestCase
{
    use DatabaseTransactions;

    public function test_reporting_a_member_requires_auth(): void
    {
        $response = $this->apiPost('/v2/users/1/report', ['category' => 'harassment']);

        $this->assertContains($response->getStatusCode(), [401, 403]);
    }

    public function test_member_can_report_another_member(): void
    {
        [$reporter, $target] = $this->members(2);
        Sanctum::actingAs($reporter);

        $response = $this->apiPost("/v2/users/{$target->id}/report", [
            'category' => 'safeguarding_concern',
            'details' => 'I am worried they are asking older members for money.',
        ]);

        $response->assertStatus(201);
        $this->assertDatabaseHas('reports', [
            'tenant_id' => $this->testTenantId,
            'reporter_id' => $reporter->id,
            'target_type' => 'user',
            'target_id' => $target->id,
            'category' => 'safeguarding_concern',
            'reason' => 'I am worried they are asking older members for money.',
            'status' => 'open',
        ]);
    }

    public function test_reason_falls_back_to_the_category_when_no_details_are_given(): void
    {
        [$reporter, $target] = $this->members(2);
        Sanctum::actingAs($reporter);

        $this->apiPost("/v2/users/{$target->id}/report", ['category' => 'harassment'])->assertStatus(201);

        $this->assertDatabaseHas('reports', [
            'reporter_id' => $reporter->id,
            'target_id' => $target->id,
            'category' => 'harassment',
            'reason' => 'harassment',
        ]);
    }

    public function test_member_cannot_report_themselves(): void
    {
        [$reporter] = $this->members(1);
        Sanctum::actingAs($reporter);

        $this->apiPost("/v2/users/{$reporter->id}/report", ['category' => 'harassment'])->assertStatus(422);
    }

    public function test_category_must_be_one_of_the_offered_reasons(): void
    {
        [$reporter, $target] = $this->members(2);
        Sanctum::actingAs($reporter);

        $this->apiPost("/v2/users/{$target->id}/report", ['category' => 'made_up'])->assertStatus(422);
        $this->apiPost("/v2/users/{$target->id}/report", [])->assertStatus(422);
    }

    public function test_other_needs_a_description(): void
    {
        [$reporter, $target] = $this->members(2);
        Sanctum::actingAs($reporter);

        $this->apiPost("/v2/users/{$target->id}/report", ['category' => 'other'])->assertStatus(422);
        $this->apiPost("/v2/users/{$target->id}/report", ['category' => 'other', 'details' => 'Something else'])->assertStatus(201);
    }

    public function test_details_are_limited_to_two_thousand_characters(): void
    {
        [$reporter, $target] = $this->members(2);
        Sanctum::actingAs($reporter);

        $this->apiPost("/v2/users/{$target->id}/report", [
            'category' => 'harassment',
            'details' => str_repeat('a', 2001),
        ])->assertStatus(422);
    }

    public function test_a_second_open_report_on_the_same_member_is_refused_but_allowed_once_closed(): void
    {
        [$reporter, $target] = $this->members(2);
        Sanctum::actingAs($reporter);

        $this->apiPost("/v2/users/{$target->id}/report", ['category' => 'harassment'])->assertStatus(201);
        $this->apiPost("/v2/users/{$target->id}/report", ['category' => 'harassment'])->assertStatus(409);

        DB::table('reports')->where('reporter_id', $reporter->id)->update(['status' => 'dismissed']);

        $this->apiPost("/v2/users/{$target->id}/report", ['category' => 'safeguarding_concern'])->assertStatus(201);
    }

    public function test_member_of_another_community_cannot_be_reported(): void
    {
        [$reporter] = $this->members(1);
        $outsider = User::factory()->forTenant(1)->create();
        TenantContext::setById($this->testTenantId);
        Sanctum::actingAs($reporter);

        $this->apiPost("/v2/users/{$outsider->id}/report", ['category' => 'harassment'])->assertStatus(404);
    }

    public function test_a_blocked_member_can_still_be_reported(): void
    {
        [$reporter, $target] = $this->members(2);
        DB::table('user_blocks')->insert([
            'tenant_id' => $this->testTenantId,
            'user_id' => $reporter->id,
            'blocked_user_id' => $target->id,
            'created_at' => now(),
        ]);
        Sanctum::actingAs($reporter);

        $this->apiPost("/v2/users/{$target->id}/report", ['category' => 'harassment'])->assertStatus(201);
    }

    public function test_staff_are_told_but_a_reported_staff_member_is_not(): void
    {
        [$reporter] = $this->members(1);
        $reportedBroker = User::factory()->forTenant($this->testTenantId)->create(['role' => 'broker']);
        $otherBroker = User::factory()->forTenant($this->testTenantId)->create(['role' => 'broker']);
        TenantContext::setById($this->testTenantId);
        Sanctum::actingAs($reporter);

        $this->apiPost("/v2/users/{$reportedBroker->id}/report", ['category' => 'safeguarding_concern'])->assertStatus(201);

        $this->assertSame(1, DB::table('notifications')
            ->where('user_id', $otherBroker->id)
            ->where('type', 'member_concern_reported')
            ->count());
        $this->assertSame(0, DB::table('notifications')
            ->where('user_id', $reportedBroker->id)
            ->where('type', 'member_concern_reported')
            ->count(), 'the reported member must never be told');
    }

    public function test_receiver_can_report_a_message_and_its_words_are_kept(): void
    {
        [$sender, $receiver] = $this->members(2);
        $messageId = $this->message($sender->id, $receiver->id, 'Send me your bank details or else.');
        Sanctum::actingAs($receiver);

        $this->apiPost("/v2/messages/{$messageId}/report", ['category' => 'scam_or_fraud'])->assertStatus(201);

        $this->assertDatabaseHas('reports', [
            'reporter_id' => $receiver->id,
            'target_type' => 'message',
            'target_id' => $messageId,
            'category' => 'scam_or_fraud',
            'target_snapshot' => 'Send me your bank details or else.',
        ]);
    }

    public function test_only_the_receiver_can_report_a_message(): void
    {
        [$sender, $receiver, $stranger] = $this->members(3);
        $messageId = $this->message($sender->id, $receiver->id, 'Hello');

        Sanctum::actingAs($sender);
        $this->apiPost("/v2/messages/{$messageId}/report", ['category' => 'harassment'])->assertStatus(404);

        Sanctum::actingAs($stranger);
        $this->apiPost("/v2/messages/{$messageId}/report", ['category' => 'harassment'])->assertStatus(404);
    }

    public function test_a_message_from_a_partner_community_cannot_be_reported_here(): void
    {
        [$sender, $receiver] = $this->members(2);
        $messageId = $this->message($sender->id, $receiver->id, 'Hello', federated: true);
        Sanctum::actingAs($receiver);

        $this->apiPost("/v2/messages/{$messageId}/report", ['category' => 'harassment'])->assertStatus(404);
    }

    public function test_staff_see_the_words_as_reported_even_after_the_sender_edits_them(): void
    {
        [$sender, $receiver] = $this->members(2);
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        TenantContext::setById($this->testTenantId);
        $messageId = $this->message($sender->id, $receiver->id, 'Original threatening words');
        Sanctum::actingAs($receiver);
        $this->apiPost("/v2/messages/{$messageId}/report", ['category' => 'harassment'])->assertStatus(201);
        $reportId = (int) DB::table('reports')->where('target_type', 'message')->where('target_id', $messageId)->value('id');

        DB::table('messages')->where('id', $messageId)->update(['body' => 'Nothing to see', 'is_edited' => 1]);

        Sanctum::actingAs($admin);
        $response = $this->apiGet("/v2/admin/reports/{$reportId}");

        $response->assertStatus(200);
        $response->assertJsonPath('data.content_type', 'message');
        $response->assertJsonPath('data.category', 'harassment');
        $response->assertJsonPath('data.target_preview', 'Original threatening words');
        $response->assertJsonPath('data.target_author_id', $sender->id);
    }

    public function test_a_broker_who_sent_the_reported_message_does_not_see_the_report(): void
    {
        $senderBroker = User::factory()->forTenant($this->testTenantId)->create(['role' => 'broker']);
        [$receiver] = $this->members(1);
        $messageId = $this->message($senderBroker->id, $receiver->id, 'Rude words');
        Sanctum::actingAs($receiver);
        $this->apiPost("/v2/messages/{$messageId}/report", ['category' => 'harassment'])->assertStatus(201);

        Sanctum::actingAs($senderBroker);
        $response = $this->apiGet('/v2/admin/reports');

        $response->assertStatus(200);
        $this->assertSame([], array_values(array_filter(
            $response->json('data') ?? [],
            static fn (array $row): bool => ($row['content_type'] ?? null) === 'message' && (int) ($row['target_id'] ?? 0) === $messageId,
        )));
    }

    // ------------------------------------------------------------------
    // Ideas in a challenge, and comments on them (28 Dec 2026)
    // ------------------------------------------------------------------

    public function test_a_member_can_report_an_idea_and_a_comment_and_the_words_are_kept(): void
    {
        [$reporter, $author, $commenter] = $this->members(3);
        $admin = $this->staff('admin');
        $ideaId = $this->idea($author->id);
        $commentId = $this->ideaComment($ideaId, $commenter->id, 'Zq rude comment');
        Sanctum::actingAs($reporter);

        $this->apiPost("/v2/ideation-ideas/{$ideaId}/report", ['category' => 'inappropriate', 'details' => 'Not kind.'])->assertStatus(201);
        $this->apiPost("/v2/ideation-ideas/{$ideaId}/report", ['category' => 'spam'])->assertStatus(409);
        $this->apiPost("/v2/ideation-comments/{$commentId}/report", ['category' => 'harassment'])->assertStatus(201);

        // The author takes it all down again.
        DB::table('challenge_ideas')->where('id', $ideaId)->delete();

        Sanctum::actingAs($admin);
        $rows = collect($this->apiGet('/v2/admin/reports?limit=100')->assertOk()->json('data'))->where('reporter_id', $reporter->id)->keyBy('content_type');
        $this->assertStringContainsString('Zq idea title', $rows['challenge_idea']['target_preview']);
        $this->assertStringContainsString('Zq idea words', $rows['challenge_idea']['target_preview']);
        $this->assertSame('Zq rude comment', $rows['challenge_idea_comment']['target_preview']);
        $this->assertSame($author->id, $rows['challenge_idea']['target_author_id']);
        $this->assertSame($commenter->id, $rows['challenge_idea_comment']['target_author_id']);
        $this->assertNotEmpty($rows['challenge_idea']['target_author_name']);
        $this->assertFalse($rows['challenge_idea']['target_exists']);
        $this->assertTrue($rows['challenge_idea']['target_words_kept']);
        $this->assertNull($rows['challenge_idea']['target_url'], 'there is no page to open any more');
    }

    public function test_staff_can_open_the_reported_idea_and_pick_out_ideas_in_the_queue(): void
    {
        [$reporter, $author] = $this->members(2);
        $ideaId = $this->idea($author->id);
        $commentId = $this->ideaComment($ideaId, $author->id, 'A comment');
        Sanctum::actingAs($reporter);
        $this->apiPost("/v2/ideation-ideas/{$ideaId}/report", ['category' => 'spam'])->assertStatus(201);
        $this->apiPost("/v2/ideation-comments/{$commentId}/report", ['category' => 'spam'])->assertStatus(201);
        $challengeId = (int) DB::table('challenge_ideas')->where('id', $ideaId)->value('challenge_id');

        Sanctum::actingAs($this->staff('broker'));
        foreach (['challenge_idea', 'challenge_idea_comment'] as $type) {
            $rows = $this->apiGet("/v2/admin/reports?type={$type}&limit=100")->assertOk()->json('data');
            $this->assertSame([$type], array_values(array_unique(array_column($rows, 'content_type'))));
            $row = collect($rows)->firstWhere('reporter_id', $reporter->id);
            $this->assertSame("/ideation/{$challengeId}/ideas/{$ideaId}", $row['target_url']);
            $this->apiPost("/v2/admin/reports/{$row['id']}/resolve")->assertOk();
        }
        $this->assertDatabaseHas('notifications', ['user_id' => $reporter->id, 'link' => "/ideation/{$challengeId}/ideas/{$ideaId}"]);
    }

    public function test_staff_are_not_sent_to_a_page_they_may_not_open_and_the_author_survives_the_account(): void
    {
        [$reporter, $author] = $this->members(2);
        $ideaId = $this->idea($author->id);
        Sanctum::actingAs($reporter);
        $this->apiPost("/v2/ideation-ideas/{$ideaId}/report", ['category' => 'spam'])->assertStatus(201);
        DB::table('challenge_ideas')->where('id', $ideaId)->update(['status' => 'withdrawn']);
        $row = fn () => collect($this->apiGet('/v2/admin/reports?type=challenge_idea&limit=100')->assertOk()->json('data'))->firstWhere('reporter_id', $reporter->id);

        $broker = $this->staff('broker');
        $admin = $this->staff('admin');
        Sanctum::actingAs($broker);
        $this->assertNull($row()['target_url'], 'a broker may not read a withdrawn idea');
        $this->assertTrue($row()['target_exists']);
        Sanctum::actingAs($admin);
        $this->assertNotNull($row()['target_url']);

        // An account removed outright (undeliverable address) leaves the idea behind.
        DB::table('users')->where('id', $author->id)->delete();
        Sanctum::actingAs($broker);
        $this->assertSame($author->id, $row()['target_author_id'] ?? null);
    }

    public function test_a_broker_can_delete_a_reported_idea_and_the_report_stays_open_with_its_words(): void
    {
        [$reporter, $author, $commenter] = $this->members(3);
        DB::table('users')->where('id', $author->id)->update(['preferred_language' => 'de']);
        $ideaId = $this->idea($author->id);
        $this->ideaComment($ideaId, $commenter->id, 'Goes with it');
        $reportId = $this->reportOn($reporter, "ideation-ideas/{$ideaId}");

        // A coordinator the author has blocked can still act, also on a withdrawn idea.
        $broker = $this->staff('broker');
        DB::table('user_blocks')->insert(['tenant_id' => $this->testTenantId, 'user_id' => $author->id, 'blocked_user_id' => $broker->id, 'created_at' => now()]);
        DB::table('challenge_ideas')->where('id', $ideaId)->update(['status' => 'withdrawn']);

        Sanctum::actingAs($broker);
        $this->assertTrue($this->apiGet("/v2/admin/reports/{$reportId}")->assertOk()->json('data.can_remove_content'));
        $this->apiDelete("/v2/admin/reports/{$reportId}/content")->assertOk();
        $this->assertDatabaseMissing('challenge_ideas', ['id' => $ideaId]);
        $this->assertDatabaseMissing('challenge_idea_comments', ['idea_id' => $ideaId]);

        $after = $this->apiGet("/v2/admin/reports/{$reportId}")->assertOk()->json('data');
        $this->assertContains($after['status'], ['open', 'pending']);
        $this->assertStringContainsString('Zq idea words', $after['target_preview']);
        $this->assertFalse($after['can_remove_content']);
        $this->apiDelete("/v2/admin/reports/{$reportId}/content")->assertStatus(404);
        $this->apiPost("/v2/admin/reports/{$reportId}/resolve")->assertOk();

        // The author is told once, in their own language, and not by whom it was reported.
        $told = DB::table('notifications')->where('user_id', $author->id)->where('type', 'moderation')->pluck('message');
        $this->assertCount(1, $told);
        $this->assertStringContainsString('Zq idea title', $told[0]);
        $this->assertStringContainsString('Moderator entfernt', $told[0]);
        $this->assertDatabaseHas('email_log', ['recipient_email' => $author->email, 'subject' => $told[0]]);
        $this->assertDatabaseHas('activity_log', ['user_id' => $broker->id, 'action' => 'delete_reported_idea']);
    }

    public function test_a_broker_can_delete_a_reported_comment_and_the_idea_counts_one_less(): void
    {
        [$reporter, $author, $commenter] = $this->members(3);
        $ideaId = $this->idea($author->id);
        $commentId = $this->ideaComment($ideaId, $commenter->id, 'Zq rude comment');
        $keptId = $this->ideaComment($ideaId, $author->id, 'Fine');
        DB::table('challenge_ideas')->where('id', $ideaId)->update(['comments_count' => 2]);
        $reportId = $this->reportOn($reporter, "ideation-comments/{$commentId}");

        Sanctum::actingAs($this->staff('coordinator'));
        $this->apiDelete("/v2/admin/reports/{$reportId}/content")->assertOk();
        $this->apiDelete("/v2/admin/reports/{$reportId}/content")->assertStatus(404);
        $this->assertDatabaseMissing('challenge_idea_comments', ['id' => $commentId]);
        $this->assertDatabaseHas('challenge_idea_comments', ['id' => $keptId]);
        $this->assertSame(1, (int) DB::table('challenge_ideas')->where('id', $ideaId)->value('comments_count'));
        $this->assertSame(1, DB::table('notifications')->where('user_id', $commenter->id)->where('type', 'moderation')->count());
    }

    public function test_who_may_not_delete_reported_ideas_and_comments(): void
    {
        [$reporter, $author, $commenter] = $this->members(3);
        $ideaBroker = $this->staff('broker');
        $ideaId = $this->idea($ideaBroker->id);
        $commentId = $this->ideaComment($ideaId, $commenter->id, 'Criticism');
        $onOwnIdea = $this->reportOn($reporter, "ideation-comments/{$commentId}");
        $ownIdea = $this->reportOn($reporter, "ideation-ideas/{$ideaId}");

        // A comment on their own idea, their own idea, and a report they made.
        Sanctum::actingAs($ideaBroker);
        $this->assertFalse($this->apiGet("/v2/admin/reports/{$onOwnIdea}")->assertOk()->json('data.can_remove_content'));
        $this->apiDelete("/v2/admin/reports/{$onOwnIdea}/content")->assertStatus(403);
        $this->apiDelete("/v2/admin/reports/{$ownIdea}/content")->assertStatus(403);
        $reportingBroker = $this->staff('broker');
        $otherIdeaId = $this->idea($author->id);
        $reportedByBroker = $this->reportOn($reportingBroker, "ideation-ideas/{$otherIdeaId}");
        Sanctum::actingAs($reportingBroker);
        $this->apiDelete("/v2/admin/reports/{$reportedByBroker}/content")->assertStatus(403);

        // An ordinary member, and a broker without a report to act on.
        Sanctum::actingAs($author);
        $this->apiDelete("/v2/admin/reports/{$onOwnIdea}/content")->assertStatus(403);
        $broker = $this->staff('broker');
        Sanctum::actingAs($broker);
        $this->apiDelete("/v2/ideation-ideas/{$ideaId}")->assertStatus(403);
        $this->apiDelete("/v2/ideation-comments/{$commentId}")->assertStatus(403);

        // A dismissed report, and a report about something else.
        $this->apiPost("/v2/admin/reports/{$onOwnIdea}/dismiss")->assertOk();
        $this->assertFalse($this->apiGet("/v2/admin/reports/{$onOwnIdea}")->json('data.can_remove_content'));
        $this->apiDelete("/v2/admin/reports/{$onOwnIdea}/content")->assertStatus(400);
        $aboutMember = $this->reportOn($reporter, "users/{$author->id}", 'harassment');
        Sanctum::actingAs($broker);
        $this->apiDelete("/v2/admin/reports/{$aboutMember}/content")->assertStatus(400);

        $this->assertDatabaseHas('challenge_ideas', ['id' => $ideaId]);
        $this->assertDatabaseHas('challenge_ideas', ['id' => $otherIdeaId]);
        $this->assertDatabaseHas('challenge_idea_comments', ['id' => $commentId]);
        $this->assertSame(0, DB::table('notifications')->whereIn('user_id', [$commenter->id, $author->id])->where('message', 'like', '%removed by a moderator%')->count());
    }

    public function test_reported_ideas_of_another_community_are_only_for_a_platform_administrator(): void
    {
        $otherTenant = $this->otherTenantId();
        $author = User::factory()->forTenant($otherTenant)->create(['status' => 'active', 'preferred_language' => 'de']);
        $broker = $this->staff('broker');
        $admin = $this->staff('admin');
        $platform = $this->staff('admin');
        DB::table('users')->where('id', $platform->id)->update(['is_super_admin' => 1]);
        $ideaId = $this->idea($author->id, 'submitted', 'open', $otherTenant);
        $reportId = (int) DB::table('reports')->insertGetId([
            'tenant_id' => $otherTenant, 'reporter_id' => (int) DB::table('users')->min('id'), 'target_type' => 'challenge_idea', 'target_id' => $ideaId,
            'target_author_id' => $author->id, 'reason' => 'x', 'status' => 'open', 'created_at' => now(),
        ]);

        foreach ([$broker, $admin] as $outsider) {
            Sanctum::actingAs($outsider);
            $this->apiDelete("/v2/admin/reports/{$reportId}/content")->assertStatus(404);
        }
        $this->assertDatabaseHas('challenge_ideas', ['id' => $ideaId]);

        Sanctum::actingAs($platform->fresh());
        $this->apiDelete("/v2/admin/reports/{$reportId}/content")->assertOk();
        $this->assertDatabaseMissing('challenge_ideas', ['id' => $ideaId]);
        $this->assertDatabaseHas('notifications', ['user_id' => $author->id, 'tenant_id' => $otherTenant, 'type' => 'moderation']);
        $this->assertSame($this->testTenantId, (int) TenantContext::getId(), 'the administrator is back in their own community');
    }

    public function test_an_admin_may_delete_a_reported_comment_on_their_own_idea(): void
    {
        [$reporter, $commenter] = $this->members(2);
        $admin = $this->staff('admin');
        $commentId = $this->ideaComment($this->idea($admin->id), $commenter->id, 'Rude');
        $reportId = $this->reportOn($reporter, "ideation-comments/{$commentId}");
        Sanctum::actingAs($admin);
        $this->apiDelete("/v2/admin/reports/{$reportId}/content")->assertOk();
        $this->assertDatabaseMissing('challenge_idea_comments', ['id' => $commentId]);
    }

    public function test_a_broker_who_wrote_the_idea_does_not_see_the_report_even_after_deleting_it(): void
    {
        [$reporter] = $this->members(1);
        $broker = $this->staff('broker');
        $other = $this->staff('broker');
        $ideaId = $this->idea($broker->id);
        Sanctum::actingAs($reporter);
        $this->apiPost("/v2/ideation-ideas/{$ideaId}/report", ['category' => 'spam'])->assertStatus(201);
        $reportId = (int) DB::table('reports')->where('reporter_id', $reporter->id)->value('id');
        $this->assertSame(0, DB::table('notifications')->where('user_id', $broker->id)->where('type', 'member_concern_reported')->count());
        $this->assertSame(1, DB::table('notifications')->where('user_id', $other->id)->where('type', 'member_concern_reported')->count());

        foreach ([false, true] as $deleted) {
            if ($deleted) {
                DB::table('challenge_ideas')->where('id', $ideaId)->delete();
            }
            Sanctum::actingAs($broker);
            $this->apiGet("/v2/admin/reports/{$reportId}")->assertForbidden();
            $this->assertNotContains($reportId, array_column($this->apiGet('/v2/admin/reports?limit=100')->json('data'), 'id'));
            $this->apiPost("/v2/admin/reports/{$reportId}/dismiss")->assertForbidden();
            Sanctum::actingAs($other);
            $this->apiGet("/v2/admin/reports/{$reportId}")->assertOk();
            $this->assertContains($reportId, array_column($this->apiGet('/v2/admin/reports?limit=100')->json('data'), 'id'));
        }
    }

    public function test_only_an_idea_the_member_can_see_and_did_not_write_can_be_reported(): void
    {
        [$reporter, $author] = $this->members(2);
        $own = $this->idea($reporter->id);
        $shared = $this->idea($author->id);
        $hidden = [
            $this->idea($author->id, 'draft'),
            $this->idea($author->id, 'withdrawn'),
            $this->idea($author->id, 'submitted', 'draft'),
            $this->idea($author->id, 'submitted', 'open', $this->otherTenantId()),
        ];
        Sanctum::actingAs($reporter);

        $this->apiPost("/v2/ideation-ideas/{$own}/report", ['category' => 'spam'])->assertStatus(422);
        $this->apiPost('/v2/ideation-comments/' . $this->ideaComment($shared, $reporter->id, 'Mine') . '/report', ['category' => 'spam'])->assertStatus(422);
        foreach ($hidden as $ideaId) {
            $this->apiPost("/v2/ideation-ideas/{$ideaId}/report", ['category' => 'spam'])->assertNotFound();
            $this->apiPost('/v2/ideation-comments/' . $this->ideaComment($ideaId, $author->id, 'Hidden') . '/report', ['category' => 'spam'])->assertNotFound();
        }
        $this->assertSame(0, DB::table('reports')->where('reporter_id', $reporter->id)->count());
    }

    public function test_ideas_cannot_be_reported_where_the_module_is_off(): void
    {
        [$reporter, $author] = $this->members(2);
        $ideaId = $this->idea($author->id);
        $features = json_decode((string) DB::table('tenants')->where('id', $this->testTenantId)->value('features'), true) ?: [];
        DB::table('tenants')->where('id', $this->testTenantId)->update(['features' => json_encode(['ideation_challenges' => false] + $features)]);
        TenantContext::reset();
        TenantContext::setById($this->testTenantId);
        Sanctum::actingAs($reporter);

        $this->apiPost("/v2/ideation-ideas/{$ideaId}/report", ['category' => 'spam'])->assertForbidden();
    }

    /** @param string $what e.g. "ideation-ideas/12" */
    private function reportOn(User $reporter, string $what, string $category = 'inappropriate'): int
    {
        Sanctum::actingAs($reporter);

        return (int) $this->apiPost("/v2/{$what}/report", ['category' => $category])->assertStatus(201)->json('data.report_id');
    }

    private function staff(string $role): User
    {
        $user = User::factory()->forTenant($this->testTenantId)->create(['role' => $role, 'status' => 'active', 'is_approved' => true]);
        TenantContext::setById($this->testTenantId);

        return $user;
    }

    private function otherTenantId(): int
    {
        return (int) DB::table('tenants')->where('id', '!=', $this->testTenantId)->min('id');
    }

    private function idea(int $authorId, string $status = 'submitted', string $challengeStatus = 'open', ?int $tenantId = null): int
    {
        // Its own organiser: in an empty database the first member is the reporter, and whoever
        // set a challenge may see it while it is a draft.
        $organiserId = (int) User::factory()->forTenant($tenantId ?? $this->testTenantId)->create()->id;
        TenantContext::setById($this->testTenantId);
        $challengeId = DB::table('ideation_challenges')->insertGetId([
            'tenant_id' => $tenantId ?? $this->testTenantId, 'user_id' => $organiserId,
            'title' => 'Greener streets', 'description' => 'How?', 'status' => $challengeStatus, 'created_at' => now(), 'updated_at' => now(),
        ]);

        return (int) DB::table('challenge_ideas')->insertGetId([
            'challenge_id' => $challengeId, 'user_id' => $authorId, 'title' => 'Zq idea title', 'description' => 'Zq idea words',
            'status' => $status, 'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    private function ideaComment(int $ideaId, int $authorId, string $body): int
    {
        return (int) DB::table('challenge_idea_comments')->insertGetId([
            'idea_id' => $ideaId, 'user_id' => $authorId, 'body' => $body, 'created_at' => now(),
        ]);
    }

    /** @return list<User> */
    private function members(int $count): array
    {
        $members = [];
        for ($i = 0; $i < $count; $i++) {
            $members[] = User::factory()->forTenant($this->testTenantId)->create();
        }
        // Factory observers can run queued jobs that reset the tenant.
        TenantContext::setById($this->testTenantId);

        return $members;
    }

    private function message(int $senderId, int $receiverId, string $body, bool $federated = false): int
    {
        return (int) DB::table('messages')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'sender_id' => $senderId,
            'receiver_id' => $receiverId,
            'body' => $body,
            'is_federated' => $federated ? 1 : 0,
            'created_at' => now(),
        ]);
    }
}
