<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Support\DemoCommunity;

use App\Services\AI\AiModuleDocsService;
use App\Services\GamificationService;
use App\Services\SafeguardingJurisdictionService;
use App\Services\SafeguardingPreferenceService;
use App\Services\SafeguardingSupportNeedsService;
use App\Services\TenantDefaultsSeeder;
use App\Services\TenantFeatureConfig;
use App\Services\TenantSettingsService;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use LogicException;

/**
 * Writes the made-up community in {@see DemoCommunityPeople},
 * {@see DemoCommunityLife} and {@see DemoCommunityDesk} into one demo community.
 *
 * 🔴 It writes rows directly and never through the services members use,
 * because those send emails, pushes and notifications. Every row goes through
 * {@see ready()}, which is the only place a community id is set.
 *
 * Lists on the site are ordered by id, so each kind of row is written oldest
 * first.
 */
final class DemoCommunityFiller
{
    private const ZONE = 'Europe/London';

    private const STARTING_CREDITS = 5.0;

    /** Off so that no scheduled job ever tries to write to a made-up person. */
    private const SILENT = [
        'email_messages' => 0, 'email_listings' => 0, 'email_digest' => 0, 'email_connections' => 0,
        'email_transactions' => 0, 'email_reviews' => 0, 'email_events' => 0, 'push_enabled' => 0,
        'push_campaigns_opted_in' => 0, 'push_show_message_preview' => 0, 'email_org_payments' => 0,
        'email_org_transfers' => 0, 'email_org_membership' => 0, 'email_org_admin' => 0,
        'email_gamification_digest' => 0, 'email_gamification_milestones' => 0,
    ];

    private readonly CarbonImmutable $now;

    /** @var array<string, array<string, int>> table => its column names, as keys */
    private array $columns = [];

    /** @var array<string, int> person => user id */
    private array $people = [];

    /** @var array<string, int> person => days since joining */
    private array $joined = [];

    /** @var array<string, array{id: int, owner: string, type: string, title: string}> */
    private array $listings = [];

    /** @var array<string, int> */
    private array $groups = [];

    /** @var array<string, int> "from to" => the first message between two people */
    private array $firstMessages = [];

    /** @var array<string, float> hours each person has, as the exchanges are written */
    private array $balance = [];

    /** @var array<string, int> */
    private array $points = [];

    /** @var array<string, array<string, list<array{0: CarbonImmutable, 1: float}>>> person => what they did => when, how much */
    private array $activity = [];

    /** @var array<string, true> pairs already connected */
    private array $connected = [];

    /** @var array<string, true> who has given hours to whom */
    private array $paid = [];

    /** @var array<string, string> file name => words, for the guides people can download */
    private array $guides = [];

    /** @var array<string, list<array<string, mixed>>> rows that nothing points at, waiting to be written together */
    private array $waiting = [];

    /** @var array<string, int> rows written per table */
    private array $written = [];

    public function __construct(private readonly int $tenantId, private readonly string $slug, private readonly DemoCommunityNumbers $numbers)
    {
        $this->now = CarbonImmutable::now('UTC');
    }

    /** The community's name, colours, switches and settings, and what every new community starts with. */
    public function setUp(): void
    {
        $name = DemoCommunityPeople::NAME;

        DB::table('tenants')->where('id', $this->tenantId)->update([
            'name' => $name,
            'tagline' => 'Neighbours helping neighbours (a demonstration)',
            'description' => $name . ' brings the people of ' . DemoCommunityPeople::TOWN . ' together to swap skills, favours and company. One hour of help earns one time credit, whatever you do with it. This is a demonstration: the town, the people and everything they say are made up.',
            'meta_title' => $name,
            'meta_description' => 'A demonstration community. The town, the people and everything they say are made up.',
            'contact_email' => $this->email('hello'),
            'contact_phone' => '01632 960100',
            'address' => DemoCommunityPeople::TOWN . ' Community Hall, Old Town',
            'location_name' => DemoCommunityPeople::TOWN,
            'country_code' => 'GB',
            'service_area' => 'local',
            'robots_directive' => 'noindex, nofollow',
            'features' => json_encode([
                // Left off: an unfinished module, other communities' members, and a paid identity check.
                'caring_community' => false,
                'federation' => false,
                'identity_verification' => false,
                // Off until a community chooses it. There are thank-you notes here to show on it.
                'community_thank_you_page' => true,
            ] + TenantFeatureConfig::FEATURE_DEFAULTS, JSON_THROW_ON_ERROR),
            'configuration' => json_encode([
                'primary_color' => '#15803d',
                'community_look' => 'meadow',
                'default_theme' => 'light',
            ], JSON_THROW_ON_ERROR),
            'allows_subtenants' => 0,
            'is_active' => 1,
            'updated_at' => $this->now,
        ]);

        $settings = app(TenantSettingsService::class);
        foreach ([
            // Nobody can join: the community is only ever shown, never used.
            ['registration_mode', 'closed', 'string'],
            ['general.registration_mode', 'closed', 'string'],
            ['admin_approval', 'true', 'boolean'],
            ['email_verification', 'true', 'boolean'],
            ['general.admin_approval', 'true', 'boolean'],
            ['general.email_verification', 'true', 'boolean'],
            ['general.maintenance_mode', 'false', 'boolean'],
            ['general.timezone', self::ZONE, 'string'],
            ['general.footer_text', 'A demonstration community. Everyone and everything here is made up.', 'string'],
            ['landing_page.config', json_encode(['sections' => [['id' => 'hero', 'type' => 'hero', 'enabled' => true, 'order' => 0, 'content' => [
                'badge_text' => 'A demonstration community',
                'headline_1' => 'Give an hour.',
                'headline_2' => 'Get an hour.',
                'subheadline' => 'Swap skills, favours and company with the people who live near you. One hour of help earns one time credit, whatever you do with it.',
            ]]]], JSON_THROW_ON_ERROR), 'json'],
            ['seo_auto_sitemap', '0', 'boolean'],
        ] as [$key, $value, $type]) {
            $settings->set($this->tenantId, $key, $value, $type);
        }

        TenantDefaultsSeeder::seedCategories($this->tenantId);
        TenantDefaultsSeeder::seedAttributes($this->tenantId);
        TenantDefaultsSeeder::seedMenus($this->tenantId);
        TenantDefaultsSeeder::seedStandardLegalDocuments($this->tenantId);
        (new AiModuleDocsService())->seedDefaultsForTenant($this->tenantId);
    }

    /**
     * @param string|null $passwordHash the password of the presenters' accounts, if they get one here; nobody else does
     * @return array<string, int> rows written per table
     */
    public function fill(?string $passwordHash): array
    {
        $this->addPeople($passwordHash);
        $this->addListings();
        $this->addCredits();
        $this->addOpenExchanges();
        $this->addGroups();
        $this->addEvents();
        $this->addPosts();
        $this->addPolls();
        $this->addIdeas();
        $this->addOrganisations();
        $this->addGoals();
        $this->addReading();
        $this->addConversations();
        $this->addSharedJobs();
        $this->addSafeguarding();
        $this->addMessageChecks();
        $this->addStaffRecords();
        $this->addPointsAndBadges();
        $this->writeWaiting();

        return $this->written;
    }

    /** The guides themselves. Called once the rows are safely saved. */
    public function writeFiles(): void
    {
        $folder = base_path("httpdocs/uploads/{$this->tenantId}/resources");
        foreach ($this->guides as $name => $words) {
            File::ensureDirectoryExists($folder);
            File::put("{$folder}/{$name}", $words);
        }
    }

    // ------------------------------------------------------------------ people

