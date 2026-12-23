<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Commands;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\GamificationService;
use App\Services\Identity\RegistrationPolicyService;
use App\Services\SafeguardingInteractionPolicy;
use App\Services\TenantHierarchyService;
use App\Support\Authorization\ManagerDelegate;
use App\Support\DemoCommunity\DemoCommunityPeople;
use App\Support\DemoCommunity\DemoCommunitySweeper;
use App\Support\SafeguardingInteractionDecision;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Queue;
use Laravel\Sanctum\Sanctum;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Laravel\TestCase;

/**
 * `tenant:refill-demo` — the made-up community used for live demonstrations.
 *
 * Two promises matter more than what it writes: it never runs where real people
 * are (F-398), and it never changes a community it did not make.
 */
class RefillDemoCommunityTest extends TestCase
{
    use DatabaseTransactions;

    private const TEXT = [
        'users' => ['bio', 'tagline', 'skills', 'interests'],
        'listings' => ['title', 'description'],
        'events' => ['title', 'description', 'location'],
        'groups' => ['name', 'description'],
        'group_discussions' => ['title'],
        'group_posts' => ['content'],
        'feed_posts' => ['content'],
        'comments' => ['content'],
        'reviews' => ['comment'],
        'polls' => ['question', 'description'],
        'poll_options' => ['label'],
        'ideation_challenges' => ['title', 'description'],
        'vol_organizations' => ['name', 'description'],
        'vol_opportunities' => ['title', 'description'],
        'posts' => ['title', 'excerpt', 'content'],
        'messages' => ['body'],
        'goals' => ['title', 'description'],
        'listing_risk_tags' => ['risk_notes', 'member_visible_notes'],
        'broker_review_archives' => ['target_message_body', 'decision_notes', 'flag_reason'],
        'user_messaging_restrictions' => ['monitoring_reason'],
        'reports' => ['reason'],
        'member_notes' => ['content'],
        'coordinator_tasks' => ['title', 'description'],
        'newsletters' => ['subject', 'preview_text', 'content'],
    ];

    private string $slug;

    protected function setUp(): void
    {
        parent::setUp();

        // A name of its own each time. Uploaded files are cleared by name, so
        // a test must never use the name of the demo kept on this machine.
        $this->slug = 'demo-test-' . bin2hex(random_bytes(4));
    }

    protected function tearDown(): void
    {
        foreach (DB::table('tenants')->where('slug', 'like', $this->slug . '%')->pluck('slug', 'id') as $id => $slug) {
            foreach ($this->uploads((int) $id, $slug) as $folder) {
                File::deleteDirectory($folder);
            }
        }
        parent::tearDown();
    }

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

        foreach (['sweep', 'removeFiles'] as $step) {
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

        $openPage = (int) DB::table('groups')->where('tenant_id', $id)->min('id');

        // What a demonstration leaves behind.
        $visitor = User::factory()->create(['tenant_id' => $id, 'email' => 'visitor@' . $this->slug . '.test']);
        $challenge = (int) DB::table('ideation_challenges')->where('tenant_id', $id)->value('id');
        DB::table('challenge_ideas')->insert(['challenge_id' => $challenge, 'user_id' => $visitor->id, 'title' => 'Typed on screen', 'description' => 'During a call']);
        DB::table('feed_posts')->insert(['tenant_id' => $id, 'user_id' => $visitor->id, 'content' => 'Hello from the call']);
        DB::table('listings')->where('tenant_id', $id)->limit(3)->delete();
        DB::table('tenant_settings')->where('tenant_id', $id)->where('setting_key', 'general.registration_mode')->update(['setting_value' => 'open']);
        DB::table('tenants')->where('id', $id)->update(['name' => 'Renamed on screen', 'features' => json_encode(['caring_community' => true])]);
        foreach ($this->uploads($id, $this->slug) as $folder) {
            File::ensureDirectoryExists($folder);
            File::put($folder . '/photo.txt', 'uploaded during a call');
        }

        $this->assertSame(0, $this->refill());
        $output = Artisan::output();

        // Everything is new, so a page left open from before is gone, and the command says so.
        $this->assertDatabaseMissing('groups', ['id' => $openPage]);
        $this->assertStringContainsString('start again from the front page', $output);
        $this->assertSame($before, $this->rowCounts($id));
        $this->assertDatabaseMissing('challenge_ideas', ['title' => 'Typed on screen']);
        $this->assertTrue(RegistrationPolicyService::getEffectivePolicy($id)['is_closed']);
        $this->assertDatabaseHas('tenants', ['id' => $id, 'name' => 'NEXUS Demo Timebank']);
        $this->assertFalse($this->features($id)['caring_community']);
        foreach ($this->uploads($id, $this->slug) as $folder) {
            $this->assertFileDoesNotExist($folder . '/photo.txt');
        }
    }

