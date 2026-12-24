<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Commands;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\Enterprise\GdprService;
use App\Services\GamificationService;
use App\Services\Identity\RegistrationPolicyService;
use App\Services\TokenService;
use App\Services\UserService;
use App\Support\Authorization\ManagerDelegate;
use App\Support\DemoCommunity\DemoCommunitySweeper;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use PHPUnit\Framework\Attributes\DataProvider;

/**
 * `tenant:refill-demo` — the made-up community used for live demonstrations.
 *
 * Two promises matter more than what it writes: it never runs where real people
 * are (F-398), and it never changes a community it did not make.
 */
class RefillDemoCommunityTest extends DemoCommunityTestCase
{
    /** Columns that point at a person or a page. */
    private const POINTERS = ['user_id', 'follower_id', 'group_id', 'event_id', 'listing_id', 'post_id', 'message_id', 'poll_id', 'goal_id',
        'challenge_id', 'discussion_id', 'group_exchange_id', 'page_id', 'highlight_id', 'collection_id', 'tokenable_id'];

    /** Rows about a person that hang on a page of the same community, and go with that page. */
    private const GO_WITH_A_PAGE = [
        'challenge_favorites.user_id', 'challenge_idea_comments.user_id', 'challenge_idea_votes.user_id', 'challenge_ideas.user_id',
        'group_achievement_progress.group_id', 'group_chatroom_messages.user_id', 'group_collection_items.collection_id',
        'group_discussion_subscribers.user_id', 'group_exchange_participants.user_id', 'menu_items.page_id', 'review_votes.user_id',
        'season_rankings.user_id', 'user_collection_completions.user_id', 'user_legal_acceptances.user_id',
    ];

    /** Rows the clearing step leaves alone, and why. */
    private const LEFT_ALONE = [
        'error_404_log.user_id',                // addresses that lead nowhere, for the whole platform
        'federation_credit_transfers.user_id',  // only written between communities that are linked, and the demo never is
        'federation_reputation.user_id',
        'federation_transactions.listing_id',
        'permission_audit_log.user_id',         // who was given which access, kept for good
        'senior_access_review_items.user_id',
        'stripe_webhook_events.event_id',       // the payment company's own event numbers
    ];

    // ------------------------------------------------------------ where it runs

    #[DataProvider('unsafeEnvironments')]
    public function test_it_refuses_to_run_anywhere_but_a_development_machine(string $environment): void
    {
        $this->app['env'] = $environment;

        $this->assertSame(1, $this->refill(['--create' => true]));

        $this->assertDatabaseMissing('tenants', ['slug' => $this->slug]);
    }

    /** @return array<string, array{string}> */
    public static function unsafeEnvironments(): array
    {
        return [
            'the live site' => ['production'],
            'a shared test server' => ['staging'],
            'not set' => [''],
            'misspelt' => ['develop'],
        ];
    }

    public function test_on_the_live_site_it_will_not_even_empty_its_own_community(): void
    {
        $this->fill();
        $members = DB::table('users')->where('tenant_id', $this->demoId())->count();

        $this->app['env'] = 'production';

        $this->assertSame(1, $this->refill(['--clear-only' => true]));
        $this->assertSame($members, DB::table('users')->where('tenant_id', $this->demoId())->count());
    }

    // ------------------------------------------------------- what it may touch

    public function test_it_refuses_a_community_it_did_not_make(): void
    {
        $real = $this->ordinaryCommunity();
        User::factory()->create(['tenant_id' => $real]);
        $before = $this->rowsOfEveryoneBut(null);

        foreach (['--clear-only', '--create', '--dry-run'] as $option) {
            $this->assertSame(1, $this->refill([$option => true], $this->slugOf($real)), $option);
        }
        $this->assertSame(1, $this->refill([], $this->slugOf($real)));
        $this->assertSame(1, $this->refill([], $this->testTenantSlug));

        $this->assertSame($before, $this->rowsOfEveryoneBut(null));
    }

    /** The mark on its own is not enough: it could be copied, or real people could join. */
    /** The command asks first. This is for any other code that might one day call the clearing step. */
    public function test_the_clearing_step_itself_refuses_a_community_that_is_not_the_demo(): void
    {
        $id = $this->ordinaryCommunity();
        User::factory()->create(['tenant_id' => $id]);
        $before = $this->rowsOfEveryoneBut(null);

        foreach (['sweep', 'files'] as $step) {
            $refused = '';
            try {
                DemoCommunitySweeper::$step($id);
            } catch (\RuntimeException $e) {
                $refused = $e->getMessage();
            }
            $this->assertStringContainsString('this command did not make it', $refused, $step);
        }
        $this->assertSame($before, $this->rowsOfEveryoneBut(null));
    }

