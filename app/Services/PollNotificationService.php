<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Services;

use App\Core\TenantContext;
use App\I18n\LocaleContext;
use App\Jobs\SendPollClosedNotices;
use App\Models\Notification;
use App\Models\Poll;
use App\Models\User;
use App\Support\AfterCommit;
use App\Support\WithheldAuthor;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * What members are told about polls: new votes, a poll closing soon, a result.
 *
 * Nothing here may break the action that caused it, so failures are logged.
 * The closed and closing-soon notices are claimed on the poll row before they
 * go out, so each is sent once however often it is asked for.
 */
final class PollNotificationService
{
    /** A poll closed longer ago than this is history, not news. */
    public const CLOSED_NOTICE_DAYS = 7;
    public const REMINDER_HOURS = 24;
    /** Shorter polls get no reminder: it would follow the poll too closely. */
    public const REMINDER_MIN_POLL_HOURS = 48;

    /**
     * A vote or a ranking was stored. The creator hears that there are new
     * votes, never whose, and not again until they have read the last notice.
     */
    public static function ballotReceived(int $pollId, int $voterId): void
    {
        AfterCommit::run('poll_vote', static function () use ($pollId, $voterId): void {
            $tenantId = (int) TenantContext::getId();

            $sent = DB::transaction(static function () use ($pollId, $voterId, $tenantId): ?array {
                // The lock keeps two votes at once from sending two notices.
                $poll = Poll::query()->lockForUpdate()->find($pollId);
                if ($poll === null || (int) $poll->user_id === $voterId) {
                    return null;
                }
                $creator = self::activeUsers($tenantId)->where('users.id', (int) $poll->user_id)->first();
                $unread = DB::table('notifications')->where('tenant_id', $tenantId)
                    ->where('user_id', (int) $poll->user_id)->where('type', 'poll_vote')
                    ->where('link', "/polls/{$pollId}")->where('is_read', 0)->whereNull('deleted_at')->exists();
                if ($creator === null || $unread) {
                    return null;
                }

                $message = LocaleContext::withLocale($creator, static function () use ($creator, $poll, $pollId, $tenantId): string {
                    $message = __('api_controllers_3.polls.new_votes', ['title' => (string) $poll->question]);
                    Notification::createNotification((int) $creator->id, $message, "/polls/{$pollId}", 'poll_vote', false, $tenantId);

                    return $message;
                });

                return [$creator, $message];
            });

            if ($sent !== null) {
                [$creator, $message] = $sent;
                LocaleContext::withLocale($creator, static function () use ($creator, $message, $pollId): void {
                    NotificationDispatcher::fanOutPush((int) $creator->id, 'poll_vote', $message, "/polls/{$pollId}");
                });
            }
        });
    }

    /**
     * Send the closed notices from the queue, because a popular poll can have
     * hundreds of voters. If the queue is down, polls:process-lifecycle sends
     * them on its next run.
     */
    public static function queueClosed(int $pollId): void
    {
        $tenantId = (int) TenantContext::getId();
        AfterCommit::run('poll_closed', static fn () => SendPollClosedNotices::dispatch($tenantId, $pollId));
    }

    /**
     * Tell the creator and everyone who voted how a closed poll ended.
     *
     * @return int members told; 0 when it is open, too old or already announced
     */
    public static function sendClosed(int $pollId): int
    {
        $tenantId = (int) TenantContext::getId();
        $poll = Poll::query()->find($pollId);
        // Nothing is claimed while the poll is hidden, so the notice can still go later.
        if ($poll === null || PollService::isOpen($poll) || $poll->results_notified_at !== null
            || WithheldAuthor::isWithheld((int) $poll->user_id)) {
            return 0;
        }
        $endedAt = $poll->is_active ? $poll->end_date : $poll->closed_at;
        if ($endedAt === null || $endedAt->lt(now()->subDays(self::CLOSED_NOTICE_DAYS))) {
            return 0;
        }

        $creatorId = (int) $poll->user_id;
        // Claim first: that waits for a vote cast in the last second, which
        // holds the poll row, so the result counted next includes it. If the
        // count fails the claim is undone and the next run tries again.
        $result = DB::transaction(static function () use ($pollId, $creatorId, $tenantId): ?array {
            if (! self::claim($pollId, 'results_notified_at', $tenantId)) {
                return null;
            }
            $details = PollService::getById($pollId, $creatorId, true);

            return $details === null ? null : [self::outcome($details), self::closedRecipients($details, $creatorId, $tenantId)];
        });
        if ($result === null) {
            return 0;
        }
        [$outcome, $recipients] = $result;

        return self::each($recipients, $pollId, static function (object $member) use ($poll, $outcome, $pollId, $tenantId): bool {
            $message = __('api_controllers_3.polls.' . $outcome['key'], [
                'title' => (string) $poll->question,
                'winner' => $outcome['winner'],
            ]);
            $created = Notification::createNotificationOnce(
                (int) $member->id, $message, "/polls/{$pollId}", 'poll_closed', $tenantId, "poll_closed:{$pollId}",
            );
            if ($created) {
                NotificationDispatcher::fanOutPush((int) $member->id, 'poll_closed', $message, "/polls/{$pollId}");
            }

            return $created;
        });
    }

