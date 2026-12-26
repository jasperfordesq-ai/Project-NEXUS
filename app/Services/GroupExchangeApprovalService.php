<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use App\Support\UserDisplayName;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * Group exchanges a coordinator has to look at: who asked for that, and the
 * coordinator's queue. The decision itself changes the exchange, so it lives in
 * GroupExchangeService beside start() and complete().
 */
class GroupExchangeApprovalService
{
    public const WAITING = 'pending_broker';
    public const APPROVED = 'approved';
    public const REFUSED = 'refused';

    /**
     * Has anyone here asked for a coordinator to look over their exchanges?
     *
     * The same question, and the same answer when it cannot be read, as
     * ExchangeWorkflowService asks about a one-to-one exchange: unknown means yes.
     *
     * @param iterable<int> $userIds
     */
    public function needsCoordinator(iterable $userIds, int $tenantId): bool
    {
        return $this->whoAsked($userIds, $tenantId, true) !== [];
    }

    /**
     * @param iterable<int> $userIds
     * @return list<int>
     */
    public function whoAsked(iterable $userIds, int $tenantId, bool $firstOnly = false): array
    {
        $asked = [];
        foreach ($userIds as $userId) {
            $userId = (int) $userId;
            try {
                $needs = $userId > 0 && SafeguardingTriggerService::requiresBrokerApproval($userId, $tenantId);
            } catch (\Throwable $e) {
                Log::error('[GroupExchange] safeguarding choice could not be read; asking a coordinator', [
                    'user_id' => $userId,
                    'error' => $e->getMessage(),
                ]);
                $needs = true;
            }
            if ($needs && ! in_array($userId, $asked, true)) {
                $asked[] = $userId;
                if ($firstOnly) {
                    break;
                }
            }
        }

        return $asked;
    }

    /**
     * Exchanges this coordinator may look at. One they organise or take part in
     * is left out everywhere, so a count never includes a row its list hides.
     */
    public function visibleTo(int $viewerId, ?int $tenantId): Builder
    {
        return DB::table('group_exchanges as e')
            ->when($tenantId !== null, fn (Builder $q) => $q->where('e.tenant_id', $tenantId))
            ->where('e.organizer_id', '<>', $viewerId)
            ->whereNotExists(fn (Builder $q) => $q->select(DB::raw(1))
                ->from('group_exchange_participants as own')
                ->whereColumn('own.group_exchange_id', 'e.id')
                ->where('own.user_id', $viewerId));
    }

    public function waitingFor(int $viewerId, ?int $tenantId): Builder
    {
        return $this->visibleTo($viewerId, $tenantId)->where('e.status', self::WAITING);
    }

    /**
     * @param string $view waiting | approved | refused
     * @return array{items: list<array<string, mixed>>, total: int}
     */
    public function queue(int $viewerId, int $tenantId, string $view, int $page, int $perPage): array
    {
        $query = $view === 'waiting'
            ? $this->waitingFor($viewerId, $tenantId)
            : $this->visibleTo($viewerId, $tenantId)->where('e.broker_decision', $view);
        $total = (clone $query)->count();

        $rows = $query
            ->leftJoin('users as org', fn ($join) => $join->on('org.id', '=', 'e.organizer_id')->on('org.tenant_id', '=', 'e.tenant_id'))
            // Not limited to this community: a manager of the community above may have decided.
            ->leftJoin('users as br', 'br.id', '=', 'e.broker_id')
            ->select(['e.id', 'e.title', 'e.organizer_id', 'e.status', 'e.split_type', 'e.total_hours', 'e.created_at', 'e.approval_requested_at', 'e.broker_id', 'e.broker_decision', 'e.broker_decided_at'])
            ->selectRaw(UserDisplayName::sql('org', 'organizer_name'))
            ->selectRaw('CASE WHEN br.id IS NULL THEN NULL ELSE ' . UserDisplayName::sql('br', '') . ' END as broker_name')
            // One person can both give and receive; they are still one person.
            ->selectRaw('(SELECT COUNT(DISTINCT p.user_id) FROM group_exchange_participants p WHERE p.group_exchange_id = e.id) as people_count')
            // Waiting: the longest wait first. Decided: the latest first.
            ->when($view === 'waiting',
                fn (Builder $q) => $q->orderBy('e.approval_requested_at')->orderBy('e.id'),
                fn (Builder $q) => $q->orderByDesc('e.broker_decided_at')->orderByDesc('e.id'))
            ->forPage($page, $perPage)
            ->get();

        return [
            'total' => $total,
            'items' => $rows->map(static fn (object $row): array => [
                'id' => (int) $row->id,
                'title' => (string) $row->title,
                'organizer_id' => (int) $row->organizer_id,
                'organizer_name' => (string) ($row->organizer_name ?? ''),
                'status' => (string) $row->status,
                'split_type' => (string) $row->split_type,
                'total_hours' => (float) $row->total_hours,
                'people_count' => (int) $row->people_count,
                'created_at' => $row->created_at,
                'approval_requested_at' => $row->approval_requested_at,
                'decision' => $row->broker_decision,
                'decided_at' => $row->broker_decided_at,
                'decided_by' => $row->broker_name,
            ])->values()->all(),
        ];
    }

