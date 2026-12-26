<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use App\Core\TenantContext;
use App\Enums\GroupStatus;
use App\Models\Event;
use App\Models\Group;
use App\Models\Listing;
use App\Models\MarketplaceListing;
use App\Models\PodcastEpisode;
use App\Models\PodcastShow;
use App\Models\User;
use App\Support\Events\EventContractMapper;
use App\Support\Events\EventSearchVisibility;
use App\Support\Members\MemberDirectoryVisibility;
use App\Support\Members\MemberProfileVisibility;
use App\Support\Names\NameAudience;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Meilisearch\Client as MeilisearchClient;
use App\Support\UserDisplayName;

/**
 * SearchService — unified search across users, listings, events, and groups.
 *
 * Uses Meilisearch when available (fast, typo-tolerant, ranked results),
 * with automatic SQL LIKE fallback when Meilisearch is unreachable.
 *
 * Meilisearch indexes: `listings`, `users`, `events`, `groups` — all four
 * content types are fully indexed with custom ranking rules and synonyms.
 *
 * Availability is cached per PHP process/request via a static property, so the
 * health-check ping only happens once per request.
 */
class SearchService
{
    /** @var bool|null Cached availability result — null means not yet checked. */
    private static ?bool $available = null;

    public function __construct(
        private readonly User $user,
        private readonly Listing $listing,
        private readonly Event $event,
        private readonly Group $group,
    ) {}

    // =========================================================================
    // Meilisearch client & availability
    // =========================================================================

    /** Seconds to wait for the search engine to accept a connection (config meilisearch.connect_timeout). */
    public const DEFAULT_CONNECT_TIMEOUT = 2.0;

    /** Seconds to wait for a whole request to the search engine (config meilisearch.timeout). */
    public const DEFAULT_REQUEST_TIMEOUT = 5.0;

    protected static function client(): MeilisearchClient
    {
        return self::meilisearchClient();
    }

    /**
     * The Meilisearch client every search-engine call in this service uses —
     * the availability check, searches, and the index writes listing edits
     * make — and that erasure uses for its index clean-up.
     *
     * It carries explicit connect and request timeouts (E-145 r2-files-02).
     * Without them the SDK discovers Guzzle with its default of no timeout: a
     * switched-off engine refuses the connection at once, but a stuck one
     * (accepting connections, never answering) held every search, listing
     * edit and erasure clean-up for ever. With them a stuck engine fails like
     * a switched-off one, into the existing fallbacks.
     */
    public static function meilisearchClient(): MeilisearchClient
    {
        return new MeilisearchClient(
            env('MEILISEARCH_HOST', 'http://meilisearch:7700'),
            env('MEILISEARCH_KEY') ?: null,
            new \GuzzleHttp\Client([
                'connect_timeout' => self::timeoutSeconds('meilisearch.connect_timeout', self::DEFAULT_CONNECT_TIMEOUT),
                'timeout'         => self::timeoutSeconds('meilisearch.timeout', self::DEFAULT_REQUEST_TIMEOUT),
            ]),
        );
    }

    /**
     * A timeout in seconds from config/meilisearch.php (env
     * MEILISEARCH_CONNECT_TIMEOUT / MEILISEARCH_TIMEOUT). Anything that is not
     * a positive number falls back to the default: 0 means "wait for ever" to
     * Guzzle, which is the fault this guards against.
     */
    private static function timeoutSeconds(string $key, float $default): float
    {
        $value = config($key);
        if (is_numeric($value) && (float) $value > 0) {
            return (float) $value;
        }

        return $default;
    }

    /**
     * Remove every document belonging to a tenant from the shared indexes.
     *
     * 🔴 The Meilisearch indexes are SHARED across all tenants — documents are
     * scoped by a `tenant_id` filterable attribute, NOT by per-tenant indexes.
     * We therefore delete by filter and must NEVER drop an index (that would
     * wipe every other tenant's data). Used by the tenant-purge pipeline.
     *
     * Best-effort per index: an unreachable Meilisearch or a missing index is
     * recorded in the return value rather than thrown, so a search outage can't
     * strand a tenant purge.
     *
     * @return array<string,string> index name => outcome ('queued' | 'error: …')
     */
    public static function purgeTenant(int $tenantId): array
    {
        $client = static::client();
        $filter = 'tenant_id = ' . $tenantId;
        $results = [];

        foreach (array_keys(self::FILTERABLE_ATTRIBUTES) as $index) {
            try {
                $client->index($index)->deleteDocuments(['filter' => $filter]);
                $results[$index] = 'queued';
            } catch (\Throwable $e) {
                $results[$index] = 'error: ' . $e->getMessage();
            }
        }

        return $results;
    }

    // =========================================================================
    // Filter-string escaping helpers (safe Meilisearch filter construction)
    // =========================================================================

    /**
     * Whitelisted filterable attribute names per index.
     *
     * Field names MUST come from this list — never directly from user input —
     * to prevent filter injection via attacker-controlled field references.
     *
     * Keep in sync with updateFilterableAttributes() calls in ensureIndexes().
     */
    private const FILTERABLE_ATTRIBUTES = [
        'listings'             => ['tenant_id', 'status', 'moderation_status', 'category_id', 'type', 'user_id', 'skill_tags'],
        'users'                => ['tenant_id', 'status', 'profile_type'],
        'events'               => [
            'tenant_id',
            'status',
            'publication_status',
            'operational_status',
            'is_recurring_template',
            'start_time',
            'is_online',
        ],
        'groups'               => ['tenant_id', 'status', 'privacy'],
        'marketplace_listings' => ['tenant_id', 'category_id', 'status', 'moderation_status', 'price_type', 'condition', 'seller_type', 'delivery_method'],
        'group_content'        => ['tenant_id', 'group_id', 'content_type'],
    ];

    /**
     * Escape a scalar value for inclusion in a Meilisearch filter string.
     *
     * - Strings are wrapped in double quotes with `\` and `"` backslash-escaped.
     *   The backslash MUST be replaced FIRST, otherwise subsequent replacements
     *   double-escape themselves.
     * - Integers and floats are emitted as bare numerics (Meilisearch accepts
     *   both quoted and unquoted numerics but unquoted is unambiguous).
     * - Booleans become true/false literals.
     *
     * Reference: https://www.meilisearch.com/docs/learn/filtering_and_sorting/filter_expression_reference
     */
    public static function escapeFilterValue(string|int|float|bool $value): string
    {
        if (is_bool($value)) {
            return $value ? 'true' : 'false';
        }
        if (is_int($value) || is_float($value)) {
            return (string) $value;
        }
        // String: escape backslash FIRST, then double-quote
        $escaped = str_replace(['\\', '"'], ['\\\\', '\\"'], $value);
        return '"' . $escaped . '"';
    }

    /**
     * Build an `IN [..]` filter fragment from a list of scalar values.
     * Each value is escaped individually. Returns null for an empty list.
     *
     * @param string $field Whitelisted field name (caller must validate via assertFilterableField)
     * @param array<int, string|int|float|bool> $values
     */
    public static function buildInFilter(string $field, array $values): ?string
    {
        $values = array_values(array_filter($values, fn($v) => $v !== null && $v !== ''));
        if (empty($values)) {
            return null;
        }
        $escaped = array_map([self::class, 'escapeFilterValue'], $values);
        return $field . ' IN [' . implode(', ', $escaped) . ']';
    }

    /**
     * Build a single `field = value` filter fragment.
     *
     * @param string $index One of the keys in FILTERABLE_ATTRIBUTES
     * @param string $field Attribute name (validated against whitelist)
     * @throws \InvalidArgumentException if $field is not whitelisted for $index
     */
    public static function buildEqFilter(string $index, string $field, string|int|float|bool $value): string
    {
        self::assertFilterableField($index, $field);
        return $field . ' = ' . self::escapeFilterValue($value);
    }

    /**
     * Assert that a field name is whitelisted for the given index. Throws on
     * unknown index or unknown field to prevent filter injection via dynamic
     * field names (e.g. user-controlled sort/filter keys).
     */
    public static function assertFilterableField(string $index, string $field): void
    {
        if (!isset(self::FILTERABLE_ATTRIBUTES[$index])) {
            throw new \InvalidArgumentException("Unknown Meilisearch index: {$index}");
        }
        if (!in_array($field, self::FILTERABLE_ATTRIBUTES[$index], true)) {
            throw new \InvalidArgumentException("Field '{$field}' is not filterable on index '{$index}'");
        }
    }

    /**
     * Check if Meilisearch is reachable. Result is cached for the process lifetime.
     * Can be called statically (sync script) or on an instance (DI controller).
     */
    public static function isAvailable(): bool
    {
        if (static::$available !== null) {
            return static::$available;
        }
        try {
            static::client()->health();
            static::$available = true;
        } catch (\Throwable) {
            static::$available = false;
        }
        return static::$available;
    }

    /**
     * Ask Meilisearch now, without the per-process memo isAvailable() keeps.
     * For a health page: a long-lived worker would otherwise go on reporting
     * whatever it saw first. False means "did not answer", which the caller
     * shows as not working.
     */
    public static function isReachableNow(): bool
    {
        try {
            static::client()->health();

            return true;
        } catch (\Throwable) {
            return false;
        }
    }

    // =========================================================================
    // Index management
    // =========================================================================