    /**
     * Remind members who can vote and have not, once, the day before a poll
     * ends. Bell only, and at most one such reminder per member in 24 hours.
     *
     * @return int members reminded
     */
    public static function sendClosingSoon(int $pollId): int
    {
        $tenantId = (int) TenantContext::getId();
        $poll = Poll::query()->find($pollId);
        if ($poll === null || ! PollService::isOpen($poll) || $poll->end_date === null
            || $poll->closing_reminder_sent_at !== null
            || WithheldAuthor::isWithheld((int) $poll->user_id)
            || $poll->end_date->gt(now()->addHours(self::REMINDER_HOURS))
            || $poll->created_at->gt($poll->end_date->copy()->subHours(self::REMINDER_MIN_POLL_HOURS))) {
            return 0;
        }
        $creatorId = (int) $poll->user_id;
        $details = PollService::getById($pollId, $creatorId, true);
        if ($details === null || $details['is_hidden']) {
            return 0;
        }

        $members = self::activeUsers($tenantId)->where('users.is_approved', 1)->where('users.id', '!=', $creatorId);
        if ($details['group_id'] !== null) {
            $groupId = (int) $details['group_id'];
            $members->whereExists(static function (Builder $q) use ($groupId, $tenantId): void {
                $q->selectRaw('1')->from('group_members')
                    ->join('groups', 'groups.id', '=', 'group_members.group_id')
                    ->whereColumn('group_members.user_id', 'users.id')
                    ->where('group_members.tenant_id', $tenantId)
                    ->where('group_members.group_id', $groupId)
                    ->where('group_members.status', 'active')
                    ->where('groups.tenant_id', $tenantId)
                    ->where('groups.status', 'active');
            });
        }
        foreach (['poll_votes', 'poll_rankings'] as $table) {
            $members->whereNotExists(static function (Builder $q) use ($table, $pollId, $tenantId): void {
                $q->selectRaw('1')->from($table)->whereColumn("{$table}.user_id", 'users.id')
                    ->where("{$table}.tenant_id", $tenantId)->where("{$table}.poll_id", $pollId);
            });
        }
        $members->whereNotExists(static function (Builder $q) use ($tenantId): void {
            $q->selectRaw('1')->from('notifications')->whereColumn('notifications.user_id', 'users.id')
                ->where('notifications.tenant_id', $tenantId)
                ->where('notifications.type', 'poll_closing')
                ->where('notifications.created_at', '>', now()->subDay());
        });
        BlockUserService::applyBilateralExclusion($members, $tenantId, $creatorId);

        if (! self::claim($pollId, 'closing_reminder_sent_at', $tenantId)) {
            return 0;
        }

        return self::each($members, $pollId, static fn (object $member): bool => Notification::createNotificationOnce(
            (int) $member->id,
            __('api_controllers_3.polls.closing_soon', ['title' => (string) $poll->question]),
            "/polls/{$pollId}",
            'poll_closing',
            $tenantId,
            "poll_closing:{$pollId}",
        ));
    }

    /** Active members of the community; managers acting from another one are not members. */
    private static function activeUsers(int $tenantId): Builder
    {
        return DB::table('users')->where('users.tenant_id', $tenantId)->where('users.status', 'active')
            ->select(['users.id', 'users.first_name', 'users.preferred_language']);
    }

    /**
     * The creator, and the voters who may still open the poll. A poll hidden
     * by a moderator is announced to its creator only.
     *
     * @param array<string, mixed> $poll
     */
    private static function closedRecipients(array $poll, int $creatorId, int $tenantId): Builder
    {
        $voterIds = [];
        if (! $poll['is_hidden']) {
            foreach (['poll_votes', 'poll_rankings'] as $table) {
                $voterIds = array_merge($voterIds, DB::table($table)->where('tenant_id', $tenantId)
                    ->where('poll_id', $poll['id'])->distinct()->pluck('user_id')->map(static fn ($id): int => (int) $id)->all());
            }
            $voterIds = BlockUserService::withoutBlockedPairs($creatorId, array_unique($voterIds));
        }

        $recipientIds = array_unique([$creatorId, ...array_values($voterIds)]);
        if ($poll['group_id'] !== null) {
            $recipientIds = array_filter(
                $recipientIds,
                static fn (int $id): bool => GroupAccessService::canViewMemberContent((int) $poll['group_id'], $id),
            );
        }

        return self::activeUsers($tenantId)->whereIn('users.id', array_values($recipientIds));
    }

    /**
     * @param array<string, mixed> $poll
     * @return array{key: string, winner: string}
     */
    private static function outcome(array $poll): array
    {
        if ((int) $poll['total_votes'] === 0) {
            return ['key' => 'closed_no_votes', 'winner' => ''];
        }
        if ($poll['poll_type'] === 'ranked') {
            $first = $poll['ranked_result']['winner'] !== null ? [$poll['ranked_result']['winner']['text']] : [];
        } else {
            $most = max(array_column($poll['options'], 'vote_count'));
            $first = array_column(array_filter(
                $poll['options'],
                static fn (array $option): bool => $option['vote_count'] === $most,
            ), 'text');
        }

        return count($first) === 1
            ? ['key' => 'closed_winner', 'winner' => (string) $first[0]]
            : ['key' => 'closed_tie', 'winner' => ''];
    }

    /** True for the one caller that may send this notice. */
    private static function claim(int $pollId, string $column, int $tenantId): bool
    {
        return DB::table('polls')->where('tenant_id', $tenantId)->where('id', $pollId)
            ->whereNull($column)->update([$column => now()]) === 1;
    }

    /**
     * Send to each member in their own language. One failure never stops the rest.
     *
     * @param callable(object): bool $send
     */
    private static function each(Builder $members, int $pollId, callable $send): int
    {
        $sent = 0;
        // Read the list first: sending changes what the query would match.
        foreach ($members->orderBy('users.id')->get() as $member) {
            try {
                $sent += LocaleContext::withLocale($member, static fn (): bool => $send($member)) ? 1 : 0;
            } catch (\Throwable $e) {
                Log::error('Poll notice failed', ['poll_id' => $pollId, 'user_id' => (int) $member->id, 'error' => $e->getMessage()]);
            }
        }

        return $sent;
    }
}
