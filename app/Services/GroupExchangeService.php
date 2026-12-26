<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use App\Core\TenantContext;
use App\I18n\LocaleContext;
use App\Models\Notification;
use App\Support\CommunityRecord;
use App\Support\SafeguardingInteractionDecision;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use App\Support\UserDisplayName;

/**
 * GroupExchangeService — Native Laravel implementation for group time exchanges.
 *
 * Manages multi-participant time credit exchanges with equal, custom, or weighted splits.
 * Tables: group_exchanges, group_exchange_participants
 */
class GroupExchangeService
{
    private ?SafeguardingInteractionDecision $lastContactRestriction = null;
    private ?string $lastCreationError = null;

    public function __construct()
    {
    }

    /**
     * Create a new group exchange.
     */
    public function create(int $organizerId, array $data): ?int
    {
        $this->lastContactRestriction = null;
        $this->lastCreationError = null;
        $tenantId = TenantContext::getId();
        $participants = [];
        foreach (is_array($data['participants'] ?? null) ? $data['participants'] : [] as $participant) {
            $userId = (int) ($participant['user_id'] ?? 0);
            $role = trim((string) ($participant['role'] ?? ''));
            if ($userId <= 0 || $role === '') {
                continue;
            }
            $participants[$userId . ':' . $role] = [
                'user_id' => $userId,
                'role' => $role,
                'hours' => (float) ($participant['hours'] ?? 0),
                'weight' => (float) ($participant['weight'] ?? 1.0),
            ];
        }
        ksort($participants);
        $participants = array_values($participants);
        $intent = [
            'title' => trim((string) ($data['title'] ?? '')),
            'description' => trim((string) ($data['description'] ?? '')) ?: null,
            'listing_id' => isset($data['listing_id']) ? (int) $data['listing_id'] : null,
            'split_type' => (string) ($data['split_type'] ?? 'equal'),
            'total_hours' => (float) ($data['total_hours'] ?? 0),
            'participants' => $participants,
        ];
        $identity = GroupExchangeCreationReceiptService::identity(
            is_string($data['idempotency_key'] ?? null) ? $data['idempotency_key'] : null,
            $intent,
        );
        if ($identity === false) {
            $this->lastCreationError = 'IDEMPOTENCY_INVALID';
            return null;
        }

        return DB::transaction(function () use ($tenantId, $organizerId, $intent, $participants, $identity): ?int {
            if ($identity !== null) {
                GroupExchangeCreationReceiptService::lockActor($tenantId, $organizerId);
                $receipt = GroupExchangeCreationReceiptService::find($tenantId, $organizerId, $identity['key_hash']);
                if ($receipt !== null) {
                    if (! hash_equals((string) $receipt->request_hash, $identity['request_hash'])) {
                        $this->lastCreationError = 'IDEMPOTENCY_CONFLICT';
                        return null;
                    }
                    $existing = DB::table('group_exchanges')
                        ->where('tenant_id', $tenantId)
                        ->where('id', (int) $receipt->group_exchange_id)
                        ->value('id');
                    if ($existing === null) {
                        $this->lastCreationError = 'IDEMPOTENCY_RESULT_GONE';
                        return null;
                    }
                    return (int) $existing;
                }
            }

            CommunityRecord::assertOurs('listings', $intent['listing_id'], 'listing_id', __('api.listing_not_found'));

            $contactIds = array_values(array_unique(array_merge(
                [$organizerId],
                array_column($participants, 'user_id'),
            )));
            $tenantUserCount = (int) DB::table('users')
                ->where('tenant_id', $tenantId)
                ->where('status', 'active')
                ->whereIn('id', $contactIds)
                ->count();
            $restriction = $this->firstContactRestriction($contactIds, $tenantId, 'group_exchange_create');
            if ($tenantUserCount !== count($contactIds) || $restriction !== null) {
                $this->lastContactRestriction = $restriction;
                if ($restriction === null) {
                    $this->lastCreationError = 'PARTICIPANT_UNAVAILABLE';
                }
                return null;
            }

            $id = (int) DB::table('group_exchanges')->insertGetId([
                'tenant_id'    => $tenantId,
                'title'        => $intent['title'],
                'description'  => $intent['description'],
                'organizer_id' => $organizerId,
                'listing_id'   => $intent['listing_id'],
                // F-177: server-derived. A new exchange always starts as a draft —
                // only start() may move it on, after its provider/receiver and
                // conservation checks — and the organiser cannot name a broker or
                // write "broker notes" for one; nothing member-facing assigns those.
                'status'       => 'draft',
                'split_type'   => $intent['split_type'],
                'total_hours'  => $intent['total_hours'],
                'broker_id'    => null,
                'broker_notes' => null,
                'created_at'   => now(),
                'updated_at'   => now(),
            ]);

            foreach ($participants as $participant) {
                DB::table('group_exchange_participants')->insert([
                    'group_exchange_id' => $id,
                    'user_id' => $participant['user_id'],
                    'role' => $participant['role'],
                    'hours' => $participant['hours'],
                    'weight' => $participant['weight'],
                    'confirmed' => 0,
                    'created_at' => now(),
                ]);
            }

            if ($identity !== null) {
                GroupExchangeCreationReceiptService::store(
                    $tenantId,
                    $organizerId,
                    $identity,
                    $id,
                );
            }

            return $id;
        });
    }

    public function getLastCreationError(): ?string
    {
        return $this->lastCreationError;
    }

    /**
     * Get a single exchange by ID with its participants.
     */
    public function get(int $id): ?array
    {
        return DB::transaction(fn () => $this->getLockedSnapshot($id));
    }

    private function getLockedSnapshot(int $id): ?array
    {
        $tenantId = TenantContext::getId();

        $exchange = DB::table('group_exchanges')
            ->where('id', $id)
            ->where('tenant_id', $tenantId)
            ->lockForUpdate()->first();

        if (! $exchange) {
            return null;
        }

        $participants = DB::table('group_exchange_participants as p')
            ->join('users as u', function ($join) use ($tenantId) {
                $join->on('p.user_id', '=', 'u.id')
                    ->where('u.tenant_id', '=', $tenantId);
            })
            ->where('p.group_exchange_id', $id)
            ->orderBy('p.id')
            ->select([
                'p.id as participant_id',
                'p.group_exchange_id',
                'p.user_id',
                'p.role',
                'p.hours',
                'p.weight',
                'p.confirmed',
                'p.confirmed_at',
                'p.notes',
                'p.created_at',
                'u.first_name',
                'u.last_name', 'u.profile_type', 'u.organization_name',
                'u.avatar_url',
            ])
            ->get();

        // The React detail page reads user_name / user_avatar. Keep the legacy
        // name / avatar_url keys too so any other consumer is unaffected.
        // F-146: participants' email addresses are never part of the snapshot —
        // it is returned to the organiser and to every other participant.
        $participantList = $participants->map(function ($p) {
            $fullName = UserDisplayName::resolve($p);

            return [
                'id'                => (int) $p->participant_id,
                'group_exchange_id' => (int) $p->group_exchange_id,
                'user_id'           => (int) $p->user_id,
                'name'              => $fullName,
                'user_name'         => $fullName,
                'avatar_url'        => $p->avatar_url,
                'user_avatar'       => $p->avatar_url,
                'role'              => $p->role,
                'hours'             => (float) $p->hours,
                'weight'            => (float) $p->weight,
                'confirmed'         => (bool) $p->confirmed,
                'confirmed_at'      => $p->confirmed_at,
                'notes'             => $p->notes,
                'created_at'        => $p->created_at,
            ];
        })->all();

        $organizer = DB::table('users')
            ->where('id', $exchange->organizer_id)
            ->where('tenant_id', $tenantId)
            ->select(['first_name', 'last_name', 'profile_type', 'organization_name', 'avatar_url'])
            ->first();

        $organizerName = $organizer
            ? UserDisplayName::resolve($organizer)
            : '';

        return [
            'id'                => (int) $exchange->id,
            'tenant_id'         => (int) $exchange->tenant_id,
            'title'             => $exchange->title,
            'description'       => $exchange->description,
            'organizer_id'      => (int) $exchange->organizer_id,
            'organizer_name'    => $organizerName,
            'organizer_avatar'  => $organizer->avatar_url ?? null,
            'listing_id'        => $exchange->listing_id ? (int) $exchange->listing_id : null,
            'status'            => $exchange->status,
            'split_type'        => $exchange->split_type,
            'total_hours'       => (float) $exchange->total_hours,
            'broker_id'         => $exchange->broker_id ? (int) $exchange->broker_id : null,
            'broker_notes'      => $exchange->broker_notes,
            'broker_decision'   => $exchange->broker_decision,
            'broker_decided_at' => $exchange->broker_decided_at,
            'approval_requested_at' => $exchange->approval_requested_at,
            'completed_at'      => $exchange->completed_at,
            'created_at'        => $exchange->created_at,
            'updated_at'        => $exchange->updated_at,
            'calculated_split'  => $this->calculateSplit($id),
            // A workshop's leftover hours, which go to the community time fund.
            'community_fund_hours' => $this->splitFor($id)['community_fund_hours'] ?? 0.0,
            'terms_token'       => $this->termsToken((array) $exchange, $participantList),
            'participant_count' => count($participantList),
            'participants'      => $participantList,
        ];
    }