    /**
     * Create and configure all four Meilisearch indexes (listings, users, events, groups).
     * Idempotent — safe to call repeatedly. Called by sync_search_index.php.
     *
     * Configures searchable/filterable/sortable attributes, custom ranking rules,
     * and synonyms for each index.
     */
    public static function ensureIndexes(): void
    {
        $client = static::client();

        $configs = [
            'listings' => [
                'pk'         => 'id',
                'searchable' => ['title', 'description', 'location', 'author_name', 'category_name', 'skill_tags'],
                'filterable' => ['tenant_id', 'status', 'moderation_status', 'category_id', 'type', 'user_id', 'skill_tags'],
                'sortable'   => ['created_at', 'updated_at'],
                'ranking'    => ['words', 'typo', 'proximity', 'attribute', 'sort', 'exactness'],
            ],
            'users' => [
                'pk'         => 'id',
                'searchable' => ['first_name', 'last_name', 'organization_name', 'bio', 'skills', 'location'],
                'filterable' => ['tenant_id', 'status', 'profile_type'],
                'sortable'   => ['created_at'],
                'ranking'    => ['words', 'typo', 'proximity', 'attribute', 'sort', 'exactness'],
            ],
            'events' => [
                'pk'         => 'id',
                'searchable' => ['title', 'description', 'location', 'organizer_name'],
                'filterable' => [
                    'tenant_id',
                    'status',
                    'publication_status',
                    'operational_status',
                    'is_recurring_template',
                    'start_time',
                    'is_online',
                ],
                'sortable'   => ['start_time', 'created_at'],
                'ranking'    => ['words', 'typo', 'proximity', 'attribute', 'sort', 'exactness'],
            ],
            'groups' => [
                'pk'         => 'id',
                'searchable' => ['name', 'description'],
                'filterable' => ['tenant_id', 'status', 'privacy'],
                'sortable'   => ['created_at', 'members_count'],
                'ranking'    => ['words', 'typo', 'proximity', 'attribute', 'sort', 'exactness'],
            ],
            'marketplace_listings' => [
                'pk'         => 'id',
                'searchable' => ['title', 'description', 'tagline', 'location'],
                'filterable' => ['tenant_id', 'category_id', 'status', 'moderation_status', 'price_type', 'condition', 'seller_type', 'delivery_method'],
                'sortable'   => ['created_at', 'price'],
                'ranking'    => ['words', 'typo', 'proximity', 'attribute', 'sort', 'exactness'],
            ],
        ];

        foreach ($configs as $name => $cfg) {
            try {
                $client->createIndex($name, ['primaryKey' => $cfg['pk']]);
            } catch (\Throwable) {
                // Index already exists — update settings only.
                // But: an old index created WITHOUT a primary key will silently drop
                // every addDocuments call with "primary_key_multiple_candidates_found".
                // Detect that pre-existing failure mode and recreate the index so
                // tenants don't end up with a permanently empty search index.
                try {
                    $info = $client->getRawIndex($name);
                    if (!isset($info['primaryKey']) || $info['primaryKey'] === null) {
                        $client->deleteIndex($name);
                        // Wait a beat for async deletion before recreate.
                        usleep(200_000);
                        $client->createIndex($name, ['primaryKey' => $cfg['pk']]);
                    }
                } catch (\Throwable) {
                    // If repair fails, proceed — surface via next indexing attempt.
                }
            }
            $idx = $client->index($name);
            $idx->updateSearchableAttributes($cfg['searchable']);
            $idx->updateFilterableAttributes($cfg['filterable']);
            $idx->updateSortableAttributes($cfg['sortable']);

            if (!empty($cfg['ranking'])) {
                $idx->updateRankingRules($cfg['ranking']);
            }
        }

        // ── Synonyms ──────────────────────────────────────────────────────
        // Applied globally across all indexes — covers timebanking domain
        // terminology, common abbreviations, and community platform concepts.
        $synonyms = [
            // Timebanking terminology
            'timebank'      => ['time bank', 'time banking', 'timebanking'],
            'time bank'     => ['timebank', 'timebanking'],
            'timebanking'   => ['timebank', 'time bank', 'time banking'],
            'time credit'   => ['time credits', 'hour', 'hours', 'credit', 'credits'],
            'time credits'  => ['time credit', 'hours', 'credits'],
            // Listing types
            'offer'         => ['offering', 'service', 'provide', 'give', 'teach'],
            'request'       => ['requesting', 'need', 'want', 'looking for', 'seek'],
            'service'       => ['offer', 'skill', 'help', 'assistance'],
            'listing'       => ['service', 'offer', 'request', 'ad', 'post'],
            // Community concepts
            'volunteer'     => ['volunteering', 'helper', 'helping'],
            'volunteering'  => ['volunteer', 'helping', 'community service'],
            'member'        => ['user', 'person', 'participant', 'neighbour', 'neighbor'],
            'group'         => ['team', 'club', 'circle', 'community'],
            'event'         => ['meeting', 'gathering', 'workshop', 'session', 'activity'],
            'exchange'      => ['swap', 'trade', 'transaction', 'transfer'],
            // Skill-related
            'tutor'         => ['teacher', 'instructor', 'mentor', 'coach'],
            'teacher'       => ['tutor', 'instructor', 'mentor'],
            'repair'        => ['fix', 'mend', 'restore'],
            'fix'           => ['repair', 'mend', 'restore'],
            'gardening'     => ['garden', 'landscaping', 'horticulture', 'planting'],
            'cooking'       => ['baking', 'meal prep', 'culinary', 'food'],
            'transport'     => ['ride', 'lift', 'driving', 'travel'],
            'childcare'     => ['babysitting', 'child minding', 'kids'],
            'tech support'  => ['IT help', 'computer help', 'technology', 'IT support'],
            'computer'      => ['IT', 'technology', 'tech', 'digital'],
            // Marketplace concepts
            'buy'           => ['purchase', 'get', 'acquire'],
            'sell'          => ['selling', 'sale', 'for sale'],
            'used'          => ['second hand', 'secondhand', 'pre-owned', 'preloved'],
            'new'           => ['brand new', 'unused', 'sealed'],
            'free'          => ['giveaway', 'donate', 'donation'],
            'pickup'        => ['collection', 'collect', 'local pickup'],
            'delivery'      => ['shipping', 'post', 'courier', 'ship'],
        ];

        foreach ($configs as $name => $_) {
            try {
                $client->index($name)->updateSynonyms($synonyms);
            } catch (\Throwable) {
                // Synonym update is non-critical — continue silently
            }
        }

        // Configure typo tolerance — require 5+ chars for 1 typo, 8+ for 2.
        // Previous thresholds (4/7) caused short names like "Mary" to match
        // "Marc", "Many", etc., producing irrelevant search results.
        foreach ($configs as $name => $_) {
            try {
                $client->index($name)->updateTypoTolerance([
                    'enabled'             => true,
                    'minWordSizeForTypos' => [
                        'oneTypo'  => 5,
                        'twoTypos' => 8,
                    ],
                ]);
            } catch (\Throwable) {
                // Typo tolerance config is non-critical
            }
        }

        // Mark as available since we just communicated with Meilisearch successfully
        static::$available = true;
    }

    // =========================================================================
    // Document indexing
    // =========================================================================

    /**
     * Index a listing into Meilisearch.
     * Silently skips if Meilisearch is unavailable.
     * Accepts an Eloquent Listing model or a plain array (from sync script).
     */
    public static function indexListing(array|Listing $listing, bool $verifyTask = false): void
    {
        if (!static::isAvailable()) {
            if ($verifyTask) {
                throw new \RuntimeException('Meilisearch is unavailable while indexing listings');
            }
            return;
        }

        $doc = $listing instanceof Listing ? [
            'id'            => $listing->id,
            'tenant_id'     => $listing->tenant_id,
            'user_id'       => $listing->user_id,
            'title'         => $listing->title ?? '',
            'description'   => $listing->description ?? '',
            'location'      => $listing->location ?? '',
            'status'        => $listing->status ?? 'active',
            'moderation_status' => $listing->moderation_status ?? 'approved',
            'type'          => $listing->type,
            'category_id'   => $listing->category_id,
            'category_name' => ($listing->relationLoaded('category') ? $listing->getRelation('category')?->name : null) ?? '',
            'author_name'   => $listing->user
                ? UserDisplayName::resolve($listing->user)
                : '',
            'skill_tags'    => $listing->skillTags->pluck('tag')->all(),
            'created_at'    => $listing->created_at?->timestamp ?? 0,
        ] : $listing;

        $doc['moderation_status'] = $doc['moderation_status'] ?? 'approved';

        static::submitDocument('listings', $doc, $verifyTask);
    }

    /**
     * Index a user into Meilisearch.
     * Silently skips if Meilisearch is unavailable.
     * Accepts an Eloquent User model or a plain array (from sync script).
     */
    public static function indexUser(array|User $user, bool $verifyTask = false): void
    {
        if (!static::isAvailable()) {
            if ($verifyTask) {
                throw new \RuntimeException('Meilisearch is unavailable while indexing users');
            }
            return;
        }

        $doc = $user instanceof User ? [
            'id'                => $user->id,
            'tenant_id'         => $user->tenant_id,
            'first_name'        => $user->first_name ?? '',
            'last_name'         => $user->last_name ?? '',
            'organization_name' => $user->organization_name ?? '',
            'bio'               => $user->bio ?? '',
            // skills + location are searchable in the index config (ensureIndexes);
            // the Eloquent path previously omitted them so those searches silently
            // failed until the nightly sync ran.
            'skills'            => $user->skills ?? '',
            'location'          => $user->location ?? '',
            'status'            => $user->status ?? 'active',
            'profile_type'      => $user->profile_type ?? 'individual',
            'avatar_url'        => $user->avatar_url ?? '',
            'created_at'        => $user->created_at?->timestamp ?? 0,
        ] : $user;

        static::submitDocument('users', $doc, $verifyTask);
    }

    /**
     * Search listings in Meilisearch and return matching IDs + estimated total.
     *
     * Returns null when Meilisearch is unavailable — callers should fall back to SQL.
     * Pass limit=0 (or limit=1) to get only the total count without IDs.
     *
     * @param  array<string> $extraFilters  Additional Meilisearch filter strings
     * @return array{ids: int[], total: int}|null
     */
    public static function searchListingIds(
        string $term,
        int $tenantId,
        array $extraFilters = [],
        int $limit = 20,
        int $offset = 0,
    ): ?array {
        if (!static::isAvailable()) {
            return null;
        }
        try {
            $filterParts = ["tenant_id = {$tenantId}", "status = 'active'", "moderation_status = 'approved'", ...$extraFilters];
            $result = static::client()->index('listings')->search($term, [
                'filter'               => implode(' AND ', $filterParts),
                'limit'                => max(0, $limit),
                'offset'               => $offset,
                'attributesToRetrieve' => ['id'],
            ]);
            return [
                'ids'   => array_column($result->getHits(), 'id'),
                'total' => $result->getEstimatedTotalHits() ?? count($result->getHits()),
            ];
        } catch (\Throwable) {
            return null;
        }
    }