    public function test_it_can_be_emptied_and_then_filled_again(): void
    {
        $this->fill();
        $id = $this->demoId();

        $this->assertSame(0, $this->refill(['--clear-only' => true]), Artisan::output());
        foreach (['users', 'listings', 'transactions', 'events', 'polls', 'feed_activity'] as $table) {
            $this->assertSame(0, DB::table($table)->where('tenant_id', $id)->count(), $table);
        }
        $this->assertTrue(RegistrationPolicyService::getEffectivePolicy($id)['is_closed']);

        $this->assertSame(0, $this->refill(), Artisan::output());
        $this->assertGreaterThan(0, DB::table('users')->where('tenant_id', $id)->count());
    }

    // ------------------------------------------------------------ what it holds

    public function test_everything_that_names_the_town_uses_the_same_name(): void
    {
        $this->fill();
        $id = $this->demoId();
        $town = DemoCommunityPeople::TOWN;

        foreach ([
            ['tenants', 'location_name', $town],
            ['groups', 'name', "{$town} Gardeners"],
            ['vol_organizations', 'name', "{$town} Community Hall"],
            ['vol_organizations', 'name', "{$town} Community Radio"],
            ['vol_opportunities', 'location', $town],
            ['users', 'bio', "%{$town}%"],
            ['listings', 'description', "%{$town}%"],
            ['reviews', 'comment', "%{$town}%"],
            ['transactions', 'description', "%{$town}%"],
        ] as [$table, $column, $text]) {
            $rows = DB::table($table)->where($table === 'tenants' ? 'id' : 'tenant_id', $id)->where($column, 'like', $text);
            $this->assertTrue($rows->exists(), "{$table}.{$column} should say {$text}");
        }
        $this->assertSame(0, DB::table('users')->where('tenant_id', $id)->where('location', 'not like', "%, {$town}")->count(), 'Everybody lives in the town.');
    }