    /**
     * List exchanges for a user (as organizer or participant).
     *
     * @return array{items: array, has_more: bool}
     */
    public function listForUser(int $userId, array $filters = []): array
    {
        $tenantId = TenantContext::getId();
        $limit = min((int) ($filters['limit'] ?? 20), 100);
        $offset = (int) ($filters['offset'] ?? 0);

        $query = DB::table('group_exchanges as e')
            ->leftJoin('users as org', function ($join) use ($tenantId) {
                $join->on('org.id', '=', 'e.organizer_id')
                    ->where('org.tenant_id', '=', $tenantId);
            })
            ->where('e.tenant_id', $tenantId)
            ->where(function ($q) use ($userId) {
                $q->where('e.organizer_id', $userId)
                  ->orWhereExists(function ($sub) use ($userId) {
                      $sub->select(DB::raw(1))
                          ->from('group_exchange_participants')
                          ->whereColumn('group_exchange_participants.group_exchange_id', 'e.id')
                          ->where('group_exchange_participants.user_id', $userId);
                  });
            })
            ->select([
                'e.id',
                'e.title',
                'e.description',
                'e.organizer_id',
                'e.status',
                'e.split_type',
                'e.total_hours',
                'e.created_at',
                'e.updated_at',
                'e.completed_at',
                'org.first_name as organizer_first_name',
                'org.last_name as organizer_last_name', 'org.profile_type as organizer_profile_type', 'org.organization_name as organizer_organization_name',
                'org.avatar_url as organizer_avatar',
                DB::raw('(SELECT COUNT(*) FROM group_exchange_participants gp WHERE gp.group_exchange_id = e.id) as participant_count'),
            ])
            ->selectSub(
                DB::table('group_exchange_participants as gc')
                    ->whereColumn('gc.group_exchange_id', 'e.id')
                    ->where('gc.confirmed', 1)
                    ->selectRaw('COUNT(*)'),
                'confirmed_count',
            )
            ->selectSub(
                DB::table('group_exchange_participants as gm')
                    ->whereColumn('gm.group_exchange_id', 'e.id')
                    ->where('gm.user_id', $userId)
                    ->where('gm.confirmed', 0)
                    ->selectRaw('COUNT(*)'),
                'my_unconfirmed',
            );

        if (! empty($filters['status'])) {
            $query->where('e.status', $filters['status']);
        }

        $query->orderByDesc('e.id');

        $exchanges = $query->offset($offset)->limit($limit + 1)->get();

        $hasMore = $exchanges->count() > $limit;
        if ($hasMore) {
            $exchanges->pop();
        }

        $items = $exchanges->map(fn ($e) => [
            'id'                => (int) $e->id,
            'title'             => $e->title,
            'description'       => $e->description,
            'organizer_id'      => (int) $e->organizer_id,
            'organizer_name'    => UserDisplayName::resolvePrefixed($e, 'organizer_'),
            'organizer_avatar'  => $e->organizer_avatar,
            'status'            => $e->status,
            'split_type'        => $e->split_type,
            'total_hours'       => (float) $e->total_hours,
            'participant_count' => (int) $e->participant_count,
            'confirmed_count'   => (int) $e->confirmed_count,
            // Only an exchange that has been started asks anyone to confirm.
            'needs_my_confirmation' => $e->status === 'pending_confirmation' && (int) $e->my_unconfirmed > 0,
            'created_at'        => $e->created_at,
            'updated_at'        => $e->updated_at,
            'completed_at'      => $e->completed_at,
        ])->all();

        return [
            'items'    => $items,
            'has_more' => $hasMore,
        ];
    }

    /**
     * Add a participant to an exchange.
     */
    public function addParticipant(int $exchangeId, int $userId, string $role, float $hours = 0, float $weight = 1.0): bool
    {
        $this->lastContactRestriction = null;
        $sentBack = false;
        $added = DB::transaction(function () use ($exchangeId, $userId, $role, $hours, $weight, &$sentBack): bool {
            $exchange = DB::table('group_exchanges')->where('id', $exchangeId)
                ->where('tenant_id', TenantContext::getId())->lockForUpdate()->first(['status']);
            if (! $exchange || in_array($exchange->status, ['completed', 'cancelled'], true)) {
                return false;
            }
            $added = $this->addParticipantToMutableExchange($exchangeId, $userId, $role, $hours, $weight);
            $sentBack = $added && $this->reopenAfterChange($exchangeId);

            return $added;
        });
        if ($sentBack) {
            $this->tellCoordinators($exchangeId);
        }

        return $added;
    }

    private function addParticipantToMutableExchange(int $exchangeId, int $userId, string $role, float $hours, float $weight): bool
    {
        $this->lastContactRestriction = null;
        $tenantId = TenantContext::getId();
        $exchange = DB::table('group_exchanges')
            ->where('id', $exchangeId)
            ->where('tenant_id', $tenantId)
            ->first(['organizer_id']);
        if (! $exchange) {
            return false;
        }

        $targetExists = DB::table('users')
            ->where('id', $userId)
            ->where('tenant_id', $tenantId)
            ->where('status', 'active')
            ->exists();
        if (! $targetExists) {
            return false;
        }

        // Check if already exists
        $exists = DB::table('group_exchange_participants')
            ->where('group_exchange_id', $exchangeId)
            ->where('user_id', $userId)
            ->where('role', $role)
            ->exists();

        if ($exists) {
            return false;
        }

        // Someone who asked for a coordinator to look over their exchanges can be
        // added: the exchange then waits for one (start(), reopenAfterChange()).
        $existingUserIds = DB::table('group_exchange_participants')
            ->where('group_exchange_id', $exchangeId)
            ->pluck('user_id')
            ->map(static fn (mixed $id): int => (int) $id)
            ->all();
        $contactIds = array_values(array_unique(array_merge(
            [(int) $exchange->organizer_id, $userId],
            $existingUserIds,
        )));
        $restriction = $this->firstContactRestriction($contactIds, $tenantId, 'group_exchange_add_participant');
        if ($restriction !== null) {
            $this->lastContactRestriction = $restriction;
            return false;
        }

        DB::table('group_exchange_participants')->insert([
            'group_exchange_id' => $exchangeId,
            'user_id'           => $userId,
            'role'              => $role,
            'hours'             => $hours,
            'weight'            => $weight,
            'confirmed'         => 0,
            'created_at'        => now(),
        ]);
        // Asked again after declining: they have not declined this time.
        $this->forgetDeclines($exchangeId, $userId);

        // Membership can change every participant's share; old consent no longer applies.
        DB::table('group_exchange_participants')->where('group_exchange_id', $exchangeId)
            ->update(['confirmed' => 0, 'confirmed_at' => null]);

        return true;
    }

    public function getLastContactRestriction(): ?SafeguardingInteractionDecision
    {
        return $this->lastContactRestriction;
    }

    /**
     * Remove a participant from an exchange.
     */
    public function removeParticipant(int $exchangeId, int $userId): bool
    {
        $sentBack = false;
        $done = DB::transaction(function () use ($exchangeId, $userId, &$sentBack): bool {
            $exchange = DB::table('group_exchanges')->where('id', $exchangeId)
                ->where('tenant_id', TenantContext::getId())->lockForUpdate()->first(['status']);
            if (! $exchange || in_array($exchange->status, ['completed', 'cancelled'], true)) {
                return false;
            }
            $deleted = DB::table('group_exchange_participants')
                ->where('group_exchange_id', $exchangeId)->where('user_id', $userId)->delete();
            if ($deleted > 0) {
                DB::table('group_exchange_participants')->where('group_exchange_id', $exchangeId)
                    ->update(['confirmed' => 0, 'confirmed_at' => null]);
                $sentBack = $this->reopenAfterChange($exchangeId);
            }
            // Removing an already absent member is an accepted no-op on an open exchange.
            return true;
        });
        if ($sentBack) {
            $this->tellCoordinators($exchangeId);
        }

        return $done;
    }

    /** The statuses in which an exchange has not been settled or ended. */
    private const OPEN = ['draft', 'pending_participants', GroupExchangeApprovalService::WAITING, 'pending_confirmation'];

    /**
     * Somebody asked to take part says no, at any time until the exchange is
     * completed, also after confirming. They are taken out of it, and only the
     * organiser is told.
     *
     * Everyone else's share may have changed, so one people were confirming becomes
     * a draft: the organiser looks at the people and hours and starts it again. One
     * waiting for a coordinator goes on waiting.
     *
     * Deliberately no contact or safeguarding check: nothing may keep a person in
     * an exchange they do not want. No reason is asked for or kept.
     *
     * @return array{success: bool, code?: string, error?: string}
     */
    public function decline(int $exchangeId, int $userId): array
    {
        $tenantId = TenantContext::getId();
        $exchange = null;
        $result = DB::transaction(function () use ($exchangeId, $userId, $tenantId, &$exchange): array {
            $found = $this->lockExchange($exchangeId, $tenantId);
            if ($found === null) {
                return ['success' => false, 'code' => 'NOT_FOUND', 'error' => __('api.group_exchange_not_found')];
            }
            if ((int) $found->organizer_id === $userId) {
                return ['success' => false, 'code' => 'ORGANISER_CANNOT_DECLINE', 'error' => __('group_exchange.decline.organiser')];
            }
            $mine = DB::table('group_exchange_participants')->where('group_exchange_id', $exchangeId)->where('user_id', $userId);
            if (! (clone $mine)->exists()) {
                // The answer to the first request may have been lost on the way.
                return $this->declinesOf($exchangeId, $tenantId)->where('user_id', $userId)->exists()
                    ? ['success' => true]
                    : ['success' => false, 'code' => 'FORBIDDEN', 'error' => __('group_exchange.decline.not_in')];
            }
            if (! in_array($found->status, self::OPEN, true)) {
                return ['success' => false, 'code' => 'EXCHANGE_CLOSED', 'error' => __('group_exchange.decline.closed')];
            }

            $mine->delete();
            DB::table('group_exchange_participants')->where('group_exchange_id', $exchangeId)
                ->update(['confirmed' => 0, 'confirmed_at' => null]);
            DB::table('group_exchange_declines')->insert([
                'tenant_id' => $tenantId, 'group_exchange_id' => $exchangeId, 'user_id' => $userId, 'declined_at' => now(),
            ]);
            if ($found->status === 'pending_confirmation') {
                $this->makeDraftAgain($exchangeId, $tenantId);
            }
            $exchange = $found;

            return ['success' => true];
        });

        if ($exchange !== null) {
            $person = DB::table('users')->where('id', $userId)->where('tenant_id', $tenantId)
                ->first(['id', 'first_name', 'profile_type', 'organization_name']);
            $this->tellOrganizer(
                $exchange,
                $tenantId,
                $exchange->status === 'pending_confirmation' ? 'declined_draft_again' : 'declined',
                name: $person !== null ? UserDisplayName::publicName($person) : '',
            );
        }

        return $result;
    }

    public function canDecline(array $exchange, int $userId): bool
    {
        return (int) $exchange['organizer_id'] !== $userId
            && in_array($exchange['status'], self::OPEN, true)
            && in_array($userId, array_column($exchange['participants'], 'user_id'), true);
    }

    /**
     * For the organiser, in their language: who has declined and so is no longer
     * among the people, while that still has to be put right. Null when nobody has.
     */
    public function declinedNotice(array $exchange, int $viewerId): ?string
    {
        if ((int) $exchange['organizer_id'] !== $viewerId) {
            return null;
        }
        $names = DB::table('group_exchange_declines as d')
            ->join('users as u', fn ($join) => $join->on('u.id', '=', 'd.user_id')->on('u.tenant_id', '=', 'd.tenant_id'))
            ->where('d.group_exchange_id', $exchange['id'])->where('d.tenant_id', TenantContext::getId())
            ->orderBy('d.id')
            ->get(['u.first_name', 'u.profile_type', 'u.organization_name'])
            ->map(static fn (object $u): string => UserDisplayName::publicName($u))
            ->filter();

        return $names->isEmpty() ? null : __('group_exchange.decline.notice', ['names' => $names->implode(', ')]);
    }

