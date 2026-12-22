<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Polls;

use App\Core\TenantContext;
use App\Jobs\SendPushNotification;
use App\Models\User;
use App\Services\PollNotificationService;
use App\Services\PollRankingService;
use App\Services\PollService;
use App\Support\Authorization\ManagerDelegate;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;
use Tests\Laravel\Concerns\MakesNetworkAdminHierarchy;

final class PollNoticesTest extends PollTestCase
{
    use MakesNetworkAdminHierarchy;

    private const NEW_VOTES = 'New votes on your poll “Tea or coffee?”.';

    /** @return list<string> */
    private function bells(User $user, string $type): array
    {
        return DB::table('notifications')->where('tenant_id', $this->testTenantId)->where('user_id', $user->id)
            ->where('type', $type)->orderBy('id')->pluck('message')->all();
    }

    private function vote(int $pollId, int $position, ?User $voter = null): User
    {
        $voter ??= $this->member();
        $this->assertTrue(PollService::vote($pollId, $this->optionIds($pollId)[$position], (int) $voter->id));

        return $voter;
    }

    private function run15Minutes(): void
    {
        $this->artisan('polls:process-lifecycle', ['--tenant' => $this->testTenantId])->assertSuccessful();
    }

    /** A poll that has run for three days and ends in $hours. */
    private function endingIn(int $hours, User $owner, array $extra = []): int
    {
        $pollId = $this->poll($owner, $extra);
        DB::table('polls')->where('id', $pollId)
            ->update(['created_at' => now()->subDays(3), 'end_date' => now()->addHours($hours)]);

        return $pollId;
    }

    // ---------------------------------------------------------------- votes

    public function test_the_creator_hears_of_new_votes_without_a_name_and_once_until_read(): void
    {
        $owner = $this->member();
        $pollId = $this->poll($owner);

        $voter = $this->vote($pollId, 0);
        $this->vote($pollId, 1);
        $this->assertSame([self::NEW_VOTES], $this->bells($owner, 'poll_vote'));
        $this->assertStringNotContainsString((string) $voter->first_name, $this->bells($owner, 'poll_vote')[0]);
        $this->assertSame("/polls/{$pollId}", DB::table('notifications')->where('user_id', $owner->id)->where('type', 'poll_vote')->value('link'));

        DB::table('notifications')->where('user_id', $owner->id)->update(['is_read' => 1]);
        $this->vote($pollId, 2);
        $this->assertCount(2, $this->bells($owner, 'poll_vote'));
    }

    public function test_votes_through_the_page_and_the_feed_both_notify_and_name_nobody(): void
    {
        foreach (["/v2/polls/%d/vote", "/v2/feed/polls/%d/vote"] as $path) {
            $owner = $this->member();
            $pollId = $this->poll($owner);
            $this->signIn();
            $this->apiPost(sprintf($path, $pollId), ['option_id' => $this->optionIds($pollId)[0]])->assertOk();
            $this->assertSame([self::NEW_VOTES], $this->bells($owner, 'poll_vote'), $path);
        }
    }

    public function test_anonymous_and_ranked_polls_notify_and_a_vote_on_your_own_poll_does_not(): void
    {
        $owner = $this->member();
        $anonymous = $this->poll($owner, ['is_anonymous' => true]);
        $this->vote($anonymous, 0);
        $this->assertCount(1, $this->bells($owner, 'poll_vote'));

        $rankedOwner = $this->member();
        $ranked = $this->poll($rankedOwner, ['poll_type' => 'ranked']);
        app(PollRankingService::class)->submitRanking($ranked, (int) $this->member()->id, [['option_id' => $this->optionIds($ranked)[1], 'rank' => 1]]);
        $this->assertSame([self::NEW_VOTES], $this->bells($rankedOwner, 'poll_vote'));

        $self = $this->member();
        $this->vote($this->poll($self), 0, $self);
        $this->assertSame([], $this->bells($self, 'poll_vote'));
    }

    // --------------------------------------------------------------- closed