    private function addPeople(?string $passwordHash): void
    {
        $themes = [];
        foreach (DemoCommunityPeople::skillThemes() as $slug => [$name, $about, $skills]) {
            $themes += array_fill_keys($skills, $this->add('skill_categories', [
                'name' => $name, 'slug' => $slug, 'description' => $about, 'display_order' => count($themes), 'is_active' => 1, 'created_at' => $this->ago(700),
            ]));
        }

        $roles = array_flip(DemoCommunityPeople::PRESENTERS);
        $terms = DB::table('legal_documents as d')->join('legal_document_versions as v', 'v.id', '=', 'd.current_version_id')
            ->where('d.tenant_id', $this->tenantId)->get(['d.id', 'v.id as version_id', 'v.version_number']);
        $number = 0;

        foreach (DemoCommunityPeople::members() as $key => [$first, $last, $days, $area, $tagline, $bio, $offers, $wants, $free]) {
            $joined = $this->ago($days, '10:20');
            $seen = $this->ago(1 + $this->draw($key, 9), '19:10');
            $role = $roles[$key] ?? null;

            $id = $this->add('users', [
                'first_name' => $first, 'last_name' => $last, 'name' => "{$first} {$last}",
                'email' => $this->email($role ?? $key),
                'password_hash' => $role === null ? null : $passwordHash,
                'role' => match (rtrim((string) $role, '2')) {
                    'administrator' => 'admin', 'coordinator' => 'coordinator', default => 'member'
                },
                'status' => 'active', 'is_approved' => 1, 'is_verified' => 1, 'email_verified_at' => $joined,
                'onboarding_completed' => 1,
                'tagline' => $tagline, 'bio' => $bio,
                'skills' => implode(', ', $offers), 'interests' => implode(', ', $wants), 'availability' => $free,
                'location' => $area . ', ' . DemoCommunityPeople::TOWN,
                'phone' => $this->phone(++$number),
                'timezone' => self::ZONE, 'preferred_theme' => 'light', 'preferred_language' => 'en',
                'last_login_at' => $seen, 'last_active_at' => $seen,
                'created_at' => $joined,
            ] + $this->silent());

            $this->people[$key] = $id;
            $this->joined[$key] = $days;
            $this->balance[$key] = 0.0;
            $this->points[$key] = 0;
            $this->done($key, 'membership', $joined);

            foreach ([[$offers, 1, 0], [$wants, 0, 1]] as [$skills, $offering, $asking]) {
                foreach ($skills as $skill) {
                    $this->addLater('user_skills', [
                        'user_id' => $id, 'skill_name' => $skill, 'category_id' => $themes[$skill], 'is_offering' => $offering, 'is_requesting' => $asking,
                        'proficiency' => $offering === 1 ? ['intermediate', 'advanced', 'expert'][$this->draw($key . $skill, 3)] : 'beginner',
                        'created_at' => $joined,
                    ]);
                }
            }
            foreach ($terms as $document) {
                $this->addLater('user_legal_acceptances', [
                    'user_id' => $id, 'document_id' => $document->id, 'version_id' => $document->version_id,
                    'version_number' => $document->version_number, 'accepted_at' => $this->now, 'acceptance_method' => 'registration',
                ]);
            }
        }

        foreach (DemoCommunityPeople::waiting() as $key => [$first, $last, $days, $area, $bio]) {
            $asked = $this->ago($days, '20:15');
            $this->add('users', [
                'first_name' => $first, 'last_name' => $last, 'name' => "{$first} {$last}", 'email' => $this->email($key),
                'role' => 'member', 'status' => 'pending', 'is_approved' => 0, 'email_verified_at' => $asked,
                'bio' => $bio, 'location' => $area . ', ' . DemoCommunityPeople::TOWN, 'phone' => $this->phone(++$number),
                'timezone' => self::ZONE, 'preferred_theme' => 'light', 'preferred_language' => 'en', 'created_at' => $asked,
            ] + $this->silent());
        }
    }

    /** @return array<string, int|string> */
    private function silent(): array
    {
        return ['push_enabled' => 0, 'newsletter_opt_in' => 0, 'federation_optin' => 0, 'federation_notifications_enabled' => 0,
            'notification_preferences' => json_encode(self::SILENT, JSON_THROW_ON_ERROR)];
    }

    // ------------------------------------------------- listings, exchanges, hours

    private function addListings(): void
    {
        $categories = DB::table('categories')->where('tenant_id', $this->tenantId)->pluck('id', 'slug');
        $finished = [];
        foreach (DemoCommunityPeople::exchanges() as [$listing]) {
            $finished[$listing] = ($finished[$listing] ?? 0) + 1;
        }

        $listings = DemoCommunityPeople::listings();
        uasort($listings, static fn (array $a, array $b): int => $b[7] <=> $a[7]);
        foreach ($listings + ['to_check' => DemoCommunityPeople::listingToCheck()] as $key => [$type, $owner, $category, $title, $text, $hours, $where, $days, $tags]) {
            $posted = $this->ago($days, sprintf('%02d:%02d', 9 + $this->draw($key, 10), $this->draw($key . 'm', 60)));
            $waiting = $key === 'to_check';
            // A one-off request that somebody has met is closed, as its owner would close it.
            $met = $type === 'request' && ($finished[$key] ?? 0) === 1;

            $id = $this->add('listings', [
                'user_id' => $this->people[$owner], 'category_id' => $categories[$category], 'type' => $type,
                'title' => $title, 'description' => $text, 'location' => $this->area($owner),
                'service_type' => $where, 'hours_estimate' => $hours,
                'status' => $waiting ? 'pending' : ($met ? 'completed' : 'active'),
                'moderation_status' => $waiting ? 'pending_review' : 'approved',
                'view_count' => $waiting ? 0 : 6 + $this->draw($key . 'v', 60) + min(60, intdiv($days, 4)),
                'created_at' => $posted,
            ]);
            foreach ($tags as $tag) {
                $this->addLater('listing_skill_tags', ['listing_id' => $id, 'tag' => $tag]);
            }
            if ($waiting) {
                continue;
            }

            $this->listings[$key] = ['id' => $id, 'owner' => $owner, 'type' => $type, 'title' => $title];
            $this->feed('listing', $id, $owner, $posted, $title, $text, ['location' => $this->area($owner), 'listing_type' => $type]);
            $this->earn($owner, 'create_listing', "listing:{$id}", $posted);
            $this->done($owner, $type, $posted);
        }
    }

    /** Starting credits, finished exchanges and gifts, in the order they happened. */
    private function addCredits(): void
    {
        $moves = [];
        foreach ($this->joined as $person => $days) {
            $moves[] = [$this->ago($days, '10:25'), fn (CarbonImmutable $when) => $this->startingCredits($person, $when)];
        }
        foreach (DemoCommunityPeople::exchanges() as $exchange) {
            $moves[] = [$this->ago($exchange[3], '16:00'), fn (CarbonImmutable $when) => $this->finishedExchange($exchange, $when)];
        }
        foreach (DemoCommunityPeople::gifts() as [$from, $to, $hours, $days, $message]) {
            $moves[] = [$this->ago($days, '12:30'), fn (CarbonImmutable $when) => $this->move($from, $to, $hours, 'transfer', $message, $when)];
        }

        usort($moves, static fn (array $a, array $b): int => $a[0] <=> $b[0]);
        foreach ($moves as [$when, $move]) {
            $move($when);
        }
        foreach ($this->balance as $person => $hours) {
            DB::table('users')->where('tenant_id', $this->tenantId)->where('id', $this->people[$person])
                ->update(['balance' => $hours, 'updated_at' => $this->now]);
        }
    }

    private function startingCredits(string $person, CarbonImmutable $when): void
    {
        $this->balance[$person] += self::STARTING_CREDITS;
        $this->add('transactions', [
            'sender_id' => 0, 'receiver_id' => $this->people[$person], 'amount' => self::STARTING_CREDITS,
            'description' => 'Starting balance credit', 'transaction_type' => 'starting_balance', 'status' => 'completed', 'created_at' => $when,
        ]);
    }

    private function move(string $from, string $to, float $hours, string $type, string $description, CarbonImmutable $when, ?int $listing = null): int
    {
        if ($this->balance[$from] < $hours) {
            throw new LogicException("{$from} cannot give {$to} {$hours} hours on {$when->toDateString()}: only {$this->balance[$from]} left. Change the made-up exchanges.");
        }
        $this->balance[$from] -= $hours;
        $this->balance[$to] += $hours;
        $this->done($from, 'transaction', $when);
        $this->done($to, 'transaction', $when);
        $this->done($from, 'spend', $when, $hours);
        $this->done($to, 'earn', $when, $hours);
        if (! isset($this->paid["{$from} {$to}"])) {
            $this->paid["{$from} {$to}"] = true;
            $this->done($from, 'diversity', $when);
        }

        return $this->add('transactions', [
            'sender_id' => $this->people[$from], 'receiver_id' => $this->people[$to], 'amount' => $hours, 'listing_id' => $listing,
            'description' => $description, 'transaction_type' => $type, 'status' => 'completed', 'created_at' => $when,
        ]);
    }

    /** @param array{0: string, 1: string, 2: float, 3: int, 4?: string, 5?: string} $exchange */
    private function finishedExchange(array $exchange, CarbonImmutable $when): void
    {
        [$key, $other, $hours, $days] = $exchange;
        $listing = $this->listings[$key];
        $owner = $listing['owner'];
        [$helped, $helper] = $listing['type'] === 'offer' ? [$other, $owner] : [$owner, $other];

        $id = $this->exchange($key, $other, $hours, $days + 4, 'completed', null, $when, [
            'requester_confirmed_at' => $when->subMinutes(40), 'requester_confirmed_hours' => $hours,
            'provider_confirmed_at' => $when, 'provider_confirmed_hours' => $hours,
            'final_hours' => $hours, 'completed_at' => $when,
        ]);
        $this->accepted($id, $key, $other, $this->ago($days + 3, '18:05'));
        $this->history($id, 'status_changed', $owner, 'provider', 'accepted', 'pending_confirmation', $when->subMinutes(50));
        $this->history($id, 'requester_confirmed', $other, 'requester', null, null, $when->subMinutes(40), "Confirmed {$hours} hours");
        $this->history($id, 'provider_confirmed', $owner, 'provider', null, null, $when, "Confirmed {$hours} hours");
        $this->history($id, 'status_changed', $owner, 'provider', 'pending_confirmation', 'completed', $when);

        $transaction = $this->move($helped, $helper, $hours, 'exchange', "Exchange #{$id} for listing: {$listing['title']}", $when, $listing['id']);
        DB::table('exchange_requests')->where('tenant_id', $this->tenantId)->where('id', $id)
            ->update(['transaction_id' => $transaction, 'updated_at' => $when]);

        foreach ([$helped, $helper] as $person) {
            $this->earn($person, 'complete_transaction', "exchange:{$id}", $when);
        }
        if (isset($exchange[4])) {
            $this->review($helped, $helper, $exchange[4], $transaction, $when->addHours(3));
            $this->connect($helped, $helper, $when->addHours(4));
        }
        if (isset($exchange[5])) {
            $this->review($helper, $helped, $exchange[5], $transaction, $when->addHours(5));
        }
    }