    public function test_it_reads_like_a_lived_in_timebank(): void
    {
        $this->fill();
        $id = $this->demoId();
        $count = static fn (string $table, array $where = []): int => DB::table($table)->where('tenant_id', $id)->where($where)->count();

        $this->assertGreaterThanOrEqual(30, $count('users', ['status' => 'active', 'is_approved' => 1]));
        $this->assertGreaterThanOrEqual(20, $count('listings', ['type' => 'offer', 'status' => 'active']));
        $this->assertGreaterThanOrEqual(10, $count('listings', ['type' => 'request', 'status' => 'active']));
        $this->assertGreaterThanOrEqual(60, $count('exchange_requests', ['status' => 'completed']));
        $this->assertGreaterThanOrEqual(30, $count('reviews', ['status' => 'approved']));
        $this->assertGreaterThanOrEqual(6, $count('groups', ['status' => 'active']));
        $this->assertGreaterThanOrEqual(15, $count('feed_posts'));
        $this->assertGreaterThanOrEqual(4, $count('vol_organizations', ['status' => 'active']));
        $this->assertGreaterThanOrEqual(3, $count('ideation_challenges'));
        $this->assertGreaterThanOrEqual(8, DB::table('events')->where('tenant_id', $id)->where('start_time', '>', now())->count());
        $this->assertGreaterThanOrEqual(3, DB::table('events')->where('tenant_id', $id)->where('end_time', '<', now())->count());

        $open = DB::table('polls')->where('tenant_id', $id)->where('is_active', 1)->where('end_date', '>', now())->count();
        $this->assertGreaterThanOrEqual(2, $open);
        $this->assertGreaterThan($open, $count('polls'), 'Some polls have finished, so results can be shown.');

        // Something for a coordinator to do.
        $this->assertGreaterThan(0, $count('users', ['is_approved' => 0]));
        $this->assertGreaterThan(0, $count('listings', ['moderation_status' => 'pending_review']));
        $this->assertGreaterThan(0, $count('vol_logs', ['status' => 'pending']));

        $this->assertSame(0, $count('user_skills', ['category_id' => null]), 'The skills directory shows only skills that have a category.');

        // Nothing on offer looks out of date or forgotten.
        $this->assertSame(0, DB::table('vol_opportunities')->where('tenant_id', $id)->where('start_date', '<', now()->toDateString())->count());
        $busy = DB::table('vol_logs')->where('tenant_id', $id)->where('status', 'approved')->distinct()->pluck('organization_id');
        $this->assertSame([], DB::table('vol_organizations')->where('tenant_id', $id)->where('status', 'active')->whereNotIn('id', $busy)->pluck('name')->all());
    }

    /** The coordinator's and the administrator's screens are part of a demonstration too. */
    public function test_the_staff_screens_have_something_on_them(): void
    {
        $this->fill();
        $id = $this->demoId();
        Sanctum::actingAs(User::withoutGlobalScopes()->where('email', 'coordinator@' . $this->slug . '.test')->firstOrFail());

        $dashboard = $this->get('/api/v2/admin/broker/dashboard', ['X-Tenant-ID' => (string) $id])->assertOk()->json('data');

        $this->assertSame([], $dashboard['_failed_metrics']);
        $this->assertTrue($dashboard['safeguarding_jurisdiction_configured'], 'Until it is set, a warning sits on every staff page.');
        foreach (['pending_exchanges', 'pending_members', 'unreviewed_messages', 'high_risk_listings', 'monitored_users',
            'vetting_review_requests', 'onboarding_safeguarding_flags', 'open_reports'] as $tile) {
            $this->assertGreaterThan(0, $dashboard[$tile], $tile);
        }
        $this->assertGreaterThan(0, $dashboard['my_week']['total']);
        $this->assertNotEmpty($dashboard['recent_activity']);
        foreach (['broker_review_archives', 'insurance_certificates', 'member_notes', 'coordinator_tasks', 'member_tags', 'newsletters'] as $table) {
            $this->assertGreaterThan(0, DB::table($table)->where('tenant_id', $id)->count(), $table);
        }
    }