    private function declinesOf(int $exchangeId, int $tenantId): Builder
    {
        return DB::table('group_exchange_declines')->where('group_exchange_id', $exchangeId)->where('tenant_id', $tenantId);
    }

    /** Kept only while the organiser still has to act on it. */
    private function forgetDeclines(int $exchangeId, ?int $userId = null): void
    {
        $this->declinesOf($exchangeId, (int) TenantContext::getId())
            ->when($userId !== null, fn ($q) => $q->where('user_id', $userId))
            ->delete();
    }

    /**
     * People who could not pay their share if the exchange were completed now, in
     * the same order and rounding as completeLocked(): what somebody earns earlier
     * in the same exchange counts.
     *
     * @return list<object> rows of `users`
     */
    private function peopleShortOfCredits(int $exchangeId): array
    {
        $calc = $this->splitFor($exchangeId);
        if ($calc === null || $calc['problem'] !== null) {
            return [];
        }
        $people = DB::table('users')->where('tenant_id', TenantContext::getId())
            ->whereIn('id', array_unique(array_column($calc['lines'], 'user_id')))
            ->get(['id', 'first_name', 'profile_type', 'organization_name', 'balance'])->keyBy('id');
        $cents = $people->map(static fn (object $u): int => (int) round((float) $u->balance * 100))->all();
        $short = [];
        foreach ($calc['lines'] as $line) {
            $id = (int) $line['user_id'];
            $amount = (int) round((float) $line['hours'] * 100);
            if ($amount <= 0 || ! isset($cents[$id])) {
                continue;
            }
            if ($line['role'] === 'provider') {
                $cents[$id] += $amount;
            } elseif ($cents[$id] >= $amount) {
                $cents[$id] -= $amount;
            } else {
                $short[$id] = $people[$id];
            }
        }

        return array_values($short);
    }

    /**
     * A warning, in the reader's language, that somebody cannot pay yet. It never
     * stops anything: they may have earned enough by the time it is completed.
     *
     * Everyone is told about themselves. The organiser is told about the others by
     * first name, never an amount, and only once they have been asked to confirm:
     * before that, anyone could be put in a draft without knowing it and the hours
     * changed until the warning gave their balance away.
     */
    public function creditWarning(array $exchange, int $viewerId): ?string
    {
        if (! in_array($exchange['status'], self::OPEN, true)) {
            return null;
        }
        $id = (int) $exchange['id'];
        $isOrganiser = (int) $exchange['organizer_id'] === $viewerId;
        // Status, people and hours are read together under the exchange's lock: read apart,
        // somebody added in between could be named without having been asked.
        [$seesOthers, $short] = $isOrganiser && $exchange['status'] === 'pending_confirmation'
            ? DB::transaction(fn (): array => [
                $this->lockExchange($id, (int) TenantContext::getId())?->status === 'pending_confirmation',
                $this->peopleShortOfCredits($id),
            ])
            : [false, $this->peopleShortOfCredits($id)];
        $own = false;
        $names = [];
        foreach ($short as $person) {
            if ((int) $person->id === $viewerId) {
                $own = true;
            } elseif ($seesOthers) {
                $names[] = UserDisplayName::publicName($person);
            }
        }
        if (! $own && $names === []) {
            return null;
        }

        return implode(' ', array_filter([
            $own ? __('group_exchange.credits.own') : null,
            $names !== [] ? __('group_exchange.credits.others', ['names' => implode(', ', $names)]) : null,
            __('group_exchange.credits.effect'),
        ]));
    }

    /**
     * Calculate the hour split for an exchange based on its split type.
     *
     * @return array<int, array{user_id: int, role: string, hours: float}>
     */
    public function calculateSplit(int $exchangeId): array
    {
        return $this->splitFor($exchangeId)['lines'] ?? [];
    }

    /**
     * The full split for an exchange — per-person lines, the community fund's
     * share and any problem — from GroupExchangeSplitCalculator, the one place
     * the arithmetic lives. Null when the exchange is not in this tenant or has
     * no participants.
     *
     * @return array{lines: list<array{user_id:int, role:string, hours:float}>, community_fund_hours: float, earned: float, paid: float, problem: ?string}|null
     */
    public function splitFor(int $exchangeId): ?array
    {
        $tenantId = TenantContext::getId();

        $exchange = DB::table('group_exchanges')
            ->where('id', $exchangeId)
            ->where('tenant_id', $tenantId)
            ->first();

        if (! $exchange) {
            return null;
        }

        $participants = DB::table('group_exchange_participants')
            ->where('group_exchange_id', $exchangeId)
            ->get();

        if ($participants->isEmpty()) {
            return null;
        }

        return GroupExchangeSplitCalculator::compute(
            (string) $exchange->split_type,
            (float) $exchange->total_hours,
            $participants->map(static fn ($p): array => [
                'user_id' => (int) $p->user_id,
                'role' => (string) $p->role,
                'hours' => (float) $p->hours,
                'weight' => (float) $p->weight,
            ])->values()->all(),
        );
    }

    /**
     * What every person in a draft would earn or pay, and the community fund's
     * share — nothing is saved. Names are looked up among this community's
     * members only (anyone else is listed without a name), and no email or
     * other contact detail is returned.
     *
     * @return array{
     *   lines: list<array{user_id:int, name:?string, role:string, hours:float, verb:string}>,
     *   community_fund_hours: float,
     *   totals: array{earned: float, paid: float, to_fund: float},
     *   problem: ?array{code: string, message: string}
     * }
     */
    public const PREVIEW_MAX_PARTICIPANTS = 200;

    /** As many hours as an exchange can be saved with. */
    private const MOST_HOURS = 99_999_999.99;

    public function preview(array $data, ?int $viewerId = null): array
    {
        $tenantId = TenantContext::getId();
        $limited = static fn (mixed $value): float => max(-self::MOST_HOURS, min(self::MOST_HOURS, (float) $value));
        $participants = [];
        foreach (is_array($data['participants'] ?? null) ? $data['participants'] : [] as $participant) {
            $userId = (int) ($participant['user_id'] ?? 0);
            $role = trim((string) ($participant['role'] ?? ''));
            if ($userId <= 0 || $role === '') {
                continue;
            }
            $participants[] = [
                'user_id' => $userId,
                'role' => $role,
                'hours' => $limited($participant['hours'] ?? 0),
                'weight' => $limited($participant['weight'] ?? 1.0),
            ];
        }

        $calc = GroupExchangeSplitCalculator::compute(
            (string) ($data['split_type'] ?? 'equal'),
            $limited($data['total_hours'] ?? 0),
            $participants,
        );

        $ids = array_values(array_unique(array_column($calc['lines'], 'user_id')));
        $names = $ids === [] ? [] : DB::table('users')
            ->where('tenant_id', $tenantId)
            ->whereIn('id', $ids)
            // Review I2: never a name lookup — only people a member could find
            // in the directory anyway (active, not deleted, visible in search),
            // plus the caller themselves.
            ->where(static function ($q) use ($viewerId): void {
                $q->where(static function ($v): void {
                    $v->where('status', 'active')
                        ->whereNull('deleted_at')
                        ->where(static fn ($s) => $s->where('privacy_search', 1)->orWhereNull('privacy_search'));
                });
                if ($viewerId !== null) {
                    $q->orWhere('id', $viewerId);
                }
            })
            ->get(['id', 'first_name', 'last_name', 'profile_type', 'organization_name'])
            // E-122: the caller's own name in full; everyone else as the
            // central rule allows (first name unless the caller is staff).
            ->mapWithKeys(static fn ($u): array => [(int) $u->id => $viewerId !== null && (int) $u->id === $viewerId
                ? UserDisplayName::full($u, \App\Support\Names\NameReason::SELF)
                : UserDisplayName::resolve($u)])
            ->all();

        $message = $this->problemMessage($calc);

        return [
            'lines' => array_map(static fn (array $line): array => [
                'user_id' => $line['user_id'],
                'name' => $names[$line['user_id']] ?? null,
                'role' => $line['role'],
                'hours' => $line['hours'],
                'verb' => $line['role'] === 'provider' ? 'earns' : 'pays',
            ], $calc['lines']),
            'community_fund_hours' => $calc['community_fund_hours'],
            'totals' => [
                'earned' => $calc['earned'],
                'paid' => $calc['paid'],
                'to_fund' => $calc['community_fund_hours'],
            ],
            'problem' => $calc['problem'] === null ? null : [
                'code' => $calc['problem'],
                'message' => (string) $message,
            ],
        ];
    }

    /**
     * Conservation guard: the credits complete() would give providers must equal
     * the debits it would take from receivers, or completing the exchange changes
     * the total credits in circulation. Equal/weighted splits are derived from
     * total_hours per role so they conserve by construction, but a CUSTOM split
     * returns whatever hours each participant was added with — unvalidated, an
     * organizer could set provider=100h / receiver=1h and mint 99 credits on
     * completion. Totals are computed exactly as complete() applies them (rounded
     * to 2dp, entries <= 0 skipped) so a negative-hours row can't disguise an
     * imbalance that a plain SUM() would miss.
     *
     * A workshop's leftover hours go to the community time fund, so the fund's
     * share counts as a credit: attendees' debits == givers' credits + fund.
     *
     * @param array<int, array{user_id: int, role: string, hours: float}> $split
     * @return string|null translated rejection message, or null when balanced
     */
    private function splitImbalanceError(array $split, float $fundHours = 0.0): ?string
    {
        $credits = round($fundHours, 2);
        $debits = 0.0;

        foreach ($split as $entry) {
            $hours = round((float) $entry['hours'], 2);
            if ($hours <= 0) {
                continue;
            }
            if ($entry['role'] === 'provider') {
                $credits += $hours;
            } else {
                $debits += $hours;
            }
        }

        // Both sums are multiples of 0.01, so any true imbalance is >= 0.01;
        // 0.005 only tolerates float accumulation noise.
        if (abs($credits - $debits) > 0.005) {
            return __('api.group_exchange_split_unbalanced', [
                'credits' => number_format($credits, 2, '.', ''),
                'debits'  => number_format($debits, 2, '.', ''),
            ]);
        }

        return null;
    }

