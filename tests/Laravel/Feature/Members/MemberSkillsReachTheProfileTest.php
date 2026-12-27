<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Feature\Members;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\Enterprise\GdprService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * A skill added on a skills page was saved in `user_skills`, while the member's
 * profile read an older list on the user record. The skill never appeared
 * there, and the profile is the only place it can be endorsed.
 */
class MemberSkillsReachTheProfileTest extends TestCase
{
    use DatabaseTransactions;

    protected function setUp(): void
    {
        parent::setUp();
        Cache::flush();
        TenantContext::setById($this->testTenantId);
    }

    public function test_a_skill_added_on_the_skills_page_is_on_the_profile_and_can_be_endorsed(): void
    {
        [$ann, $bob] = [$this->member(), $this->member()];
        $this->actAs($ann);
        $this->apiPost('/v2/users/me/skills', ['skill_name' => 'Bread baking, sourdough'])->assertStatus(201);
        $this->apiPost('/v2/users/me/skills', ['skill_name' => 'Plumbing', 'is_offering' => false, 'is_requesting' => true])->assertStatus(201);

        // A skill she only wants help with is not one she can do.
        $this->assertSame(['Bread baking, sourdough'], $this->apiGet('/v2/users/me')->json('data.skills'));
        $this->actAs($bob);
        $this->assertSame(['Bread baking, sourdough'], $this->apiGet("/v2/users/{$ann->id}")->json('data.skills'));
        $this->apiPost("/v2/members/{$ann->id}/endorse", ['skill_name' => 'bread baking, sourdough'])->assertStatus(200);

        // The copy member search reads: a comma inside a name would make two skills of it.
        $this->assertSame('Bread baking sourdough', DB::table('users')->where('id', $ann->id)->value('skills'));
    }

    public function test_a_skill_that_is_removed_or_no_longer_offered_leaves_the_profile(): void
    {
        $ann = $this->member(['skills' => 'Cooking, Driving']);
        $cooking = $this->giveSkill($ann, 'Cooking');
        $driving = $this->giveSkill($ann, 'Driving');
        $this->actAs($ann);

        $this->apiDelete("/v2/users/me/skills/{$cooking}")->assertStatus(200);
        $this->assertSame(['Driving'], $this->apiGet('/v2/users/me')->json('data.skills'));

        $this->apiPut("/v2/users/me/skills/{$driving}", ['is_offering' => false, 'is_requesting' => true])->assertStatus(200);
        $this->assertNull($this->apiGet('/v2/users/me')->json('data.skills'));
        $this->assertNull(DB::table('users')->where('id', $ann->id)->value('skills'));
    }

    public function test_the_copy_alone_never_puts_a_removed_skill_back_on_the_profile(): void
    {
        // Left behind when the copy could not be rewritten after the last skill was removed.
        $ann = $this->member(['skills' => 'Cooking']);
        $this->actAs($ann);

        $this->assertNull($this->apiGet('/v2/users/me')->json('data.skills'));
    }