    /** Some members have asked for extra support, so only people the community has checked may contact them. */
    public function test_the_presenters_can_contact_everyone_and_the_extra_support_is_real(): void
    {
        $this->fill();
        $id = $this->demoId();
        TenantContext::setById($id);
        $may = fn (int $from, int $to): bool => app(SafeguardingInteractionPolicy::class)->evaluateLocalContact($from, $to, $id)->status === SafeguardingInteractionDecision::ALLOW;

        $supported = DB::table('user_safeguarding_preferences')->where('tenant_id', $id)->pluck('consent_given_at', 'user_id');
        $checked = DB::table('member_vetting_attestations')->where('tenant_id', $id)->pluck('user_id');
        $this->assertGreaterThan(0, $supported->count());
        foreach ($supported as $person => $since) {
            foreach (['member', 'coordinator', 'administrator'] as $name) {
                $presenter = (int) DB::table('users')->where('email', $name . '@' . $this->slug . '.test')->value('id');
                $this->assertTrue($may($presenter, (int) $person), "{$name} to {$person}");
                $this->assertTrue($may((int) $person, $presenter), "{$person} to {$name}");
            }
            $stranger = (int) DB::table('users')->where('tenant_id', $id)->where('role', 'member')->where('is_approved', 1)
                ->whereNotIn('id', [...$checked->all(), ...$supported->keys()->all()])->value('id');
            $this->assertFalse($may($stranger, (int) $person), 'Somebody who has not been checked is stopped.');

            // Nobody unchecked has helped them since they asked, and the coordinator agreed to each exchange.
            $since = DB::table('exchange_requests')->where('tenant_id', $id)->where('created_at', '>', $since)
                ->where(fn ($query) => $query->where('requester_id', $person)->orWhere('provider_id', $person))->get();
            foreach ($since as $exchange) {
                $other = (int) $exchange->requester_id === (int) $person ? $exchange->provider_id : $exchange->requester_id;
                $this->assertContains((int) $other, $checked->map(fn ($user): int => (int) $user)->all());
                $this->assertTrue($exchange->status === 'pending_broker' || $exchange->broker_id !== null, "Exchange {$exchange->id}");
            }
        }
    }

    public function test_every_guide_can_be_downloaded(): void
    {
        $this->fill();
        Sanctum::actingAs(User::withoutGlobalScopes()->where('email', 'member@' . $this->slug . '.test')->firstOrFail());

        $guides = DB::table('resources')->where('tenant_id', $this->demoId())->pluck('title', 'id');
        $this->assertGreaterThanOrEqual(4, $guides->count());
        foreach ($guides as $id => $title) {
            $download = $this->get("/api/v2/resources/{$id}/download", ['X-Tenant-ID' => (string) $this->demoId()]);
            $download->assertOk();
            $this->assertStringStartsWith($title, $download->streamedContent());
        }
    }

    /** Opening a page checks for new badges, and a demonstration should not begin with a burst of them. */
    public function test_the_presenters_already_have_every_badge_they_have_earned(): void
    {
        $this->fill();
        $badges = fn (): array => DB::table('user_badges')->where('tenant_id', $this->demoId())->orderBy('id')->pluck('badge_key')->all();
        $before = $badges();

        TenantContext::setById($this->demoId());
        foreach (['member', 'coordinator', 'administrator'] as $name) {
            GamificationService::runAllBadgeChecks((int) DB::table('users')->where('email', $name . '@' . $this->slug . '.test')->value('id'));
        }

        $this->assertSame([], array_slice($badges(), count($before)));
    }

    public function test_the_time_credits_add_up(): void
    {
        $this->fill();
        $id = $this->demoId();

        $running = [];
        $given = 0.0;
        $credits = DB::table('transactions')->where('tenant_id', $id)->orderBy('created_at')->orderBy('id')->get();
        foreach ($credits as $credit) {
            $this->assertSame('completed', $credit->status);
            $this->assertGreaterThan(0, (float) $credit->amount);
            if ((int) $credit->sender_id === 0) {
                $given += (float) $credit->amount;
            } else {
                $running[$credit->sender_id] = round(($running[$credit->sender_id] ?? 0) - (float) $credit->amount, 2);
                $this->assertGreaterThanOrEqual(0, $running[$credit->sender_id], "Credit {$credit->id} spends hours that member did not have yet.");
            }
            $running[$credit->receiver_id] = round(($running[$credit->receiver_id] ?? 0) + (float) $credit->amount, 2);
        }

        $balances = DB::table('users')->where('tenant_id', $id)->pluck('balance', 'id');
        foreach ($balances as $userId => $balance) {
            $this->assertSame($running[$userId] ?? 0.0, (float) $balance, "Member {$userId}");
        }
        $this->assertSame(round($given, 2), round((float) $balances->sum(), 2), 'Hours are only moved between members, never made or lost.');

        // Each finished exchange moved exactly the hours both people agreed.
        $exchanges = DB::table('exchange_requests as e')->join('listings as l', 'l.id', '=', 'e.listing_id')
            ->leftJoin('transactions as t', 't.id', '=', 'e.transaction_id')
            ->where('e.tenant_id', $id)->where('e.status', 'completed')
            ->get(['e.*', 'l.type', 'l.user_id as owner', 't.sender_id', 't.receiver_id', 't.amount', 't.tenant_id as credit_tenant']);
        $this->assertSame($exchanges->count(), $credits->where('transaction_type', 'exchange')->count());
        foreach ($exchanges as $exchange) {
            [$helped, $helper] = $exchange->type === 'offer'
                ? [$exchange->requester_id, $exchange->provider_id]
                : [$exchange->provider_id, $exchange->requester_id];
            $this->assertSame((int) $exchange->owner, (int) $exchange->provider_id);
            $this->assertSame([(int) $helped, (int) $helper], [(int) $exchange->sender_id, (int) $exchange->receiver_id]);
            $this->assertSame((float) $exchange->final_hours, (float) $exchange->amount);
            $this->assertSame($id, (int) $exchange->credit_tenant);
        }
    }