    /** @param string $words the star rating, a space and the comment */
    private function review(string $from, string $about, string $words, int $transaction, CarbonImmutable $when): void
    {
        [$stars, $comment] = [(int) $words[0], substr($words, 2)];
        $id = $this->add('reviews', [
            'reviewer_id' => $this->people[$from], 'receiver_id' => $this->people[$about], 'transaction_id' => $transaction,
            'reviewer_tenant_id' => $this->tenantId, 'receiver_tenant_id' => $this->tenantId,
            'rating' => $stars, 'comment' => $comment, 'review_type' => 'local', 'status' => 'approved', 'show_cross_tenant' => 0,
            // Marked as dealt with, so the job that tells people about new reviews leaves them alone.
            'notification_sent_at' => $when, 'email_skipped_at' => $when, 'created_at' => $when,
        ]);
        $this->feed('review', $id, $from, $when, null, $comment, ['rating' => $stars, 'receiver_id' => $this->people[$about]]);
        $this->earn($from, 'leave_review', "review:{$id}", $when);
        $this->done($from, 'review_given', $when);
        if ($stars === 5) {
            $this->done($about, '5star', $when);
        }
    }

    private function addOpenExchanges(): void
    {
        foreach (DemoCommunityPeople::openExchanges() as [$key, $other, $hours, $days, $status, $message, $in]) {
            $owner = $this->listings[$key]['owner'];
            $answered = $this->ago(max(1, $days - 1), '18:20');
            $extra = match ($status) {
                'cancelled' => ['cancelled_at' => $answered, 'cancelled_by' => $this->people[$other], 'cancellation_reason' => 'Got it working after all. It was not plugged in.'],
                'pending_confirmation' => ['requester_confirmed_at' => $answered, 'requester_confirmed_hours' => $hours],
                default => [],
            };
            $id = $this->exchange($key, $other, $hours, $days, $status, $message, $answered, $extra
                + ['proposed_date' => $in === null ? null : $this->now->addDays($in)->toDateString()]);
            if ($status === 'cancelled') {
                $this->history($id, 'status_changed', $other, 'requester', 'pending_provider', $status, $answered);
            } elseif ($status === 'pending_broker') {
                $this->history($id, 'status_changed', $owner, 'provider', 'pending_provider', $status, $answered);
            } elseif ($status !== 'pending_provider') {
                $this->accepted($id, $key, $other, $status === 'accepted' ? $answered : $answered->subHours(20));
                if ($status !== 'accepted') {
                    $this->history($id, 'status_changed', $owner, 'provider', 'accepted', $status, $answered);
                }
            }
        }
    }

    /** @param array<string, mixed> $extra */
    private function exchange(string $key, string $other, float $hours, int $days, string $status, ?string $message, CarbonImmutable $changed, array $extra): int
    {
        $asked = $this->ago($days, '09:35');
        $id = $this->add('exchange_requests', $extra + [
            'listing_id' => $this->listings[$key]['id'],
            'requester_id' => $this->people[$other], 'provider_id' => $this->people[$this->listings[$key]['owner']],
            'proposed_hours' => $hours, 'requester_notes' => $message, 'status' => $status,
            'created_at' => $asked, 'updated_at' => $changed,
        ]);
        $this->history($id, 'request_created', $other, 'requester', null, 'pending_provider', $asked);

        return $id;
    }

    /** The other person says yes. Where care is needed, the coordinator then has to agree as well. */
    private function accepted(int $exchange, string $key, string $other, CarbonImmutable $when): void
    {
        $owner = $this->listings[$key]['owner'];
        $asked = array_map(fn (array $support): CarbonImmutable => $this->ago($support[0], '11:20'), array_intersect_key(DemoCommunityDesk::support(), [$owner => 1, $other => 1]));
        if (! isset(DemoCommunityDesk::careful()[$key]) && array_filter($asked, static fn (CarbonImmutable $since): bool => $when > $since) === []) {
            $this->history($exchange, 'status_changed', $owner, 'provider', 'pending_provider', 'accepted', $when);

            return;
        }

        $agreed = $when->addHours(16);
        $this->history($exchange, 'status_changed', $owner, 'provider', 'pending_provider', 'pending_broker', $when);
        $this->history($exchange, 'status_changed', 'bernadette', 'broker', 'pending_broker', 'accepted', $agreed, 'Broker approved');
        DB::table('exchange_requests')->where('tenant_id', $this->tenantId)->where('id', $exchange)->update(['broker_id' => $this->people['bernadette'], 'updated_at' => $agreed]);
        $this->audit('bernadette', 'exchange_approved', ['exchange_id' => $exchange, 'notes' => ''], $agreed);
    }

    private function history(int $exchange, string $action, string $person, string $role, ?string $old, ?string $new, CarbonImmutable $when, ?string $notes = null): void
    {
        $this->addLater('exchange_history', [
            'exchange_id' => $exchange, 'action' => $action, 'actor_id' => $this->people[$person], 'actor_role' => $role,
            'old_status' => $old, 'new_status' => $new, 'notes' => $notes, 'created_at' => $when,
        ]);
    }

    // -------------------------------------------------------- groups and events

    private function addGroups(): void
    {
        $types = [];
        foreach (DemoCommunityLife::groupTypes() as $slug => [$name, $about, $colour]) {
            $types[$slug] = $this->add('group_types', [
                'slug' => $slug, 'name' => $name, 'description' => $about, 'color' => $colour,
                'sort_order' => count($types), 'is_active' => 1, 'created_at' => $this->ago(700),
            ]);
        }

        $groups = DemoCommunityLife::groups();
        uasort($groups, static fn (array $a, array $b): int => $b[4] <=> $a[4]);
        foreach ($groups as $key => [$name, $type, $private, $owner, $days, $place, $about, $members, $asking, $featured, $notice, $talks]) {
            $began = $this->ago($days, '11:00');
            $id = $this->groups[$key] = $this->add('groups', [
                'owner_id' => $this->people[$owner], 'creator_id' => $this->people[$owner], 'type_id' => $types[$type],
                'name' => $name, 'slug' => $this->slug($name), 'description' => $about, 'location' => $place,
                'visibility' => $private ? 'private' : 'public', 'is_featured' => $featured ? 1 : 0, 'is_active' => 1, 'status' => 'active',
                'cached_member_count' => 1 + count($members), 'federated_visibility' => 'none', 'created_at' => $began,
            ]);
            $this->joinGroup($id, $owner, 'owner', 'active', $began);
            $this->earn($owner, 'create_group', "group:{$id}", $began);
            $this->done($owner, 'group_create', $began);
            $this->done($owner, 'group_join', $began);   // leading a group counts as being in it

            foreach ($members as $i => $person) {
                // Nobody joins a group before they joined the timebank.
                $when = $this->ago(max(1, min($days - 5 - $i * 9, $this->joined[$person] - 3)), '18:00');
                $this->joinGroup($id, $person, 'member', 'active', $when);
                $this->earn($person, 'join_group', "group:{$id}", $when);
                $this->done($person, 'group_join', $when);
            }
            foreach ($asking as $person) {
                $this->joinGroup($id, $person, 'member', 'pending', $this->ago(2, '13:00'));
            }
            if ($notice !== null) {
                $when = $this->ago(12, '09:00');
                $this->addLater('group_announcements', ['group_id' => $id, 'created_by' => $this->people[$owner], 'title' => $notice[0], 'content' => $notice[1], 'is_pinned' => 1, 'created_at' => $when]);
            }
            foreach (array_reverse($talks) as [$author, $ago, $title, $text, $replies]) {
                $this->discussion($id, $private, $author, $ago, $title, $text, $replies);
            }
        }
    }

    private function joinGroup(int $group, string $person, string $role, string $status, CarbonImmutable $when): void
    {
        $this->addLater('group_members', ['group_id' => $group, 'user_id' => $this->people[$person], 'role' => $role, 'status' => $status, 'joined_at' => $when, 'created_at' => $when]);
    }