    /**
     * Index an event into Meilisearch.
     * Silently skips if Meilisearch is unavailable.
     * Accepts an Eloquent Event model or a plain array (from sync script).
     */
    public static function indexEvent(array|Event $event, bool $verifyTask = false): void
    {
        $eventId = (int) ($event instanceof Event ? $event->getKey() : ($event['id'] ?? 0));
        $doc = static::eventDocument($event);
        if ($eventId <= 0 || $doc === null) {
            if ($verifyTask) {
                throw new \RuntimeException("Event {$eventId} is not indexable during verified sync");
            }
            if ($eventId > 0) {
                static::removeEvent($eventId);
            }
            return;
        }

        if (!static::isAvailable()) {
            if ($verifyTask) {
                throw new \RuntimeException('Meilisearch is unavailable while indexing events');
            }
            return;
        }

        static::submitDocument('events', $doc, $verifyTask);
    }

    /** @return array<string,mixed>|null */
    private static function eventDocument(array|Event $event): ?array
    {
        $lifecycle = EventSearchVisibility::discoverableLifecycle($event);
        if ($lifecycle === null) {
            return null;
        }

        return $event instanceof Event ? [
            'id'             => $event->id,
            'tenant_id'      => $event->tenant_id,
            'title'          => $event->title ?? '',
            'description'    => $event->description ?? '',
            'location'       => $event->location ?? '',
            'status'         => $event->status ?? 'active',
            'publication_status' => $lifecycle['publication']->value,
            'operational_status' => $lifecycle['operational']->value,
            'is_recurring_template' => false,
            'is_online'      => (bool) ($event->allow_remote_attendance ?? false),
            'organizer_name' => $event->user
                ? UserDisplayName::resolve($event->user)
                : '',
            'start_time'     => $event->start_time?->timestamp ?? $event->start_date?->timestamp ?? 0,
            'created_at'     => $event->created_at?->timestamp ?? 0,
        ] : [
            ...$event,
            'publication_status' => $lifecycle['publication']->value,
            'operational_status' => $lifecycle['operational']->value,
            'is_recurring_template' => false,
        ];
    }

    /**
     * Index a group into Meilisearch.
     * Silently skips if Meilisearch is unavailable.
     * Accepts an Eloquent Group model or a plain array (from sync script).
     */
    public static function indexGroup(array|Group $group, bool $verifyTask = false): void
    {
        $status = $group instanceof Group
            ? $group->status->value
            : (string) ($group['status'] ?? (! empty($group['is_active']) ? GroupStatus::Active->value : GroupStatus::Archived->value));

        if ($status !== GroupStatus::Active->value) {
            $groupId = (int) ($group instanceof Group ? $group->id : ($group['id'] ?? 0));
            if ($groupId > 0) {
                self::removeGroup($groupId);
            }
            return;
        }

        if (!static::isAvailable()) {
            if ($verifyTask) {
                throw new \RuntimeException('Meilisearch is unavailable while indexing groups');
            }
            return;
        }

        $doc = $group instanceof Group ? [
            'id'            => $group->id,
            'tenant_id'     => $group->tenant_id,
            'name'          => $group->name ?? '',
            'description'   => $group->description ?? '',
            'status'        => $status,
            'privacy'       => $group->visibility ?? 'public',
            'members_count' => $group->cached_member_count ?? $group->active_members_count ?? 0,
            'created_at'    => $group->created_at?->timestamp ?? 0,
        ] : $group;

        static::submitDocument('groups', $doc, $verifyTask);
    }

    /**
     * Remove a listing from the Meilisearch index.
     * Silently skips if Meilisearch is unavailable.
     */
    public static function removeListing(int $listingId): void
    {
        if (!static::isAvailable()) {
            return;
        }
        try {
            static::client()->index('listings')->deleteDocument($listingId);
        } catch (\Throwable) {
            // Non-critical — document may already be absent
        }
    }

    /**
     * Remove a user from the Meilisearch index.
     * Silently skips if Meilisearch is unavailable.
     */
    public static function removeUser(int $userId): void
    {
        if (!static::isAvailable()) {
            return;
        }
        try {
            static::client()->index('users')->deleteDocument($userId);
        } catch (\Throwable) {
            // Non-critical — document may already be absent
        }
    }

    /**
     * Remove an event from the Meilisearch index.
     * Silently skips if Meilisearch is unavailable.
     */
    public static function removeEvent(int $eventId): void
    {
        if (!static::isAvailable()) {
            return;
        }
        try {
            static::client()->index('events')->deleteDocument($eventId);
        } catch (\Throwable) {
            // Non-critical — document may already be absent
        }
    }

    /**
     * Remove a group from the Meilisearch index.
     * Silently skips if Meilisearch is unavailable.
     */
    public static function removeGroup(int $groupId): void
    {
        if (!static::isAvailable()) {
            return;
        }
        try {
            static::client()->index('groups')->deleteDocument($groupId);
        } catch (\Throwable) {
            // Non-critical — document may already be absent
        }
    }

    // =========================================================================
    // Marketplace listing indexing
    // =========================================================================

    /**
     * Index a marketplace listing into Meilisearch.
     * Silently skips if Meilisearch is unavailable.
     * Accepts an Eloquent MarketplaceListing model or a plain array (from sync script).
     */
    public static function indexMarketplaceListing(array|MarketplaceListing $listing, bool $verifyTask = false): void
    {
        if (!static::isAvailable()) {
            if ($verifyTask) {
                throw new \RuntimeException('Meilisearch is unavailable while indexing marketplace listings');
            }
            return;
        }

        $doc = $listing instanceof MarketplaceListing ? [
            'id'                => $listing->id,
            'tenant_id'         => $listing->tenant_id,
            'title'             => $listing->title ?? '',
            'description'       => $listing->description ?? '',
            'tagline'           => $listing->tagline ?? '',
            'location'          => $listing->location ?? '',
            'category_id'       => $listing->category_id,
            'price'             => (float) ($listing->price ?? 0),
            'price_type'        => $listing->price_type ?? 'fixed',
            'condition'         => $listing->condition ?? '',
            'seller_type'       => $listing->seller_type ?? 'private',
            'delivery_method'   => $listing->delivery_method ?? 'pickup',
            'status'            => $listing->status ?? 'active',
            'moderation_status' => $listing->moderation_status ?? 'pending',
            'created_at'        => $listing->created_at?->timestamp ?? 0,
        ] : $listing;

        static::submitDocument('marketplace_listings', $doc, $verifyTask);
    }

    /**
     * Operator backfills must await Meilisearch's final task result. An accepted
     * HTTP write only means queued; it can still fail after this method returns.
     * Ordinary request/queue indexing remains asynchronous by default.
     *
     * @param array<string, mixed> $doc
     */
    private static function submitDocument(string $index, array $doc, bool $verifyTask): void
    {
        $client = static::client();
        // Explicitly name the key even if an existing index was created without
        // one; inferring from both id and tenant_id fails asynchronously.
        $task = $client->index($index)->addDocuments([$doc], 'id');
        if (!$verifyTask) {
            return;
        }

        $uid = $task['taskUid'] ?? null;
        if (!is_int($uid)) {
            throw new \RuntimeException("Meilisearch {$index} write did not return a task ID");
        }

        $result = $client->waitForTask($uid, 120_000, 100);
        if (($result['status'] ?? null) !== 'succeeded') {
            $status = (string) ($result['status'] ?? 'unknown');
            $code = (string) ($result['error']['code'] ?? 'unknown');
            $message = (string) ($result['error']['message'] ?? 'No task error supplied');
            throw new \RuntimeException("Meilisearch {$index} task {$uid} {$status} ({$code}): {$message}");
        }
    }

    /**
     * Remove a marketplace listing from the Meilisearch index.
     * Silently skips if Meilisearch is unavailable.
     */
    public static function removeMarketplaceListing(int $listingId): void
    {
        if (!static::isAvailable()) {
            return;
        }
        try {
            static::client()->index('marketplace_listings')->deleteDocument($listingId);
        } catch (\Throwable) {
            // Non-critical — document may already be absent
        }
    }

    /**
     * Search marketplace listings in Meilisearch and return matching IDs + estimated total.
     *
     * Returns null when Meilisearch is unavailable — callers should fall back to SQL.
     *
     * @param  array<string> $extraFilters  Additional Meilisearch filter strings
     * @return array{ids: int[], total: int}|null
     */
    public static function searchMarketplaceListingIds(
        string $term,
        int $tenantId,
        array $extraFilters = [],
        int $limit = 20,
        int $offset = 0,
    ): ?array {
        if (!static::isAvailable()) {
            return null;
        }
        try {
            $filterParts = [
                "tenant_id = {$tenantId}",
                "status = 'active'",
                "moderation_status = 'approved'",
                ...$extraFilters,
            ];
            $result = static::client()->index('marketplace_listings')->search($term, [
                'filter'               => implode(' AND ', $filterParts),
                'limit'                => max(0, $limit),
                'offset'               => $offset,
                'attributesToRetrieve' => ['id'],
            ]);
            return [
                'ids'   => array_column($result->getHits(), 'id'),
                'total' => $result->getEstimatedTotalHits() ?? count($result->getHits()),
            ];
        } catch (\Throwable) {
            return null;
        }
    }

    /**
     * Search users in Meilisearch and return matching IDs.
     *
     * Returns null when Meilisearch is unavailable — callers should fall back to SQL.
     *
     * @return array{ids: int[], total: int}|null
     */
    public static function searchUserIds(
        string $term,
        int $tenantId,
        int $limit = 200,
        int $offset = 0,
    ): ?array {
        if (!static::isAvailable()) {
            return null;
        }
        try {
            $result = static::client()->index('users')->search($term, [
                'filter'               => "tenant_id = {$tenantId} AND status != 'banned' AND status != 'suspended'",
                'limit'                => max(0, $limit),
                'offset'               => $offset,
                'attributesToRetrieve' => ['id'],
                ...self::userSearchScope(),
            ]);
            return [
                'ids'   => array_column($result->getHits(), 'id'),
                'total' => $result->getEstimatedTotalHits() ?? count($result->getHits()),
            ];
        } catch (\Throwable) {
            return null;
        }
    }

