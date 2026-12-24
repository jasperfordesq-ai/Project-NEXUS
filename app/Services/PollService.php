<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use App\Core\TenantContext;
use App\Exceptions\PollClosedException;
use App\Exceptions\PollRefusedException;
use App\Exceptions\SafeguardingPolicyException;
use App\Models\Event;
use App\Models\Poll;
use App\Models\User;
use App\Policies\EventPolicy;
use App\Support\Authorization\AdminTier;
use App\Support\CalculatedAmount;
use App\Support\FeedItemTables;
use App\Support\UserDisplayName;
use Carbon\CarbonImmutable;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;

/**
 * Community and group polls: who may see one, creating, editing, closing,
 * deleting, single-choice votes, and the poll object every client reads.
 *
 * Two rules hold on every path:
 * - `polls.group_id` says which group a poll belongs to. Polls written before
 *   that column existed fall back to the group on their feed row.
 * - a hidden poll is seen only by its creator and by staff, and takes no
 *   votes. `polls.is_hidden` or the feed row can hide it; {@see setHidden()}
 *   writes both, so erasing the feed row does not bring the poll back.
 *
 * Refusals are thrown as {@see PollRefusedException} with a translated message.
 */
class PollService
{
    public const MAX_QUESTION = 255;
    public const MAX_OPTION = 255;
    public const MIN_OPTIONS = 2;
    public const MAX_OPTIONS = 20;
    public const MAX_DESCRIPTION = 5000;
    public const MAX_CATEGORY = 100;

    private const GROUP_ID_SQL = 'COALESCE(polls.group_id, poll_feed.group_id)';
    private const HIDDEN_SQL = '(polls.is_hidden = 1 OR COALESCE(poll_feed.is_hidden, 0) = 1 OR COALESCE(poll_feed.is_visible, 1) = 0)';

    public function __construct(
        private readonly Poll $poll,
    ) {}

    // -----------------------------------------------------------------
    //  Reading
    // -----------------------------------------------------------------

    /**
     * Polls this viewer may see, newest first, as full poll objects.
     *
     * Filters: status (open|closed|all), limit, cursor, user_id, category,
     * event_id, viewer_id. Without a viewer_id only community-wide polls are
     * returned.
     *
     * @return array{items: list<array<string, mixed>>, cursor: string|null, has_more: bool}
     */
    public static function getAll(array $filters = []): array
    {
        $limit = max(1, min((int) ($filters['limit'] ?? 20), 100));
        $viewerId = ! empty($filters['viewer_id']) ? (int) $filters['viewer_id'] : null;

        $query = self::visibleTo($viewerId);
        if ($viewerId !== null) {
            BlockUserService::applyBilateralExclusion($query, (int) TenantContext::getId(), $viewerId, 'polls.user_id');
        }

        match ($filters['status'] ?? null) {
            'open' => self::whereOpen($query),
            'closed' => self::whereClosed($query),
            default => null,
        };

        if (! empty($filters['user_id'])) {
            $query->where('polls.user_id', (int) $filters['user_id']);
        }
        if (! empty($filters['category'])) {
            $query->where('polls.category', (string) $filters['category']);
        }
        if (! empty($filters['event_id'])) {
            $query->where('polls.event_id', (int) $filters['event_id']);
        }

        $cursor = isset($filters['cursor']) ? base64_decode((string) $filters['cursor'], true) : false;
        if ($cursor !== false && $cursor !== '') {
            $query->where('polls.id', '<', (int) $cursor);
        }

        $polls = $query->orderByDesc('polls.id')->limit($limit + 1)->get();
        $hasMore = $polls->count() > $limit;
        if ($hasMore) {
            $polls->pop();
        }

        return [
            'items'    => array_values(self::present($polls, $viewerId)),
            'cursor'   => $hasMore ? base64_encode((string) $polls->last()->id) : null,
            'has_more' => $hasMore,
        ];
    }

    /**
     * One poll as this viewer sees it, or null when they may not see it.
     *
     * @param bool $asStaff skip the group and moderation checks. Only for
     *                      callers that have already authorised a staff member.
     * @return array<string, mixed>|null
     */
    public static function getById(int $id, ?int $currentUserId = null, bool $asStaff = false): ?array
    {
        $poll = ($asStaff ? self::withFeedRow() : self::visibleTo($currentUserId))->find($id);

        return $poll === null ? null : self::present(new Collection([$poll]), $currentUserId)[$id];
    }

    /**
     * Every poll of this community for staff, newest first: group polls and
     * hidden ones included. The caller has authorised a staff member.
     *
     * @param array{search?: string|null, status?: string|null, page?: int, limit?: int} $filters
     *        status is open, closed or hidden; anything else means all
     * @return array{items: list<array<string, mixed>>, total: int}
     */
    public static function staffList(array $filters, int $viewerId): array
    {
        $query = self::withFeedRow();
        match ($filters['status'] ?? null) {
            'open' => self::whereOpen($query),
            'closed' => self::whereClosed($query),
            'hidden' => $query->whereRaw(self::HIDDEN_SQL),
            default => null,
        };

        $search = trim((string) ($filters['search'] ?? ''));
        if ($search !== '') {
            $like = '%' . addcslashes($search, '\\%_') . '%';
            $query->where(static function (Builder $q) use ($like): void {
                $q->where('polls.question', 'like', $like)
                    ->orWhere('polls.description', 'like', $like)
                    ->orWhere('polls.category', 'like', $like)
                    ->orWhereIn('polls.user_id', DB::table('users')->select('id')
                        ->where('tenant_id', (int) TenantContext::getId())
                        ->where(static function ($author) use ($like): void {
                            $author->whereRaw("CONCAT_WS(' ', first_name, last_name) LIKE ?", [$like])
                                ->orWhere('organization_name', 'like', $like);
                        }));
            });
        }

        $limit = max(1, min((int) ($filters['limit'] ?? 50), 200));
        $page = max(1, (int) ($filters['page'] ?? 1));
        $total = (clone $query)->count('polls.id');
        $polls = $query->orderByDesc('polls.id')->forPage($page, $limit)->get();

        return ['items' => array_values(self::presentForStaff($polls, $viewerId)), 'total' => $total];
    }