    #[DataProvider('signsOfRealUse')]
    public function test_it_refuses_its_own_community_once_that_shows_signs_of_real_use(string $sign): void
    {
        $this->assertSame(0, $this->refill(['--create' => true, '--clear-only' => true]), Artisan::output());
        $id = $this->demoId();
        $address = 'someone@' . $this->slug . '.test';

        match ($sign) {
            'a real address' => User::factory()->create(['tenant_id' => $id, 'email' => $this->slug . '@example.org']),
            'a look-alike address' => User::factory()->create(['tenant_id' => $id, 'email' => 'x@not-' . $this->slug . '.test']),
            'a senior account' => User::factory()->create(['tenant_id' => $id, 'email' => $address, 'is_tenant_super_admin' => 1]),
            'a community below it' => $this->ordinaryCommunity($id),
            'a paying customer' => DB::table('tenants')->where('id', $id)->update(['stripe_customer_id' => 'cus_test']),
            'no community above it' => DB::table('tenants')->where('id', $id)->update(['parent_id' => null]),
        };
        $before = $this->rowsOfEveryoneBut(null);

        $this->assertSame(1, $this->refill());

        $this->assertSame($before, $this->rowsOfEveryoneBut(null));
    }

    /** @return array<string, array{string}> */
    public static function signsOfRealUse(): array
    {
        return array_combine($signs = [
            'a real address', 'a look-alike address', 'a senior account',
            'a community below it', 'a paying customer', 'no community above it',
        ], array_map(static fn (string $sign): array => [$sign], $signs));
    }

    /** A manager from the community above works in it through a stand-in account, which is not real use. */
    public function test_a_visit_by_a_manager_from_above_does_not_stop_the_next_refill(): void
    {
        $this->fill();
        $id = $this->demoId();
        $manager = User::factory()->create(['tenant_id' => 1, 'role' => 'admin', 'is_super_admin' => 1, 'status' => 'active']);
        $standIn = ManagerDelegate::forPrincipal($manager, $id);
        $this->assertNotNull($standIn);

        $this->assertSame(0, $this->refill(), Artisan::output());

        $this->assertDatabaseMissing('users', ['id' => $standIn->id]);
        $this->assertDatabaseMissing('tenant_manager_delegates', ['tenant_id' => $id]);
        $this->assertDatabaseHas('users', ['id' => $manager->id]);
    }

    /** Deleting a member on screen leaves an emptied account behind, which is not a real person either. */
    public function test_a_member_deleted_during_a_demonstration_is_back_after_the_next_refill(): void
    {
        $this->fill();
        $id = $this->demoId();
        $members = DB::table('users')->where('tenant_id', $id)->orderBy('id')->pluck('email', 'id')->all();
        $number = fn (string $name): int => (int) array_search("{$name}@{$this->slug}.test", $members, true);

        TenantContext::setById($id);
        (new GdprService($id))->executeAccountDeletion($number('kwame'));   // "Delete" in the member list
        $this->assertTrue(UserService::deleteAccount($number('zofia')));     // "Delete my account"
        $this->assertSame(2, DB::table('users')->where('tenant_id', $id)->where('email', 'like', '%@anonymized.%')->count());

        $this->assertSame(0, $this->refill(), Artisan::output());

        $this->assertSame($members, DB::table('users')->where('tenant_id', $id)->orderBy('id')->pluck('email', 'id')->all());
    }

    public function test_a_mistyped_name_creates_nothing(): void
    {
        $communities = DB::table('tenants')->count();

        $this->assertSame(1, $this->refill());

        $this->assertSame($communities, DB::table('tenants')->count());
    }

    public function test_a_dry_run_changes_nothing(): void
    {
        $before = $this->rowsOfEveryoneBut(null);

        $this->assertSame(0, $this->refill(['--create' => true, '--dry-run' => true]));

        $this->assertSame($before, $this->rowsOfEveryoneBut(null));
        $this->assertDatabaseMissing('tenants', ['slug' => $this->slug]);
    }