    /** @param list<array{0: string, 1: string}> $replies */
    private function discussion(int $group, bool $private, string $author, int $days, string $title, string $text, array $replies): void
    {
        $when = $this->ago($days, '12:10');
        $last = $when->addMinutes(47 * count($replies));
        $id = $this->add('group_discussions', ['group_id' => $group, 'user_id' => $this->people[$author], 'title' => $title, 'created_at' => $when, 'updated_at' => $last]);
        foreach ([[$author, $text], ...$replies] as $i => [$person, $words]) {
            $this->addLater('group_posts', ['discussion_id' => $id, 'user_id' => $this->people[$person], 'content' => $words, 'created_at' => $when->addMinutes(47 * $i)]);
        }
        if (! $private) {
            $this->feed('discussion', $id, $author, $when, $title, $text, [], $group);
        }
    }

    private function addEvents(): void
    {
        $categories = [];
        foreach (DemoCommunityLife::eventCategories() as $slug => $name) {
            $categories[$slug] = $this->add('categories', ['slug' => $slug, 'name' => $name, 'type' => 'event', 'sort_order' => 20 + count($categories), 'created_at' => $this->ago(700)]);
        }

        $events = [];
        foreach (DemoCommunityLife::events() as $event) {
            foreach ($event[3] as $week) {
                $events[] = [$this->onDay($event[2], $week, $event[4]), $week, $event];
            }
        }
        usort($events, static fn (array $a, array $b): int => $a[0] <=> $b[0]);
        $shown = [];

        foreach ($events as [$start, $week, [$title, $text, , , , $minutes, $place, $organiser, $category, $places, $going, $group, $online]]) {
            $past = $week < 0;
            $until = (int) $this->now->diffInDays($start);
            $added = $this->ago(max(2, 30 - $until), '10:45');
            $id = $this->add('events', [
                'user_id' => $this->people[$organiser], 'group_id' => $group === null ? null : $this->groups[$group],
                'category_id' => $categories[$category], 'title' => $title, 'description' => $text, 'location' => $place,
                'start_time' => $start, 'start_date' => $start, 'end_time' => $start->addMinutes($minutes),
                'timezone' => self::ZONE, 'timezone_source' => 'tenant_setting', 'all_day' => 0, 'max_attendees' => $places,
                'is_online' => $online ? 1 : 0, 'online_link' => $online ? 'https://video.' . $this->slug . '.test/time-credits' : null,
                'accessibility_step_free' => $online ? null : 1, 'accessibility_toilet' => $online || $category === 'event-outdoors' ? null : 1,
                'accessibility_seating' => $online ? null : 1, 'accessibility_parking' => $online ? null : 1,
                'status' => $past ? 'completed' : 'active', 'publication_status' => 'published', 'operational_status' => $past ? 'completed' : 'scheduled',
                'lifecycle_version' => 1, 'calendar_sequence' => 0, 'publication_status_changed_at' => $added,
                'federated_visibility' => 'none', 'created_at' => $added,
            ]);
            DB::table('events')->where('tenant_id', $this->tenantId)->where('id', $id)
                ->update(['occurrence_key' => "event:{$this->tenantId}:{$id}", 'updated_at' => $added]);
            $this->earn($organiser, 'create_event', "event:{$id}", $added);
            $this->done($organiser, 'event_host', $added);
            if (! $past && ! isset($shown[$title])) {
                $shown[$title] = true;
                $this->feed('event', $id, $organiser, $added, $title, $text, ['start_date' => $start->toDateTimeString(), 'location' => $place]);
            }

            // The members the presenters sign in as go to these, and are free to book the others on screen.
            $presenting = [DemoCommunityPeople::PRESENTERS['member'], DemoCommunityPeople::PRESENTERS['member2']];
            $always = in_array($title, ['Tuesday coffee morning', 'Sunday walk by the canal', 'Monthly social and quiz'], true) ? $presenting : [];
            foreach ($this->pick($title . $week, $going, $past ? 7 - $until : 1, [$organiser, ...$presenting], $always) as $i => $person) {
                $booked = $this->ago(max(1, min(28 - $until - $i, $this->joined[$person] - 1)), '20:30');
                $this->addLater('event_rsvps', ['event_id' => $id, 'user_id' => $this->people[$person], 'status' => $past ? 'attended' : 'going', 'is_federated' => 0, 'checked_in_at' => $past ? $start : null, 'created_at' => $booked]);
                $this->addLater('event_registrations', [
                    'event_id' => $id, 'user_id' => $this->people[$person], 'capacity_pool_key' => 'event', 'registration_state' => 'confirmed',
                    'registration_version' => 1, 'party_size' => 1, 'state_changed_at' => $booked, 'state_changed_by' => $this->people[$person],
                    'confirmed_at' => $booked, 'created_at' => $booked,
                ]);
                if ($past) {
                    $this->earn($person, 'attend_event', "event:{$id}", $start);
                    $this->done($person, 'event_attend', $start);
                }
            }
        }
    }

    // ------------------------------------------------- posts, polls and ideas

    private function addPosts(): void
    {
        foreach (array_reverse(DemoCommunityLife::posts()) as $post) {
            [$author, $days, $time, $text, $likes, $comments] = $post;
            $notice = $post[6] ?? false;
            $when = $this->ago($days, $time);
            $id = $this->add('feed_posts', [
                'user_id' => $this->people[$author], 'content' => $text, 'visibility' => 'public', 'publish_status' => 'published', 'type' => 'post',
                'likes_count' => $likes, 'is_official' => $notice ? 1 : 0, 'is_pinned' => $notice ? 1 : 0, 'views_count' => 20 + $likes * 3, 'created_at' => $when,
            ]);
            $this->feed('post', $id, $author, $when, null, $text);
            $this->earn($author, 'create_post', "post:{$id}", $when);
            $this->done($author, 'post', $when);
            $this->like('post', $id, $likes, $days, $when, $author);
            foreach ($comments as $i => [$person, $words]) {
                $this->addLater('comments', ['user_id' => $this->people[$person], 'target_type' => 'post', 'target_id' => $id, 'content' => $words, 'created_at' => $when->addMinutes(23 * ($i + 1))]);
            }
        }
    }

    private function like(string $type, int $id, int $likes, int $days, CarbonImmutable $when, string $author): void
    {
        foreach ($this->pick("{$type} {$author} {$days}", $likes, $days, [$author]) as $i => $person) {
            $this->addLater('reactions', [
                'user_id' => $this->people[$person], 'target_type' => $type, 'target_id' => $id,
                'emoji' => ['like', 'love', 'like', 'clap', 'love', 'laugh', 'like', 'celebrate'][$this->draw($person . $days, 8)],
                'created_at' => $when->addMinutes(5 + 7 * $i),
            ]);
        }
    }

    private function addPolls(): void
    {
        foreach (DemoCommunityLife::polls() as [$question, $more, $category, $ranked, $author, $days, $closes, $choices]) {
            $asked = $this->ago($days, '10:10');
            $closed = $closes < 0;
            $end = $closed ? $this->ago(-$closes, '20:00') : $this->now->setTimezone(self::ZONE)->startOfDay()->addDays($closes)->setTime(20, 0)->utc();
            $poll = $this->add('polls', [
                'user_id' => $this->people[$author], 'question' => $question, 'description' => $more, 'category' => $category,
                'poll_type' => $ranked ? 'ranked' : 'standard', 'end_date' => $end, 'is_active' => $closed ? 0 : 1, 'closed_at' => $closed ? $end : null,
                // Marked as sent, so the job that announces results and deadlines leaves it alone.
                'results_notified_at' => $closed ? $end : $asked, 'closing_reminder_sent_at' => $asked, 'created_at' => $asked,
            ]);
            $this->feed('poll', $poll, $author, $asked, $question, $more);

            $options = [];
            foreach ($choices as $label => $votes) {
                $options[$label] = $this->add('poll_options', ['poll_id' => $poll, 'label' => $label, 'votes' => $ranked ? 0 : $votes]);
            }
            // The presenters have not voted in an open poll, so they can do it on screen.
            $left = $closed ? [] : array_values(DemoCommunityPeople::PRESENTERS);
            $voters = $this->pick($question, $ranked ? 14 : array_sum($choices), $days, $left);
            foreach ($voters as $i => $person) {
                $when = $asked->addMinutes(31 * ($i + 1));
                if ($ranked) {
                    $order = $choices;
                    foreach (array_keys($order) as $label) {
                        $order[$label] += $this->draw($person . $label, 30) / 10;
                    }
                    arsort($order);
                    foreach (array_keys($order) as $place => $label) {
                        $this->addLater('poll_rankings', ['poll_id' => $poll, 'user_id' => $this->people[$person], 'option_id' => $options[$label], 'rank' => $place + 1, 'created_at' => $when]);
                    }
                } else {
                    $label = array_key_first($choices);
                    $choices[$label]--;
                    $this->addLater('poll_votes', ['poll_id' => $poll, 'option_id' => $options[$label], 'user_id' => $this->people[$person], 'created_at' => $when]);
                    $choices = array_filter($choices);
                }
                $this->earn($person, 'vote_poll', "poll:{$poll}", $when);
            }
        }
    }