    /**
     * The member-facing reason a split cannot go ahead, or null when it can.
     * start() and complete() leave UNBALANCED to splitImbalanceError(), the
     * conservation gate they always ran; the preview shows this message for it.
     *
     * @param array{earned: float, paid: float, problem: ?string} $calc
     */
    private function problemMessage(array $calc): ?string
    {
        $replace = [
            'earned' => number_format($calc['earned'], 2, '.', ''),
            'paid' => number_format($calc['paid'], 2, '.', ''),
        ];

        return match ($calc['problem']) {
            'SPLIT_TYPE_INVALID' => __('group_exchange.problem.split_type_invalid'),
            'NO_GIVERS' => __('group_exchange.problem.no_givers'),
            'NO_RECEIVERS' => __('group_exchange.problem.no_receivers'),
            'HOURS_MISSING' => __('group_exchange.problem.hours_missing'),
            'EARNED_EXCEEDS_PAID' => __('group_exchange.problem.earned_exceeds_paid', $replace),
            'UNBALANCED' => __('group_exchange.problem.unbalanced', $replace),
            default => null,
        };
    }

    /**
     * Update an exchange's fields.
     */
    public function update(int $id, array $data): bool
    {
        $tenantId = TenantContext::getId();

        // F-177: broker_id / broker_notes are not organiser-editable — the only
        // caller of update() is the organiser's PUT, and those fields are shown
        // to participants as a broker's word.
        $allowed = ['title', 'description', 'split_type', 'total_hours', 'listing_id'];
        $updates = collect($data)->only($allowed)->filter(fn ($v) => $v !== null)->all();

        $sentBack = false;
        $done = DB::transaction(function () use ($id, $tenantId, $updates, &$sentBack): bool {
            $query = DB::table('group_exchanges')->where('id', $id)->where('tenant_id', $tenantId);
            $exchange = (clone $query)->lockForUpdate()->first();
            if (! $exchange || in_array($exchange->status, ['completed', 'cancelled'], true)) {
                return false;
            }
            if (empty($updates)) {
                return true;
            }
            CommunityRecord::assertOurs('listings', $updates['listing_id'] ?? null, 'listing_id', __('api.listing_not_found'), $exchange->listing_id);
            $termsChanged = (array_key_exists('total_hours', $updates) && (float) $updates['total_hours'] !== (float) $exchange->total_hours)
                || (array_key_exists('split_type', $updates) && $updates['split_type'] !== $exchange->split_type);
            // Words count too: a coordinator approved the exchange as it was described.
            $wordsChanged = false;
            foreach (['title', 'description', 'listing_id'] as $field) {
                $wordsChanged = $wordsChanged
                    || (array_key_exists($field, $updates) && (string) $updates[$field] !== (string) $exchange->{$field});
            }
            $query->update([...$updates, 'updated_at' => now()]);
            if ($termsChanged) {
                DB::table('group_exchange_participants')->where('group_exchange_id', $id)
                    ->update(['confirmed' => 0, 'confirmed_at' => null]);
            }
            $sentBack = ($termsChanged || $wordsChanged) && $this->reopenAfterChange($id, $termsChanged);
            return true;
        });
        if ($sentBack) {
            $this->tellCoordinators($id);
        }

        return $done;
    }

    /** Cancel without overwriting a completion that has already claimed settlement. */
    public function cancel(int $id): bool
    {
        $tenantId = (int) TenantContext::getId();
        $exchange = null;
        $told = new Collection();
        $cancelled = DB::transaction(function () use ($id, $tenantId, &$exchange, &$told): bool {
            $found = $this->lockExchange($id, $tenantId);
            if ($found === null || in_array($found->status, ['completed', 'cancelled'], true)) {
                // Replaying an accepted cancellation is harmless; completion is never cancelled.
                return $found?->status === 'cancelled';
            }
            DB::table('group_exchanges')->where('id', $id)->where('tenant_id', $tenantId)
                ->update(['status' => 'cancelled', 'updated_at' => now()]);
            $this->forgetDeclines($id);
            $told = $this->peopleAlreadyTold($found, $tenantId);
            $exchange = $found;

            return true;
        });
        if ($exchange !== null) {
            $this->notifyParticipants($id, (string) $exchange->title, $tenantId, $told, 'cancelled');
        }

        return $cancelled;
    }

    /**
     * Update the status of an exchange.
     */
    public function updateStatus(int $id, string $status): bool
    {
        $tenantId = TenantContext::getId();

        $updates = [
            'status'     => $status,
            'updated_at' => now(),
        ];

        if ($status === 'completed') {
            $updates['completed_at'] = now();
        }

        $affected = DB::table('group_exchanges')
            ->where('id', $id)
            ->where('tenant_id', $tenantId)
            ->update($updates);

        return $affected > 0;
    }

    /**
     * Start an exchange: move it out of draft so participants can confirm.
     * Requires at least one provider and one receiver.
     *
     * If the organiser or anyone taking part asked for a coordinator to look over
     * their exchanges, it waits for one first (`pending_broker`) and nobody is
     * asked to confirm until approveByCoordinator().
     *
     * Status changes never go through update() (its allow-list excludes status on
     * purpose); they flow through controlled transitions like this one, confirm(),
     * complete() and cancel so the state machine stays well-defined.
     *
     * `$termsToken` stands for the people and hours the organiser was looking at. If
     * somebody declined meanwhile, nothing is started: they would not have been told
     * before everyone else was asked. Older apps send none and may still start.
     *
     * @return array{success: bool, error?: string, code?: string}
     */
    public function start(int $exchangeId, ?string $termsToken = null): array
    {
        $tenantId = TenantContext::getId();
        $title = '';
        $waits = false;
        $recipients = new Collection();

        // Under the exchange's lock, so nobody can be added between looking for
        // people who asked for a coordinator and starting without one.
        $result = DB::transaction(function () use ($exchangeId, $tenantId, $termsToken, &$title, &$waits, &$recipients): array {
            $exchange = $this->lockExchange($exchangeId, $tenantId);
            if ($exchange === null) {
                return ['success' => false, 'error' => __('api.group_exchange_not_found')];
            }
            if (! in_array($exchange->status, ['draft', 'pending_participants'], true)) {
                return ['success' => false, 'error' => __('api.group_exchange_cannot_start')];
            }
            if ((string) $termsToken !== '' && ! hash_equals((string) ($this->getLockedSnapshot($exchangeId)['terms_token'] ?? ''), (string) $termsToken)) {
                return ['success' => false, 'code' => 'TERMS_CHANGED', 'error' => __('group_exchange.start_changed')];
            }
            if ($problem = $this->notReadyToStart($exchange, $tenantId, 'group_exchange_start')) {
                return $problem;
            }

            $title = (string) $exchange->title;
            // One that has ever waited always does (see reopenAfterChange()): it can be
            // a draft again because somebody declined, and it may have been them who asked.
            $waits = $exchange->approval_requested_at !== null
                || app(GroupExchangeApprovalService::class)->needsCoordinator($this->everyoneIn($exchange), $tenantId);
            // Only the request that claims the transition may tell anyone.
            $started = DB::table('group_exchanges')->where('id', $exchangeId)->where('tenant_id', $tenantId)
                ->whereIn('status', ['draft', 'pending_participants'])
                ->update($waits
                    ? $this->waitingForCoordinator()
                    : ['status' => 'pending_confirmation', 'updated_at' => now()]);
            if ($started === 1) {
                $this->forgetDeclines($exchangeId);
                $recipients = $this->peopleToAsk($exchangeId, $tenantId);
            }

            return $started === 1
                ? ['success' => true]
                : ['success' => false, 'error' => __('api.group_exchange_cannot_start')];
        });
        if (! $result['success']) {
            return $result;
        }

        // Fail-safe: a notification failure never unwinds the start.
        if ($waits) {
            $this->tellCoordinators($exchangeId);
        } else {
            $this->notifyParticipants($exchangeId, $title, $tenantId, $recipients, 'needs_confirmation');
        }

        return $result;
    }

    /**
     * A coordinator approves an exchange that is waiting for one: everyone taking
     * part is then asked to confirm. `$token` stands for what the coordinator read
     * (GroupExchangeApprovalService::token()); if the organiser has changed the
     * exchange since, nothing is decided.
     *
     * @return array{success: bool, code?: string, error?: string}
     */
    public function approveByCoordinator(int $exchangeId, int $coordinatorId, string $token, ?string $notes): array
    {
        $tenantId = TenantContext::getId();
        $exchange = null;
        $recipients = new Collection();
        $result = DB::transaction(function () use ($exchangeId, $tenantId, $coordinatorId, $token, $notes, &$exchange, &$recipients): array {
            $exchange = $this->lockExchange($exchangeId, $tenantId);
            if ($refusal = $this->cannotDecide($exchange, $coordinatorId)) {
                return $refusal;
            }
            if (! hash_equals(GroupExchangeApprovalService::token((array) $this->getLockedSnapshot($exchangeId)), $token)) {
                return ['success' => false, 'code' => 'EXCHANGE_CHANGED', 'error' => __('group_exchange.approval.changed')];
            }
            if ($problem = $this->notReadyToStart($exchange, $tenantId, 'group_exchange_approve')) {
                // The words for a refused contact are written to a member about one other
                // member; a coordinator is deciding about a group.
                if (isset($problem['code']) && $problem['code'] !== 'SAFEGUARDING_POLICY_UNAVAILABLE') {
                    return ['success' => false, 'code' => 'CONTACT_NOT_ALLOWED', 'error' => __('group_exchange.approval.contact_not_allowed')];
                }

                return $problem;
            }
            $this->recordDecision($exchangeId, $tenantId, 'pending_confirmation', GroupExchangeApprovalService::APPROVED, $coordinatorId, $notes);
            $recipients = $this->peopleToAsk($exchangeId, $tenantId);

            return ['success' => true];
        });
        if (! $result['success'] || $exchange === null) {
            return $result;
        }

        $this->notifyParticipants($exchangeId, (string) $exchange->title, $tenantId, $recipients, 'needs_confirmation');
        // Anyone taking part has just been told; an organiser who is not would hear nothing.
        $organizerTakesPart = DB::table('group_exchange_participants')
            ->where('group_exchange_id', $exchangeId)->where('user_id', $exchange->organizer_id)->exists();
        if (! $organizerTakesPart) {
            $this->tellOrganizer($exchange, $tenantId, GroupExchangeApprovalService::APPROVED);
        }

        return $result;
    }