    public function test_nobody_does_anything_before_they_joined(): void
    {
        $this->fill();

        foreach (['user_xp_log' => 'user_id', 'transactions' => 'receiver_id', 'group_members' => 'user_id', 'event_registrations' => 'user_id', 'comments' => 'user_id', 'messages' => 'sender_id'] as $table => $person) {
            $early = DB::table($table . ' as a')->join('users as u', 'u.id', '=', 'a.' . $person)
                ->where('a.tenant_id', $this->demoId())->whereColumn('a.created_at', '<', 'u.created_at')->pluck('u.first_name')->unique()->all();
            $this->assertSame([], $early, $table);
        }
    }

    /**
     * Run just after midnight on a day in the past: a date left to the database
     * would then be "now" on the real clock, which is later than this day.
     */
    public function test_every_date_follows_the_day_it_is_run(): void
    {
        $today = CarbonImmutable::parse('2025-03-10 00:05:00', 'UTC');
        $this->travelTo($today);

        $this->fill();
        $id = $this->demoId();

        $columns = DB::table('information_schema.COLUMNS as c')
            ->join('information_schema.COLUMNS as t', fn ($join) => $join->on('t.TABLE_SCHEMA', '=', 'c.TABLE_SCHEMA')->on('t.TABLE_NAME', '=', 'c.TABLE_NAME'))
            ->whereRaw('c.TABLE_SCHEMA = DATABASE()')
            ->where('t.COLUMN_NAME', 'tenant_id')
            ->whereIn('c.COLUMN_NAME', ['created_at', 'joined_at', 'completed_at', 'read_at', 'confirmed_at', 'awarded_at', 'last_active_at', 'last_login_at', 'closed_at'])
            ->get(['c.TABLE_NAME as table_name', 'c.COLUMN_NAME as column_name']);
        $tooLate = [];
        foreach ($columns as $column) {
            // Settings and the assistant's help pages come with every community and are dated by the database's own clock.
            if (! in_array($column->table_name, ['tenant_settings', 'ai_module_docs'], true)
                && DB::table($column->table_name)->where('tenant_id', $id)->where($column->column_name, '>', $today)->exists()) {
                $tooLate[] = "{$column->table_name}.{$column->column_name}";
            }
        }
        $this->assertSame([], $tooLate, 'These hold a date in the future.');

        $newest = CarbonImmutable::parse((string) DB::table('feed_activity')->where('tenant_id', $id)->max('created_at'), 'UTC');
        $this->assertLessThan(48, $newest->diffInHours($today));

        $next = CarbonImmutable::parse((string) DB::table('events')->where('tenant_id', $id)->where('start_time', '>', $today)->min('start_time'), 'UTC');
        $this->assertLessThan(7, $today->diffInDays($next));

        // An event called "Tuesday coffee morning" is on a Tuesday.
        $days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
        $checked = 0;
        foreach (DB::table('events')->where('tenant_id', $id)->get(['title', 'start_time', 'timezone']) as $event) {
            foreach ($days as $day) {
                if (str_contains($event->title, $day)) {
                    $starts = CarbonImmutable::parse($event->start_time, 'UTC')->setTimezone($event->timezone);
                    $this->assertSame($day, $starts->format('l'), $event->title);
                    $checked++;
                }
            }
        }
        $this->assertGreaterThan(0, $checked);
    }