    /**
     * One poll of this community for staff. The caller has authorised them.
     *
     * @return array<string, mixed>|null
     */
    public static function staffPoll(int $id, int $viewerId): ?array
    {
        $poll = self::withFeedRow()->find($id);

        return $poll === null ? null : self::presentForStaff(new Collection([$poll]), $viewerId)[$id];
    }

    /**
     * @param Collection<int, Poll> $polls
     * @return array<int, array<string, mixed>>
     */
    private static function presentForStaff(Collection $polls, int $viewerId): array
    {
        $items = self::present($polls, $viewerId);
        $groupIds = array_values(array_unique(array_filter(array_column($items, 'group_id'))));
        $names = $groupIds === [] ? [] : DB::table('groups')->where('tenant_id', (int) TenantContext::getId())
            ->whereIn('id', $groupIds)->pluck('name', 'id')->all();

        return array_map(static fn (array $poll): array => $poll + [
            'options_count' => count($poll['options']),
            'votes_count' => $poll['total_votes'],
            'group_name' => $names[$poll['group_id'] ?? 0] ?? null,
        ], $items);
    }

    /**
     * The poll part of feed items. The feed has already decided what the
     * viewer may see.
     *
     * @param list<int> $pollIds
     * @return array<int, array<string, mixed>> keyed by poll id
     */
    public static function forFeed(array $pollIds, ?int $viewerId): array
    {
        if ($pollIds === []) {
            return [];
        }

        $keys = array_flip([
            'id', 'question', 'description', 'options', 'total_votes', 'user_vote_option_id', 'voted_option_id',
            'user_rankings', 'has_voted', 'results_visible', 'status', 'poll_type', 'is_anonymous', 'is_creator',
            'expires_at', 'closed_early', 'closed_at', 'eligible_voters', 'turnout_percentage', 'ranked_result',
        ]);
        $polls = self::withFeedRow()->whereKey($pollIds)->get();

        return array_map(
            static fn (array $poll): array => array_intersect_key($poll, $keys) + ['is_active' => $poll['status'] === 'open'],
            self::present($polls, $viewerId, false),
        );
    }

    /**
     * Categories in use on polls this viewer may see.
     *
     * @return list<string>
     */
    public static function getCategories(?int $viewerId = null): array
    {
        return self::visibleTo($viewerId)
            ->where('polls.category', '!=', '')
            ->reorder()
            // withFeedRow() has already asked for the whole poll and pluck() keeps
            // that, so without this DISTINCT compared polls and the filter offered
            // a category once for every poll in it.
            ->select('polls.category')
            ->distinct()
            ->pluck('polls.category')
            ->sort()
            ->values()
            ->all();
    }

    /** @return Builder<Poll> */
    private static function withFeedRow(): Builder
    {
        return Poll::query()
            ->leftJoin('feed_activity as poll_feed', static function ($join): void {
                $join->on('poll_feed.source_id', '=', 'polls.id')
                    ->on('poll_feed.tenant_id', '=', 'polls.tenant_id')
                    ->where('poll_feed.source_type', '=', 'poll');
            })
            ->select('polls.*')
            ->selectRaw(self::GROUP_ID_SQL . ' AS effective_group_id')
            ->selectRaw(self::HIDDEN_SQL . ' AS feed_hidden');
    }

    /** @return Builder<Poll> */
    private static function visibleTo(?int $viewerId): Builder
    {
        $query = self::withFeedRow();
        GroupAccessService::constrainToViewableContent($query, self::GROUP_ID_SQL, $viewerId);

        if (! self::isStaff($viewerId)) {
            $query->where(static function (Builder $q) use ($viewerId): void {
                $q->whereRaw('NOT ' . self::HIDDEN_SQL);
                if ($viewerId !== null) {
                    $q->orWhere('polls.user_id', $viewerId);
                }
            });
        }

        return $query;
    }

    /** Admins, brokers and coordinators of this community. */
    private static function isStaff(?int $viewerId): bool
    {
        if ($viewerId === null) {
            return false;
        }
        $viewer = User::query()->find($viewerId);

        return $viewer !== null
            && (AdminTier::allows($viewer) || in_array((string) $viewer->role, AdminTier::OPERATIONAL_ROLES, true));
    }

    private static function whereOpen(Builder $query): Builder
    {
        return $query->where('polls.is_active', 1)->where(static function (Builder $q): void {
            $q->whereNull('polls.end_date')->orWhere('polls.end_date', '>', now());
        });
    }