    /**
     * A coordinator refuses an exchange that is waiting for one. It is cancelled,
     * as a refused one-to-one exchange is, and the organiser is told why.
     *
     * @return array{success: bool, code?: string, error?: string}
     */
    public function refuseByCoordinator(int $exchangeId, int $coordinatorId, string $reason): array
    {
        $tenantId = TenantContext::getId();
        $exchange = null;
        $told = new Collection();
        $result = DB::transaction(function () use ($exchangeId, $tenantId, $coordinatorId, $reason, &$exchange, &$told): array {
            $exchange = $this->lockExchange($exchangeId, $tenantId);
            if ($refusal = $this->cannotDecide($exchange, $coordinatorId)) {
                return $refusal;
            }
            $this->recordDecision($exchangeId, $tenantId, 'cancelled', GroupExchangeApprovalService::REFUSED, $coordinatorId, $reason);
            $told = $this->peopleAlreadyTold($exchange, $tenantId);

            return ['success' => true];
        });
        if ($result['success'] && $exchange !== null) {
            $this->tellOrganizer($exchange, $tenantId, GroupExchangeApprovalService::REFUSED, $reason);
            // It can have been confirmed before it changed and came back to a coordinator.
            // They hear that it is off, not who decided it or why.
            $this->notifyParticipants($exchangeId, (string) $exchange->title, $tenantId, $told, 'cancelled');
        }

        return $result;
    }

    private function lockExchange(int $exchangeId, int $tenantId): ?object
    {
        return DB::table('group_exchanges')->where('id', $exchangeId)->where('tenant_id', $tenantId)->lockForUpdate()->first();
    }

    /** @return list<int> the organiser and everyone taking part, each once */
    private function everyoneIn(object $exchange): array
    {
        return DB::table('group_exchange_participants')
            ->where('group_exchange_id', $exchange->id)
            ->pluck('user_id')
            ->prepend($exchange->organizer_id)
            ->map(static fn (mixed $id): int => (int) $id)
            ->unique()->values()->all();
    }

    /**
     * The checks an exchange must pass before anyone is asked to confirm it.
     *
     * @return array{success: false, error: string, code?: string}|null null when it is ready
     */
    private function notReadyToStart(object $exchange, int $tenantId, string $channel): ?array
    {
        $roleCounts = DB::table('group_exchange_participants')
            ->where('group_exchange_id', $exchange->id)
            ->selectRaw("SUM(role = 'provider') as providers, SUM(role = 'receiver') as receivers")
            ->first();
        if ((int) ($roleCounts->providers ?? 0) < 1 || (int) ($roleCounts->receivers ?? 0) < 1) {
            return ['success' => false, 'error' => __('api.group_exchange_start_needs_participants')];
        }

        $problem = $this->peopleOrHoursProblem((int) $exchange->id);
        if ($problem !== null) {
            return ['success' => false, 'error' => $problem];
        }

        $restriction = $this->firstContactRestriction($this->everyoneIn($exchange), $tenantId, $channel);
        if ($restriction === null) {
            return null;
        }
        $error = MessageService::buildSafeguardingError([
            'code' => $restriction->code,
            'required_vetting_types' => $restriction->requiredAttestationCodes,
            'required_vetting_labels' => $restriction->requiredAttestationLabels,
        ]);

        return ['success' => false, 'code' => $restriction->code, 'error' => (string) $error['message']];
    }

    /**
     * What is wrong with who is in the exchange, or with their hours, in words for
     * the organiser. An exchange can still be changed while it waits for a
     * coordinator, who cannot approve it until this is null.
     */
    public function peopleOrHoursProblem(int $exchangeId): ?string
    {
        // Reject an unbalanced split up front so the organizer hears about it
        // before participants are asked to confirm. complete() re-checks — the
        // split can still change after start (update() allows split_type edits).
        $calc = $this->splitFor($exchangeId);
        if ($calc !== null && $calc['problem'] !== null && $calc['problem'] !== 'UNBALANCED') {
            return (string) $this->problemMessage($calc);
        }

        return $this->splitImbalanceError($calc['lines'] ?? [], $calc['community_fund_hours'] ?? 0.0);
    }

    /** @return array{success: false, code: string, error: string}|null null when this coordinator may decide */
    private function cannotDecide(?object $exchange, int $coordinatorId): ?array
    {
        if ($exchange === null) {
            return ['success' => false, 'code' => 'NOT_FOUND', 'error' => __('api.group_exchange_not_found')];
        }
        if (in_array($coordinatorId, $this->everyoneIn($exchange), true)) {
            return ['success' => false, 'code' => 'FORBIDDEN', 'error' => __('api.cannot_broker_own_exchange')];
        }
        if ($exchange->status !== GroupExchangeApprovalService::WAITING) {
            return ['success' => false, 'code' => 'INVALID_STATUS', 'error' => __('group_exchange.approval.not_waiting')];
        }

        return null;
    }

    private function recordDecision(int $exchangeId, int $tenantId, string $status, string $decision, int $coordinatorId, ?string $notes): void
    {
        DB::table('group_exchanges')->where('id', $exchangeId)->where('tenant_id', $tenantId)->update([
            'status' => $status,
            'broker_id' => $coordinatorId,
            'broker_notes' => $notes,
            'broker_decision' => $decision,
            'broker_decided_at' => now(),
            'updated_at' => now(),
        ]);
        $this->forgetDeclines($exchangeId);
    }

    /** @return array<string, mixed> */
    private function waitingForCoordinator(): array
    {
        return [
            'status' => GroupExchangeApprovalService::WAITING,
            'approval_requested_at' => now(),
            'broker_id' => null,
            'broker_notes' => null,
            'broker_decision' => null,
            'broker_decided_at' => null,
            'updated_at' => now(),
        ];
    }

    /** People were confirming, and the people or hours changed. That it has ever waited is kept: see start(). */
    private function makeDraftAgain(int $exchangeId, int $tenantId): void
    {
        DB::table('group_exchanges')->where('id', $exchangeId)->where('tenant_id', $tenantId)->update([
            'status' => 'draft',
            'broker_id' => null,
            'broker_notes' => null,
            'broker_decision' => null,
            'broker_decided_at' => null,
            'updated_at' => now(),
        ]);
    }

    /**
     * After a change to an exchange people are already confirming: if it needs a
     * coordinator, the approval it had was for something else, so it waits again.
     *
     * One that has ever waited always does, even when nobody left in it asked:
     * otherwise removing somebody would tell the organiser whether it was them.
     *
     * If it needs no coordinator and the people or hours changed, it is a draft again,
     * so `pending_confirmation` always means everyone was asked about exactly these
     * people and hours. creditWarning() relies on that: otherwise somebody could be
     * added without hearing of it and the hours changed until their balance was known.
     *
     * The caller holds the exchange's lock and, when this is true, calls
     * tellCoordinators() after commit.
     */
    private function reopenAfterChange(int $exchangeId, bool $termsChanged = true): bool
    {
        $tenantId = TenantContext::getId();
        $exchange = $this->lockExchange($exchangeId, $tenantId);
        if ($exchange === null || $exchange->status !== 'pending_confirmation') {
            return false;
        }
        if ($exchange->approval_requested_at === null
            && ! app(GroupExchangeApprovalService::class)->needsCoordinator($this->everyoneIn($exchange), $tenantId)) {
            if ($termsChanged) {
                $this->makeDraftAgain($exchangeId, $tenantId);
            }

            return false;
        }
        DB::table('group_exchanges')->where('id', $exchangeId)->where('tenant_id', $tenantId)->update($this->waitingForCoordinator());
        DB::table('group_exchange_participants')->where('group_exchange_id', $exchangeId)
            ->update(['confirmed' => 0, 'confirmed_at' => null]);

        return true;
    }

    /** Bell, push and email to every coordinator, broker and admin who is not in the exchange. */
    private function tellCoordinators(int $exchangeId): void
    {
        try {
            $exchange = DB::table('group_exchanges')->where('id', $exchangeId)
                ->where('tenant_id', TenantContext::getId())->first(['id', 'title', 'organizer_id']);
            if ($exchange === null) {
                return;
            }
            $told = NotificationDispatcher::notifyModerationAdmins(
                'group_exchange_approval',
                '/broker/group-exchanges/' . $exchangeId,
                'svc_notifications.group_exchange.waiting_for_approval',
                'emails.group_exchange.approval_subject',
                'emails.group_exchange.approval_body',
                ['title' => (string) $exchange->title],
                excludeUserIds: $this->everyoneIn($exchange),
            );
            if ($told === 0) {
                Log::warning('[GroupExchange] an exchange waits for approval and there is no coordinator to tell', ['exchange_id' => $exchangeId]);
            }
        } catch (\Throwable $e) {
            // The exchange is saved and in the queue; a failed alert must not fail the organiser.
            Log::warning('[GroupExchange] coordinator alert failed (continuing)', ['exchange_id' => $exchangeId, 'error' => $e->getMessage()]);
        }
    }

    private function tellOrganizer(object $exchange, int $tenantId, string $decision, string $reason = '', string $name = ''): void
    {
        try {
            $organizer = DB::table('users')->where('id', $exchange->organizer_id)->where('tenant_id', $tenantId)
                ->first(['id', 'email', 'first_name', 'name', 'preferred_language']);
            if ($organizer === null) {
                return;
            }
            $link = '/group-exchanges/' . $exchange->id;
            LocaleContext::withLocale($organizer, function () use ($organizer, $exchange, $tenantId, $decision, $reason, $name, $link): void {
                $words = ['title' => (string) $exchange->title, 'reason' => $reason, 'name' => $name !== '' ? $name : __('emails.common.fallback_member_name')];
                $message = __('svc_notifications.group_exchange.' . $decision, $words);
                Notification::createNotification((int) $organizer->id, $message, $link, 'group_exchange');
                NotificationDispatcher::fanOutPush((int) $organizer->id, 'group_exchange', $message, $link, context: $this->pushThread((int) $exchange->id, $decision));
                $this->sendExchangeEmail(
                    $organizer,
                    __("emails.group_exchange.{$decision}_subject", $words),
                    $this->buildExchangeEmail(
                        (string) ($organizer->first_name ?: ($organizer->name ?: __('emails.common.fallback_name'))),
                        __("emails.group_exchange.{$decision}_title"),
                        $message,
                        __('emails.group_exchange.view_exchange'),
                        $this->frontendUrl($link),
                        in_array($decision, [GroupExchangeApprovalService::APPROVED, 'all_confirmed'], true) ? 'emerald' : 'amber',
                    ),
                    $tenantId,
                );
            });
        } catch (\Throwable $e) {
            Log::warning('[GroupExchange] organiser notification failed (continuing)', ['exchange_id' => $exchange->id, 'error' => $e->getMessage()]);
        }
    }