    /**
     * Search events in Meilisearch and return matching IDs.
     *
     * Returns null when Meilisearch is unavailable — callers should fall back to SQL.
     *
     * @return array{ids: int[], total: int}|null
     */
    public static function searchEventIds(
        string $term,
        int $tenantId,
        int $limit = 20,
        int $offset = 0,
        ?int $viewerId = null,
    ): ?array {
        if (!static::isAvailable()) {
            return null;
        }
        try {
            $now = now()->timestamp;
            $result = static::client()->index('events')->search($term, [
                'filter'               => EventSearchVisibility::meilisearchFilter($tenantId, $now),
                'limit'                => max(0, $limit),
                'offset'               => $offset,
                'sort'                 => ['start_time:asc'],
                'attributesToRetrieve' => ['id'],
            ]);
            $hitIds = array_values(array_unique(array_map(
                'intval',
                array_column($result->getHits(), 'id'),
            )));
            $visibleIds = self::visibleEventIds($hitIds, $tenantId, $viewerId);

            return [
                'ids'   => $visibleIds,
                // A stale external document must not inflate a count that a
                // caller could expose as proof that hidden content exists.
                'total' => count($visibleIds),
            ];
        } catch (\Throwable) {
            return null;
        }
    }

    /**
     * Search groups in Meilisearch and return matching IDs.
     *
     * Returns null when Meilisearch is unavailable — callers should fall back to SQL.
     *
     * @return array{ids: int[], total: int}|null
     */
    public static function searchGroupIds(
        string $term,
        int $tenantId,
        int $limit = 20,
        int $offset = 0,
    ): ?array {
        if (!static::isAvailable()) {
            return null;
        }
        try {
            $result = static::client()->index('groups')->search($term, [
                'filter'               => "tenant_id = {$tenantId}",
                'limit'                => max(0, $limit),
                'offset'               => $offset,
                'attributesToRetrieve' => ['id'],
            ]);
            return [
                'ids'   => array_column($result->getHits(), 'id'),
                'total' => $result->getEstimatedTotalHits() ?? count($result->getHits()),
            ];
        } catch (\Throwable) {
            return null;
        }
    }

    // =========================================================================
    // Search
    // =========================================================================

    /**
     * Unified search across multiple content types.
     *
     * @param string      $term  Search query.
     * @param string|null $type  Filter: 'users', 'listings', 'events', 'groups', 'podcasts', or null for all.
     * @param int         $limit Max results per type.
     * @param int|null    $viewerId Member searching; null is treated as anonymous
     *                              (group events/groups limited to public groups).
     * @return array{users?: array, listings?: array, events?: array, groups?: array, podcasts?: array}
     */
    public function search(string $term, ?string $type = null, int $limit = 10, ?int $viewerId = null): array
    {
        $limit = min($limit, 50);

        if (static::isAvailable()) {
            try {
                return $this->searchViaMeilisearch($term, $type, $limit, $viewerId);
            } catch (\Throwable $exception) {
                Log::warning('SearchService: Meilisearch search failed, falling back to SQL', [
                    'error' => $exception->getMessage(),
                ]);
            }
        }

        return $this->searchViaSQL($term, $type, $limit, $viewerId);
    }

    /**
     * Drop Meilisearch user hits the member directory would not list.
     *
     * The `users` index has no `privacy_search` filterable attribute, so this
     * cannot be done in the engine without a schema change and a full reindex —
     * and filtering on an attribute the live documents do not carry would return
     * nothing at all until that reindex completed. Revalidating the hit ids
     * against the database is what the event and group branches already do, and
     * it also means a member who changes the setting is honoured immediately
     * rather than at the next index sync.
     *
     * @param  array<int, array<string, mixed>> $hits
     * @return array<int, array<string, mixed>>
     */
    private function visibleUserHits(array $hits, int $tenantId): array
    {
        if ($hits === []) {
            return [];
        }

        $visible = array_flip(MemberDirectoryVisibility::visibleIds(
            array_column($hits, 'id'),
            $tenantId,
        ));

        return array_values(array_filter(
            $hits,
            static fn (array $hit): bool => isset($visible[(int) ($hit['id'] ?? 0)]),
        ));
    }

    /**
     * Re-read Meilisearch listing hits from the database (F-666).
     *
     * The index can hold a listing the site no longer shows: a removal that
     * never reached the engine (unreachable at that moment, or a worker that
     * remembered it as unavailable) leaves the document in place, and nothing
     * reconciles it later. So, as the user, event and group branches do, every
     * hit is checked against its row: a hit whose row is missing, deleted, not
     * active, not approved or in another community is dropped (the same
     * visibility rule as the SQL path, plus deleted_at), and a surviving hit
     * carries the row's current text in place of the stored copy. Only fields
     * the hit already has are refreshed, so each surface keeps its shape. The
     * engine's relevance order is kept.
     *
     * @param  array<int, array<string, mixed>> $hits
     * @return list<array<string, mixed>>
     */
    private function visibleListingHits(array $hits, int $tenantId, ?int $viewerId = null): array
    {
        $ids = array_values(array_unique(array_filter(
            array_map(static fn (array $hit): int => (int) ($hit['id'] ?? 0), $hits),
            static fn (int $id): bool => $id > 0,
        )));
        if ($ids === [] || $tenantId <= 0) {
            return [];
        }

        $rows = $this->listing->newQuery()
            ->with(['category:id,name'])
            ->where('listings.tenant_id', $tenantId)
            ->whereIn('listings.id', $ids)
            ->whereNull('listings.deleted_at')
            ->tap(fn (Builder $q) => ListingService::applyPublicVisibility($q, $viewerId))
            ->get(['id', 'tenant_id', 'user_id', 'title', 'description', 'location', 'type', 'category_id', 'status', 'moderation_status'])
            ->keyBy('id');

        $visible = [];
        foreach ($hits as $hit) {
            $row = $rows->get((int) ($hit['id'] ?? 0));
            if ($row === null) {
                continue;
            }
            $current = [
                'tenant_id'         => (int) $row->tenant_id,
                'user_id'           => (int) $row->user_id,
                'title'             => $row->title ?? '',
                'description'       => $row->description ?? '',
                'location'          => $row->location ?? '',
                'type'              => $row->type,
                'category_id'       => $row->category_id,
                // listings has a junk legacy `category` COLUMN that shadows the
                // relation, so read the eager-loaded relation explicitly.
                'category_name'     => ($row->relationLoaded('category') ? $row->getRelation('category')?->name : null) ?? '',
                'status'            => $row->status ?? 'active',
                'moderation_status' => $row->moderation_status ?? 'approved',
            ];
            foreach ($current as $field => $value) {
                if (array_key_exists($field, $hit)) {
                    $hit[$field] = $value;
                }
            }
            $visible[] = $hit;
        }

        return $visible;
    }

    /**
     * E-122: a hit from the members index is the document AS INDEXED, and the
     * index holds every member's `last_name`. The display name beside it is
     * already built for whoever is looking; this removes the raw field for
     * everyone who is not staff of the community. (Taking surnames out of the
     * index itself is a later stage; until then this is what stands between
     * the index and a member.)
     *
     * @param  array<string, mixed> $hit
     * @return array<string, mixed>
     */
    /**
     * E-122: search options for the members index. The index holds every
     * member's surname as a searchable field, so a member could confirm a
     * surname by typing it even though it is never displayed. Anyone who is
     * not staff of the community searches every field except the surname.
     *
     * @return array<string, list<string>>
     */
    private static function userSearchScope(): array
    {
        if (! NameAudience::enforced() || NameAudience::mayFindBySurname()) {
            return [];
        }

        return ['attributesToSearchOn' => ['first_name', 'organization_name', 'bio', 'skills', 'location']];
    }

    private static function publicUserHit(array $hit): array
    {
        if (NameAudience::enforced() && ! NameAudience::allowsSurnames()) {
            unset($hit['last_name']);
        }

        return $hit;
    }

    /**
     * E-122: a hit from the listings index carries `author_name` as it was
     * when the listing was last indexed — a full name for every document
     * indexed before the surname rule, and whenever the author's own save
     * re-indexed it. For everyone who is not staff of the community the
     * author is named afresh from the database: first name, or an
     * organisation's trading name.
     *
     * @param  list<array<string, mixed>> $hits
     * @return list<array<string, mixed>>
     */
    private static function publicListingHits(array $hits, int $tenantId): array
    {
        if ($hits === [] || ! NameAudience::enforced() || NameAudience::allowsSurnames()) {
            return $hits;
        }

        $names = MemberProfileVisibility::publicNames(
            array_map(static fn (array $hit): int => (int) ($hit['user_id'] ?? 0), $hits),
            $tenantId,
        );

        foreach ($hits as $i => $hit) {
            if (array_key_exists('author_name', $hit)) {
                $hits[$i]['author_name'] = $names[(int) ($hit['user_id'] ?? 0)] ?? '';
            }
        }

        return $hits;
    }