    private function addIdeas(): void
    {
        $categories = [];
        foreach (DemoCommunityLife::ideaCategories() as $slug => [$name, $colour]) {
            $categories[$slug] = [$name, $this->add('challenge_categories', ['slug' => $slug, 'name' => $name, 'color' => $colour, 'sort_order' => count($categories), 'created_at' => $this->ago(700)])];
        }

        foreach (DemoCommunityLife::challenges() as [$title, $text, $category, $status, $author, $days, $ideasBy, $votesBy, $prize, $tags, $views, $featured, $ideas, $outcome]) {
            $asked = $this->ago($days, '11:30');
            $deadline = fn (int $day): CarbonImmutable => $this->now->setTimezone(self::ZONE)->startOfDay()->addDays($day)->setTime(20, 0)->utc();
            $challenge = $this->add('ideation_challenges', [
                'user_id' => $this->people[$author], 'title' => $title, 'description' => $text,
                'category' => $categories[$category][0], 'category_id' => $categories[$category][1], 'status' => $status,
                'submission_deadline' => $deadline($ideasBy), 'voting_deadline' => $deadline($votesBy), 'prize_description' => $prize,
                'tags' => json_encode($tags, JSON_THROW_ON_ERROR), 'views_count' => $views, 'is_featured' => $featured ? 1 : 0, 'ideas_count' => count($ideas),
                'created_at' => $asked,
            ]);
            $this->feed('challenge', $challenge, $author, $asked, $title, $text, ['submission_deadline' => $deadline($ideasBy)->toDateTimeString(), 'ideas_count' => count($ideas)]);

            $winner = null;
            foreach ($ideas as $i => [$person, $name, $about, $votes, $state, $comments]) {
                $day = max(1, $days - 2 - $i);
                $when = $this->ago($day, '13:15');
                $idea = $this->add('challenge_ideas', [
                    'challenge_id' => $challenge, 'user_id' => $this->people[$person], 'title' => $name, 'description' => $about,
                    'votes_count' => $votes, 'comments_count' => count($comments), 'status' => $state, 'created_at' => $when,
                ]);
                $winner = $state === 'winner' ? $idea : $winner;
                $left = $status === 'closed' ? [$person] : [$person, ...array_values(DemoCommunityPeople::PRESENTERS)];
                foreach ($this->pick($name, $votes, $days, $left) as $n => $voter) {
                    $this->addLater('challenge_idea_votes', ['idea_id' => $idea, 'user_id' => $this->people[$voter], 'created_at' => $when->addMinutes(19 * ($n + 1))]);
                }
                foreach ($comments as $n => [$who, $words]) {
                    $this->addLater('challenge_idea_comments', ['idea_id' => $idea, 'user_id' => $this->people[$who], 'body' => $words, 'created_at' => $when->addMinutes(52 * ($n + 1))]);
                }
            }
            if ($outcome !== null) {
                $this->add('challenge_outcomes', ['challenge_id' => $challenge, 'winning_idea_id' => $winner, 'status' => 'implemented', 'impact_description' => $outcome, 'created_at' => $this->ago(70, '10:00')]);
            }
        }
    }

    // ------------------------------------- organisations, goals, things to read

    private function addOrganisations(): void
    {
        $organisations = [];
        foreach (DemoCommunityLife::organisations() as $key => [$name, $about, $address, $owner, $meets, $days, $status, $roles, $given, $reviews]) {
            $began = $this->ago($days, '09:50');
            $org = $organisations[$key] = $this->add('vol_organizations', [
                'user_id' => $this->people[$owner], 'name' => $name, 'slug' => $this->slug($name), 'description' => $about,
                'contact_email' => $this->email($address), 'status' => $status, 'meeting_schedule' => $meets, 'auto_pay_enabled' => 0, 'balance' => 0, 'created_at' => $began,
            ]);
            $team = [$owner => ['owner', $began]];
            $this->done($owner, 'vol_org', $began);

            $opportunities = [];
            foreach ($roles as [$title, $text, $place, $skills, $starts, $applications, $shifts]) {
                $posted = $this->ago(max(3, 14 - $starts), '10:35');
                $opportunity = $opportunities[] = $this->add('vol_opportunities', [
                    'organization_id' => $org, 'created_by' => $this->people[$owner], 'title' => $title, 'description' => $text, 'location' => $place,
                    'skills_needed' => $skills, 'start_date' => $starts > 0 ? $this->now->addDays($starts)->toDateString() : null, 'is_active' => 1, 'status' => 'open',
                    'credits_offered' => 0, 'federated_visibility' => 'none', 'created_at' => $posted,
                ]);
                $this->feed('volunteer', $opportunity, $owner, $posted, $title, $text, ['credits_offered' => 0, 'organization' => $name]);
                foreach ($applications as [$person, $answer, $message]) {
                    $when = $answer === 'pending' ? $this->ago(3, '19:25') : $this->ago(max(2, min(10 - $starts, $this->joined[$person] - 4)), '19:25');
                    $this->add('vol_applications', ['opportunity_id' => $opportunity, 'user_id' => $this->people[$person], 'status' => $answer, 'message' => $message, 'created_at' => $when]);
                    if ($answer === 'approved') {
                        $team += [$person => ['member', $when->addHours(2)]];
                    }
                }
                foreach ($shifts as [$weekday, $week, $time, $hours, $people]) {
                    $start = $this->onDay($weekday, $week, $time);
                    $this->addLater('vol_shifts', ['opportunity_id' => $opportunity, 'start_time' => $start, 'end_time' => $start->addMinutes((int) ($hours * 60)), 'capacity' => $people, 'created_at' => $posted]);
                }
            }
            foreach ($team as $person => [$role, $when]) {
                $this->addLater('org_members', ['organization_id' => $org, 'org_type' => 'volunteer', 'user_id' => $this->people[$person], 'role' => $role, 'status' => 'active', 'created_at' => $when]);
            }

            usort($given, static fn (array $a, array $b): int => $b[3] <=> $a[3]);
            foreach ($given as [$person, $role, $hours, $ago, $what, $answer]) {
                $when = $this->ago($ago, '18:30');
                $log = $this->add('vol_logs', [
                    'user_id' => $this->people[$person], 'organization_id' => $org, 'opportunity_id' => $opportunities[$role],
                    'date_logged' => $when->toDateString(), 'hours' => $hours, 'description' => $what, 'status' => $answer, 'created_at' => $when,
                ]);
                if ($answer === 'approved') {
                    $this->done($person, 'vol', $when, $hours);
                    $this->earn($person, 'volunteer_hour', "vol_log:{$log}", $when, (int) $hours);
                }
            }
            foreach ($reviews as $i => [$person, $stars, $words]) {
                $this->addLater('vol_reviews', ['reviewer_id' => $this->people[$person], 'target_type' => 'organization', 'target_id' => $org, 'rating' => $stars, 'comment' => $words, 'approved' => 1, 'created_at' => $this->ago(33 + 11 * $i, '15:30')]);
            }
        }

        foreach (DemoCommunityLife::vacancies() as [$title, $line, $text, $type, $commitment, $category, $skills, $hours, $credits, $low, $high, $org, $author, $days, $closes]) {
            $posted = $this->ago($days, '11:15');
            $vacancy = $this->add('job_vacancies', [
                'user_id' => $this->people[$author], 'organization_id' => $organisations[$org], 'title' => $title, 'tagline' => $line, 'description' => $text,
                'type' => $type, 'commitment' => $commitment, 'category' => $category, 'skills_required' => $skills, 'hours_per_week' => $hours, 'time_credits' => $credits,
                'salary_min' => $low, 'salary_max' => $high, 'salary_type' => $low === null ? null : 'hourly', 'salary_currency' => $low === null ? null : 'GBP',
                'location' => DemoCommunityPeople::TOWN, 'contact_email' => $this->email($org), 'deadline' => $this->now->addDays($closes), 'status' => 'open',
                'moderation_status' => 'approved', 'views_count' => 18 + $this->draw($title, 40), 'applications_count' => $type === 'timebank' ? 1 : 0, 'created_at' => $posted,
            ]);
            $this->feed('job', $vacancy, $author, $posted, $title, $text, ['job_type' => $type, 'commitment' => $commitment]);
            if ($type === 'timebank') {
                $this->add('job_vacancy_applications', ['vacancy_id' => $vacancy, 'user_id' => $this->people['janice'], 'message' => 'I would love to. I have some ideas for the lettering already.', 'status' => 'applied', 'stage' => 'applied', 'created_at' => $this->ago(8, '14:40')]);
            }
        }
    }