    /**
     * Everyone who has to confirm. Read under the lock of the change that asks them, so
     * somebody taken out straight afterwards still hears that they were in it.
     */
    private function peopleToAsk(int $exchangeId, int $tenantId): Collection
    {
        return DB::table('group_exchange_participants as p')
            ->join('users as u', function ($join) use ($tenantId) {
                $join->on('p.user_id', '=', 'u.id')
                    ->where('u.tenant_id', '=', $tenantId);
            })
            ->where('p.group_exchange_id', $exchangeId)
            ->select(['p.user_id', 'u.email', 'u.first_name', 'u.name', 'u.preferred_language'])
            ->get()
            ->unique('user_id')
            ->values();
    }

    /**
     * People taking part who have heard of this exchange before, without the organiser.
     * Somebody put in a draft that was never started has not, so its cancellation would
     * be the first they hear of it.
     */
    private function peopleAlreadyTold(object $exchange, int $tenantId): Collection
    {
        $people = $this->peopleToAsk((int) $exchange->id, $tenantId)
            ->reject(static fn (object $person): bool => (int) $person->user_id === (int) $exchange->organizer_id)
            ->values();
        if ($exchange->status === 'pending_confirmation') {
            // Everybody in it was asked, or is being asked at this moment.
            return $people;
        }
        // Read whether or not they have since cleared the notification away.
        $told = DB::table('notifications')->where('tenant_id', $tenantId)
            ->whereIn('user_id', $people->pluck('user_id')->all())
            ->where('type', 'group_exchange')
            ->where('link', '/group-exchanges/' . $exchange->id)
            ->pluck('user_id')
            ->flip();

        return $people->filter(static fn (object $person): bool => $told->has($person->user_id))->values();
    }

    /**
     * Tell participants that an exchange needs their confirmation (`needs_confirmation`)
     * or has been called off (`cancelled`). Mirrors notifyBalanceChanges(): each recipient is belled,
     * pushed and emailed in their OWN preferred_language, deduped so a user added
     * as both provider and receiver only gets one prompt, and every failure is
     * swallowed so it can never unwind the already-committed status transition.
     */
    private function notifyParticipants(int $exchangeId, string $title, int $tenantId, Collection $recipients, string $what): void
    {
        $email = $what === 'cancelled' ? 'cancelled' : 'start';
        $exchangeTitle = trim($title) !== '' ? $title : __('svc_notifications.group_exchange.fallback_title');
        $link = '/group-exchanges/' . $exchangeId;

        foreach ($recipients as $recipient) {
            try {
                $userId = (int) $recipient->user_id;
                if ($userId <= 0) {
                    continue;
                }
                // Many people take a while. Nobody is asked to confirm what has been called off meanwhile.
                if ($what === 'needs_confirmation' && DB::table('group_exchanges')->where('id', $exchangeId)
                    ->where('tenant_id', $tenantId)->value('status') !== 'pending_confirmation') {
                    return;
                }

                // Wrap INSIDE the per-recipient loop — bell, push AND email all render
                // in the recipient's own locale, not the organizer's / worker's.
                LocaleContext::withLocale($recipient, function () use ($userId, $recipient, $exchangeId, $exchangeTitle, $link, $tenantId, $what, $email) {
                    $message = __('svc_notifications.group_exchange.' . $what, ['title' => $exchangeTitle]);

                    Notification::createNotification($userId, $message, $link, 'group_exchange');
                    \App\Services\NotificationDispatcher::fanOutPush($userId, 'group_exchange', $message, $link, context: $this->pushThread($exchangeId, $what));

                    // Force-instant transactional email (sent directly, bypassing the
                    // digest queue; respects an explicit email_transactions opt-out).
                    // Body reuses the bell string so the channels stay identical.
                    $recipientName = $recipient->first_name ?: ($recipient->name ?: __('emails.common.fallback_name'));
                    $this->sendExchangeEmail(
                        $recipient,
                        __("emails.group_exchange.{$email}_subject", ['title' => $exchangeTitle]),
                        $this->buildExchangeEmail(
                            (string) $recipientName,
                            __("emails.group_exchange.{$email}_title"),
                            $message,
                            __('emails.group_exchange.view_exchange'),
                            $this->frontendUrl($link),
                            $what === 'cancelled' ? 'amber' : 'indigo'
                        ),
                        $tenantId
                    );
                });
            } catch (\Throwable $e) {
                Log::warning('[GroupExchange] participant notification failed (continuing)', [
                    'exchange_id' => $exchangeId,
                    'user_id'     => $recipient->user_id ?? null,
                    'error'       => $e->getMessage(),
                ]);
            }
        }
    }

    /**
     * A second push about the same thing within a minute is dropped as a repeat. "It is
     * cancelled" straight after "please confirm" is not one.
     *
     * @return array{thread_id: string}
     */
    private function pushThread(int $exchangeId, string $what): array
    {
        // Twenty letters at most: PushCopy::THREAD_ID_PATTERN.
        return ['thread_id' => substr('gx_' . $what, 0, 20) . ':' . $exchangeId];
    }

    /** @param list<int> $userIds */
    private function firstContactRestriction(
        array $userIds,
        int $tenantId,
        string $channel,
    ): ?SafeguardingInteractionDecision {
        $ids = array_values(array_filter(
            array_unique(array_map('intval', $userIds)),
            static fn (int $id): bool => $id > 0,
        ));
        $firstDenial = null;

        try {
            $policy = app(SafeguardingInteractionPolicy::class);
            for ($left = 0, $count = count($ids); $left < $count; $left++) {
                for ($right = $left + 1; $right < $count; $right++) {
                    foreach ([[$ids[$left], $ids[$right]], [$ids[$right], $ids[$left]]] as [$senderId, $recipientId]) {
                        $decision = $policy->evaluateLocalContact($senderId, $recipientId, $tenantId, $channel);
                        if ($decision->isUnavailable()) {
                            return $decision;
                        }
                        if ($decision->isDenied() && $firstDenial === null) {
                            $firstDenial = $decision;
                        }
                    }
                }
            }
        } catch (\Throwable $e) {
            Log::error('[GroupExchange] safeguarding contact policy unavailable', [
                'tenant_id' => $tenantId,
                'channel' => $channel,
                'error' => $e->getMessage(),
            ]);

            return new SafeguardingInteractionDecision(
                status: SafeguardingInteractionDecision::UNAVAILABLE,
                code: 'SAFEGUARDING_POLICY_UNAVAILABLE',
                recipientTenantId: $tenantId,
                purposeCode: SafeguardingJurisdictionService::PURPOSE_SAFEGUARDED_MEMBER_CONTACT,
                scopeType: SafeguardingJurisdictionService::SCOPE_TENANT,
                scopeIdentifier: '',
                canRequestCoordinator: true,
            );
        }

        return $firstDenial;
    }

    /**
     * Identify settlement terms, excluding presentation and confirmation state.
     */
    private function termsToken(array $exchange, array $participants): string
    {
        $members = array_map(static fn ($p) => [
            (int) $p['user_id'], (string) $p['role'], (float) $p['hours'], (float) $p['weight'],
        ], $participants);
        usort($members, static fn ($a, $b) => $a[0] <=> $b[0]);
        return hash('sha256', json_encode([
            (int) $exchange['tenant_id'], (int) $exchange['id'],
            (string) $exchange['split_type'], (float) $exchange['total_hours'], $members,
        ], JSON_THROW_ON_ERROR));
    }

    private bool $lastTermsMismatch = false;

    public function hadTermsMismatch(): bool
    {
        return $this->lastTermsMismatch;
    }

    public function confirmParticipation(int $exchangeId, int $userId, ?string $termsToken = null): bool
    {
        $this->lastContactRestriction = null;
        $this->lastTermsMismatch = false;
        $tenantId = (int) TenantContext::getId();
        $ready = null;
        $confirmed = DB::transaction(function () use ($exchangeId, $userId, $termsToken, $tenantId, &$ready): bool {
            $exchange = $this->lockExchange($exchangeId, $tenantId);
            if (! $exchange || ! in_array($exchange->status, self::OPEN, true)) {
                return false;
            }
            $snapshot = $this->getLockedSnapshot($exchangeId);
            // A client that supplies no token predates terms tokens (the Play Store build
            // live since 15 September sends none) and must still be able to confirm. The
            // stale-terms protection is in refusing a MISMATCHED token, not a missing one.
            if ($termsToken !== null && $termsToken !== '' && ! hash_equals($snapshot['terms_token'], $termsToken)) {
                $this->lastTermsMismatch = true;
                return false;
            }
            if ($exchange->status !== 'pending_confirmation') {
                return false;
            }
            $waitingFor = fn (): bool => DB::table('group_exchange_participants')
                ->where('group_exchange_id', $exchangeId)->where('confirmed', 0)->exists();
            $wasWaiting = $waitingFor();
            if (! $this->confirmAwaitingParticipation($exchangeId, $userId)) {
                return false;
            }
            // Only the confirmation that makes it complete, so a repeat after a lost answer
            // tells nobody twice. An organiser who was the last sees it on the page.
            if ($wasWaiting && ! $waitingFor() && (int) $exchange->organizer_id !== $userId) {
                $ready = $exchange;
            }

            return true;
        });
        if ($ready !== null) {
            $this->tellOrganizer($ready, $tenantId, 'all_confirmed');
        }

        return $confirmed;
    }

    private function confirmAwaitingParticipation(int $exchangeId, int $userId): bool
    {
        $this->lastContactRestriction = null;
        $tenantId = TenantContext::getId();
        $participantIds = DB::table('group_exchange_participants as gep')
            ->join('group_exchanges as ge', 'ge.id', '=', 'gep.group_exchange_id')
            ->where('gep.group_exchange_id', $exchangeId)
            ->where('ge.tenant_id', $tenantId)
            ->pluck('gep.user_id')
            ->map(static fn ($id): int => (int) $id)
            ->all();
        if (! in_array($userId, $participantIds, true)) {
            return false;
        }

        $decision = $this->firstContactRestriction(
            $participantIds,
            $tenantId,
            'group_exchange_confirm',
        );
        if ($decision !== null) {
            $this->lastContactRestriction = $decision;
            return false;
        }

        // Nothing to update means this person has already confirmed these same terms: a repeat
        // after a lost answer. Any change to the people or the hours clears the flag first.
        DB::table('group_exchange_participants')
            ->where('group_exchange_id', $exchangeId)
            ->where('user_id', $userId)
            ->where('confirmed', 0)
            ->update([
                'confirmed'    => 1,
                'confirmed_at' => now(),
            ]);

        return true;
    }