    // ------------------------------------------------------------ who is in it

    public function test_nobody_can_join_and_only_the_presenters_can_sign_in(): void
    {
        $this->assertSame(0, $this->refill(['--create' => true]));
        $output = Artisan::output();
        $id = $this->demoId();

        $this->assertTrue(RegistrationPolicyService::getEffectivePolicy($id)['is_closed']);

        $withPassword = DB::table('users')->where('tenant_id', $id)
            ->where(fn ($query) => $query->whereNotNull('password_hash')->orWhereNotNull('password'))
            ->orderBy('email')->get(['email', 'password_hash', 'role', 'is_super_admin', 'is_tenant_super_admin', 'is_god']);
        $this->assertSame(
            ['administrator', 'coordinator', 'member'],
            $withPassword->map(fn (object $user): string => strstr($user->email, '@', true))->all(),
        );
        $this->assertSame(['admin', 'coordinator', 'member'], $withPassword->pluck('role')->all());
        $this->assertSame(0, (int) $withPassword->sum(fn (object $user): int => $user->is_super_admin + $user->is_tenant_super_admin + $user->is_god));

        $this->assertSame(1, preg_match('/password[^:]*:\s*(\S+)/i', $output, $found), $output);
        foreach ($withPassword as $user) {
            $this->assertTrue(Hash::check($found[1], $user->password_hash), $user->email);
        }

        // Signing in lands on the site, not on a page of terms to accept.
        $login = $this->postJson('/api/auth/login', [
            'email' => 'member@' . $this->slug . '.test', 'password' => $found[1],
        ], ['X-Tenant-ID' => (string) $id]);
        $login->assertOk()->assertJsonPath('success', true);
        $memberId = (int) DB::table('users')->where('email', 'member@' . $this->slug . '.test')->value('id');
        $this->assertSame([], \App\Services\LegalEnforcementService::pendingForEnforcement($memberId, $id));
    }

    public function test_a_visitor_is_told_at_once_that_it_is_a_demonstration(): void
    {
        $this->fill();

        $seen = $this->getJson('/api/v2/tenant/bootstrap?slug=' . $this->slug)->assertOk()->json('data');
        $top = collect($seen['landing_page_config']['sections'] ?? [])->firstWhere('id', 'hero')['content'] ?? [];

        $this->assertStringContainsStringIgnoringCase('demonstration', $top['badge_text'] ?? '');

        // The accessible site has no badge, and the public list of communities shows only a name and this line.
        $this->assertStringContainsStringIgnoringCase('demonstration', $seen['branding']['tagline'] ?? '');
    }

    public function test_every_contact_detail_is_one_that_can_never_reach_a_real_person(): void
    {
        $this->fill();

        foreach (DB::table('users')->where('tenant_id', $this->demoId())->get(['email', 'phone', 'avatar_url']) as $user) {
            $this->assertStringEndsWith('@' . $this->slug . '.test', $user->email);
            // Ofcom keeps these two ranges for drama: nobody is ever given one.
            $this->assertMatchesRegularExpression('/^(07700 900\d{3}|01632 960\d{3})$/', (string) $user->phone);
            $this->assertNull($user->avatar_url);
        }
        foreach (['vol_organizations', 'job_vacancies'] as $table) {
            foreach (DB::table($table)->where('tenant_id', $this->demoId())->pluck('contact_email') as $email) {
                $this->assertStringEndsWith('@' . $this->slug . '.test', (string) $email);
            }
        }
    }