    public function test_closing_tells_the_creator_and_voters_once_each_in_their_own_language(): void
    {
        $owner = $this->member(['preferred_language' => 'de']);
        $pollId = $this->poll($owner);
        $irish = $this->vote($pollId, 1, $this->member(['preferred_language' => 'ga']));
        $english = $this->vote($pollId, 1);
        $this->vote($pollId, 0);
        $bystander = $this->member();
        $this->assertTrue(PollService::close($pollId, (int) $owner->id));
        $this->run15Minutes();
        $this->run15Minutes();

        $this->assertSame(['Die Umfrage „Tea or coffee?“ ist beendet. „Coffee“ liegt auf Platz eins.'], $this->bells($owner, 'poll_closed'));
        $this->assertSame(['Tá an vótaíocht “Tea or coffee?” dúnta. Tháinig “Coffee” sa chéad áit.'], $this->bells($irish, 'poll_closed'));
        $this->assertSame(['The poll “Tea or coffee?” has closed. “Coffee” came first.'], $this->bells($english, 'poll_closed'));
        $this->assertSame([], $this->bells($bystander, 'poll_closed'));
        $this->assertNotNull(DB::table('polls')->where('id', $pollId)->value('results_notified_at'));
    }

    public function test_a_poll_that_reaches_its_end_is_announced_by_the_command_with_tie_and_no_vote_wording(): void
    {
        $owner = $this->member();
        $tie = $this->poll($owner, ['question' => 'Tie']);
        $this->vote($tie, 0);
        $this->vote($tie, 1);
        $silent = $this->poll($owner, ['question' => 'Silent']);
        $ranked = $this->poll($owner, ['question' => 'Ranked', 'poll_type' => 'ranked']);
        $voter = $this->member();
        $this->rank($ranked, [2, 0], $voter);
        foreach ([$tie, $silent, $ranked] as $pollId) {
            $this->end($pollId);
        }

        $this->run15Minutes();
        $this->run15Minutes();

        $this->assertEqualsCanonicalizing([
            'The poll “Tie” has closed. It ended in a tie.',
            'The poll “Silent” has closed. Nobody voted.',
            'The poll “Ranked” has closed. “Water” came first.',
        ], $this->bells($owner, 'poll_closed'));
        $this->assertSame(['The poll “Ranked” has closed. “Water” came first.'], $this->bells($voter, 'poll_closed'));
    }

    public function test_old_and_already_announced_polls_never_notify(): void
    {
        $owner = $this->member();
        $ended = $this->poll($owner);
        DB::table('polls')->where('id', $ended)->update(['end_date' => now()->subDays(8)]);
        $closedEarly = $this->poll($owner);
        DB::table('polls')->where('id', $closedEarly)->update(['is_active' => 0, 'closed_at' => now()->subDays(8), 'end_date' => now()->subHour()]);
        $unknown = $this->poll($owner);
        DB::table('polls')->where('id', $unknown)->update(['is_active' => 0, 'closed_at' => null, 'end_date' => null]);
        $announced = $this->poll($owner);
        DB::table('polls')->where('id', $announced)->update(['end_date' => now()->subHour(), 'results_notified_at' => now()]);

        $this->run15Minutes();
        foreach ([$ended, $closedEarly, $unknown, $announced] as $pollId) {
            $this->assertSame(0, PollNotificationService::sendClosed($pollId));
        }

        $this->assertSame([], $this->bells($owner, 'poll_closed'));
    }

    public function test_closed_notices_skip_people_who_can_no_longer_open_the_poll(): void
    {
        $owner = $this->member();
        [$stays, $leaves, $suspended, $blocker] = [$this->member(), $this->member(), $this->member(), $this->member()];
        $groupId = $this->privateGroup($owner, [$stays, $leaves, $suspended, $blocker]);
        $pollId = $this->poll($owner, ['group_id' => $groupId]);
        foreach ([$stays, $leaves, $suspended, $blocker] as $voter) {
            $this->vote($pollId, 0, $voter);
        }
        DB::table('group_members')->where('group_id', $groupId)->where('user_id', $leaves->id)->delete();
        DB::table('users')->where('id', $suspended->id)->update(['status' => 'suspended']);
        DB::table('user_blocks')->insert(['tenant_id' => $this->testTenantId, 'user_id' => $blocker->id, 'blocked_user_id' => $owner->id]);
        $this->end($pollId);

        $this->run15Minutes();

        $this->assertCount(1, $this->bells($stays, 'poll_closed'));
        foreach ([$leaves, $suspended, $blocker] as $member) {
            $this->assertSame([], $this->bells($member, 'poll_closed'));
        }
    }