    private function addGoals(): void
    {
        $goals = DemoCommunityLife::goals();
        usort($goals, static fn (array $a, array $b): int => $b[5] <=> $a[5]);
        foreach ($goals as [$person, $title, $text, $reached, $target, $days, $by, $finished, $checkins]) {
            $set = $this->ago($days, '09:05');
            $last = $this->ago($checkins[count($checkins) - 1][0], '20:40');
            $goal = $this->add('goals', [
                'user_id' => $this->people[$person], 'title' => $title, 'description' => $text, 'current_value' => $reached, 'target_value' => $target,
                'deadline' => $this->now->addDays($by)->toDateString(), 'is_public' => 1, 'status' => $finished ? 'completed' : 'active', 'completed_at' => $finished ? $last : null,
                'last_checkin_at' => $last, 'created_at' => $set,
            ]);
            $this->feed('goal', $goal, $person, $set, $title, $text);
            foreach ($checkins as [$ago, $percent, $note, $mood]) {
                $this->addLater('goal_checkins', ['goal_id' => $goal, 'user_id' => $this->people[$person], 'progress_percent' => $percent, 'note' => $note, 'mood' => $mood, 'created_at' => $this->ago($ago, '20:40')]);
            }
            if ($finished) {
                $this->earn($person, 'complete_goal', "goal:{$goal}", $last);
            }
        }
    }

    private function addReading(): void
    {
        foreach (DemoCommunityLife::articles() as [$author, $days, $title, $summary, $html]) {
            $when = $this->ago($days, '08:30');
            $id = $this->add('posts', ['author_id' => $this->people[$author], 'title' => $title, 'slug' => $this->slug($title), 'excerpt' => $summary, 'content' => $html, 'html_render' => $html, 'status' => 'published', 'created_at' => $when]);
            $this->feed('blog', $id, $author, $when, $title, $summary);
        }

        $categories = [];
        foreach (DemoCommunityLife::resourceCategories() as $slug => $name) {
            $categories[$slug] = $this->add('resource_categories', ['slug' => $slug, 'name' => $name, 'sort_order' => count($categories), 'created_at' => $this->ago(700)]);
        }
        foreach (DemoCommunityLife::resources() as $i => [$category, $title, $summary, $html, $days, $opened]) {
            $file = $this->slug($title) . '.txt';
            $this->guides[$file] = $title . "\n" . $this->plain($html);
            $this->add('resources', [
                'user_id' => $this->people['bernadette'], 'category_id' => $categories[$category], 'title' => $title, 'description' => $summary,
                'file_path' => $file, 'file_type' => 'text/plain', 'file_size' => strlen($this->guides[$file]), 'downloads' => $opened, 'sort_order' => $i, 'created_at' => $this->ago($days, '09:20'),
            ]);
            $this->add('knowledge_base_articles', [
                'title' => $title, 'slug' => $this->slug($title), 'content' => $html, 'content_type' => 'html', 'category_id' => $categories[$category], 'sort_order' => $i,
                'is_published' => 1, 'views_count' => $opened, 'helpful_yes' => intdiv($opened, 5), 'created_by' => $this->people['bernadette'], 'created_at' => $this->ago($days, '09:20'),
            ]);
        }
    }

    // ---------------------------------------- messages, thank-yous, connections

    private function addConversations(): void
    {
        $conversations = DemoCommunityLife::conversations();
        usort($conversations, static fn (array $a, array $b): int => $b[3] <=> $a[3]);
        foreach ($conversations as [$one, $two, $listing, $days, $lines, $unread]) {
            foreach ($lines as $i => [$from, $words]) {
                $when = $this->ago($days, '09:40')->addMinutes(38 * $i);
                $read = $i < count($lines) - $unread;
                $to = $from === $one ? $two : $one;
                $message = $this->add('messages', [
                    'sender_id' => $this->people[$from], 'receiver_id' => $this->people[$to],
                    'listing_id' => $listing === null ? null : $this->listings[$listing]['id'], 'body' => $words,
                    'is_read' => $read ? 1 : 0, 'read_at' => $read ? $when->addMinutes(12) : null, 'is_federated' => 0, 'created_at' => $when,
                ]);
                $this->firstMessages["{$from} {$to}"] ??= $message;
                $this->done($from, 'message', $when);
            }
        }
        foreach (DemoCommunityLife::thankYous() as [$from, $to, $days, $words, $shown]) {
            $this->addLater('appreciations', ['sender_id' => $this->people[$from], 'receiver_id' => $this->people[$to], 'message' => $words, 'is_public' => $shown ? 1 : 0, 'created_at' => $this->ago($days, '17:05')]);
        }
        foreach (['rosalind' => ['adaeze' => 4, 'meiling' => 2], 'gillian' => ['eilidh' => 5, 'kathleen' => 2]] as $asked => $people) {
            foreach ($people as $person => $days) {
                $this->addLater('connections', ['requester_id' => $this->people[$person], 'receiver_id' => $this->people[$asked], 'status' => 'pending', 'created_at' => $this->ago($days, '20:50')]);
            }
        }
    }

    private function connect(string $one, string $two, CarbonImmutable $when): void
    {
        $pair = $this->people[$one] < $this->people[$two] ? "{$one}+{$two}" : "{$two}+{$one}";
        if (isset($this->connected[$pair])) {
            return;
        }
        $this->connected[$pair] = true;
        $this->addLater('connections', ['requester_id' => $this->people[$one], 'receiver_id' => $this->people[$two], 'status' => 'accepted', 'created_at' => $when]);
        foreach ([$one, $two] as $person) {
            $this->done($person, 'connection', $when);
            $this->earn($person, 'make_connection', "connection:{$pair}", $when);
        }
    }

    private function addSharedJobs(): void
    {
        foreach (DemoCommunityLife::sharedJobs() as [$title, $text, $organiser, $status, $hours, $days, $helpers, $helped]) {
            $when = $this->ago($days, '15:20');
            $job = $this->add('group_exchanges', ['title' => $title, 'description' => $text, 'organizer_id' => $this->people[$organiser], 'status' => $status, 'split_type' => 'equal', 'total_hours' => $hours, 'created_at' => $when]);
            foreach (['provider' => $helpers, 'receiver' => $helped] as $role => $people) {
                foreach ($people as $person) {
                    $this->addLater('group_exchange_participants', ['group_exchange_id' => $job, 'user_id' => $this->people[$person], 'role' => $role, 'hours' => $hours / count($people), 'created_at' => $when]);
                }
            }
        }
    }

    // ---------------------------------------- the coordinator and administrator

    /** Who has asked for extra support, who has been checked, and which offers need care. */
    private function addSafeguarding(): void
    {
        SafeguardingPreferenceService::applyCountryPreset($this->tenantId, 'united_kingdom', $this->people['philippa']);
        foreach (['tenant_safeguarding_options' => ['updated_at' => $this->ago(715)], 'activity_log' => []] as $table => $more) {
            DB::table($table)->where('tenant_id', $this->tenantId)->update(['created_at' => $this->ago(715)] + $more);
        }
        $policy = app(SafeguardingJurisdictionService::class)->configure($this->tenantId, 'united_kingdom', $this->people['philippa']);
        $rules = array_intersect_key($policy, array_flip(['scheme_code', 'attestation_code', 'purpose_code', 'scope_type', 'scope_identifier', 'policy_version']));

        $choice = (int) DB::table('tenant_safeguarding_options')->where('tenant_id', $this->tenantId)->where('option_key', 'is_vulnerable_adult')->value('id');
        foreach (DemoCommunityDesk::support() as $person => [$days, $seen]) {
            $when = $this->ago($days, '11:20');
            $this->addLater('user_safeguarding_preferences', ['user_id' => $this->people[$person], 'option_id' => $choice, 'selected_value' => '1', 'consent_given_at' => $when, 'created_at' => $when]);
            if ($seen) {
                $this->log('bernadette', SafeguardingSupportNeedsService::SEEN_ACTION, json_encode(['source' => 'broker_support_needs'], JSON_THROW_ON_ERROR), $when->addHours(3), 'safeguarding', $person);
            }
        }
        foreach (DemoCommunityDesk::checked() as $person => $days) {
            $when = $this->ago($days, '14:15');
            $this->addLater('member_vetting_attestations', $rules + [
                'user_id' => $this->people[$person], 'certification_codes' => json_encode(['dbs_enhanced'], JSON_THROW_ON_ERROR), 'decision' => 'confirmed',
                'confirmed_by' => $this->people['philippa'], 'confirmed_at' => $when,
                // Far enough away that nobody is reminded about it.
                'review_due_at' => $this->now->addDays(150 + $this->draw($person, 200))->toDateString(), 'created_at' => $when,
            ]);
        }
        foreach (DemoCommunityDesk::askedForCheck() as $person => $days) {
            $when = $this->ago($days, '19:35');
            $this->addLater('safeguarding_vetting_review_requests', $rules + [
                'user_id' => $this->people[$person], 'jurisdiction' => $policy['jurisdiction'], 'status' => 'pending', 'request_source' => 'member_request',
                'requested_by' => $this->people[$person], 'requested_at' => $when, 'created_at' => $when,
            ]);
        }

        foreach (DemoCommunityDesk::careful() as $listing => [$level, $kind, $note, $shown, $insured, $days]) {
            $when = $this->ago($days, '10:05');
            $id = $this->add('listing_risk_tags', [
                'listing_id' => $this->listings[$listing]['id'], 'risk_level' => $level, 'risk_category' => $kind, 'risk_notes' => $note, 'member_visible_notes' => $shown,
                'requires_approval' => 1, 'insurance_required' => $insured ? 1 : 0, 'dbs_required' => 0, 'tagged_by' => $this->people['bernadette'], 'created_at' => $when,
            ]);
            $this->audit('bernadette', 'listing_risk_tag_created', ['listing_id' => $this->listings[$listing]['id'], 'tag_id' => $id, 'risk_level' => $level], $when);
        }
        foreach (DemoCommunityDesk::insurance() as [$person, $type, $began, $left, $status]) {
            $when = $this->ago($began, '12:40');
            $checked = $status === 'verified';
            $this->addLater('insurance_certificates', [
                'user_id' => $this->people[$person], 'insurance_type' => $type, 'provider_name' => DemoCommunityPeople::TOWN . ' Mutual',
                'start_date' => $when->toDateString(), 'expiry_date' => $this->now->addDays($left)->toDateString(), 'status' => $status,
                'verified_by' => $checked ? $this->people['philippa'] : null, 'verified_at' => $checked ? $when->addHours(4) : null, 'created_at' => $when,
            ]);
        }
        foreach (DemoCommunityDesk::matches() as [$person, $listing, $score, $reasons, $decision, $days, $note]) {
            $when = $this->ago($days, '07:10');
            $this->add('match_approvals', [
                'user_id' => $this->people[$person], 'listing_id' => $this->listings[$listing]['id'], 'listing_owner_id' => $this->people[$this->listings[$listing]['owner']],
                'match_score' => $score, 'match_type' => 'one_way', 'match_reasons' => json_encode($reasons, JSON_THROW_ON_ERROR), 'status' => $decision ?? 'pending', 'submitted_at' => $when,
                'reviewed_by' => $decision === null ? null : $this->people['bernadette'], 'reviewed_at' => $decision === null ? null : $when->addHours(5), 'review_notes' => $note, 'created_at' => $when,
            ]);
        }
    }