    /** Everything whereOpen() leaves out. */
    private static function whereClosed(Builder $query): Builder
    {
        return $query->where(static function (Builder $q): void {
            $q->where('polls.is_active', 0)->orWhereNull('polls.is_active')->orWhere('polls.end_date', '<=', now());
        });
    }

    public static function isOpen(Poll $poll): bool
    {
        return (bool) $poll->is_active && ($poll->end_date === null || $poll->end_date->isFuture());
    }

    /**
     * Build the poll object for any number of polls in a fixed number of
     * queries.
     *
     * @param Collection<int, Poll> $polls loaded through withFeedRow()
     * @param bool $withEngagement include comment and like figures
     * @return array<int, array<string, mixed>> keyed by poll id, in the given order
     */
    private static function present(Collection $polls, ?int $viewerId, bool $withEngagement = true): array
    {
        if ($polls->isEmpty()) {
            return [];
        }

        $tenantId = (int) TenantContext::getId();
        $ids = $polls->map(static fn (Poll $poll): int => (int) $poll->id)->values()->all();
        $rankedIds = $polls->where('poll_type', 'ranked')->pluck('id')->map(static fn ($id): int => (int) $id)->values()->all();
        $visible = [];
        foreach ($polls as $poll) {
            $visible[(int) $poll->id] = ! self::isOpen($poll) || ($viewerId !== null && (int) $poll->user_id === $viewerId);
        }

        $authors = User::query()->whereIn('id', $polls->pluck('user_id')->unique()->all())
            ->get(['id', 'first_name', 'last_name', 'profile_type', 'organization_name', 'avatar_url'])->keyBy('id');
        $options = DB::table('poll_options')->where('tenant_id', $tenantId)->whereIn('poll_id', $ids)
            ->orderBy('id')->get(['id', 'poll_id', 'label'])->groupBy('poll_id');

        $votes = [];
        foreach (DB::table('poll_votes')->where('tenant_id', $tenantId)->whereIn('poll_id', $ids)
            ->selectRaw('poll_id, option_id, COUNT(*) AS total')->groupBy('poll_id', 'option_id')->get() as $row) {
            $votes[(int) $row->poll_id][(int) $row->option_id] = (int) $row->total;
        }
        $ballotCounts = $rankedIds === [] ? collect() : DB::table('poll_rankings')->where('tenant_id', $tenantId)
            ->whereIn('poll_id', $rankedIds)->selectRaw('poll_id, COUNT(DISTINCT user_id) AS total')
            ->groupBy('poll_id')->pluck('total', 'poll_id');
        $rankedResults = app(PollRankingService::class)
            ->resultsFor(array_values(array_filter($rankedIds, static fn (int $id): bool => $visible[$id])));

        $ownVotes = $ownRankings = [];
        if ($viewerId !== null) {
            $ownVotes = DB::table('poll_votes')->where('tenant_id', $tenantId)->whereIn('poll_id', $ids)
                ->where('user_id', $viewerId)->pluck('option_id', 'poll_id')->all();
            foreach ($rankedIds === [] ? [] : DB::table('poll_rankings')->where('tenant_id', $tenantId)
                ->whereIn('poll_id', $rankedIds)->where('user_id', $viewerId)->orderBy('rank')
                ->get(['poll_id', 'option_id', 'rank']) as $row) {
                $ownRankings[(int) $row->poll_id][] = ['option_id' => (int) $row->option_id, 'rank' => (int) $row->rank];
            }
        }

        $eligible = self::eligibleVoterCounts($polls);
        [$comments, $likes, $liked] = $withEngagement ? self::engagement($ids, $viewerId, $tenantId) : [[], [], []];

        $timezone = self::communityTimezone();
        $result = [];
        foreach ($polls as $poll) {
            $id = (int) $poll->id;
            $ranked = $poll->poll_type === 'ranked';
            $open = self::isOpen($poll);
            $isCreator = $viewerId !== null && (int) $poll->user_id === $viewerId;
            $rankedResult = $ranked && $visible[$id] ? $rankedResults[$id] : null;

            $counts = $ranked ? array_column($rankedResult['results'] ?? [], 'votes', 'option_id') : ($votes[$id] ?? []);
            $optionIds = ($options[$id] ?? collect())->pluck('id')->map(static fn ($optionId): int => (int) $optionId)->all();
            // Votes for an option that no longer exists are not part of the result.
            $total = $ranked
                ? (int) ($ballotCounts[$id] ?? 0)
                : (int) array_sum(array_intersect_key($counts, array_flip($optionIds)));

            $optionRows = [];
            foreach ($options[$id] ?? [] as $option) {
                $count = (int) ($counts[(int) $option->id] ?? 0);
                $optionRows[] = [
                    'id' => (int) $option->id,
                    'text' => (string) $option->label,
                    'label' => (string) $option->label,
                    'vote_count' => $visible[$id] ? $count : null,
                    'percentage' => ! $visible[$id] ? null : ($total > 0 ? CalculatedAmount::round($count / $total * 100, 1) : 0),
                ];
            }

            $groupId = $poll->getAttribute('effective_group_id');
            $groupId = $groupId !== null ? (int) $groupId : null;
            $eligibleVoters = $eligible[$groupId ?? 0] ?? 0;
            $votedOptionId = isset($ownVotes[$id]) ? (int) $ownVotes[$id] : null;
            $hasBallots = $total > 0 || ! empty($votes[$id]);
            $endedAt = $open ? null : ($poll->closed_at ?? ($poll->end_date?->isPast() ? $poll->end_date : null));
            $author = $authors->get((int) $poll->user_id);
            $authorName = $author !== null ? UserDisplayName::resolve($author) : __('api.unknown_user');

            $data = $poll->makeHidden(['effective_group_id', 'feed_hidden'])->toArray();
            $data['user'] = $author === null ? null : [
                'id' => (int) $author->id,
                'name' => $authorName,
                'avatar' => $author->avatar_url,
                'avatar_url' => $author->avatar_url,
            ];
            $data['creator'] = [
                'id' => (int) $poll->user_id,
                'name' => $authorName,
                'avatar_url' => $author?->avatar_url,
            ];
            $data['poll_type'] = $ranked ? 'ranked' : 'standard';
            $data['group_id'] = $groupId;
            $data['options'] = $optionRows;
            $data['total_votes'] = $total;
            $data['results_visible'] = $visible[$id];
            $data['has_voted'] = $ranked ? isset($ownRankings[$id]) : $votedOptionId !== null;
            $data['voted_option_id'] = $votedOptionId;
            $data['user_vote_option_id'] = $votedOptionId;
            $data['user_rankings'] = $ownRankings[$id] ?? [];
            $data['ranked_result'] = $rankedResult;
            $data['status'] = $open ? 'open' : 'closed';
            // In the community's own offset: the edit forms read the day from the date part.
            $data['expires_at'] = $poll->end_date?->copy()->setTimezone($timezone)->toIso8601String();
            $data['closed_at'] = $endedAt?->toIso8601String();
            $data['closed_early'] = ! $open && $poll->closed_at !== null
                && ($poll->end_date === null || $poll->closed_at->lt($poll->end_date));
            $data['is_creator'] = $isCreator;
            $data['is_hidden'] = (bool) $poll->getAttribute('feed_hidden');
            // Once somebody has voted, a later end date is all that can change.
            $data['can_edit'] = $isCreator && $open && (! $hasBallots || $poll->end_date !== null);
            $data['can_edit_options'] = $isCreator && $open && ! $hasBallots;
            $data['can_close'] = $isCreator && $open;
            $data['eligible_voters'] = $eligibleVoters;
            // Voters who have since left still count, so this can pass 100.
            $data['turnout_percentage'] = $eligibleVoters > 0 ? min(100.0, CalculatedAmount::round($total / $eligibleVoters * 100, 1)) : null;
            if ($withEngagement) {
                $data['comments_count'] = (int) ($comments[$id] ?? 0);
                $data['likes_count'] = (int) ($likes[$id] ?? 0);
                $data['is_liked'] = isset($liked[$id]);
            }

            $result[$id] = $data;
        }

        return $result;
    }