    private function searchViaMeilisearch(string $term, ?string $type, int $limit, ?int $viewerId = null): array
    {
        $client   = static::client();
        $tenantId = TenantContext::getId();
        $results  = [];

        if ($type === null || $type === 'users') {
            $hits = $client->index('users')->search($term, [
                'filter'               => "tenant_id = {$tenantId} AND status != 'banned' AND status != 'suspended'",
                'limit'                => $limit,
                'attributesToRetrieve' => ['id', 'first_name', 'last_name', 'avatar_url', 'organization_name', 'profile_type', 'bio'],
                ...self::userSearchScope(),
            ])->getHits();

            // The users index carries no `privacy_search` attribute, so the
            // member's search opt-out cannot be applied in the engine. Drop the
            // hits the directory would not list, the same way the event and
            // group branches revalidate theirs. Relevance order is preserved.
            $hits = $this->visibleUserHits($hits, (int) $tenantId);

            $results['users'] = array_map(function (array $h) {
                $name = ($h['profile_type'] ?? '') === 'organisation' && !empty($h['organization_name'])
                    ? $h['organization_name']
                    : UserDisplayName::resolve($h);
                return [...self::publicUserHit($h), 'result_type' => 'user', 'name' => $name, 'avatar' => $h['avatar_url'] ?? null, 'tagline' => $h['bio'] ?? null];
            }, $hits);
        }

        if ($type === null || $type === 'listings') {
            $hits = $client->index('listings')->search($term, [
                'filter' => "tenant_id = {$tenantId} AND status = 'active' AND moderation_status = 'approved'",
                'limit'  => $limit,
            ])->getHits();
            // A stored document can outlive its listing (F-666): re-read every
            // hit from the database, as the other branches do.
            $hits = $this->visibleListingHits($hits, (int) $tenantId, $viewerId);

            $results['listings'] = array_map(fn(array $h) => [...$h, 'result_type' => 'listing'], self::publicListingHits($hits, (int) $tenantId));
        }

        if ($type === null || $type === 'events') {
            $now = now()->timestamp;
            $hits = $client->index('events')->search($term, [
                'filter'               => EventSearchVisibility::meilisearchFilter($tenantId, $now),
                'limit'                => $limit,
                'sort'                 => ['start_time:asc'],
            ])->getHits();

            $results['events'] = array_map(
                static fn (array $row): array => [...$row, 'result_type' => 'event'],
                $this->hydrateEventHits($hits, (int) $tenantId, $viewerId),
            );
        }

        if ($type === null || $type === 'groups') {
            $hits = $client->index('groups')->search($term, [
                'filter' => "tenant_id = {$tenantId}",
                'limit'  => $limit,
            ])->getHits();

            $results['groups'] = array_map(
                static fn (array $row): array => [...$row, 'result_type' => 'group'],
                $this->hydrateGroupHits($hits, $viewerId),
            );
        }

        return $results;
    }

    private function searchViaSQL(string $term, ?string $type, int $limit, ?int $viewerId = null): array
    {
        $like    = '%' . $term . '%';
        $results = [];

        if ($type === null || $type === 'users') {
            $userQuery = $this->user->newQuery()
                ->where(function (Builder $q) use ($like) {
                    $q->where('first_name', 'LIKE', $like)
                      ->when(\App\Support\Names\NameAudience::mayFindBySurname(), fn ($surname) => $surname->orWhere('last_name', 'LIKE', $like))
                      ->orWhere('organization_name', 'LIKE', $like)
                      ->when(\App\Support\Names\NameAudience::mayFindBySurname(), fn ($surname) => $surname->orWhereRaw("CONCAT(first_name, ' ', last_name) LIKE ?", [$like]));
                })
                ->whereNotIn('status', ['banned', 'suspended']);
            MemberDirectoryVisibility::applyToEloquent($userQuery, (int) TenantContext::getId());

            $results['users'] = $userQuery
                ->select('id', 'first_name', 'last_name', 'avatar_url', 'organization_name', 'profile_type', 'bio')
                ->limit($limit)
                ->get()
                ->map(fn (User $u) => [
                    ...$u->toArray(),
                    'result_type' => 'user',
                    'name' => ($u->profile_type === 'organisation' && $u->organization_name)
                        ? $u->organization_name
                        : UserDisplayName::resolve($u),
                    'avatar'  => $u->avatar_url,
                    'tagline' => $u->bio,
                ])
                ->all();
        }

        if ($type === null || $type === 'listings') {
            $results['listings'] = $this->listing->newQuery()
                ->with(['user:id,first_name,last_name,profile_type,organization_name,avatar_url', 'category:id,name,color'])
                ->where(function (Builder $q) use ($like) {
                    $q->where('title', 'LIKE', $like)
                      ->orWhere('description', 'LIKE', $like);
                })
                ->tap(fn (Builder $q) => ListingService::applyPublicVisibility($q, $viewerId))
                ->orderByDesc('id')
                ->limit($limit)
                ->get()
                ->map(fn (Listing $l) => [
                    ...$l->toArray(),
                    'result_type'   => 'listing',
                    // listings has a junk legacy `category` COLUMN that shadows
                    // the category() relation — $l->category returns the column
                    // (null), so read the eager-loaded relation explicitly.
                    'category_name' => $l->relationLoaded('category') ? $l->getRelation('category')?->name : null,
                ])
                ->all();
        }

        if ($type === null || $type === 'events') {
            $eventQuery = $this->event->newQueryWithoutScopes()
                ->with(['user:id,first_name,last_name,profile_type,organization_name,avatar_url'])
                ->where(function (Builder $q) use ($like) {
                    $q->where('title', 'LIKE', $like)
                      ->orWhere('description', 'LIKE', $like)
                      ->orWhere('location', 'LIKE', $like);
                })
                ->where('events.start_time', '>=', now());
            $tenantId = (int) TenantContext::getId();
            EventSearchVisibility::applyToEloquent($eventQuery, $tenantId);
            EventSearchVisibility::applyAudienceToEloquent($eventQuery, $tenantId, $viewerId);
            $results['events'] = $eventQuery
                ->orderBy('start_time')
                ->limit($limit)
                ->get()
                ->map(fn (Event $e) => [...self::eventSearchRow($e), 'result_type' => 'event'])
                ->all();
        }

        if ($type === null || $type === 'groups') {
            $groupQuery = $this->group->newQuery()
                ->active()
                ->withCount('activeMembers')
                ->where(function (Builder $q) use ($like) {
                    $q->where('name', 'LIKE', $like)
                      ->orWhere('description', 'LIKE', $like);
                });
            self::applyGroupSearchVisibility($groupQuery, $viewerId);
            $results['groups'] = $groupQuery
                ->orderByDesc('id')
                ->limit($limit)
                ->get()
                ->map(fn (Group $g) => [
                    ...$g->toArray(),
                    'result_type'   => 'group',
                    'members_count' => $g->active_members_count,
                ])
                ->all();
        }

        return $results;
    }

    // =========================================================================
    // Unified search (cursor-paginated, flattened results)
    // =========================================================================

    /**
     * Unified search with cursor pagination and flattened results.
     *
     * @param string   $term    Search query (min 2 chars recommended)
     * @param int|null $userId  Optional authenticated user
     * @param array    $filters type, cursor, limit, category_id, sort, skills
     * @return array{items: array, cursor: string|null, has_more: bool, total: int, query: string}
     */
    public function unifiedSearch(string $term, ?int $userId = null, array $filters = []): array
    {
        $limit = min((int) ($filters['limit'] ?? 20), 50);
        $type  = $filters['type'] ?? 'all';
        $sort  = $filters['sort'] ?? 'relevance';

        // Dates, place and paging are applied by the SQL path only (29 Oct 2026);
        // the Meilisearch path never supported them.
        $needsSql = !empty($filters['date_from']) || !empty($filters['date_to'])
            || !empty($filters['location']) || !empty($filters['cursor']);

        if (!$needsSql && static::isAvailable()) {
            try {
                $result = $this->unifiedSearchViaMeilisearch($term, $filters, $limit, $type, $sort, $userId);
            } catch (\Throwable $e) {
                // A Meilisearch error (e.g. an index missing a filterable
                // attribute, or a transient outage) must NEVER 500 the whole
                // search endpoint — degrade gracefully to the SQL path.
                Log::warning('SearchService: Meilisearch unified search failed, falling back to SQL', [
                    'error' => $e->getMessage(),
                ]);
                $result = $this->unifiedSearchViaSQL($term, $filters, $limit, $type, $sort, $userId);
            }
        } else {
            $result = $this->unifiedSearchViaSQL($term, $filters, $limit, $type, $sort, $userId);
        }

        // Filter out blocked users from search results
        if ($userId && ($type === 'all' || $type === 'users')) {
            $blockedIds = BlockUserService::getBlockedPairIds($userId);
            if (!empty($blockedIds)) {
                $result['items'] = array_values(array_filter($result['items'], function ($item) use ($blockedIds) {
                    if (($item['type'] ?? '') === 'user') {
                        return !in_array((int) ($item['id'] ?? 0), $blockedIds, true);
                    }
                    return true;
                }));
                $result['total'] = count($result['items']);
            }
        }

        return $result;
    }

    private function unifiedSearchViaMeilisearch(
        string $term,
        array $filters,
        int $limit,
        string $type,
        string $sort,
        ?int $viewerId = null,
    ): array {
        $client   = static::client();
        $tenantId = TenantContext::getId();
        $allItems = [];
        $like     = '%' . $term . '%';

        if ($type === 'all' || $type === 'listings') {
            $filterParts = ["tenant_id = {$tenantId}", "status = 'active'", "moderation_status = 'approved'"];
            if (!empty($filters['category_id'])) {
                $filterParts[] = 'category_id = ' . (int) $filters['category_id'];
            }
            $hits = $client->index('listings')->search($term, [
                'filter' => implode(' AND ', $filterParts),
                'limit'  => $limit,
            ])->getHits();
            $hits = $this->visibleListingHits($hits, (int) $tenantId, $viewerId);
            foreach (self::publicListingHits($hits, (int) $tenantId) as $h) {
                $allItems[] = [...$h, 'type' => 'listing', 'listing_type' => $h['type'] ?? null];
            }
        }

        if ($type === 'all' || $type === 'users') {
            $hits = $client->index('users')->search($term, [
                'filter'               => "tenant_id = {$tenantId} AND status != 'banned' AND status != 'suspended'",
                'limit'                => $limit,
                'attributesToRetrieve' => ['id', 'first_name', 'last_name', 'avatar_url', 'organization_name', 'profile_type', 'bio', 'created_at'],
                ...self::userSearchScope(),
            ])->getHits();
            $hits = $this->visibleUserHits($hits, (int) $tenantId);
            foreach ($hits as $h) {
                $name = ($h['profile_type'] ?? '') === 'organisation' && !empty($h['organization_name'])
                    ? $h['organization_name']
                    : UserDisplayName::resolve($h);
                $allItems[] = [...self::publicUserHit($h), 'type' => 'user', 'name' => $name, 'avatar' => $h['avatar_url'] ?? null, 'tagline' => $h['bio'] ?? null];
            }
        }

        if ($type === 'all' || $type === 'events') {
            $now = now()->timestamp;
            $eventSort = $sort === 'newest' ? ['start_time:desc'] : ['start_time:asc'];
            $hits = $client->index('events')->search($term, [
                'filter' => EventSearchVisibility::meilisearchFilter($tenantId, $now),
                'limit'  => $limit,
                'sort'   => $eventSort,
            ])->getHits();

            foreach ($this->hydrateEventHits($hits, (int) $tenantId, $viewerId) as $row) {
                $allItems[] = [...$row, 'type' => 'event'];
            }
        }

        if ($type === 'all' || $type === 'groups') {
            // Exclude private / invite-only groups from search so non-members
            // cannot discover their names, sizes, or descriptions.
            $hits = $client->index('groups')->search($term, [
                'filter' => "tenant_id = {$tenantId} AND privacy = 'public'",
                'limit'  => $limit,
            ])->getHits();

            foreach ($this->hydrateGroupHits($hits, $viewerId) as $row) {
                $allItems[] = [...$row, 'type' => 'group'];
            }
        }

        if (($type === 'all' || $type === 'podcasts') && TenantContext::hasFeature('podcasts')) {
            $allItems = array_merge($allItems, $this->searchPublishedPodcasts($term, $limit, $sort));
        }

        // When searching all types, each type already has its own $limit cap.
        // Do NOT globally slice — that biases toward whichever type is first
        // (listings) and silently drops users/events/groups from the response.
        // The frontend handles per-tab display limits (4 per category on "All" tab).
        return [
            'items'    => $allItems,
            'cursor'   => null,
            'has_more' => false,
            'total'    => count($allItems),
            'query'    => $term,
        ];
    }