    public function test_the_older_list_is_brought_in_once_without_losing_or_doubling_a_skill(): void
    {
        $old = $this->member(['skills' => 'Cooking,  driving']);
        $this->giveSkill($old, 'Driving', ['is_offering' => 0, 'is_requesting' => 1]);
        $story = 'Retired nurse, ' . trim(str_repeat('sitting with people ', 7));
        $long = $this->member(['skills' => $story]);
        $json = $this->member(['skills' => '["Yoga","Chess"]']);
        $new = $this->member(['skills' => null]);
        $this->giveSkill($new, 'Gardening');
        $erased = $this->member(['skills' => null]);
        $this->giveSkill($erased, 'Welding');
        DB::table('users')->where('id', $erased->id)->update(['anonymized_at' => now(), 'status' => 'inactive']);

        $migration = require base_path('database/migrations/2026_12_27_210000_bring_older_member_skills_into_user_skills.php');
        $migration->up();
        $migration->up();

        $names = static fn (User $user) => DB::table('user_skills')->where('user_id', $user->id)->orderBy('skill_name')->pluck('skill_name')->all();
        $this->assertSame(['Cooking', 'Driving'], $names($old));
        // What she chose on the skills page stands: she wants help with driving.
        $this->assertSame('Cooking', DB::table('users')->where('id', $old->id)->value('skills'));
        // Too long for a skill's name: shortened at a word, and the member's own text is kept.
        $this->assertSame(['Retired nurse', trim(str_repeat('sitting with people ', 5))], $names($long));
        $this->assertSame($story, DB::table('users')->where('id', $long->id)->value('skills'));
        $this->assertSame('Yoga, Chess', DB::table('users')->where('id', $json->id)->value('skills'));
        $this->assertSame('Gardening', DB::table('users')->where('id', $new->id)->value('skills'));
        $this->assertSame([], $names($erased));
        $this->assertNull(DB::table('users')->where('id', $erased->id)->value('skills'));
    }

    public function test_erasing_an_account_removes_its_skills_and_nobody_elses(): void
    {
        [$erased, $other] = [$this->member(), $this->member()];
        $this->giveSkill($erased, 'Welding');
        $this->giveSkill($other, 'Welding');
        $service = new class($this->testTenantId) extends GdprService {
            public function generateDataExport(int $userId, ?int $requestId = null): string
            {
                return '';
            }
        };

        $service->executeAccountDeletion($erased->id);

        $this->assertDatabaseMissing('user_skills', ['user_id' => $erased->id]);
        $this->assertDatabaseHas('user_skills', ['user_id' => $other->id]);
    }

    public function test_the_name_limit_counts_letters_not_bytes(): void
    {
        $this->actAs($this->member());

        $this->apiPost('/v2/users/me/skills', ['skill_name' => str_repeat('ü', 100)])->assertStatus(201);
        $this->apiPost('/v2/users/me/skills', ['skill_name' => str_repeat('ü', 101)])->assertStatus(422);
    }

    public function test_a_skill_can_be_taken_out_of_its_category(): void
    {
        $ann = $this->member();
        $category = $this->category('Crafts');
        $id = $this->giveSkill($ann, 'Knitting', ['category_id' => $category]);
        $this->actAs($ann);

        $this->apiPut("/v2/users/me/skills/{$id}", ['proficiency_level' => 'expert'])->assertStatus(200);
        $this->assertNotNull(DB::table('user_skills')->where('id', $id)->value('category_id'));
        // The phone sends a zero, because a server without this repair passes over a null.
        foreach ([null, 0] as $none) {
            DB::table('user_skills')->where('id', $id)->update(['category_id' => $category]);
            $this->apiPut("/v2/users/me/skills/{$id}", ['category_id' => $none])->assertStatus(200);
            $this->assertNull(DB::table('user_skills')->where('id', $id)->value('category_id'));
        }
    }

    // ------------------------------------------------------------------
    //  Who may endorse, and who is listed
    // ------------------------------------------------------------------

    public function test_only_a_listed_skill_on_a_profile_the_member_can_open_can_be_endorsed(): void
    {
        [$ann, $private, $gone, $bob] = [
            $this->member(),
            $this->member(['privacy_profile' => 'connections']),
            $this->member(['status' => 'suspended']),
            $this->member(),
        ];
        foreach ([$ann, $private, $gone] as $member) {
            $this->giveSkill($member, 'Cooking');
        }
        $this->actAs($bob);

        $this->apiPost("/v2/members/{$ann->id}/endorse", ['skill_name' => 'Any words at all'])
            ->assertStatus(422)->assertJsonPath('errors.0.code', 'SKILL_NOT_LISTED');
        foreach ([$private, $gone] as $member) {
            $this->assertNotSame(200, $this->apiPost("/v2/members/{$member->id}/endorse", ['skill_name' => 'Cooking'])->status());
        }
        $this->assertSame(0, DB::table('skill_endorsements')->where('endorser_id', $bob->id)->count());
    }