    /**
     * Active, approved members who could vote: of the community (key 0) or of a group.
     *
     * @param Collection<int, Poll> $polls
     * @return array<int, int>
     */
    private static function eligibleVoterCounts(Collection $polls): array
    {
        $tenantId = (int) TenantContext::getId();
        $groupIds = $polls->map(static fn (Poll $poll): int => (int) $poll->getAttribute('effective_group_id'))->unique();

        $counts = [];
        if ($groupIds->contains(0)) {
            $counts[0] = DB::table('users')->where('tenant_id', $tenantId)
                ->where('status', 'active')->where('is_approved', 1)->count();
        }
        $groupIds = $groupIds->reject(static fn (int $id): bool => $id === 0)->values()->all();
        if ($groupIds !== []) {
            $counts += DB::table('group_members')
                ->join('users', 'users.id', '=', 'group_members.user_id')
                ->where('group_members.tenant_id', $tenantId)
                ->where('users.tenant_id', $tenantId)
                ->whereIn('group_members.group_id', $groupIds)
                ->where('group_members.status', 'active')
                ->where('users.status', 'active')
                ->where('users.is_approved', 1)
                ->groupBy('group_members.group_id')
                ->selectRaw('group_members.group_id, COUNT(DISTINCT group_members.user_id) AS total')
                ->pluck('total', 'group_id')
                ->map(static fn ($total): int => (int) $total)
                ->all();
        }

        return $counts;
    }

    /**
     * @param list<int> $ids
     * @return array{0: array<int, int>, 1: array<int, int>, 2: array<int, int>} comments, likes, liked by the viewer
     */
    private static function engagement(array $ids, ?int $viewerId, int $tenantId): array
    {
        $on = static fn (string $table) => DB::table($table)->where('tenant_id', $tenantId)
            ->where('target_type', 'poll')->whereIn('target_id', $ids);
        $counts = static fn ($query): array => $query->selectRaw('target_id, COUNT(*) AS total')
            ->groupBy('target_id')->pluck('total', 'target_id')->all();

        return [
            $counts($on('comments')->whereNull('deleted_at')),
            $counts($on('reactions')),
            $viewerId === null ? [] : $on('reactions')->where('user_id', $viewerId)->pluck('id', 'target_id')->all(),
        ];
    }

    // -----------------------------------------------------------------
    //  Creating, editing, closing, deleting
    // -----------------------------------------------------------------