    /**
     * Complete an exchange: verify all participants confirmed, create wallet transactions.
     *
     * @return array{success: bool, error?: string, transaction_ids?: array}
     */
    public function complete(int $exchangeId): array
    {
        $result = DB::transaction(fn (): array => $this->completeLocked($exchangeId));
        if ($result['success']) {
            $this->notifyBalanceChanges($exchangeId, $result['title'], $result['balance_changes'], $result['tenant_id']);
            unset($result['title'], $result['balance_changes'], $result['tenant_id']);
        }
        return $result;
    }

    /** Validate the settlement snapshot while participant mutations hold the same parent lock. */
    private function completeLocked(int $exchangeId): array
    {
        $this->lastContactRestriction = null;
        $tenantId = TenantContext::getId();

        $exchange = DB::table('group_exchanges')
            ->where('id', $exchangeId)
            ->where('tenant_id', $tenantId)
            ->lockForUpdate()
            ->first();

        if (! $exchange) {
            return ['success' => false, 'error' => __('api.group_exchange_not_found')];
        }

        if ($exchange->status === 'completed') {
            return ['success' => false, 'error' => __('api.group_exchange_already_completed')];
        }

        if ($exchange->status === 'cancelled') {
            return ['success' => false, 'error' => __('api_controllers_1.group_exchange.exchange_cancelled')];
        }

        if ($exchange->status !== 'pending_confirmation') {
            return ['success' => false, 'error' => __('api.group_exchange_not_ready_to_complete')];
        }

        // Check all participants have confirmed
        $unconfirmed = DB::table('group_exchange_participants')
            ->where('group_exchange_id', $exchangeId)
            ->where('confirmed', 0)
            ->count();

        if ($unconfirmed > 0) {
            return ['success' => false, 'error' => __('api.group_exchange_unconfirmed_remaining', ['count' => $unconfirmed])];
        }

        $participantIds = DB::table('group_exchange_participants')
            ->where('group_exchange_id', $exchangeId)
            ->pluck('user_id')
            ->map(static fn ($id): int => (int) $id)
            ->all();
        $decision = $this->firstContactRestriction(
            $participantIds,
            $tenantId,
            'group_exchange_complete',
        );
        if ($decision !== null) {
            $this->lastContactRestriction = $decision;
            return [
                'success' => false,
                'error' => MessageService::buildSafeguardingError([
                    'status' => $decision->status,
                    'code' => $decision->code,
                    'required_vetting_types' => $decision->requiredAttestationCodes,
                    'required_vetting_labels' => $decision->requiredAttestationLabels,
                    'can_request_coordinator' => $decision->canRequestCoordinator,
                ])['message'],
                'code' => $decision->code,
            ];
        }

        $calc = $this->splitFor($exchangeId);
        $split = $calc['lines'] ?? [];
        if (empty($split)) {
            return ['success' => false, 'error' => __('api.group_exchange_no_participants')];
        }
        if ($calc['problem'] !== null && $calc['problem'] !== 'UNBALANCED') {
            return ['success' => false, 'error' => (string) $this->problemMessage($calc)];
        }

        // A workshop's leftover hours (attendees pay more than givers earn) go to
        // the community time fund, in whole cents.
        $fundCents = (int) round($calc['community_fund_hours'] * 100);

        // Authoritative conservation gate — money only moves from here, so this
        // check must live here (start() checks too, but the split can change
        // between start and complete).
        $imbalance = $this->splitImbalanceError($split, $fundCents / 100);
        if ($imbalance !== null) {
            return ['success' => false, 'error' => $imbalance];
        }

        $fund = $fundCents > 0 ? CommunityFundService::getOrCreateFund() : null;

        $transactionIds = [];
        // Participants whose balance actually changed in the committed transaction.
        // Captured here so we can bell them ONLY after the DB::transaction commits.
        // Each entry: ['user_id' => int, 'role' => 'provider'|string, 'hours' => float]
        $balanceChanges = [];

        $completed = DB::transaction(function () use ($exchangeId, $exchange, $split, $tenantId, $fund, $fundCents, &$transactionIds, &$balanceChanges): bool {
            // Claim completion FIRST, atomically — the status predicate makes a
            // concurrent double-complete (double-click / parallel request) a
            // no-op instead of crediting every participant twice.
            $claimed = DB::table('group_exchanges')
                ->where('id', $exchangeId)
                ->where('tenant_id', $tenantId)
                ->whereNotIn('status', ['completed', 'cancelled'])
                ->update([
                    'status'       => 'completed',
                    'completed_at' => now(),
                    'updated_at'   => now(),
                ]);

            if ($claimed === 0) {
                return false; // another request completed it first
            }

            // Review I3: take the community fund lock FIRST, the same order
            // CommunityFundService uses (fund, then member). Locking members
            // first and the fund last could deadlock against a concurrent
            // donation and hand the organiser a 500.
            $lockedFund = null;
            if ($fund !== null && $fundCents > 0) {
                $lockedFund = DB::table('community_fund_accounts')
                    ->where('id', $fund['id'])
                    ->where('tenant_id', $tenantId)
                    ->lockForUpdate()
                    ->first();
                if (! $lockedFund) {
                    throw new \RuntimeException('GROUP_EXCHANGE_COMMUNITY_FUND_MISSING');
                }
            }

            // Remaining hours per side, in whole cents, for the ledger rows below.
            $creditCents = [];
            $debitCents = [];

            // Move each participant's balance
            foreach ($split as $entry) {
                // Keep the 2-decimal split — (int) casting truncated shares
                // (3×3.33h credited 9h while debiting 10h) and zeroed sub-1h
                // shares while still writing their ledger rows.
                $hours = round((float) $entry['hours'], 2);
                if ($hours <= 0) {
                    continue;
                }

                // Providers earn credits, receivers spend them
                if ($entry['role'] === 'provider') {
                    // F-476: the participants' account state was read only when
                    // they JOINED and never again, so settlement paid a member an
                    // administrator had suspended or banned in the meantime. This
                    // is a path that moves credits to a member, so it obeys the
                    // shared rule — "every path that moves credits to a member …
                    // so the rule cannot drift between them" (F-105/F-106, and
                    // F-442, which made one-to-one exchange completion ask).
                    // Read under lockForUpdate() inside this transaction, so it
                    // cannot go stale between the check and the credit (reading
                    // it outside the lock is F-411).
                    $payee = DB::table('users')
                        ->where('id', $entry['user_id'])
                        ->where('tenant_id', $tenantId)
                        ->lockForUpdate()
                        ->first(['id', 'status']);

                    if (!$payee || !WalletService::canReceiveCredits($payee->status ?? null)) {
                        // Throw like the receiver debit below: the whole
                        // settlement rolls back, so no balance moves and the
                        // exchange stays at its previous status, settleable the
                        // moment the suspension is lifted.
                        throw new \RuntimeException('GROUP_EXCHANGE_PARTY_CANNOT_RECEIVE');
                    }

                    $creditCents[] = ['user_id' => (int) $entry['user_id'], 'cents' => (int) round($hours * 100)];

                    // F-476: this result was DISCARDED while the receiver debit
                    // below is checked and throws. Both legs are scoped by
                    // tenant_id, so a participant moved to another community
                    // matched no row here: the receivers were debited, the
                    // exchange was marked completed, a transactions row recorded
                    // the credit — and the hours left the community's stock
                    // entirely. Credits must be conserved or nothing moves.
                    $credited = DB::table('users')
                        ->where('id', $entry['user_id'])
                        ->where('tenant_id', $tenantId)
                        ->increment('balance', $hours);

                    if ($credited === 0) {
                        throw new \RuntimeException('GROUP_EXCHANGE_PARTY_CANNOT_RECEIVE');
                    }
                } else {
                    // Debit the receiver — guarded like every other debit path
                    // (balance >= amount) so receivers can't be driven negative;
                    // failure rolls back the whole completion.
                    $debited = DB::table('users')
                        ->where('id', $entry['user_id'])
                        ->where('tenant_id', $tenantId)
                        ->where('balance', '>=', $hours)
                        ->decrement('balance', $hours);

                    if ($debited === 0) {
                        // E-145 money-03: a typed code carrying WHO is short, so
                        // the controller can answer 409 naming them instead of a
                        // 500. The whole settlement still rolls back.
                        throw new \RuntimeException('GROUP_EXCHANGE_PARTY_INSUFFICIENT_BALANCE', (int) $entry['user_id']);
                    }

                    $debitCents[] = ['user_id' => (int) $entry['user_id'], 'cents' => (int) round($hours * 100)];
                }

                $balanceChanges[] = [
                    'user_id' => (int) $entry['user_id'],
                    'role'    => $entry['role'],
                    'hours'   => $hours,
                ];
            }

            // Workshop leftover → the community time fund, inside the same
            // transaction: if anything after this fails, the fund rolls back with
            // every balance. The fund is the LAST credit target, so attendees pay
            // the people who ran the session first and the rest goes to the fund.
            // (The fund row was already locked above, before any member.)
            if ($lockedFund !== null) {
                $amount = $fundCents / 100;
                DB::table('community_fund_accounts')
                    ->where('id', $fund['id'])
                    ->where('tenant_id', $tenantId)
                    ->update([
                        'balance' => DB::raw('balance + ' . number_format($amount, 2, '.', '')),
                        'total_donated' => DB::raw('total_donated + ' . number_format($amount, 2, '.', '')),
                        'updated_at' => now(),
                    ]);
                DB::table('community_fund_transactions')->insert([
                    'tenant_id' => $tenantId,
                    'fund_id' => $fund['id'],
                    'user_id' => (int) $exchange->organizer_id,
                    'type' => 'group_exchange',
                    'amount' => $amount,
                    'balance_after' => round((float) $lockedFund->balance + $amount, 2),
                    'description' => __('group_exchange.fund.description', ['title' => $exchange->title]),
                    'created_at' => now(),
                ]);

                $creditCents[] = ['user_id' => 0, 'cents' => $fundCents];
            }

            // Ledger rows: receivers pay providers. Every row debits its sender
            // and credits its receiver, so each participant's history nets to
            // exactly their balance change. The organiser is recorded on
            // neither side — they only move hours as a participant. Rows are
            // matched greedily in whole cents; splitImbalanceError() guarantees
            // both sides total the same, so every cent is allocated. A member
            // who is both provider and receiver skips the self-paired portion,
            // which nets to zero for them either way.
            $p = 0;
            $r = 0;
            while ($p < count($creditCents) && $r < count($debitCents)) {
                $cents = min($creditCents[$p]['cents'], $debitCents[$r]['cents']);

                if ($cents > 0 && $debitCents[$r]['user_id'] !== $creditCents[$p]['user_id']) {
                    // Credit target 0 is the community time fund: recorded like a
                    // member's donation to it (receiver_id NULL, type donation),
                    // the shape CommunityFundService::receiveDonation() writes.
                    $toFund = $creditCents[$p]['user_id'] === 0;
                    $transactionIds[] = (int) DB::table('transactions')->insertGetId([
                        'tenant_id'        => $tenantId,
                        'sender_id'        => $debitCents[$r]['user_id'],
                        'receiver_id'      => $toFund ? null : $creditCents[$p]['user_id'],
                        'amount'           => $cents / 100,
                        'description'      => $toFund
                            ? __('group_exchange.ledger.to_fund', ['title' => $exchange->title])
                            : __('api.group_exchange_transaction_description', ['title' => $exchange->title]),
                        'status'           => 'completed',
                        'transaction_type' => $toFund ? 'donation' : 'exchange',
                        'listing_id'       => null,
                        'created_at'       => now(),
                    ]);
                }

                $creditCents[$p]['cents'] -= $cents;
                $debitCents[$r]['cents'] -= $cents;
                if ($creditCents[$p]['cents'] <= 0) {
                    $p++;
                }
                if ($debitCents[$r]['cents'] <= 0) {
                    $r++;
                }
            }

            return true;
        });

        if (! $completed) {
            return ['success' => false, 'error' => __('api.group_exchange_already_completed')];
        }

        return [
            'success'         => true,
            'transaction_ids' => $transactionIds,
            'title' => (string) $exchange->title,
            'balance_changes' => $balanceChanges,
            'tenant_id' => $tenantId,
        ];
    }

