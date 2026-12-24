<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Feature\Controllers;

use App\Models\Tenant;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * The search box of the activity log, GET /v2/admin/system/activity-log.
 *
 * The box used to look only at the 20 entries the browser held, so an entry on
 * page 2 could not be found. The server now searches one community's whole log.
 *
 * Every test has a community of its own: its log holds only what the test wrote.
 */
class AdminActivityLogSearchTest extends TestCase
{
    use DatabaseTransactions;

    private User $admin;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withTenant((int) Tenant::factory()->create(['is_active' => true])->id);
        $this->admin = $this->administrator('Ada', 'Quill');
        Sanctum::actingAs($this->admin);
    }

    public function test_it_finds_an_entry_that_is_not_on_the_first_page(): void
    {
        $poll = $this->entry('close_poll', 'Closed poll #4', '2026-01-01 09:00:00');
        for ($i = 0; $i < 25; $i++) {
            $this->entry('admin_update_settings', 'Updated settings', '2026-02-01 09:00:00');
        }

        $answer = $this->ask(['search' => 'close_poll', 'page' => 1, 'limit' => 20]);

        $this->assertSame([$poll], $this->ids($answer));
        $this->assertSame(1, $answer->json('meta.total'));
        $this->assertSame(1, $answer->json('meta.total_pages'));
    }

    public function test_the_total_and_the_pages_are_those_of_the_result(): void
    {
        $polls = [];
        for ($i = 0; $i < 25; $i++) {
            // All in the same second, as a bulk action writes them.
            $polls[] = $this->entry('close_poll');
            $this->entry('admin_update_settings');
        }

        $first = $this->ask(['search' => 'close_poll', 'page' => 1, 'limit' => 20]);
        $second = $this->ask(['search' => 'close_poll', 'page' => 2, 'limit' => 20]);

        $this->assertSame([25, 2, true], [$first->json('meta.total'), $first->json('meta.total_pages'), $first->json('meta.has_more')]);
        $this->assertSame([25, 2, false], [$second->json('meta.total'), $second->json('meta.total_pages'), $second->json('meta.has_more')]);
        // Newest first, and no entry twice or left out between the two pages.
        $this->assertSame(array_reverse($polls), [...$this->ids($first), ...$this->ids($second)]);
    }

    /** "Close Poll" is stored nowhere: only the browser knows that is what close_poll is called. */
    public function test_it_finds_the_actions_the_page_says_the_words_stand_for(): void
    {
        $poll = $this->entry('close_poll');
        $plan = $this->entry('billing.plan_assigned');
        $this->entry('admin_update_settings');

        $this->assertSame([], $this->found(['search' => 'Close Poll']));
        $this->assertSame([$poll], $this->found(['search' => 'Close Poll', 'actions' => 'close_poll']));
        $this->assertSame([$plan, $poll], $this->found(['search' => 'gewijzigd', 'actions' => 'close_poll,billing.plan_assigned']));
    }

    /** One letter is in the words of nearly every action, so the page may name the few it is not in. */
    public function test_the_page_may_name_the_actions_to_leave_out_instead(): void
    {
        $poll = $this->entry('close_poll');
        $this->entry('import');
        $byDescription = $this->entry('export', 'Exported the members, zones and sizes');
        $settings = $this->entry('admin_update_settings');

        $this->assertSame(
            [$settings, $byDescription, $poll],
            $this->found(['search' => 'z', 'except_actions' => 'import,export'])
        );
    }

    public function test_it_finds_a_person_by_name(): void
    {
        $colleague = $this->administrator('Bríd', 'Ní Néill');
        $this->entry('close_poll');
        $theirs = $this->entry('close_poll', by: $colleague);

        $this->assertSame([$theirs], $this->found(['search' => 'Bríd Ní Néill']));
        $this->assertSame([$theirs], $this->found(['search' => 'néill']));
        $this->assertSame([$theirs], $this->found(['search' => 'BRID NI']));
    }

    /** first_name and last_name of an organisation are its contact person, who is never shown as the account. */
    public function test_an_organisation_goes_by_its_own_name(): void
    {
        $organisation = $this->administrator('Mary', 'Contact');
        $organisation->forceFill(['profile_type' => 'organisation', 'organization_name' => 'Larkfield Trust'])->saveQuietly();
        // No trading name filled in: the person is all there is.
        $unnamed = $this->administrator('Noel', 'Unnamed');
        $unnamed->forceFill(['profile_type' => 'organisation', 'organization_name' => ''])->saveQuietly();
        $theirs = $this->entry('close_poll', by: $organisation);
        $other = $this->entry('close_poll', by: $unnamed);

        $this->assertSame(['Noel Unnamed', 'Larkfield Trust'], array_column($this->ask([])->json('data'), 'user_name'));
        $this->assertSame([$theirs], $this->found(['search' => 'larkfield tr']));
        $this->assertSame([$other], $this->found(['search' => 'Noel Unn']));
        // A row found by a name that is not on it would look like a mistake.
        $this->assertSame([], $this->found(['search' => 'Mary Contact']));
    }

    public function test_it_finds_words_in_the_description(): void
    {
        $this->entry('admin_delete_listing', 'Deleted Listing #41: Bike repair');
        $garden = $this->entry('admin_delete_listing', 'Deleted Listing #42: Garden tools, Café Áras');

        $this->assertSame([$garden], $this->found(['search' => 'garden TOOLS']));
        $this->assertSame([$garden], $this->found(['search' => '#42']));
        $this->assertSame([$garden], $this->found(['search' => 'cafe aras']));
    }

    /** To the database "%" and "_" mean "anything". To the person typing they are a percent sign and an underscore. */
    public function test_percent_underscore_and_backslash_are_ordinary_characters(): void
    {
        $underscore = $this->entry('close_poll');
        $this->entry('closed.poll');
        $percent = $this->entry('admin_update_settings', 'Set the limit to 100%');
        $this->entry('admin_update_settings', 'Set the limit to 1000');
        $backslash = $this->entry('admin_update_settings', 'Imported C:\members.csv');

        $this->assertSame([$underscore], $this->found(['search' => 'e_p']));
        $this->assertSame([$percent], $this->found(['search' => '100%']));
        $this->assertSame([$percent], $this->found(['search' => '%']));
        $this->assertSame([$backslash], $this->found(['search' => 'C:\members']));
    }

    public function test_another_communitys_entries_never_appear(): void
    {
        $elsewhere = $this->administrator('Ada', 'Quill', (int) Tenant::factory()->create(['is_active' => true])->id);
        foreach ([$elsewhere, $this->admin] as $by) {
            $this->entry('close_poll', 'Closed poll #4', by: $by);
            $this->entry('admin_create_blog_post', ['code' => 'blog_post_created', 'params' => ['id' => 4, 'title' => 'Garden day']], by: $by);
            $this->entry('safeguarding_preferences_list_viewed', ['members_count' => 4], by: $by);
        }
        $this->entry('only_in_the_other_community', by: $elsewhere);

        foreach ([
            ['search' => 'Quill'],
            ['search' => 'close_poll'],
            ['search' => 'Closed poll'],
            ['search' => 'Garden day'],
            ['search' => 'preferences for 4 members'],
            ['search' => 'x', 'actions' => 'close_poll,only_in_the_other_community'],
            ['search' => 'x', 'except_actions' => 'something_else'],
            ['search' => 'x', 'codes' => 'blog_post_created'],
            [],
        ] as $query) {
            $answer = $this->ask($query);
            $seen = array_unique(array_column($answer->json('data'), 'user_id'));

            $this->assertSame([$this->admin->id], array_values($seen), json_encode($query, JSON_THROW_ON_ERROR));
            $this->assertCount($answer->json('meta.total'), $answer->json('data'));
            $this->assertNotContains('only_in_the_other_community', $answer->json('meta.actions') ?? []);
        }
    }

    /** Newer entries store a code and values. The browser makes the sentence, so it names what the words stand for. */
    public function test_it_finds_a_newer_entry_by_the_codes_and_values_the_page_names(): void
    {
        $blog = $this->entry('admin_create_blog_post', ['code' => 'blog_post_created', 'params' => ['id' => 731, 'title' => 'Garden “day” in Áth Luain']]);
        $closed = $this->entry('registration_mode_changed', ['code' => 'registration_mode_changed', 'params' => ['old_mode' => 'open', 'new_mode' => 'closed']]);
        $invite = $this->entry('registration_mode_changed', ['code' => 'registration_mode_changed', 'params' => ['old_mode' => 'closed', 'new_mode' => 'invite_only']]);

        $this->assertSame([$blog], $this->found(['search' => 'Created blog post', 'codes' => 'blog_post_created']));
        $this->assertSame([$invite], $this->found(['search' => 'Invite only', 'codes' => 'invite_only']));
        $this->assertSame([$invite, $closed], $this->found(['search' => 'Closed', 'codes' => 'closed,something_else']));
        // What was filled in is stored as it is shown.
        $this->assertSame([$blog], $this->found(['search' => 'garden “DAY” in ath']));
        $this->assertSame([$blog], $this->found(['search' => '731']));
        // The names of the stored fields are not on the screen.
        $this->assertSame([], $this->found(['search' => 'params']));
        $this->assertSame([], $this->found(['search' => 'old_mode']));
    }

    /** Older entries store figures only. The server makes the sentence, in the reader's language. */
    public function test_it_finds_the_sentences_the_server_makes(): void
    {
        $three = $this->entry('safeguarding_preferences_list_viewed', ['members_count' => 3]);
        $four = $this->entry('safeguarding_preferences_list_viewed', ['members_count' => 4]);
        $restricted = $this->entry('safeguarding_triggers_activated', ['needs_monitoring' => true, 'triggers' => []]);
        $this->entry('safeguarding_triggers_activated', ['needs_monitoring' => false, 'triggers' => []]);
        $profile = $this->entry('profile_updated', ['fields' => ['bio']]);

        $this->assertSame([$four, $three], $this->found(['search' => 'Viewed safeguarding preferences for']));
        $this->assertSame([$three], $this->found(['search' => 'for 3 members']));
        $this->assertSame([$restricted], $this->found(['search' => 'monitoring required']));
        $this->assertSame([$profile], $this->found(['search' => 'structured activity details']));
        // German, typed without the umlaut: "Schutzeinstellungen für 3-Mitglieder angezeigt".
        $this->assertSame([$three], $this->found(['search' => 'schutzeinstellungen fur 3', 'locale' => 'de']));
        // The names of the stored fields are not on the screen.
        $this->assertSame([], $this->found(['search' => 'members_count']));
        $this->assertSame([], $this->found(['search' => 'fields']));
    }

    public function test_an_empty_box_shows_the_whole_log(): void
    {
        $poll = $this->entry('close_poll');
        $settings = $this->entry('admin_update_settings');

        foreach ([[], ['search' => ''], ['search' => '   '], ['search' => ['not', 'text']], ['actions' => 'close_poll']] as $query) {
            $this->assertSame([$settings, $poll], $this->found($query), json_encode($query, JSON_THROW_ON_ERROR));
        }
    }

    /** The page has to know which actions the log holds before it can say which of them the words stand for. */
    public function test_the_answer_names_every_action_in_this_log(): void
    {
        $this->entry('close_poll');
        $this->entry('close_poll');
        $this->entry('billing.plan_assigned');

        $this->assertSame(['billing.plan_assigned', 'close_poll'], $this->ask([])->json('meta.actions'));
        $this->assertSame(['billing.plan_assigned', 'close_poll'], $this->ask(['search' => 'finds nothing', 'limit' => 1])->json('meta.actions'));
    }

    /** Every failure used to be answered with an empty list, which reads as "nothing has happened here". */
    public function test_a_search_that_fails_says_so(): void
    {
        $this->entry('close_poll');
        DB::connection()->beforeExecuting(static function (string $sql): void {
            if (str_contains($sql, 'activity_log')) {
                throw new \RuntimeException('The log could not be read.');
            }
        });

        foreach (['/v2/admin/system/activity-log?search=close_poll', '/v2/admin/system/activity-log', '/v2/admin/dashboard/activity'] as $address) {
            $this->apiGet($address)->assertStatus(500)->assertJsonMissingPath('data');
        }
    }

    private function administrator(string $firstName, string $lastName, ?int $tenantId = null): User
    {
        return User::factory()->forTenant($tenantId ?? $this->testTenantId)->admin()->create([
            'first_name' => $firstName,
            'last_name' => $lastName,
        ]);
    }

    /** @param string|array<string, mixed>|null $details a sentence, or figures to store as JSON */
    private function entry(string $action, string|array|null $details = null, string $at = '2026-03-01 09:00:00', ?User $by = null): int
    {
        $by ??= $this->admin;

        return DB::table('activity_log')->insertGetId([
            'tenant_id' => $by->tenant_id,
            'user_id' => $by->id,
            'action' => $action,
            'details' => is_array($details) ? json_encode($details, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE) : $details,
            'created_at' => $at,
        ]);
    }

    /** @param array<string, mixed> $query */
    private function ask(array $query): TestResponse
    {
        $answer = $this->apiGet('/v2/admin/system/activity-log?' . http_build_query($query));
        $answer->assertStatus(200);

        return $answer;
    }

    /** @return list<int> */
    private function ids(TestResponse $answer): array
    {
        return array_column($answer->json('data'), 'id');
    }

    /**
     * @param array<string, mixed> $query
     *
     * @return list<int>
     */
    private function found(array $query): array
    {
        return $this->ids($this->ask($query));
    }
}