    /** The coordinator's copies of first messages, and what was decided about them. */
    private function addMessageChecks(): void
    {
        $names = fn (string $person): string => implode(' ', array_slice(DemoCommunityPeople::members()[$person], 0, 2));
        foreach (DemoCommunityDesk::copies() as $pair => [$why, $days, $note, $wrong]) {
            [$from, $to] = explode(' ', $pair);
            $message = DB::table('messages')->where('tenant_id', $this->tenantId)->where('id', $this->firstMessages[$pair])->first();
            $sent = CarbonImmutable::parse((string) $message->created_at, 'UTC');
            $listing = array_filter($this->listings, static fn (array $listing): bool => $listing['id'] === (int) $message->listing_id);
            $between = [$this->people[$from], $this->people[$to]];
            sort($between);
            $when = $days === null ? null : $this->ago($days, '10:55');
            $about = [
                'sender_id' => $this->people[$from], 'receiver_id' => $this->people[$to], 'related_listing_id' => $message->listing_id, 'copy_reason' => $why,
                'flag_reason' => $wrong, 'flag_severity' => $wrong === null ? null : 'concern',
            ];
            $copy = $this->add('broker_message_copies', $about + [
                'original_message_id' => $message->id, 'conversation_key' => md5(implode('-', $between)), 'message_body' => $message->body, 'sent_at' => $sent,
                'flagged' => $wrong === null ? 0 : 1, 'reviewed_by' => $when === null ? null : $this->people['bernadette'], 'reviewed_at' => $when, 'review_notes' => $note, 'created_at' => $sent,
            ]);
            if ($when === null) {
                continue;
            }

            $kept = $this->add('broker_review_archives', $about + [
                'broker_copy_id' => $copy, 'sender_name' => $names($from), 'receiver_name' => $names($to), 'listing_title' => array_values($listing)[0]['title'] ?? null,
                'target_message_body' => $message->body, 'target_message_sent_at' => $sent,
                'conversation_snapshot' => json_encode([[
                    'id' => $message->id, 'sender_id' => $this->people[$from], 'receiver_id' => $this->people[$to], 'body' => $message->body, 'created_at' => $message->created_at,
                    'is_deleted' => 0, 'is_edited' => 0, 'edited_at' => null, 'is_voice' => 0, 'audio_duration' => null, 'transcript' => null, 'sender_name' => $names($from),
                ]], JSON_THROW_ON_ERROR),
                'decision' => $wrong === null ? 'approved' : 'flagged', 'decision_notes' => $note, 'decided_by' => $this->people['bernadette'], 'decided_by_name' => $names('bernadette'), 'decided_at' => $when, 'created_at' => $when,
            ]);
            DB::table('broker_message_copies')->where('tenant_id', $this->tenantId)->where('id', $copy)->update(['archived_at' => $when, 'archive_id' => $kept]);
            if ($wrong !== null) {
                $this->audit('bernadette', 'broker_message_flagged', ['message_id' => $copy, 'severity' => 'concern', 'reason' => $wrong], $when->subMinutes(20));
            }
            $this->audit('bernadette', 'broker_message_approved', ['message_id' => $copy, 'archive_id' => $kept, 'decision' => $wrong === null ? 'approved' : 'flagged', 'has_notes' => $note !== null], $when);
        }
        foreach (DemoCommunityDesk::watched() as $person => [$why, $days, $left]) {
            $when = $this->ago($days, '11:10');
            $this->addLater('user_messaging_restrictions', [
                'user_id' => $this->people[$person], 'messaging_disabled' => 0, 'requires_broker_approval' => 0, 'under_monitoring' => 1, 'monitoring_reason' => $why,
                'monitoring_started_at' => $when, 'monitoring_expires_at' => $this->now->addDays($left), 'restricted_by' => $this->people['bernadette'], 'restricted_at' => $when, 'created_at' => $when,
            ]);
            $this->audit('bernadette', 'user_monitoring_added', ['user_id' => $this->people[$person], 'user_name' => $names($person), 'reason' => $why, 'messaging_disabled' => false, 'expires_days' => $days + $left], $when, $person);
        }
        foreach (DemoCommunityDesk::reports() as [$person, $listing, $words, $status, $days]) {
            $when = $this->ago($days, '18:45');
            $id = $this->add('reports', ['reporter_id' => $this->people[$person], 'target_type' => 'listing', 'target_id' => $this->listings[$listing]['id'], 'reason' => $words, 'category' => 'other', 'status' => $status, 'created_at' => $when]);
            if ($status === 'resolved') {
                $this->log('bernadette', 'resolve_report', "Resolved report #{$id}", $when->addHours(15));
            }
        }
    }

    /** Who let each member in, and the private notes, jobs, tags and newsletters. */
    private function addStaffRecords(): void
    {
        foreach ($this->joined as $person => $days) {
            $who = $days < $this->joined['bernadette'] ? 'bernadette' : 'philippa';
            if ($person !== $who) {
                $this->log($who, 'admin_approve_user', "Approved user #{$this->people[$person]} ({$this->email($person)})", $this->ago($days, '10:20'));
            }
        }
        foreach (DemoCommunityDesk::notes() as [$about, $by, $kind, $words, $pinned, $days]) {
            $this->addLater('member_notes', ['user_id' => $this->people[$about], 'author_id' => $this->people[$by], 'content' => $words, 'category' => $kind, 'is_pinned' => $pinned ? 1 : 0, 'created_at' => $this->ago($days, '16:25')]);
        }
        foreach (DemoCommunityDesk::tasks() as [$whose, $about, $title, $more, $priority, $status, $due, $days]) {
            $day = $this->now->setTimezone(self::ZONE)->startOfDay()->addDays($due);
            $this->addLater('coordinator_tasks', [
                'assigned_to' => $this->people[$whose], 'user_id' => $about === null ? null : $this->people[$about], 'title' => $title, 'description' => $more, 'priority' => $priority, 'status' => $status,
                'due_date' => $day->toDateString(), 'completed_at' => $status === 'completed' ? $day->setTime(15, 0)->utc() : null, 'created_by' => $this->people[$whose], 'created_at' => $this->ago($days, '09:15'),
            ]);
        }
        foreach (DemoCommunityDesk::tags() as $tag => $people) {
            foreach ($people as $i => $person) {
                $this->addLater('member_tags', ['user_id' => $this->people[$person], 'tag' => $tag, 'created_by' => $this->people['bernadette'], 'created_at' => $this->ago(30 + $i, '13:20')]);
            }
        }
        foreach (DemoCommunityDesk::newsletters() as [$subject, $preview, $content, $days, $sent, $opened]) {
            $when = $this->ago($days, '09:30');
            // As many people as had joined by then.
            $sentTo = $sent ? count(array_filter($this->joined, static fn (int $since): bool => $since > $days)) : 0;
            $this->add('newsletters', [
                'name' => $subject, 'subject' => $subject, 'preview_text' => $preview, 'content' => $content, 'content_format' => 'html', 'status' => $sent ? 'sent' : 'draft', 'sent_at' => $sent ? $when->addHour() : null,
                'total_recipients' => $sentTo, 'total_sent' => $sentTo, 'total_opens' => intdiv($opened * 3, 2), 'unique_opens' => $opened, 'total_clicks' => intdiv($opened, 2), 'unique_clicks' => intdiv($opened, 3),
                'target_audience' => 'all_members', 'ab_test_enabled' => 0, 'is_recurring' => 0, 'created_by' => $this->people['philippa'], 'created_at' => $when,
            ]);
        }
    }