    private function unifiedSearchViaSQL(
        string $term,
        array $filters,
        int $limit,
        string $type,
        string $sort,
        ?int $viewerId = null,
    ): array {
        $like     = '%' . $term . '%';
        $allItems = [];

        // One type pages with an offset cursor; "all" keeps the top results of
        // each type, as both websites show them per tab.
        $paged = $type !== 'all';
        $offset = 0;
        if ($paged && !empty($filters['cursor'])) {
            $decoded = base64_decode((string) $filters['cursor'], true);
            if (is_string($decoded) && preg_match('/^o:(\d{1,6})$/', $decoded, $m)) {
                $offset = (int) $m[1];
            }
        }
        $take = $paged ? $limit + 1 : $limit;
        $placeLike = !empty($filters['location'])
            ? '%' . addcslashes((string) $filters['location'], '%_\\') . '%'
            : null;
        $dateRange = function (Builder $q, string $column) use ($filters): void {
            if (!empty($filters['date_from'])) {
                $q->where($column, '>=', $filters['date_from'] . ' 00:00:00');
            }
            if (!empty($filters['date_to'])) {
                $q->where($column, '<=', $filters['date_to'] . ' 23:59:59');
            }
        };

        if ($type === 'all' || $type === 'listings') {
            $lq = $this->listing->newQuery()
                ->with(['user:id,first_name,last_name,profile_type,organization_name,avatar_url', 'category:id,name,color'])
                ->where(function (Builder $q) use ($like) {
                    $q->where('title', 'LIKE', $like)
                      ->orWhere('description', 'LIKE', $like);
                })
                ->tap(fn (Builder $q) => ListingService::applyPublicVisibility($q, $viewerId));

            if (!empty($filters['category_id'])) {
                $lq->where('category_id', (int) $filters['category_id']);
            }

            if (!empty($filters['skills'])) {
                $skills = is_array($filters['skills']) ? $filters['skills'] : explode(',', $filters['skills']);
                $skills = array_map(fn ($s) => strtolower(trim($s)), array_filter($skills));
                if (!empty($skills)) {
                    $lq->whereHas('skillTags', fn (Builder $q) => $q->whereIn('tag', $skills));
                }
            }

            $dateRange($lq, 'listings.created_at');
            if ($placeLike !== null) {
                $lq->where('listings.location', 'LIKE', $placeLike);
            }

            $this->applySortOrder($lq, $sort);
            foreach ($lq->offset($offset)->limit($take)->get() as $l) {
                $allItems[] = [
                    ...$l->toArray(),
                    'type'          => 'listing',
                    'listing_type'  => $l->type,
                    // see above — column shadows the relation
                    'category_name' => $l->relationLoaded('category') ? $l->getRelation('category')?->name : null,
                ];
            }
        }

        if ($type === 'all' || $type === 'users') {
            $uq = $this->user->newQuery()
                ->where(function (Builder $q) use ($like) {
                    $q->where('first_name', 'LIKE', $like)
                      ->when(\App\Support\Names\NameAudience::mayFindBySurname(), fn ($surname) => $surname->orWhere('last_name', 'LIKE', $like))
                      ->orWhere('organization_name', 'LIKE', $like)
                      ->when(\App\Support\Names\NameAudience::mayFindBySurname(), fn ($surname) => $surname->orWhereRaw("CONCAT(first_name, ' ', last_name) LIKE ?", [$like]));
                })
                ->whereNotIn('status', ['banned', 'suspended']);
            MemberDirectoryVisibility::applyToEloquent($uq, (int) TenantContext::getId());
            $uq->select('id', 'first_name', 'last_name', 'avatar_url', 'organization_name', 'profile_type', 'bio', 'created_at');

            // Members are never filtered by place: it would reveal a hidden location.
            $dateRange($uq, 'users.created_at');

            $this->applySortOrder($uq, $sort);
            foreach ($uq->offset($offset)->limit($take)->get() as $u) {
                $name = ($u->profile_type === 'organisation' && $u->organization_name)
                    ? $u->organization_name
                    : UserDisplayName::resolve($u);
                $allItems[] = [
                    ...$u->toArray(),
                    'type'    => 'user',
                    'name'    => $name,
                    'avatar'  => $u->avatar_url,
                    'tagline' => $u->bio,
                ];
            }
        }

        if ($type === 'all' || $type === 'events') {
            $eq = $this->event->newQueryWithoutScopes()
                ->with(['user:id,first_name,last_name,profile_type,organization_name,avatar_url'])
                ->where(function (Builder $q) use ($like) {
                    $q->where('title', 'LIKE', $like)
                      ->orWhere('description', 'LIKE', $like)
                      ->orWhere('location', 'LIKE', $like);
                })
                ->where('events.start_time', '>=', now());
            EventSearchVisibility::applyToEloquent($eq, (int) TenantContext::getId());
            EventSearchVisibility::applyAudienceToEloquent($eq, (int) TenantContext::getId(), $viewerId);

            $dateRange($eq, 'events.start_time');
            if ($placeLike !== null) {
                $eq->where('events.location', 'LIKE', $placeLike);
            }

            $this->applySortOrder($eq, $sort, 'start_time');
            foreach ($eq->offset($offset)->limit($take)->get() as $e) {
                $allItems[] = [...self::eventSearchRow($e), 'type' => 'event'];
            }
        }

        if ($type === 'all' || $type === 'groups') {
            $gq = $this->group->newQuery()
                ->active()
                ->withCount('activeMembers')
                ->where(function (Builder $q) use ($like) {
                    $q->where('name', 'LIKE', $like)
                      ->orWhere('description', 'LIKE', $like);
                });
            self::applyGroupSearchVisibility($gq, $viewerId);

            $dateRange($gq, 'groups.created_at');

            $this->applySortOrder($gq, $sort);
            foreach ($gq->offset($offset)->limit($take)->get() as $g) {
                $allItems[] = [
                    ...$g->toArray(),
                    'type'          => 'group',
                    'members_count' => $g->active_members_count,
                ];
            }
        }

        if (($type === 'all' || $type === 'podcasts') && TenantContext::hasFeature('podcasts')) {
            $allItems = array_merge($allItems, $this->searchPublishedPodcasts($term, $limit, $sort));
        }

        // Same as Meilisearch path — do NOT globally slice. Each type has its
        // own $limit cap, and the frontend handles per-tab display limits.
        $hasMore = false;
        if ($paged && count($allItems) > $limit) {
            $hasMore = true;
            $allItems = array_slice($allItems, 0, $limit);
        }

        return [
            'items'    => $allItems,
            'cursor'   => $hasMore ? base64_encode('o:' . ($offset + $limit)) : null,
            'has_more' => $hasMore,
            'total'    => count($allItems),
            'query'    => $term,
        ];
    }

    /**
     * Search the member-visible podcast projection without exposing creator or
     * moderation metadata. Podcast indexes are intentionally queried through
     * the tenant-scoped database until they have a dedicated Meilisearch index.
     *
     * @return list<array<string,mixed>>
     */
    private function searchPublishedPodcasts(string $term, int $limit, string $sort): array
    {
        $like = '%' . $term . '%';
        $items = [];

        $shows = PodcastShow::query()
            ->published()
            ->whereIn('visibility', ['public', 'members'])
            ->where(function (Builder $query) use ($like): void {
                $query->where('title', 'LIKE', $like)
                    ->orWhere('summary', 'LIKE', $like)
                    ->orWhere('description', 'LIKE', $like)
                    ->orWhere('category', 'LIKE', $like);
            });
        $this->applySortOrder($shows, $sort, 'published_at');

        foreach ($shows->limit($limit)->get([
            'id', 'slug', 'title', 'summary', 'artwork_url', 'category', 'published_at', 'created_at',
        ]) as $show) {
            $items[] = [
                'id' => (int) $show->id,
                'type' => 'podcast_show',
                'podcast_kind' => 'show',
                'show_slug' => (string) $show->slug,
                'title' => (string) $show->title,
                'summary' => $show->summary,
                'artwork_url' => $show->artwork_url,
                'category' => $show->category,
                'published_at' => $show->published_at,
                'created_at' => $show->created_at,
            ];
        }

        $episodes = PodcastEpisode::query()
            ->published()
            ->distributionReady()
            ->whereIn('visibility', ['inherit', 'public', 'members'])
            ->whereHas('show', function (Builder $query): void {
                $query->published()->whereIn('visibility', ['public', 'members']);
            })
            ->with(['show:id,slug,title,artwork_url'])
            ->where(function (Builder $query) use ($like): void {
                $query->where('title', 'LIKE', $like)
                    ->orWhere('summary', 'LIKE', $like)
                    ->orWhere('description', 'LIKE', $like);

                if (PodcastConfigurationService::get(PodcastConfigurationService::CONFIG_ENABLE_TRANSCRIPTS)) {
                    $query->orWhere('transcript', 'LIKE', $like);
                }
            });
        $this->applySortOrder($episodes, $sort, 'published_at');

        foreach ($episodes->limit($limit)->get([
            'id', 'show_id', 'slug', 'title', 'summary', 'cover_image_url', 'duration_seconds',
            'published_at', 'created_at',
        ]) as $episode) {
            if (!$episode->show) {
                continue;
            }

            $items[] = [
                'id' => (int) $episode->id,
                'type' => 'podcast_episode',
                'podcast_kind' => 'episode',
                'show_slug' => (string) $episode->show->slug,
                'show_title' => (string) $episode->show->title,
                'episode_slug' => (string) $episode->slug,
                'title' => (string) $episode->title,
                'summary' => $episode->summary,
                'artwork_url' => $episode->cover_image_url ?: $episode->show->artwork_url,
                'duration_seconds' => $episode->duration_seconds,
                'published_at' => $episode->published_at,
                'created_at' => $episode->created_at,
            ];
        }

        return $items;
    }