    /** Surnames are for administrators, and the platform is for adults. */
    public function test_nothing_written_there_gives_a_surname_away_or_mentions_children(): void
    {
        $this->fill();
        $id = $this->demoId();
        $surnames = DB::table('users')->where('tenant_id', $id)->pluck('last_name')->unique()->all();
        $this->assertGreaterThan(20, count($surnames));
        $unwanted = '/\b(' . implode('|', array_map(fn (string $name): string => preg_quote($name, '/'), $surnames))
            . '|child(ren)?|kids?|teenagers?|toddlers?|school|homework|under[- ]18s?|caring community)\b/i';

        $texts = DB::table('challenge_ideas as i')->join('ideation_challenges as c', 'c.id', '=', 'i.challenge_id')
            ->where('c.tenant_id', $id)->get(['i.title', 'i.description'])->map(fn (object $row): string => implode(' ', (array) $row))->all();
        foreach (self::TEXT as $table => $columns) {
            foreach (DB::table($table)->where('tenant_id', $id)->get($columns) as $row) {
                $texts[] = implode(' ', array_filter((array) $row));
            }
        }

        $this->assertGreaterThan(200, count($texts));
        foreach ($texts as $text) {
            $this->assertDoesNotMatchRegularExpression($unwanted, $text);
        }
        $this->assertFalse($this->features($id)['caring_community']);
    }

    public function test_it_sends_nothing_to_anyone(): void
    {
        Mail::fake();
        Queue::fake();
        Http::fake();

        $this->fill();

        Mail::assertNothingOutgoing();
        Queue::assertNothingPushed();
        Http::assertNothingSent();
        $outgoing = DB::table('information_schema.COLUMNS')->whereRaw('TABLE_SCHEMA = DATABASE()')->where('COLUMN_NAME', 'tenant_id')
            ->where(function ($query): void {
                foreach (['notif', 'outbox', 'email', 'push', 'newsletter', 'deliver', 'webhook'] as $word) {
                    $query->orWhere('TABLE_NAME', 'like', '%' . $word . '%');
                }
            })->pluck('TABLE_NAME');
        $this->assertGreaterThan(20, $outgoing->count());
        foreach ($outgoing as $table) {
            // Old newsletters and drafts are there to look at. None is waiting to go.
            $rows = DB::table($table)->where('tenant_id', $this->demoId())
                ->when($table === 'newsletters', fn ($query) => $query->where(fn ($waiting) => $waiting->whereNotIn('status', ['draft', 'sent'])->orWhere('is_recurring', 1)->orWhere('ab_test_enabled', 1)));
            $this->assertSame(0, $rows->count(), $table);
        }

        // And the job that announces finished polls finds nothing left to say.
        Artisan::call('polls:process-lifecycle', ['--tenant' => $this->demoId()]);
        $this->assertSame(0, DB::table('notifications')->where('tenant_id', $this->demoId())->count());
    }

    // --------------------------------------------------------------- helpers

    /** @param array<string, mixed> $options */
    private function refill(array $options = [], ?string $slug = null): int
    {
        // The search index is shared with the development site, so tests leave it alone.
        return Artisan::call('tenant:refill-demo', ['slug' => $slug ?? $this->slug, '--skip-search' => true] + $options);
    }

    private function fill(?string $slug = null): void
    {
        $this->assertSame(0, $this->refill(['--create' => true], $slug), Artisan::output());
    }

    private function demoId(): int
    {
        return (int) DB::table('tenants')->where('slug', $this->slug)->value('id');
    }

    private function slugOf(int $tenantId): string
    {
        return (string) DB::table('tenants')->where('id', $tenantId)->value('slug');
    }

    /** @return list<string> every folder that can hold files for one community */
    private function uploads(int $id, string $slug): array
    {
        return [
            base_path("httpdocs/uploads/tenants/{$slug}"),
            base_path("httpdocs/uploads/{$id}"),
            base_path("httpdocs/uploads/posts/{$id}"),
            storage_path("app/public/tenant_{$id}"),
            storage_path("app/private/message-media/{$id}"),
            storage_path("app/private/groups/{$id}"),
            storage_path("app/private/job-applications/{$id}"),
            storage_path("app/private/volunteer-expenses/{$id}"),
        ];
    }