    /**
     * The neighbour is a second demo community, so it has rows in every table
     * the command writes to or clears.
     */
    public function test_filling_and_refilling_changes_no_other_community(): void
    {
        $neighbour = $this->slug . '-2';
        $this->fill($neighbour);
        $lastIds = [];
        $before = $this->rowsOfEveryoneBut(null, $lastIds);

        $this->fill();
        $demo = $this->demoId();
        $this->assertSame($before, $this->rowsOfEveryoneBut($demo, $lastIds));

        $this->assertSame(0, $this->refill(), Artisan::output());
        $this->assertSame($demo, $this->demoId(), 'A refill keeps the same community.');
        $this->assertSame($before, $this->rowsOfEveryoneBut($demo, $lastIds));
        $this->assertSame(1, (int) DB::selectOne('SELECT @@FOREIGN_KEY_CHECKS AS v')->v);
    }

    public function test_a_refill_puts_everything_back_as_it_was(): void
    {
        $this->fill();
        $id = $this->demoId();
        $before = $this->rowCounts($id);

        // What a demonstration leaves behind.
        $visitor = User::factory()->create(['tenant_id' => $id, 'email' => 'visitor@' . $this->slug . '.test']);
        $challenge = (int) DB::table('ideation_challenges')->where('tenant_id', $id)->value('id');
        DB::table('challenge_ideas')->insert(['challenge_id' => $challenge, 'user_id' => $visitor->id, 'title' => 'Typed on screen', 'description' => 'During a call']);
        DB::table('feed_posts')->insert(['tenant_id' => $id, 'user_id' => $visitor->id, 'content' => 'Hello from the call']);
        $member = (int) DB::table('users')->where('email', 'member@' . $this->slug . '.test')->value('id');
        DB::table('billing_delegates')->insert(['user_id' => $member, 'granted_by_user_id' => $member]);
        DB::table('user_follows')->insert(['follower_id' => $member, 'following_id' => $visitor->id]);
        // Access and sign-ins can be stored without saying which community they are for.
        $role = DB::table('roles')->insertGetId(['name' => 'role-' . $this->slug, 'display_name' => 'Everywhere']);
        DB::table('user_roles')->insert(['user_id' => $member, 'role_id' => $role]);
        DB::table('personal_access_tokens')->insert(['tokenable_type' => User::class, 'tokenable_id' => $member, 'name' => 'A phone', 'token' => hash('sha256', $this->slug)]);
        DB::table('listings')->where('tenant_id', $id)->limit(3)->delete();
        DB::table('tenant_settings')->where('tenant_id', $id)->where('setting_key', 'general.registration_mode')->update(['setting_value' => 'open']);
        DB::table('tenants')->where('id', $id)->update(['name' => 'Renamed on screen', 'features' => json_encode(['caring_community' => true])]);
        foreach ($this->uploads($id, $this->slug) as $folder) {
            File::ensureDirectoryExists($folder);
            File::put($folder . '/photo.txt', 'uploaded during a call');
        }

        $this->assertSame(0, $this->refill());

        $this->assertSame($before, $this->rowCounts($id));
        $this->assertDatabaseMissing('challenge_ideas', ['title' => 'Typed on screen']);
        $this->assertDatabaseMissing('billing_delegates', ['user_id' => $member]);
        $this->assertDatabaseMissing('user_follows', ['follower_id' => $member]);
        $this->assertDatabaseMissing('user_roles', ['user_id' => $member]);
        $this->assertDatabaseMissing('personal_access_tokens', ['tokenable_id' => $member]);
        $this->assertTrue(RegistrationPolicyService::getEffectivePolicy($id)['is_closed']);
        $this->assertDatabaseHas('tenants', ['id' => $id, 'name' => 'NEXUS Demo Timebank']);
        $this->assertFalse($this->features($id)['caring_community']);
        foreach ($this->uploads($id, $this->slug) as $folder) {
            $this->assertFileDoesNotExist($folder . '/photo.txt');
        }
    }

    /** A page somebody left open, or a link they saved, has to show the same thing afterwards. */
    public function test_a_refill_keeps_every_page_at_the_same_address(): void
    {
        $this->fill();
        $id = $this->demoId();
        $pages = $this->pages();

        // A demonstration can rename a page, remove one and add one.
        DB::table('groups')->where('tenant_id', $id)->orderBy('id')->limit(1)->update(['name' => 'Renamed on screen']);
        DB::table('groups')->where('tenant_id', $id)->orderByDesc('id')->limit(1)->delete();
        DB::table('events')->where('tenant_id', $id)->orderBy('id')->limit(2)->delete();
        DB::table('goals')->insert(['tenant_id' => $id, 'user_id' => array_key_first($pages['users']), 'title' => 'Added on screen']);

        // On another day of the week the events come in a different order.
        $this->travel(3)->days();
        $this->assertSame(0, $this->refill(), Artisan::output());

        $this->assertSame($pages, $this->pages());
    }