    // =========================================================================
    // Suggestions (autocomplete)
    // =========================================================================

    /**
     * Get autocomplete suggestions for a partial query.
     *
     * @return array{listings: array, users: array, events: array, groups: array}
     */
    public function suggestions(string $term, int $limit = 5, ?int $viewerId = null): array
    {
        if (strlen($term) < 2) {
            return ['listings' => [], 'users' => [], 'events' => [], 'groups' => []];
        }

        if (static::isAvailable()) {
            try {
                return $this->suggestionsViaMeilisearch($term, $limit, $viewerId);
            } catch (\Throwable $e) {
                // Never let a Meilisearch error 500 autocomplete — degrade to SQL.
                Log::warning('SearchService: Meilisearch suggestions failed, falling back to SQL', [
                    'error' => $e->getMessage(),
                ]);
            }
        }

        return $this->suggestionsViaSQL($term, $limit, $viewerId);
    }

    private function suggestionsViaMeilisearch(string $term, int $limit, ?int $viewerId = null): array
    {
        $client   = static::client();
        $tenantId = TenantContext::getId();

        $listings = $client->index('listings')->search($term, [
            'filter'               => "tenant_id = {$tenantId} AND status = 'active' AND moderation_status = 'approved'",
            'limit'                => $limit,
            'attributesToRetrieve' => ['id', 'title', 'type'],
        ])->getHits();
        $listings = $this->visibleListingHits($listings, (int) $tenantId, $viewerId);

        // F-749: nobody the viewer has a block with, in either direction. The
        // engine knows nothing of blocks, so ask it for that many more people.
        $blocked = $viewerId ? array_flip(BlockUserService::getBlockedPairIds($viewerId)) : [];
        $userHits = $client->index('users')->search($term, [
            'filter'               => "tenant_id = {$tenantId} AND status != 'banned' AND status != 'suspended'",
            'limit'                => $limit + min(count($blocked), 50),
            'attributesToRetrieve' => ['id', 'first_name', 'last_name', 'avatar_url', 'organization_name', 'profile_type'],
            ...self::userSearchScope(),
        ])->getHits();
        $userHits = array_slice(array_filter(
            $this->visibleUserHits($userHits, (int) $tenantId),
            static fn (array $hit): bool => ! isset($blocked[(int) $hit['id']]),
        ), 0, $limit);
        $users = array_map(function (array $h) {
            $name = ($h['profile_type'] ?? '') === 'organisation' && !empty($h['organization_name'])
                ? $h['organization_name']
                : UserDisplayName::resolve($h);
            return [...self::publicUserHit($h), 'name' => $name];
        }, $userHits);

        $now = now()->timestamp;
        $eventHits = $client->index('events')->search($term, [
            'filter'               => EventSearchVisibility::meilisearchFilter($tenantId, $now),
            'limit'                => $limit,
            'sort'                 => ['start_time:asc'],
            'attributesToRetrieve' => ['id'],
        ])->getHits();
        $eventIds = array_values(array_unique(array_map('intval', array_column($eventHits, 'id'))));
        $eventQuery = $this->event->newQueryWithoutScopes()
            ->whereIn('events.id', $eventIds)
            ->where('events.start_time', '>=', now())
            ->select(['events.id', 'events.title', 'events.start_time']);
        EventSearchVisibility::applyToEloquent($eventQuery, (int) $tenantId);
        EventSearchVisibility::applyAudienceToEloquent($eventQuery, (int) $tenantId, $viewerId);
        $eventRows = $eventQuery
            ->get()
            ->keyBy('id');
        $events = [];
        foreach ($eventIds as $eventId) {
            if ($eventRows->has($eventId)) {
                $events[] = $eventRows[$eventId]->toArray();
            }
        }

        // Autocomplete must also hide private groups from non-members.
        $groupHits = $client->index('groups')->search($term, [
            'filter'               => "tenant_id = {$tenantId} AND privacy = 'public'",
            'limit'                => $limit,
            'attributesToRetrieve' => ['id', 'name'],
        ])->getHits();
        // Revalidate against the database: a stale document can still claim
        // `privacy = public` after the group was made private or archived.
        $visibleGroups = array_flip($this->visibleGroupIds(array_column($groupHits, 'id'), $viewerId));
        $groups = array_values(array_filter(
            $groupHits,
            static fn (array $hit): bool => isset($visibleGroups[(int) ($hit['id'] ?? 0)]),
        ));

        return compact('listings', 'users', 'events', 'groups');
    }

    private function suggestionsViaSQL(string $term, int $limit, ?int $viewerId = null): array
    {
        $like = '%' . $term . '%';

        $listings = $this->listing->newQuery()
            ->where('title', 'LIKE', $like)
            ->tap(fn (Builder $q) => ListingService::applyPublicVisibility($q, $viewerId))
            ->select('id', 'title', 'type')
            ->orderByDesc('id')
            ->limit($limit)
            ->get()
            ->toArray();

        $userQuery = $this->user->newQuery()
            ->where(function (Builder $q) use ($like) {
                $q->where('first_name', 'LIKE', $like)
                  ->when(\App\Support\Names\NameAudience::mayFindBySurname(), fn ($surname) => $surname->orWhere('last_name', 'LIKE', $like))
                  ->orWhere('organization_name', 'LIKE', $like);
            })
            ->whereNotIn('status', ['banned', 'suspended']);
        MemberDirectoryVisibility::applyToEloquent($userQuery, (int) TenantContext::getId());
        BlockUserService::applyBilateralExclusion($userQuery, (int) TenantContext::getId(), (int) $viewerId);

        $users = $userQuery
            ->select('id', 'first_name', 'last_name', 'avatar_url', 'organization_name', 'profile_type')
            ->limit($limit)
            ->get()
            ->map(function (User $u) {
                $name = ($u->profile_type === 'organisation' && $u->organization_name)
                    ? $u->organization_name
                    : UserDisplayName::resolve($u);
                return [...$u->toArray(), 'name' => $name];
            })
            ->all();

        $eventQuery = $this->event->newQueryWithoutScopes()
            ->where('title', 'LIKE', $like)
            ->where('events.start_time', '>=', now());
        EventSearchVisibility::applyToEloquent($eventQuery, (int) TenantContext::getId());
        EventSearchVisibility::applyAudienceToEloquent($eventQuery, (int) TenantContext::getId(), $viewerId);
        $events = $eventQuery
            ->select('id', 'title', 'start_time')
            ->orderBy('start_time')
            ->limit($limit)
            ->get()
            ->toArray();

        $groupQuery = $this->group->newQuery()
            ->active()
            ->where('name', 'LIKE', $like);
        self::applyGroupSearchVisibility($groupQuery, $viewerId);
        $groups = $groupQuery
            ->select('id', 'name')
            ->orderByDesc('id')
            ->limit($limit)
            ->get()
            ->toArray();

        return compact('listings', 'users', 'events', 'groups');
    }

    // =========================================================================
    // Trending
    // =========================================================================

    /**
     * Get trending search terms from the search_logs table.
     *
     * @param int $days  Look-back period in days
     * @param int $limit Max terms to return
     * @return array Array of {term, count}
     */
    public function trending(int $days = 7, int $limit = 10): array
    {
        try {
            return DB::table('search_logs')
                ->select('query as term', DB::raw('COUNT(*) as count'))
                ->where('tenant_id', TenantContext::getId())
                ->where('created_at', '>=', now()->subDays($days))
                ->groupBy('query')
                ->orderByDesc('count')
                ->limit($limit)
                ->get()
                ->toArray();
        } catch (\Exception $e) {
            Log::warning('[SearchService] Failed to fetch trending queries: ' . $e->getMessage());
            return [];
        }
    }

    // =========================================================================
    // Static user search (used by UsersController member list)
    // =========================================================================

    /**
     * The members a search finds, best match first: somebody whose name was typed, then
     * the search engine's own order.
     *
     * @return list<int> ids, visible in this community's directory. The callers still
     *                   apply what depends on who is looking.
     */
    public static function searchUsersStatic(string $query, int $tenantId, int $limit = 200): array
    {
        return array_slice(array_merge(...self::memberMatches($query, $tenantId)), 0, min($limit, 200));
    }

    /**
     * The members a search finds, in three groups: a name that is exactly what was typed,
     * a name with every typed word beginning one of its words, and everybody else.
     *
     * The engine cannot be left to decide alone. It also answers with people who have only
     * one of the words anywhere in their profile, a town for instance, so a caller that
     * puts its answer in another order and takes the first ten loses the organisation
     * whose full name was typed. And it does not know about somebody who has just joined
     * or changed their name. Names are therefore always looked up in the database too.
     *
     * @return array{0: list<int>, 1: list<int>, 2: list<int>} the last group is best match first
     */
    public static function memberMatches(string $query, int $tenantId): array
    {
        $limit = 200;
        $groups = [[], [], []];
        $names = self::membersByName($query, $tenantId, $limit);
        // Asked for signs alone, the engine answers with everybody.
        $engine = preg_match('/[\p{L}\p{N}]/u', $query) === 1 ? (static::searchUserIds($query, $tenantId, $limit)['ids'] ?? []) : [];
        if ($engine !== []) {
            // The index cannot express the member's search opt-out, and may be behind on
            // who is active or approved.
            $visible = array_flip(MemberDirectoryVisibility::visibleIds($engine, $tenantId));
            $engine = array_filter(array_map('intval', $engine), static fn (int $id): bool => isset($visible[$id]));
        }
        foreach ($engine as $id) {
            if (($names[$id] ?? 2) === 2) {
                $groups[2][] = $id;
                unset($names[$id]);
            }
        }
        foreach ($names as $id => $group) {
            $groups[$group][] = $id;
        }

        return $groups;
    }