    public function test_blocked_suspended_and_departed_members_are_not_listed_as_endorsers(): void
    {
        $ann = $this->member();
        $this->giveSkill($ann, 'Cooking');
        [$bob, $blocked, $suspended] = [$this->member(), $this->member(), $this->member(['status' => 'suspended'])];
        $moved = User::factory()->forTenant(999)->create(['status' => 'active', 'is_approved' => true]);
        foreach ([$bob, $blocked, $suspended, $moved] as $endorser) {
            DB::table('skill_endorsements')->insert([
                'endorser_id' => $endorser->id, 'endorsed_id' => $ann->id,
                'tenant_id' => $this->testTenantId, 'skill_name' => 'Cooking', 'created_at' => now(),
            ]);
        }
        DB::table('user_blocks')->insert(['tenant_id' => $this->testTenantId, 'user_id' => $ann->id, 'blocked_user_id' => $blocked->id, 'created_at' => now()]);
        $this->actAs($ann);

        $skill = $this->apiGet("/v2/members/{$ann->id}/endorsements")->assertStatus(200)->json('data.endorsements.0');

        $this->assertSame([$bob->id], array_column($skill['endorsements'], 'endorser_id'));
        $this->assertSame(1, $skill['count']);

        $one = $this->apiGet("/v2/members/{$ann->id}/endorsements?skill_name=Cooking")->assertStatus(200)->json('data.endorsements');
        $this->assertSame([$bob->id], array_column($one, 'endorser_id'));
    }

    public function test_the_most_endorsed_list_leaves_out_members_the_directory_hides(): void
    {
        $bob = $this->member();
        $shown = $this->member();
        $hidden = [$this->member(['privacy_search' => 0]), $this->member(['status' => 'suspended']), $this->member(['privacy_profile' => 'connections'])];
        foreach ([$shown, ...$hidden] as $member) {
            DB::table('skill_endorsements')->insert([
                'endorser_id' => $bob->id, 'endorsed_id' => $member->id,
                'tenant_id' => $this->testTenantId, 'skill_name' => 'Cooking', 'created_at' => now(),
            ]);
        }
        $this->actAs($bob);

        // One who has left no longer counts, here as in the member's own list.
        DB::table('skill_endorsements')->insert([
            'endorser_id' => $this->member(['status' => 'suspended'])->id, 'endorsed_id' => $shown->id,
            'tenant_id' => $this->testTenantId, 'skill_name' => 'Cooking', 'created_at' => now(),
        ]);

        $top = $this->apiGet('/v2/members/top-endorsed?limit=50')->assertStatus(200)->json('data');
        $ids = array_column($top, 'user_id');
        $this->assertSame(1, (int) array_column($top, 'total_endorsements', 'user_id')[$shown->id]);

        $this->assertContains($shown->id, $ids);
        foreach ($hidden as $member) {
            $this->assertNotContains($member->id, $ids);
        }
    }

    public function test_a_suggested_connection_names_the_skills_you_share(): void
    {
        [$ann, $bob] = [$this->member(['skills' => 'Écriture, Cooking']), $this->member(['skills' => 'écriture, Driving', 'last_active_at' => now()->addDay(), 'is_active' => 1])];
        $this->actAs($ann);

        $suggested = $this->apiGet('/v2/connections/suggestions?limit=20')->assertStatus(200)->json('data.suggestions');
        $row = collect($suggested)->firstWhere('id', $bob->id);

        $this->assertSame(['écriture'], $row['shared_skills'] ?? null);
    }

    // ------------------------------------------------------------------
    //  The number beside a skill is the list it opens
    // ------------------------------------------------------------------