    /**
     * Create a poll, its options and its feed row. A poll whose text looks
     * like spam is stored hidden and queued for a moderator, as a post is.
     *
     * @throws PollRefusedException
     */
    public static function create(int $userId, array $data): Poll
    {
        $content = self::validContent($data);
        $options = self::validOptions($data['options'] ?? null);
        $pollType = $data['poll_type'] ?? 'standard';
        if (! in_array($pollType, ['standard', 'ranked'], true)) {
            throw PollRefusedException::invalid('poll_type', __('api.poll_type_invalid'));
        }
        $endDate = self::validEndDate(self::requestedEndDate($data));
        $groupId = self::validGroupId($data['group_id'] ?? null, $userId);
        $eventId = self::validEventId($data['event_id'] ?? null, $userId);

        $poll = DB::transaction(static function () use ($userId, $data, $content, $options, $pollType, $endDate, $groupId, $eventId): Poll {
            $poll = Poll::query()->create($content + [
                'user_id' => $userId,
                'group_id' => $groupId,
                'event_id' => $eventId,
                'end_date' => $endDate,
                'is_active' => true,
                'poll_type' => $pollType,
                'is_anonymous' => filter_var($data['is_anonymous'] ?? false, FILTER_VALIDATE_BOOL),
            ]);
            self::storeOptions((int) $poll->id, $options);

            app(FeedActivityService::class)->recordActivity((int) TenantContext::getId(), $userId, 'poll', (int) $poll->id, [
                'title' => $content['question'],
                'group_id' => $groupId,
            ]);
            self::holdIfSpam($poll, $options);

            return $poll->fresh(['user']);
        });
        self::forgetExplorePolls();

        return $poll;
    }

    /**
     * Edit a poll. Null when it is not this member's poll.
     *
     * Until somebody votes, everything written by the creator can change.
     * After that only the end date can, and only to a later one. Sending an
     * unchanged value is never refused.
     *
     * @throws PollRefusedException
     */
    public static function update(int $id, int $userId, array $data): ?Poll
    {
        $updated = DB::transaction(static function () use ($id, $userId, $data): ?Poll {
            $poll = Poll::query()->lockForUpdate()->find($id);
            if ($poll === null || (int) $poll->user_id !== $userId) {
                return null;
            }
            if (! self::isOpen($poll)) {
                throw new PollClosedException();
            }

            $current = [
                'question' => (string) $poll->question,
                'description' => $poll->description,
                'category' => $poll->category,
            ];
            // Only what was sent is checked: an older poll may hold text today's
            // rules would refuse, and must still be possible to extend.
            $content = array_intersect_key($data, $current) === [] ? [] : self::validContent($data + $current);
            $changed = array_filter(
                $content,
                static fn (?string $value, string $field): bool => (string) $value !== trim((string) $current[$field]),
                ARRAY_FILTER_USE_BOTH,
            );

            $currentOptions = DB::table('poll_options')->where('tenant_id', TenantContext::getId())
                ->where('poll_id', $id)->orderBy('id')->pluck('label')->all();
            $optionsChanged = array_key_exists('options', $data) && $data['options'] !== $currentOptions;
            $options = $optionsChanged ? self::validOptions($data['options']) : $currentOptions;
            $optionsChanged = $optionsChanged && $options !== array_map('trim', $currentOptions);
            $textChanged = $changed !== [] || $optionsChanged;

            if (self::hasBallots($id)) {
                $field = array_key_first($changed) ?? ($optionsChanged ? 'options' : null);
                if ($field !== null) {
                    throw new PollRefusedException('POLL_HAS_VOTES', __('api.poll_locked_after_votes'), 409, $field);
                }
            }

            if (array_key_exists('expires_at', $data) || array_key_exists('end_date', $data)) {
                $changed += self::changedEndDate($poll, self::requestedEndDate($data));
            }

            $poll->fill($changed)->save();
            if ($optionsChanged) {
                DB::table('poll_options')->where('tenant_id', TenantContext::getId())->where('poll_id', $id)->delete();
                self::storeOptions($id, $options);
            }
            if (isset($changed['question'])) {
                // Older feed rows repeat the question in `content`.
                $feedRow = DB::table('feed_activity')->where('tenant_id', TenantContext::getId())
                    ->where('source_type', 'poll')->where('source_id', $id);
                (clone $feedRow)->where('content', $current['question'])->update(['content' => null]);
                $feedRow->update(['title' => $changed['question']]);
            }
            // A later end date alone must not undo a moderator's release.
            if ($textChanged) {
                self::holdIfSpam($poll, $options);
            }

            return $poll->fresh(['user']);
        });
        self::forgetExplorePolls();

        return $updated;
    }

    /**
     * The creator ends the poll now. False when it is not this member's poll;
     * closing a closed poll changes nothing and is still true.
     */
    public static function close(int $id, int $userId): bool
    {
        if (! Poll::query()->whereKey($id)->where('user_id', $userId)->exists()) {
            return false;
        }
        self::closePoll($id, $userId);

        return true;
    }

    /**
     * Close any poll of this community. The caller has authorised $closedBy.
     *
     * @return bool true if this call closed it, false if it was already closed or is gone
     */
    public static function closePoll(int $id, int $closedBy): bool
    {
        $closed = DB::transaction(static function () use ($id, $closedBy): bool {
            $poll = Poll::query()->lockForUpdate()->find($id);
            if ($poll === null || ! self::isOpen($poll)) {
                return false;
            }

            return $poll->fill(['is_active' => false, 'closed_at' => now(), 'closed_by' => $closedBy])->save();
        });
        self::forgetExplorePolls();
        if ($closed) {
            PollNotificationService::queueClosed($id);
        }

        return $closed;
    }