    /**
     * What a coordinator reads before deciding. `$exchange` is
     * GroupExchangeService::get(); the caller has checked the viewer is not in it.
     *
     * Members are told that every look at a safeguarding choice is recorded, and
     * this page shows whose choice brought the exchange here, so it records one.
     *
     * @param array<string, mixed> $exchange
     * @return array<string, mixed>
     */
    public function forCoordinator(array $exchange, int $viewerId, string $viewerRole): array
    {
        $tenantId = (int) $exchange['tenant_id'];
        $organizerId = (int) $exchange['organizer_id'];
        $asked = $this->whoAsked([$organizerId, ...array_column($exchange['participants'], 'user_id')], $tenantId);
        foreach ($asked as $userId) {
            SafeguardingPreferenceService::getUserPreferences($tenantId, $userId, $viewerId, $viewerRole, 'group_exchange_approval');
        }
        // As in queue(): it may be a manager of the community above.
        $decidedBy = $exchange['broker_id'] !== null
            ? DB::table('users')->where('id', $exchange['broker_id'])
                ->first(['id', 'first_name', 'last_name', 'profile_type', 'organization_name'])
            : null;

        return [
            'id' => $exchange['id'],
            'title' => $exchange['title'],
            'description' => $exchange['description'],
            'organizer_id' => $organizerId,
            'organizer_name' => $exchange['organizer_name'],
            'organizer_avatar' => $exchange['organizer_avatar'],
            'organizer_asked_for_checks' => in_array($organizerId, $asked, true),
            'status' => $exchange['status'],
            'split_type' => $exchange['split_type'],
            'total_hours' => $exchange['total_hours'],
            'community_fund_hours' => $exchange['community_fund_hours'],
            'calculated_split' => $exchange['calculated_split'],
            'people' => array_map(static fn (array $person): array => [
                'user_id' => $person['user_id'],
                'name' => $person['name'],
                'avatar_url' => $person['avatar_url'],
                'role' => $person['role'],
                'confirmed' => $person['confirmed'],
                'asked_for_checks' => in_array($person['user_id'], $asked, true),
            ], $exchange['participants']),
            'created_at' => $exchange['created_at'],
            'approval_requested_at' => $exchange['approval_requested_at'],
            'decision' => $exchange['broker_decision'],
            'decided_at' => $exchange['broker_decided_at'],
            'decided_by' => $decidedBy !== null ? UserDisplayName::resolve($decidedBy) : null,
            'notes' => $exchange['broker_notes'],
            'approval_token' => self::token($exchange),
        ];
    }

    /**
     * Stands for exactly what the coordinator read: the hours and people, and
     * also the words, because "at the hall" and "at my house" need not get the
     * same answer.
     *
     * @param array<string, mixed> $exchange
     */
    public static function token(array $exchange): string
    {
        return hash('sha256', json_encode([
            (string) $exchange['terms_token'], (string) $exchange['title'],
            (string) $exchange['description'], $exchange['listing_id'],
        ], JSON_THROW_ON_ERROR));
    }
}