    /**
     * Members whose name has what was typed in it, from the database.
     *
     * @return array<int, int> id => 0 the whole name, 1 every word begins a word of it, 2 somewhere inside it
     */
    private static function membersByName(string $query, int $tenantId, int $limit): array
    {
        $like = '%' . addcslashes($query, '\\%_') . '%';
        $surname = NameAudience::mayFindBySurname();
        // Punctuation is not something people remember: "St. Mary's" is typed "st marys" or "st mary s".
        $plain = static fn (string $text): string => trim((string) preg_replace('/[^\p{L}\p{M}\p{N}]+/u', ' ', $text));
        $plainSql = static fn (string $sql): string => "TRIM(REGEXP_REPLACE({$sql}, '[^\\\\p{L}\\\\p{M}\\\\p{N}]+', ' '))";
        // A name with an apostrophe is compared with it left out as well as with a space there.
        $bothWays = static fn (string $sql): string => "CONCAT_WS(' ', {$sql}, REPLACE(REPLACE({$sql}, '''', ''), '’', ''))";
        $person = $surname ? "CONCAT_WS(' ', first_name, last_name)" : "COALESCE(first_name, '')";
        $typed = $plain($query);
        $group = '2';
        $bindings = [];
        $beginsWords = null;
        if ($typed !== '') {
            $words = array_slice(explode(' ', $typed), 0, 10);
            $beginsWords = [
                implode(' AND ', array_fill(0, count($words), "CONCAT(' ', " . $plainSql($bothWays("CONCAT_WS(' ', organization_name, {$person})")) . ') LIKE ?')),
                array_map(static fn (string $word): string => '% ' . $word . '%', $words),
            ];
            $organization = "COALESCE(organization_name, '')";
            $whole = array_map($plainSql, [$organization, "REPLACE(REPLACE({$organization}, '''', ''), '’', '')", $person, "REPLACE(REPLACE({$person}, '''', ''), '’', '')"]);
            $group = 'CASE WHEN ? IN (' . implode(', ', $whole) . ") THEN 0 WHEN {$beginsWords[0]} THEN 1 ELSE 2 END";
            $bindings = [$typed, ...$beginsWords[1]];
        }

        return User::where('tenant_id', $tenantId)
            ->where(function ($q) use ($like, $surname, $beginsWords) {
                $q->where('first_name', 'LIKE', $like)
                  ->orWhere('organization_name', 'LIKE', $like)
                  ->when($surname, fn ($names) => $names->orWhere('last_name', 'LIKE', $like)
                      ->orWhereRaw("CONCAT(first_name, ' ', last_name) LIKE ?", [$like]))
                  ->when($beginsWords !== null, fn ($names) => $names->orWhereRaw("({$beginsWords[0]})", $beginsWords[1]));
            })
            ->where('status', 'active')
            ->where('is_approved', true)
            // Respect search-opt-out (matches SQL path in UsersController::index).
            ->where(function ($q) {
                $q->where('privacy_search', 1)->orWhereNull('privacy_search');
            })
            ->selectRaw("id, {$group} AS name_match", $bindings)
            ->orderBy('name_match')
            ->orderBy('id')
            ->limit($limit)
            ->toBase()
            ->get()
            ->mapWithKeys(static fn (object $row): array => [(int) $row->id => (int) $row->name_match])
            ->all();
    }

    /**
     * Revalidate external Event hit IDs against current tenant-owned database
     * state. Preserves Meilisearch relevance order while dropping stale rows.
     *
     * @param array<int,mixed> $eventIds
     * @param int|null $viewerId Viewer for the group-audience check; null = anonymous.
     * @return list<int>
     */
    private static function visibleEventIds(array $eventIds, int $tenantId, ?int $viewerId = null): array
    {
        $eventIds = array_values(array_unique(array_filter(
            array_map('intval', $eventIds),
            static fn (int $id): bool => $id > 0,
        )));
        if ($eventIds === [] || $tenantId <= 0) {
            return [];
        }

        $query = Event::withoutGlobalScopes()
            ->whereIn('events.id', $eventIds)
            ->where('events.start_time', '>=', now());
        EventSearchVisibility::applyToEloquent($query, $tenantId);
        EventSearchVisibility::applyAudienceToEloquent($query, $tenantId, $viewerId);
        $visible = $query
            ->pluck('events.id')
            ->map(static fn (mixed $id): int => (int) $id)
            ->flip();

        return array_values(array_filter(
            $eventIds,
            static fn (int $id): bool => $visible->has($id),
        ));
    }

    /**
     * Hydrate Meilisearch event hits from the database, preserving relevance
     * order. The index can be stale after an outage or a delayed asynchronous
     * delete, and it carries no group audience, so every hit is re-checked
     * against the canonical lifecycle AND the viewer's group audience.
     *
     * @param array<int, array<string, mixed>> $hits
     * @return list<array<string, mixed>>
     */
    private function hydrateEventHits(array $hits, int $tenantId, ?int $viewerId): array
    {
        $eventIds = array_values(array_unique(array_map('intval', array_column($hits, 'id'))));
        if ($eventIds === []) {
            return [];
        }

        $eventQuery = $this->event->newQueryWithoutScopes()
            ->with(['user:id,first_name,last_name,profile_type,organization_name,avatar_url'])
            ->whereIn('events.id', $eventIds)
            ->where('events.start_time', '>=', now());
        EventSearchVisibility::applyToEloquent($eventQuery, $tenantId);
        EventSearchVisibility::applyAudienceToEloquent($eventQuery, $tenantId, $viewerId);
        $events = $eventQuery->get()->keyBy('id');

        $rows = [];
        foreach ($eventIds as $eventId) {
            if ($events->has($eventId)) {
                $rows[] = self::eventSearchRow($events[$eventId]);
            }
        }

        return $rows;
    }

    /**
     * Search results are a discovery surface: they never carry an event's join
     * link or video URL, whoever is searching. The shared contract mapper
     * reports the event as online with a `restricted` reveal state; the event
     * page (EventPolicy::viewMeetingLink) is where an eligible member gets it.
     *
     * @return array<string, mixed>
     */
    private static function eventSearchRow(Event $event): array
    {
        $row = $event->toArray();

        return EventContractMapper::redactLegacyOnlineFields(
            $row,
            EventContractMapper::onlineAccess($row, false),
        );
    }

    /**
     * Hydrate Meilisearch group hits from the database under the same group
     * visibility rule as the SQL path, preserving relevance order.
     *
     * @param array<int, array<string, mixed>> $hits
     * @return list<array<string, mixed>>
     */
    private function hydrateGroupHits(array $hits, ?int $viewerId): array
    {
        $groupIds = array_values(array_unique(array_map('intval', array_column($hits, 'id'))));
        if ($groupIds === []) {
            return [];
        }

        $groupQuery = $this->group->newQuery()
            ->active()
            ->withCount('activeMembers')
            ->whereIn('groups.id', $groupIds);
        self::applyGroupSearchVisibility($groupQuery, $viewerId);
        $groups = $groupQuery->get()->keyBy('id');

        $rows = [];
        foreach ($groupIds as $groupId) {
            if ($groups->has($groupId)) {
                $rows[] = [
                    ...$groups[$groupId]->toArray(),
                    'members_count' => $groups[$groupId]->active_members_count,
                ];
            }
        }

        return $rows;
    }

    /**
     * @param array<int, mixed> $groupIds
     * @return list<int>
     */
    private function visibleGroupIds(array $groupIds, ?int $viewerId): array
    {
        $groupIds = array_values(array_unique(array_filter(
            array_map('intval', $groupIds),
            static fn (int $id): bool => $id > 0,
        )));
        if ($groupIds === []) {
            return [];
        }

        $query = $this->group->newQuery()->active()->whereIn('groups.id', $groupIds);
        self::applyGroupSearchVisibility($query, $viewerId);
        $visible = $query->pluck('groups.id')->map(static fn (mixed $id): int => (int) $id)->flip();

        return array_values(array_filter($groupIds, static fn (int $id): bool => $visible->has($id)));
    }

    /**
     * The group directory rule (GroupService::getAll): public groups, plus
     * groups the viewer owns or actively belongs to; tenant admins
     * (GroupAccessService::isTenantAdmin) see all. Null viewer = public only.
     */
    private static function applyGroupSearchVisibility(Builder $query, ?int $viewerId): void
    {
        $viewerId = $viewerId !== null && $viewerId > 0 ? $viewerId : null;
        if ($viewerId !== null && GroupAccessService::isTenantAdmin($viewerId)) {
            return;
        }

        $tenantId = (int) TenantContext::getId();
        $query->where(static function (Builder $q) use ($viewerId, $tenantId): void {
            $q->where('groups.visibility', 'public');
            if ($viewerId !== null) {
                $q->orWhere('groups.owner_id', $viewerId)
                    ->orWhereIn('groups.id', static function ($sub) use ($viewerId, $tenantId): void {
                        $sub->select('group_id')
                            ->from('group_members')
                            ->where('tenant_id', $tenantId)
                            ->where('user_id', $viewerId)
                            ->where('status', 'active');
                    });
            }
        });
    }

    // =========================================================================
    // Private helpers
    // =========================================================================

    private function applySortOrder(Builder $query, string $sort, string $dateColumn = 'created_at'): void
    {
        match ($sort) {
            'newest' => $query->orderByDesc($dateColumn),
            'oldest' => $query->orderBy($dateColumn),
            default  => $query->orderByDesc('id'),
        };
    }
}