    /**
     * Bell each participant whose wallet balance changed when an exchange completed.
     *
     * MUST be called only on the success path — after the balance change has
     * persisted (the DB::transaction in complete() has committed). Providers were
     * credited; all other roles were debited. Each recipient is notified in their
     * own preferred_language, and the whole thing is fail-safe: a bell failure is
     * logged but never propagated, so the already-committed financial transaction
     * is never affected.
     *
     * @param array<int, array{user_id: int, role: string, hours: float}> $balanceChanges
     */
    private function notifyBalanceChanges(int $exchangeId, string $title, array $balanceChanges, int $tenantId): void
    {
        if (empty($balanceChanges)) {
            return;
        }

        $exchangeTitle = trim($title) !== '' ? $title : __('svc_notifications.group_exchange.fallback_title');

        foreach ($balanceChanges as $change) {
            try {
                $userId = (int) ($change['user_id'] ?? 0);
                $hours = round((float) ($change['hours'] ?? 0), 2);
                if ($userId <= 0 || $hours <= 0) {
                    continue;
                }

                // 2dp then trimmed ("0.5", "1.5", "6") — the int cast this
                // replaces dropped sub-hour shares entirely (0.5 → 0 → no bell
                // for a real balance change) and showed 1.5h as "1".
                $hoursLabel = rtrim(rtrim(number_format($hours, 2, '.', ''), '0'), '.');

                $isProvider = ($change['role'] ?? '') === 'provider';

                // Resolve recipient + preferred_language so the bell renders in
                // THEIR language (not the caller's / queue worker's locale).
                $recipient = DB::table('users')
                    ->where('id', $userId)
                    ->where('tenant_id', $tenantId)
                    ->select(['id', 'email', 'first_name', 'name', 'preferred_language'])
                    ->first();

                if (! $recipient) {
                    continue;
                }

                // Wrap INSIDE the per-recipient loop — bell, push AND email render in
                // the recipient's own locale.
                LocaleContext::withLocale($recipient, function () use ($userId, $recipient, $isProvider, $hoursLabel, $exchangeTitle, $tenantId) {
                    $message = $isProvider
                        ? __('svc_notifications.group_exchange.completed_credit', ['hours' => $hoursLabel, 'title' => $exchangeTitle])
                        : __('svc_notifications.group_exchange.completed_debit', ['hours' => $hoursLabel, 'title' => $exchangeTitle]);

                    // Canonical tenant-safe writer — forces tenant_id to the
                    // recipient's users.tenant_id. Never raw Notification::create().
                    Notification::createNotification(
                        $userId,
                        $message,
                        '/wallet',
                        'transaction'
                    );
                    \App\Services\NotificationDispatcher::fanOutPush((int) ($userId), 'transaction', $message, '/wallet');

                    // Force-instant transactional email — same wording as the bell,
                    // credit (emerald) vs debit (amber) accent, links to the wallet.
                    $recipientName = $recipient->first_name ?: ($recipient->name ?: __('emails.common.fallback_name'));
                    $this->sendExchangeEmail(
                        $recipient,
                        __('emails.group_exchange.completed_subject', ['title' => $exchangeTitle]),
                        $this->buildExchangeEmail(
                            (string) $recipientName,
                            __('emails.group_exchange.completed_title'),
                            $message,
                            __('emails.notification.view_wallet'),
                            $this->frontendUrl('/wallet'),
                            $isProvider ? 'emerald' : 'amber'
                        ),
                        $tenantId
                    );
                });
            } catch (\Throwable $e) {
                // A bell failure must never unwind or mask the committed transfer.
                Log::warning('[GroupExchange] completion bell failed (continuing)', [
                    'exchange_id' => $exchangeId,
                    'user_id'     => $change['user_id'] ?? null,
                    'error'       => $e->getMessage(),
                ]);
            }
        }
    }

    /**
     * Build an absolute frontend URL for a relative app path, in the current
     * tenant's context (custom domain + slug prefix).
     */
    private function frontendUrl(string $path): string
    {
        return TenantContext::getFrontendUrl() . TenantContext::getSlugPrefix() . $path;
    }

    /**
     * Send a group-exchange email to a recipient unless they have opted out of
     * transaction emails. Sent directly (not via the digest queue) so it is
     * effectively "instant", and fail-safe so a mail error never unwinds the
     * already-committed status/balance change. MUST be called inside the
     * recipient's LocaleContext so any fallback strings render in their language.
     *
     * @param object $recipient row carrying at least ->email and ->user_id|->id
     */
    private function sendExchangeEmail(object $recipient, string $subject, string $htmlBody, int $tenantId): void
    {
        try {
            $email = $recipient->email ?? null;
            if (empty($email)) {
                return;
            }

            $userId = (int) ($recipient->user_id ?? $recipient->id ?? 0);

            // Respect an explicit transaction-email opt-out (default on). A lookup
            // failure is non-fatal — we fall through and send the transactional mail.
            try {
                $prefs = \App\Models\User::getNotificationPreferences($userId);
                if (! (bool) ($prefs['email_transactions'] ?? true)) {
                    return;
                }
            } catch (\Throwable $prefError) {
                Log::debug('[GroupExchange] email_transactions pref lookup failed', [
                    'user_id' => $userId,
                    'error'   => $prefError->getMessage(),
                ]);
            }

            \App\Services\EmailDispatchService::sendRaw(
                (string) $email,
                $subject,
                $htmlBody,
                null,
                null,
                null,
                'transaction',
                ['tenant_id' => $tenantId, 'source' => 'GroupExchangeService']
            );
        } catch (\Throwable $e) {
            Log::warning('[GroupExchange] email send failed (continuing)', [
                'user_id' => $recipient->user_id ?? $recipient->id ?? null,
                'error'   => $e->getMessage(),
            ]);
        }
    }

    /**
     * Build a self-contained HTML email in the platform's notification style.
     * $accent picks the header gradient / button colour: indigo (start), emerald
     * (credit) or amber (debit). Body text is a pre-translated string that may
     * contain user data (the exchange title) so it is HTML-escaped here.
     */
    private function buildExchangeEmail(string $recipientName, string $title, string $bodyText, string $ctaText, string $ctaUrl, string $accent): string
    {
        $gradients = [
            'indigo'  => 'linear-gradient(135deg,#6366f1,#8b5cf6)',
            'emerald' => 'linear-gradient(135deg,#10b981,#059669)',
            'amber'   => 'linear-gradient(135deg,#f59e0b,#d97706)',
        ];
        $buttons = [
            'indigo'  => '#6366f1',
            'emerald' => '#10b981',
            'amber'   => '#d97706',
        ];
        $gradient = $gradients[$accent] ?? $gradients['indigo'];
        $button = $buttons[$accent] ?? $buttons['indigo'];

        $tenantName = htmlspecialchars((string) TenantContext::getSetting('site_name', __('emails.common.platform_name')));
        $greeting = __('emails.common.greeting', ['name' => htmlspecialchars($recipientName)]);
        $footer = __('emails.footer.sent_by', ['community' => $tenantName]);

        $safeTitle = htmlspecialchars($title);
        $safeBody = htmlspecialchars($bodyText);
        $safeCta = htmlspecialchars($ctaText);
        $safeUrl = htmlspecialchars($ctaUrl, ENT_QUOTES);

        return <<<HTML
<!DOCTYPE html>
<html><head><meta charset="utf-8"></head>
<body style="margin:0;padding:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f4f4f5;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5;padding:24px 0;">
<tr><td align="center">
<table width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.08);">
  <tr><td style="background:{$gradient};padding:32px;text-align:center;">
    <h1 style="margin:0;color:#fff;font-size:24px;">{$safeTitle}</h1>
  </td></tr>
  <tr><td style="padding:32px;">
    <p style="margin:0 0 16px;font-size:16px;color:#374151;">{$greeting}</p>
    <p style="margin:0 0 24px;font-size:16px;color:#374151;line-height:1.6;">{$safeBody}</p>
    <div style="text-align:center;margin:28px 0;">
      <a href="{$safeUrl}" style="display:inline-block;padding:14px 32px;background:{$button};color:#fff;text-decoration:none;border-radius:8px;font-weight:600;font-size:16px;">{$safeCta}</a>
    </div>
  </td></tr>
  <tr><td style="padding:16px 32px;background:#f9fafb;border-top:1px solid #e5e7eb;text-align:center;">
    <p style="margin:0;font-size:12px;color:#9ca3af;">{$footer}</p>
  </td></tr>
</table>
</td></tr></table>
</body></html>
HTML;
    }
}