    private function log(string $person, string $action, string $details, CarbonImmutable $when, string $type = 'system', ?string $about = null): void
    {
        $this->addLater('activity_log', [
            'user_id' => $this->people[$person], 'action' => $action, 'action_type' => $type, 'details' => $details, 'is_public' => 0,
            'entity_type' => $about === null ? null : 'user', 'entity_id' => $about === null ? null : $this->people[$about], 'created_at' => $when,
        ]);
    }

    /** @param array<string, mixed> $details */
    private function audit(string $person, string $action, array $details, CarbonImmutable $when, ?string $about = null): void
    {
        $this->addLater('org_audit_log', [
            'user_id' => $this->people[$person], 'target_user_id' => $about === null ? null : $this->people[$about], 'action' => $action,
            'details' => json_encode($details + ['actor_role' => 'coordinator'], JSON_THROW_ON_ERROR), 'created_at' => $when,
        ]);
    }

    // -------------------------------------------------------- points and badges

    /** Badges follow from what each person did, on the day they had done enough of it. */
    private function addPointsAndBadges(): void
    {
        foreach (array_keys($this->people) as $person) {
            // Badges for levels come last, because every other badge earns points.
            foreach ([false, true] as $forLevels) {
                $earned = [];
                foreach (GamificationService::getBadgeDefinitions() as $badge) {
                    $when = ($badge['type'] === 'level') === $forLevels ? $this->reached($person, (string) $badge['type'], (float) $badge['threshold']) : null;
                    if ($when !== null) {
                        $earned[] = [$when, $badge];
                    }
                }
                usort($earned, static fn (array $a, array $b): int => $a[0] <=> $b[0]);
                foreach ($earned as [$when, $badge]) {
                    $this->addLater('user_badges', ['user_id' => $this->people[$person], 'badge_key' => $badge['key'], 'name' => $badge['name'], 'title' => $badge['name'], 'icon' => $badge['icon'], 'awarded_at' => $when, 'earned_at' => $when]);
                    $this->earn($person, 'earn_badge', 'badge:' . $badge['key'], $when);
                }
            }

            $level = 1;
            foreach (GamificationService::LEVEL_THRESHOLDS as $step => $points) {
                $level = $this->points[$person] >= $points ? $step : $level;
            }
            DB::table('users')->where('tenant_id', $this->tenantId)->where('id', $this->people[$person])
                ->update(['xp' => $this->points[$person], 'level' => $level, 'updated_at' => $this->now]);
        }
    }

    private function reached(string $person, string $type, float $threshold): ?CarbonImmutable
    {
        if ($type === 'membership') {
            $when = $this->activity[$person]['membership'][0][0]->addDays((int) $threshold);

            return $when <= $this->now ? $when : null;
        }
        if ($type === 'level') {
            return $this->reached($person, 'points', (float) GamificationService::LEVEL_THRESHOLDS[(int) $threshold]);
        }
        $times = $this->activity[$person][$type] ?? [];
        usort($times, static fn (array $a, array $b): int => $a[0] <=> $b[0]);
        $total = 0.0;
        foreach ($times as [$when, $amount]) {
            $total += $amount;
            if ($total >= $threshold) {
                return $when;
            }
        }

        return null;
    }

    private function done(string $person, string $what, CarbonImmutable $when, float $amount = 1.0): void
    {
        $this->activity[$person][$what][] = [$when, $amount];
    }

    private function earn(string $person, string $action, string $reference, CarbonImmutable $when, int $times = 1): void
    {
        $points = GamificationService::XP_VALUES[$action] * $times;
        $this->points[$person] += $points;
        $this->done($person, 'points', $when, $points);
        $this->addLater('user_xp_log', ['user_id' => $this->people[$person], 'xp_amount' => $points, 'action' => $action, 'source_reference' => $reference, 'created_at' => $when]);
    }

    // ------------------------------------------------------------- writing rows

    /**
     * Anything with a page of its own is written with this, so that it keeps its address.
     *
     * @param array<string, mixed> $row
     */
    private function add(string $table, array $row): int
    {
        return $this->numbers->insert($table, $this->ready($table, $row));
    }

    /**
     * For the many small rows whose id nobody needs. All the rows for one table must have the same columns.
     *
     * @param array<string, mixed> $row
     */
    private function addLater(string $table, array $row): void
    {
        $this->waiting[$table][] = $this->ready($table, $row);
    }

    private function writeWaiting(): void
    {
        foreach ($this->waiting as $table => $rows) {
            usort($rows, static fn (array $a, array $b): int => ($a['created_at'] ?? null) <=> ($b['created_at'] ?? null));
            foreach (array_chunk($rows, 250) as $together) {
                DB::table($table)->insert($together);
            }
        }
        $this->waiting = [];
    }

    /**
     * 🔴 Every row passes through here, and this is the only place a community id is set.
     *
     * @param array<string, mixed> $row
     * @return array<string, mixed>
     */
    private function ready(string $table, array $row): array
    {
        $columns = $this->columns[$table] ??= array_flip(Schema::getColumnListing($table));
        if (isset($columns['created_at'])) {
            $made = $row['created_at'] ?? null;
            if (! $made instanceof CarbonImmutable || $made > $this->now) {
                throw new LogicException("A made-up row for {$table} needs a date that is not in the future.");
            }
            if (isset($columns['updated_at'])) {
                $row += ['updated_at' => $made];
            }
        }
        if (isset($columns['tenant_id'])) {
            $row['tenant_id'] = $this->tenantId;
        }
        $this->written[$table] = ($this->written[$table] ?? 0) + 1;

        return $row;
    }

    /** @param array<string, mixed> $details */
    private function feed(string $type, int $id, string $person, CarbonImmutable $when, ?string $title, string $text, array $details = [], ?int $group = null): void
    {
        $this->addLater('feed_activity', [
            'user_id' => $this->people[$person], 'source_type' => $type, 'source_id' => $id, 'group_id' => $group, 'title' => $title, 'content' => $text,
            'metadata' => $details === [] ? null : json_encode($details, JSON_THROW_ON_ERROR), 'is_visible' => 1, 'is_hidden' => 0, 'created_at' => $when,
        ]);
    }

    // -------------------------------------------------------------------- small

    /** A time on an earlier day. Never today, so never in the future. */
    private function ago(int $days, string $time = '10:00'): CarbonImmutable
    {
        return $this->now->setTimezone(self::ZONE)->startOfDay()->subDays(max(1, $days))->setTimeFromTimeString($time)->utc();
    }

    /** Week 0 is the next such weekday after today; -1 is the last one before today. */
    private function onDay(string $weekday, int $week, string $time): CarbonImmutable
    {
        $today = $this->now->setTimezone(self::ZONE)->startOfDay();
        $day = $week >= 0 ? $today->addDay() : $today->subDay();
        while ($day->format('l') !== $weekday) {
            $day = $week >= 0 ? $day->addDay() : $day->subDay();
        }

        return $day->addWeeks($week >= 0 ? $week : $week + 1)->setTimeFromTimeString($time)->utc();
    }

    /**
     * The same people every time for the same thing, but different people for
     * different things.
     *
     * @param list<string> $without
     * @param list<string> $always
     * @return list<string>
     */
    private function pick(string $for, int $how, int $joinedDaysAgo, array $without, array $always = []): array
    {
        $people = array_keys(array_filter($this->joined, static fn (int $days): bool => $days > $joinedDaysAgo));
        $people = array_values(array_diff($people, $without, $always));
        usort($people, static fn (string $a, string $b): int => crc32($for . $a) <=> crc32($for . $b));

        return array_slice([...$always, ...$people], 0, $how);
    }

    /** A number from 0 up to, not including, `$below` that is always the same for the same words. */
    private function draw(string $for, int $below): int
    {
        return crc32($for) % $below;
    }

    private function area(string $person): string
    {
        return DemoCommunityPeople::members()[$person][3] . ', ' . DemoCommunityPeople::TOWN;
    }

    private function email(string $name): string
    {
        return $name . '@' . DemoCommunityGuard::emailDomain($this->slug);
    }

    /** From the numbers Ofcom keeps for film and television, which are never given to anybody. */
    private function phone(int $number): string
    {
        return sprintf('07700 900%03d', 100 + $number);
    }

    private function plain(string $html): string
    {
        $text = preg_replace(['/<li>/', '/<\/(p|h2|li)>/', '/<(p|h2|ul|ol)>/'], ['- ', "\n", "\n"], $html);

        return html_entity_decode(strip_tags((string) $text));
    }

    private function slug(string $text): string
    {
        return Str::slug($text);
    }
}