    /** Delete the member's own poll. False when it is not theirs. */
    public static function delete(int $id, int $userId): bool
    {
        if (! Poll::query()->whereKey($id)->where('user_id', $userId)->exists()) {
            return false;
        }

        return self::deletePoll($id);
    }

    /**
     * Delete a poll of this community with everything that hangs off it. The
     * one delete routine: the caller has authorised the person.
     */
    public static function deletePoll(int $id): bool
    {
        $deleted = DB::transaction(static function () use ($id): bool {
            $poll = Poll::query()->lockForUpdate()->find($id);
            if ($poll === null) {
                return false;
            }
            $tenantId = (int) TenantContext::getId();

            foreach (['poll_votes', 'poll_rankings', 'poll_options'] as $table) {
                DB::table($table)->where('tenant_id', $tenantId)->where('poll_id', $id)->delete();
            }
            DB::table('feed_activity')->where('tenant_id', $tenantId)
                ->where('source_type', 'poll')->where('source_id', $id)->delete();
            DB::table('feed_hidden')->where('tenant_id', $tenantId)
                ->where('target_type', 'poll')->where('target_id', $id)->delete();
            ReactionService::deleteForTarget('poll', $id, $tenantId);
            self::deleteComments($id, $tenantId);

            return (bool) $poll->delete();
        });
        self::forgetExplorePolls();

        return $deleted;
    }

    private static function deleteComments(int $pollId, int $tenantId): void
    {
        $ids = [];
        $level = DB::table('comments')->where('tenant_id', $tenantId)
            ->where('target_type', 'poll')->where('target_id', $pollId)->pluck('id')->all();
        while ($level !== []) {
            $ids = array_merge($ids, $level);
            $level = DB::table('comments')->where('tenant_id', $tenantId)
                ->whereIn('parent_id', $level)->whereNotIn('id', $ids)->pluck('id')->all();
        }
        if ($ids === []) {
            return;
        }

        DB::table('reactions')->where('tenant_id', $tenantId)
            ->where('target_type', 'comment')->whereIn('target_id', $ids)->delete();
        DB::table('comments')->where('tenant_id', $tenantId)->whereIn('id', $ids)->delete();
    }

    /** Hide a poll of this community, or show it again. The caller has authorised it. */
    public static function setHidden(int $id, bool $hidden): void
    {
        $tenantId = (int) TenantContext::getId();
        DB::transaction(static function () use ($id, $hidden, $tenantId): void {
            DB::table('polls')->where('tenant_id', $tenantId)->where('id', $id)->update(['is_hidden' => $hidden]);
            DB::table('feed_activity')->where('tenant_id', $tenantId)->where('source_type', 'poll')->where('source_id', $id)
                ->update(['is_hidden' => $hidden, 'is_visible' => ! $hidden]);
        });
        self::forgetExplorePolls();
    }