    public function test_the_members_promised_are_the_members_listed(): void
    {
        $crafts = $this->category('Crafts');
        $viewer = $this->member();
        $skill = 'Quilting-' . uniqid();
        $this->giveSkill($this->member(), $skill, ['category_id' => $crafts]);
        $this->giveSkill($this->member(), mb_strtoupper($skill)); // no category
        $this->giveSkill($this->member(['privacy_search' => 0]), $skill, ['category_id' => $crafts]);
        $this->giveSkill($this->member(['status' => 'suspended']), $skill, ['category_id' => $crafts]);
        $this->giveSkill($this->member(['status' => 'suspended']), 'Nobody left ' . $skill, ['category_id' => $crafts]);
        $this->actAs($viewer);

        $listed = $this->apiGet('/v2/skills/members?skill=' . urlencode($skill))->assertStatus(200)->json('data');
        $this->assertCount(2, $listed);

        $inCategory = $this->apiGet("/v2/skills/categories/{$crafts}")->assertStatus(200)->json('data.skills');
        $this->assertSame([[2, 2, 0]], array_map(static fn ($row) => [$row['user_count'], (int) $row['offering_count'], (int) $row['requesting_count']], $inCategory));

        $found = $this->apiGet('/v2/skills/search?q=' . urlencode(mb_substr($skill, 0, 12)))->assertStatus(200)->json('data');
        $found = array_values(array_filter($found, static fn ($row) => mb_strtolower($row['skill_name']) === mb_strtolower($skill)));
        // One row for the skill, with the category people file it under.
        $this->assertSame([[2, $crafts]], array_map(static fn ($row) => [$row['user_count'], $row['category_id']], $found));
        $this->assertSame([], $this->apiGet('/v2/skills/search?q=%25')->json('data'));
    }

    public function test_explore_counts_only_the_members_a_wanted_skill_opens_on(): void
    {
        $skill = 'Harp-' . uniqid();
        $wants = ['is_offering' => 0, 'is_requesting' => 1];
        for ($i = 0; $i < 40; $i++) {
            $this->giveSkill($this->member(['privacy_profile' => $i % 2 ? 'public' : 'members']), $skill, $wants);
        }
        $this->giveSkill($this->member(), $skill);
        $this->giveSkill($this->member(['privacy_search' => 0]), $skill, $wants);
        $this->giveSkill($this->member(['privacy_profile' => 'connections']), $skill, $wants);
        $this->actAs($this->member());

        $wanted = array_column($this->apiGet('/v2/explore')->assertStatus(200)->json('data.in_demand_skills'), null, 'skill_name');

        $this->assertSame(['skill_name' => $skill, 'request_count' => 40, 'offer_count' => 1], $wanted[$skill] ?? null);
    }

    private function member(array $overrides = []): User
    {
        return User::factory()->forTenant($this->testTenantId)->create(array_merge([
            'status' => 'active', 'is_approved' => true, 'privacy_profile' => 'public', 'privacy_search' => 1,
            'onboarding_completed' => true, 'avatar_url' => '/uploads/a.png', 'bio' => 'Here to help.',
        ], $overrides));
    }

    private function actAs(User $user): void
    {
        $this->app['auth']->forgetGuards();
        Sanctum::actingAs($user, ['*']);
    }

    private function giveSkill(User $user, string $name, array $overrides = []): int
    {
        return (int) DB::table('user_skills')->insertGetId(array_merge([
            'user_id' => $user->id, 'tenant_id' => $user->tenant_id, 'category_id' => null,
            'skill_name' => $name, 'is_offering' => 1, 'is_requesting' => 0,
        ], $overrides));
    }

    private function category(string $name): int
    {
        return (int) DB::table('skill_categories')->insertGetId([
            'tenant_id' => $this->testTenantId, 'name' => $name, 'slug' => strtolower($name) . '-' . uniqid(),
            'is_active' => 1, 'created_at' => now(),
        ]);
    }
}