    private function ordinaryCommunity(int $parentId = 1): int
    {
        DB::table('tenants')->where('id', $parentId)->update(['allows_subtenants' => 1]);
        $result = TenantHierarchyService::createTenant(['name' => 'An ordinary timebank', 'slug' => 'ordinary-' . bin2hex(random_bytes(4))], $parentId);
        $this->assertTrue($result['success'], $result['error'] ?? '');

        return (int) $result['tenant_id'];
    }

    /** @return array<string, bool> */
    private function features(int $tenantId): array
    {
        return json_decode((string) DB::table('tenants')->where('id', $tenantId)->value('features'), true);
    }

    /** @return array<string, int> rows per table, for one community */
    private function rowCounts(int $tenantId): array
    {
        $counts = [];
        foreach ($this->tables() as $table => $columns) {
            if (in_array('tenant_id', $columns, true)) {
                $counts[$table] = DB::table($table)->where('tenant_id', $tenantId)->count();
            }
        }
        $counts['challenge_ideas'] = DB::table('challenge_ideas')
            ->whereIn('challenge_id', DB::table('ideation_challenges')->where('tenant_id', $tenantId)->select('id'))->count();

        return array_filter($counts);
    }

    /**
     * A count and a checksum of every row in the database that is not the
     * given community's (null: every row).
     *
     * A few tables have no community column (ideas, votes, menu items). There
     * the rows that existed at the start are compared: `$lastIds` remembers
     * where each of those tables ended, and anything after it is the demo's.
     *
     * @param array<string, int> $lastIds
     * @return array<string, string>
     */
    private function rowsOfEveryoneBut(?int $tenantId, array &$lastIds = []): array
    {
        $firstTime = $lastIds === [];
        $parts = [];
        foreach ($this->tables() as $table => $columns) {
            $where = '1 = 1';
            if (in_array('tenant_id', $columns, true)) {
                $where = $tenantId === null ? '1 = 1' : "(tenant_id IS NULL OR tenant_id <> {$tenantId})";
            } elseif (in_array('id', $columns, true)) {
                if ($firstTime) {
                    $lastIds[$table] = (int) DB::table($table)->max('id');
                }
                $where = 'id <= ' . $lastIds[$table];
            } else {
                continue;
            }
            $all = implode(', ', array_map(static fn (string $column): string => "`{$column}`", $columns));
            $parts[] = "SELECT '{$table}' AS t, COUNT(*) AS c, COALESCE(BIT_XOR(CRC32(CONCAT_WS('|', {$all}))), 0) AS s FROM `{$table}` WHERE {$where}";
        }

        $sums = [];
        foreach (array_chunk($parts, 40) as $chunk) {
            foreach (DB::select(implode(' UNION ALL ', $chunk)) as $row) {
                $sums[$row->t] = $row->c . ':' . $row->s;
            }
        }

        return $sums;
    }

    /** @return array<string, list<string>> columns of every table in the database */
    private function tables(): array
    {
        static $tables = null;

        return $tables ??= DB::table('information_schema.COLUMNS as c')
            ->join('information_schema.TABLES as t', fn ($join) => $join->on('t.TABLE_SCHEMA', '=', 'c.TABLE_SCHEMA')->on('t.TABLE_NAME', '=', 'c.TABLE_NAME'))
            ->whereRaw('c.TABLE_SCHEMA = DATABASE()')
            ->where('t.TABLE_TYPE', 'BASE TABLE')
            ->orderBy('c.ORDINAL_POSITION')
            ->get(['c.TABLE_NAME as table_name', 'c.COLUMN_NAME as column_name'])
            ->groupBy('table_name')
            ->map(fn ($rows) => $rows->pluck('column_name')->all())
            ->sortKeys()
            ->all();
    }
}