    /**
     * Copy a group or a hide that is only on the feed row onto the poll, in
     * every community. The previous version, which keeps serving while a
     * deploy runs, writes only the feed row.
     */
    public static function copyFeedRowState(): void
    {
        foreach ([
            'p.group_id = fa.group_id' => 'p.group_id IS NULL AND fa.group_id IS NOT NULL',
            'p.is_hidden = 1' => 'p.is_hidden = 0 AND (fa.is_hidden = 1 OR fa.is_visible = 0)',
        ] as $set => $where) {
            DB::update("UPDATE polls p
                JOIN feed_activity fa ON fa.tenant_id = p.tenant_id AND fa.source_type = 'poll' AND fa.source_id = p.id
                SET {$set} WHERE {$where}");
        }
    }

    /** Explore caches its open polls for the whole community; drop them when a poll changes. */
    public static function forgetExplorePolls(): void
    {
        Cache::forget('nexus:explore:' . (int) TenantContext::getId() . ':active_polls');
    }

    /** @param list<string> $options */
    private static function storeOptions(int $pollId, array $options): void
    {
        $tenantId = (int) TenantContext::getId();
        DB::table('poll_options')->insert(array_map(
            static fn (string $label): array => ['poll_id' => $pollId, 'tenant_id' => $tenantId, 'label' => $label],
            $options,
        ));
    }

    /** @param list<string> $options */
    private static function holdIfSpam(Poll $poll, array $options): void
    {
        $texts = [(string) $poll->question, (string) $poll->description, ...$options];
        if (array_filter($texts, ContentModerationService::detectSpam(...)) === []) {
            return;
        }

        self::setHidden((int) $poll->id, true);
        DB::table('content_moderation_queue')->updateOrInsert(
            ['tenant_id' => (int) TenantContext::getId(), 'content_type' => 'poll', 'content_id' => (int) $poll->id],
            [
                'author_id' => (int) $poll->user_id,
                'title' => mb_substr((string) $poll->question, 0, 120),
                'status' => ContentModerationService::STATUS_FLAGGED,
                'auto_flagged' => true,
                'flag_reason' => 'spam_pattern_match',
                'reviewer_id' => null,
                'reviewed_at' => null,
                'created_at' => now(),
                'updated_at' => now(),
            ],
        );
    }

    // -----------------------------------------------------------------
    //  What a member may send
    // -----------------------------------------------------------------

    /**
     * @return array{question: string, description: string|null, category: string|null}
     */
    private static function validContent(array $data): array
    {
        $question = self::text($data['question'] ?? null, 'question', __('api.social_question_required'));
        if ($question === null) {
            throw PollRefusedException::invalid('question', __('api.social_question_required'));
        }

        $limits = [
            'question' => [$question, self::MAX_QUESTION, 'api.poll_question_too_long'],
            'description' => [
                self::text($data['description'] ?? null, 'description', __('api.invalid_input')),
                self::MAX_DESCRIPTION,
                'api.poll_description_too_long',
            ],
            'category' => [
                self::text($data['category'] ?? null, 'category', __('api.invalid_input')),
                self::MAX_CATEGORY,
                'api.poll_category_too_long',
            ],
        ];
        foreach ($limits as $field => [$value, $max, $message]) {
            if (mb_strlen((string) $value) > $max) {
                throw PollRefusedException::invalid($field, __($message, ['max' => $max]));
            }
        }

        return ['question' => $question, 'description' => $limits['description'][0], 'category' => $limits['category'][0]];
    }

    /** Trimmed text, null when empty; refused when it is a list, an object or a yes/no. */
    private static function text(mixed $value, string $field, string $message): ?string
    {
        if ($value === null) {
            return null;
        }
        if (! is_string($value) && ! is_int($value) && ! is_float($value)) {
            throw PollRefusedException::invalid($field, $message);
        }
        $value = trim((string) $value);

        return $value === '' ? null : $value;
    }

    /** @return list<string> */
    private static function validOptions(mixed $options): array
    {
        if (! is_array($options) || count($options) < self::MIN_OPTIONS) {
            throw PollRefusedException::invalid('options', __('api.social_min_2_options'));
        }
        if (count($options) > self::MAX_OPTIONS) {
            throw PollRefusedException::invalid('options', __('api.too_many_poll_options'));
        }

        $labels = [];
        foreach ($options as $option) {
            $label = self::text($option, 'options', __('api.poll_option_blank'));
            if ($label === null) {
                throw PollRefusedException::invalid('options', __('api.poll_option_blank'));
            }
            if (mb_strlen($label) > self::MAX_OPTION) {
                throw PollRefusedException::invalid('options', __('api.poll_option_too_long', ['max' => self::MAX_OPTION]));
            }
            $key = mb_strtolower($label);
            if (isset($labels[$key])) {
                throw PollRefusedException::invalid('options', __('api.poll_options_duplicate'));
            }
            $labels[$key] = $label;
        }

        return array_values($labels);
    }

    private static function requestedEndDate(array $data): mixed
    {
        return $data['expires_at'] ?? $data['end_date'] ?? null;
    }

    /**
     * The end of a poll in UTC, or null for a poll without one.
     *
     * A bare date means the last second of that day where the community is. A
     * time without an offset is the community's time too.
     */
    private static function parseEndDate(mixed $value): ?CarbonImmutable
    {
        if ($value === null || $value === '') {
            return null;
        }
        // A browser date object may append its zone name: 2026-12-30T18:00+01:00[Europe/Dublin].
        $value = is_string($value) ? (string) preg_replace('/\[[^\]]*\]$/', '', trim($value)) : '';
        if (! preg_match('/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/', $value, $part)
            || ! checkdate((int) $part[2], (int) $part[3], (int) $part[1])
            || (int) ($part[4] ?? 0) > 23 || (int) ($part[5] ?? 0) > 59 || (int) ($part[6] ?? 0) > 59) {
            throw PollRefusedException::invalid('expires_at', __('api.poll_end_date_invalid'));
        }

        $date = CarbonImmutable::parse($value, self::communityTimezone());
        if (! isset($part[4])) {
            $date = $date->setTime(23, 59, 59);
        }

        return $date->utc()->startOfSecond();
    }

    private static function validEndDate(mixed $value): ?CarbonImmutable
    {
        $end = self::parseEndDate($value);
        if ($end !== null) {
            self::assertEndDateInRange($end);
        }

        return $end;
    }

    private static function assertEndDateInRange(CarbonImmutable $end): void
    {
        if (! $end->isFuture()) {
            throw PollRefusedException::invalid('expires_at', __('api.poll_end_date_future'));
        }
        if ($end->gt(CarbonImmutable::now(self::communityTimezone())->addYear()->endOfDay())) {
            throw PollRefusedException::invalid('expires_at', __('api.poll_end_date_too_far'));
        }
    }

    /** @return array{end_date?: CarbonImmutable|null} empty when the date sent is the one the poll has */
    private static function changedEndDate(Poll $poll, mixed $value): array
    {
        $end = self::parseEndDate($value);
        $current = $poll->end_date;
        if ($end === null ? $current === null : ($current !== null && $end->equalTo($current))) {
            return [];
        }
        if (self::hasBallots((int) $poll->id) && ($end === null || $current === null || ! $end->gt($current))) {
            throw new PollRefusedException('POLL_HAS_VOTES', __('api.poll_end_date_only_later'), 409, 'expires_at');
        }
        if ($end !== null) {
            self::assertEndDateInRange($end);
        }

        return ['end_date' => $end];
    }

    public static function communityTimezone(): string
    {
        return app(EventCalendarService::class)->tenantTimezone();
    }

    private static function validGroupId(mixed $value, int $userId): ?int
    {
        if (empty($value)) {
            return null;
        }
        $groupId = filter_var($value, FILTER_VALIDATE_INT);
        if ($groupId === false || ! FeedItemTables::canPostInGroup($groupId, $userId)) {
            throw new PollRefusedException('FORBIDDEN', __('api.social_group_membership_required'), 403, 'group_id');
        }

        return $groupId;
    }

    /** A poll on an event speaks for its organisers, so only they may attach one. */
    private static function validEventId(mixed $value, int $userId): ?int
    {
        if (empty($value)) {
            return null;
        }
        $eventId = filter_var($value, FILTER_VALIDATE_INT);
        $event = $eventId === false ? null : Event::query()->find($eventId);
        $member = User::query()->find($userId);
        if ($event === null || $member === null || ! app(EventPolicy::class)->manage($member, $event)) {
            throw PollRefusedException::invalid('event_id', __('api.poll_event_not_allowed'));
        }

        return (int) $event->id;
    }

    // -----------------------------------------------------------------
    //  Voting
    // -----------------------------------------------------------------

    /**
     * Cast a single-choice vote.
     *
     * @return bool true if the vote was stored, false if this member already voted
     *
     * @throws PollRefusedException
     * @throws SafeguardingPolicyException
     */
    public static function vote(int $pollId, int $optionId, int $userId): bool
    {
        $stored = DB::transaction(static function () use ($pollId, $optionId, $userId): bool {
            $poll = self::lockForBallot($pollId, $userId);
            if ($poll->poll_type === 'ranked') {
                throw new PollRefusedException('POLL_IS_RANKED', __('api.poll_is_ranked'), 422);
            }

            $tenantId = (int) TenantContext::getId();
            if (! DB::table('poll_options')->where('tenant_id', $tenantId)->where('poll_id', $pollId)
                ->where('id', $optionId)->exists()) {
                throw new PollRefusedException('INVALID_OPTION', __('api.poll_invalid_option'), 422, 'option_id');
            }
            if (DB::table('poll_votes')->where('tenant_id', $tenantId)->where('poll_id', $pollId)
                ->where('user_id', $userId)->exists()) {
                return false;
            }

            self::assertMayVoteOn($poll, $userId, 'poll_vote');

            // The unique key (tenant_id, poll_id, user_id) has the last word.
            $stored = DB::table('poll_votes')->insertOrIgnore([
                'tenant_id' => $tenantId,
                'poll_id' => $pollId,
                'option_id' => $optionId,
                'user_id' => $userId,
                'created_at' => now(),
            ]) > 0;
            if ($stored) {
                self::awardVoteXp($poll, $userId);
            }

            return $stored;
        });
        if ($stored) {
            PollNotificationService::ballotReceived($pollId, $userId);
        }

        return $stored;
    }

    /**
     * Load and lock a poll this member is about to vote on. The lock keeps an
     * edit, a close and a vote from crossing. Call inside a transaction.
     *
     * @throws PollRefusedException not visible to them, hidden by a moderator, or closed
     */
    public static function lockForBallot(int $pollId, int $userId): Poll
    {
        $poll = Poll::query()->lockForUpdate()->find($pollId);
        $visible = $poll === null ? null : self::visibleTo($userId)->find($pollId);
        if ($poll === null || $visible === null) {
            throw PollRefusedException::notFound();
        }
        if ((bool) $visible->getAttribute('feed_hidden')) {
            throw new PollRefusedException('POLL_HIDDEN', __('api.poll_hidden'), 409);
        }
        if (! self::isOpen($poll)) {
            throw new PollClosedException();
        }

        return $poll;
    }

    /**
     * A ballot tells the creator somebody voted, so it obeys the block rule
     * and the safeguarding contact rule.
     *
     * @throws SafeguardingPolicyException
     */
    public static function assertMayVoteOn(Poll $poll, int $userId, string $action): void
    {
        $ownerId = (int) $poll->user_id;
        if ($ownerId === $userId) {
            return;
        }
        BlockUserService::assertNoBlockBetween($userId, $ownerId);
        app(SafeguardingInteractionPolicy::class)
            ->assertLocalContactAllowed($userId, $ownerId, (int) TenantContext::getId(), $action);
    }

    /** Points for taking part. Voting on your own poll earns none. */
    public static function awardVoteXp(Poll $poll, int $userId): void
    {
        if ((int) $poll->user_id === $userId) {
            return;
        }
        $reference = 'poll:' . $poll->id;
        GamificationService::awardXP(
            $userId,
            GamificationService::XP_VALUES['vote_poll'],
            'vote_poll',
            'Voted on a poll',
            $reference,
        );
        if (! DB::table('user_xp_log')->where('tenant_id', TenantContext::getId())->where('user_id', $userId)
            ->where('action', 'vote_poll')->where('source_reference', $reference)->exists()) {
            throw new \RuntimeException('Poll vote XP did not persist.');
        }
    }

    private static function hasBallots(int $pollId): bool
    {
        foreach (['poll_votes', 'poll_rankings'] as $table) {
            if (DB::table($table)->where('tenant_id', TenantContext::getId())->where('poll_id', $pollId)->exists()) {
                return true;
            }
        }

        return false;
    }
}