    public function test_a_hidden_poll_is_announced_to_its_creator_only(): void
    {
        $owner = $this->member();
        $pollId = $this->poll($owner);
        $voter = $this->vote($pollId, 0);
        DB::table('feed_activity')->where('source_type', 'poll')->where('source_id', $pollId)->update(['is_hidden' => 1, 'is_visible' => 0]);
        $this->end($pollId);

        $this->run15Minutes();

        $this->assertCount(1, $this->bells($owner, 'poll_closed'));
        $this->assertSame([], $this->bells($voter, 'poll_closed'));
    }

    // --------------------------------------------------------- closing soon

    public function test_members_who_have_not_voted_are_reminded_once_by_bell_only(): void
    {
        $owner = $this->member();
        $waiting = $this->member(['preferred_language' => 'ga']);
        $suspended = $this->member(['status' => 'suspended']);
        $this->makeHomeTenantOversee(999, $this->testTenantId);
        $manager = User::factory()->forTenant(999)->admin()->create(['status' => 'active']);
        DB::table('users')->where('id', $manager->id)->update(['is_tenant_super_admin' => 1]);
        $delegate = ManagerDelegate::forPrincipal($manager->fresh() ?? $manager, $this->testTenantId);
        $this->assertNotNull($delegate);
        TenantContext::setById($this->testTenantId);
        $blocked = $this->member();
        DB::table('user_blocks')->insert(['tenant_id' => $this->testTenantId, 'user_id' => $owner->id, 'blocked_user_id' => $blocked->id]);
        $pollId = $this->endingIn(20, $owner);
        $voter = $this->vote($pollId, 0);
        Queue::fake([SendPushNotification::class]);

        $this->run15Minutes();
        $this->run15Minutes();

        $this->assertSame(['Dúnfar an vótaíocht “Tea or coffee?” i gceann níos lú ná 24 uair an chloig agus níor vótáil tú fós.'], $this->bells($waiting, 'poll_closing'));
        foreach ([$owner, $voter, $suspended, $delegate, $blocked] as $member) {
            $this->assertSame([], $this->bells($member, 'poll_closing'));
        }
        Queue::assertNothingPushed();
    }

    public function test_only_polls_that_ran_two_days_and_end_within_a_day_are_reminded(): void
    {
        $owner = $this->member();
        $waiting = $this->member();
        $this->endingIn(30, $owner);
        $short = $this->endingIn(10, $owner);
        DB::table('polls')->where('id', $short)->update(['created_at' => now()->subHours(20)]);
        $hidden = $this->endingIn(10, $owner);
        DB::table('feed_activity')->where('source_type', 'poll')->where('source_id', $hidden)->update(['is_hidden' => 1]);

        $this->run15Minutes();

        $this->assertSame([], $this->bells($waiting, 'poll_closing'));
    }

    public function test_a_member_gets_at_most_one_reminder_a_day(): void
    {
        $owner = $this->member();
        $waiting = $this->member();
        $this->endingIn(10, $owner, ['question' => 'First']);
        $this->endingIn(12, $owner, ['question' => 'Second']);

        $this->run15Minutes();

        $this->assertCount(1, $this->bells($waiting, 'poll_closing'));
    }

    public function test_a_group_poll_reminds_its_members_only(): void
    {
        $owner = $this->member();
        $inside = $this->member();
        $outside = $this->member();
        $this->endingIn(10, $owner, ['group_id' => $this->privateGroup($owner, [$inside])]);

        $this->run15Minutes();

        $this->assertCount(1, $this->bells($inside, 'poll_closing'));
        $this->assertSame([], $this->bells($outside, 'poll_closing'));
    }

    // -------------------------------------------------------------- command

    public function test_nothing_goes_out_where_polls_are_switched_off(): void
    {
        $owner = $this->member();
        $pollId = $this->poll($owner);
        $this->end($pollId);
        DB::table('tenants')->where('id', $this->testTenantId)->update(['features' => json_encode(['polls' => false])]);

        $this->run15Minutes();

        $this->assertSame([], $this->bells($owner, 'poll_closed'));
        $this->assertNull(DB::table('polls')->where('id', $pollId)->value('results_notified_at'));
    }

    public function test_the_command_is_scheduled_every_fifteen_minutes(): void
    {
        $this->artisan('list');
        $event = collect(app(\Illuminate\Console\Scheduling\Schedule::class)->events())
            ->first(static fn ($event): bool => str_contains((string) $event->command, 'polls:process-lifecycle'));

        $this->assertNotNull($event);
        $this->assertSame('*/15 * * * *', $event->expression);
        $this->assertTrue($event->withoutOverlapping);
        $this->assertTrue($event->onOneServer);
    }
}