    /**
     * The demo hands out its badges itself. They have to follow the platform's own
     * rules: otherwise somebody wins one halfway through a demonstration, and
     * somebody else shows one they never earned.
     */
    public function test_badges_for_exchanges_follow_the_platforms_own_rules(): void
    {
        $this->fill();
        $id = $this->demoId();

        $due = [];
        $kinds = [];
        foreach (DB::table('users')->where('tenant_id', $id)->pluck('id') as $person) {
            $counts = TenantContext::runForTenant($id, static fn (): array => GamificationService::getRealExchangeCounts((int) $person));
            foreach (GamificationService::getBadgeDefinitions() as $badge) {
                if (! isset($counts[$badge['type']])) {
                    continue;
                }
                $kinds[$badge['key']] = true;
                if ($counts[$badge['type']] >= $badge['threshold']) {
                    $due[] = "{$person} {$badge['key']}";
                }
            }
        }

        $held = DB::table('user_badges')->where('tenant_id', $id)->whereIn('badge_key', array_keys($kinds))
            ->get(['user_id', 'badge_key'])->map(static fn (object $row): string => "{$row->user_id} {$row->badge_key}")->all();

        $this->assertContains('diversity_3', array_keys($kinds));
        $this->assertNotEmpty($due);
        $this->assertSame([], array_values(array_diff($due, $held)), 'Earned, but the demo does not show it.');
        $this->assertSame([], array_values(array_diff($held, $due)), 'Shown in the demo, but not earned.');
    }

    /**
     * Because numbers are kept, a row that names no community and is left behind
     * would become part of the next person, group or post with that number.
     * A new table that allows such rows has to be added to one of the two lists.
     */
    public function test_every_table_that_names_no_community_is_cleared_or_left_alone_on_purpose(): void
    {
        $always = DB::table('information_schema.COLUMNS')->whereRaw('TABLE_SCHEMA = DATABASE()')
            ->where('COLUMN_NAME', 'tenant_id')->where('IS_NULLABLE', 'NO')->pluck('TABLE_NAME')->all();
        $cleared = array_map(static fn (array $child): string => "{$child[0]}.{$child[1]}", DemoCommunitySweeper::childrenWithoutCommunity());

        $forgotten = [];
        foreach (array_diff_key($this->tables(), array_flip($always)) as $table => $columns) {
            foreach (array_intersect(self::POINTERS, $columns) as $column) {
                $forgotten[] = "{$table}.{$column}";
            }
        }

        $this->assertEqualsCanonicalizing([...self::GO_WITH_A_PAGE, ...self::LEFT_ALONE], array_values(array_diff($forgotten, $cleared)));
    }

    /** Kept numbers must not let an old sign-in work on the new account. */
    public function test_a_refill_ends_every_sign_in(): void
    {
        $this->assertSame(0, $this->refill(['--create' => true]));
        $this->assertSame(1, preg_match('/password[^:]*:\s*(\S+)/i', Artisan::output(), $found));
        $member = ['email' => 'member@' . $this->slug . '.test', 'password' => $found[1]];
        $number = DB::table('users')->where('email', $member['email'])->value('id');
        $token = $this->postJson('/api/auth/login', $member, ['X-Tenant-ID' => (string) $this->demoId()])->assertOk()->json('access_token');
        $this->assertNotNull(app(TokenService::class)->validateToken((string) $token));

        $this->assertSame(0, $this->refill(), Artisan::output());

        $this->assertSame($number, DB::table('users')->where('email', $member['email'])->value('id'));
        $this->assertNull(app(TokenService::class)->validateToken((string) $token));
    }

    public function test_it_can_be_emptied_and_then_filled_again(): void
    {
        $this->fill();
        $id = $this->demoId();
        $pages = $this->pages();

        $this->assertSame(0, $this->refill(['--clear-only' => true]), Artisan::output());
        foreach (['users', 'listings', 'transactions', 'events', 'polls', 'feed_activity'] as $table) {
            $this->assertSame(0, DB::table($table)->where('tenant_id', $id)->count(), $table);
        }
        $this->assertTrue(RegistrationPolicyService::getEffectivePolicy($id)['is_closed']);

        $this->assertSame(0, $this->refill(), Artisan::output());
        $this->assertSame($pages, $this->pages());
    }
}
