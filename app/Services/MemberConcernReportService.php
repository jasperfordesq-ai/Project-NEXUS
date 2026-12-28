<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Services;

use App\Exceptions\MemberConcernReportException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * A member tells their community's coordinators about another member, a message
 * they received, or an idea in a challenge or a comment on one.
 *
 * Reports land in the shared `reports` queue that brokers, coordinators and
 * admins already work (AdminReportsController), so the existing rules apply:
 * nobody below admin tier sees or closes a report they are a party to
 * (ReportQueueVisibility), and the reporter is told when it is closed.
 *
 * The reported member is never told, and is never sent the staff alert even
 * when they are staff themselves.
 */
final class MemberConcernReportService
{
    public const CATEGORIES = [
        'safeguarding_concern',
        'harassment',
        'inappropriate',
        'scam_or_fraud',
        'spam',
        'other',
    ];

    public const DETAILS_MAX = 2000;

    private const SNAPSHOT_MAX = 5000;

    public function __construct(private readonly IdeationChallengeService $ideas) {}

    /** @throws MemberConcernReportException */
    public function reportMember(int $tenantId, int $reporterId, int $targetUserId, ?string $category, ?string $details): int
    {
        [$category, $details] = $this->validated($category, $details);

        if ($targetUserId === $reporterId) {
            throw new MemberConcernReportException('CANNOT_REPORT_SELF', 422, 'member_reports.cannot_report_self');
        }

        $exists = DB::table('users')
            ->where('id', $targetUserId)
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->exists();
        if (! $exists) {
            throw new MemberConcernReportException('NOT_FOUND', 404, 'member_reports.member_not_found');
        }

        return $this->file($tenantId, $reporterId, 'user', $targetUserId, $category, $details, null, $targetUserId);
    }

    /** @throws MemberConcernReportException */
    public function reportMessage(int $tenantId, int $reporterId, int $messageId, ?string $category, ?string $details): int
    {
        [$category, $details] = $this->validated($category, $details);

        // Only the person a direct message was sent to may report it, and only
        // a message from this community: a partner community's member is
        // handled by that community.
        $message = DB::table('messages')
            ->where('id', $messageId)
            ->where('tenant_id', $tenantId)
            ->where('receiver_id', $reporterId)
            ->where('sender_id', '!=', $reporterId)
            ->where(fn ($q) => $q->whereNull('is_federated')->orWhere('is_federated', 0))
            ->where('is_deleted_receiver', 0)
            ->select(['id', 'sender_id', 'body', 'transcript', 'is_voice'])
            ->first();
        if (! $message) {
            throw new MemberConcernReportException('NOT_FOUND', 404, 'member_reports.message_not_found');
        }

        $words = trim((string) ($message->body ?? ''));
        if ($words === '') {
            $words = trim((string) ($message->transcript ?? ''));
        }

        return $this->file($tenantId, $reporterId, 'message', $messageId, $category, $details, $words, (int) $message->sender_id);
    }

    /** @throws MemberConcernReportException */
    public function reportIdea(int $tenantId, int $reporterId, int $ideaId, ?string $category, ?string $details): int
    {
        [$category, $details] = $this->validated($category, $details);

        // The same check as the idea's own page: a draft, a withdrawn idea or
        // one in a hidden challenge is "not found" to a member who cannot open it.
        $idea = $this->ideas->getIdeaById($ideaId, $reporterId);
        if ($idea === null) {
            throw new MemberConcernReportException('NOT_FOUND', 404, 'member_reports.idea_not_found');
        }
        $this->refuseOwn((int) $idea['user_id'], $reporterId);

        $words = trim((string) ($idea['title'] ?? '')) . "\n\n" . trim((string) ($idea['description'] ?? ''));

        return $this->file($tenantId, $reporterId, 'challenge_idea', $ideaId, $category, $details, $words, (int) $idea['user_id']);
    }

    /** @throws MemberConcernReportException */
    public function reportIdeaComment(int $tenantId, int $reporterId, int $commentId, ?string $category, ?string $details): int
    {
        [$category, $details] = $this->validated($category, $details);

        $comment = $this->ideas->getCommentById($commentId);
        if ($comment === null || $this->ideas->getIdeaById((int) $comment['idea_id'], $reporterId) === null) {
            throw new MemberConcernReportException('NOT_FOUND', 404, 'member_reports.comment_not_found');
        }
        $this->refuseOwn((int) $comment['user_id'], $reporterId);

        return $this->file($tenantId, $reporterId, 'challenge_idea_comment', $commentId, $category, $details, (string) $comment['body'], (int) $comment['user_id']);
    }

    /** @throws MemberConcernReportException */
    private function refuseOwn(int $authorId, int $reporterId): void
    {
        if ($authorId === $reporterId) {
            throw new MemberConcernReportException('CANNOT_REPORT_SELF', 422, 'member_reports.cannot_report_own');
        }
    }

    /**
     * @return array{0: string, 1: string}
     * @throws MemberConcernReportException
     */
    private function validated(?string $category, ?string $details): array
    {
        $category = trim((string) $category);
        if (! in_array($category, self::CATEGORIES, true)) {
            throw new MemberConcernReportException('VALIDATION_ERROR', 422, 'member_reports.invalid_category', 'category');
        }

        $details = trim((string) $details);
        if (mb_strlen($details) > self::DETAILS_MAX) {
            throw new MemberConcernReportException('VALIDATION_ERROR', 422, 'member_reports.details_too_long', 'details');
        }
        if ($category === 'other' && $details === '') {
            throw new MemberConcernReportException('VALIDATION_ERROR', 422, 'member_reports.details_required', 'details');
        }

        return [$category, $details];
    }

    /** @throws MemberConcernReportException */
    private function file(
        int $tenantId,
        int $reporterId,
        string $targetType,
        int $targetId,
        string $category,
        string $details,
        ?string $words,
        int $reportedUserId,
    ): int {
        $alreadyOpen = DB::table('reports')
            ->where('tenant_id', $tenantId)
            ->where('reporter_id', $reporterId)
            ->where('target_type', $targetType)
            ->where('target_id', $targetId)
            ->where('status', 'open')
            ->exists();
        if ($alreadyOpen) {
            throw new MemberConcernReportException('ALREADY_REPORTED', 409, 'member_reports.already_reported');
        }

        $words = trim((string) $words);
        $reportId = (int) DB::table('reports')->insertGetId([
            'tenant_id' => $tenantId,
            'reporter_id' => $reporterId,
            'target_type' => $targetType,
            'target_id' => $targetId,
            // `reason` is what older screens show; the category code maps to a
            // translated label there when no details were given.
            'reason' => $details !== '' ? $details : $category,
            'category' => $category,
            'target_snapshot' => $words === '' ? null : mb_substr($words, 0, self::SNAPSHOT_MAX),
            'target_author_id' => $reportedUserId,
            'status' => 'open',
            'created_at' => now(),
        ]);

        $safeguarding = $category === 'safeguarding_concern';
        $alert = match ($targetType) {
            'challenge_idea' => 'idea_alert',
            'challenge_idea_comment' => 'idea_comment_alert',
            default => $targetType === 'message' ? 'message_alert' : 'member_alert',
        };
        [$subjectKey, $bodyKey] = match (true) {
            $safeguarding => ['emails_misc.moderation.safeguarding_subject', 'emails_misc.moderation.safeguarding_body'],
            str_starts_with($targetType, 'challenge_idea') => ['svc_notifications_2.member_concern.idea_subject', 'svc_notifications_2.member_concern.idea_body'],
            default => ['emails_misc.moderation.member_concern_subject', 'emails_misc.moderation.member_concern_body'],
        };
        try {
            NotificationDispatcher::notifyModerationAdmins(
                'member_concern_reported',
                '/broker/moderation/reports', // admin moderation moved to the broker panel; admins can open it
                'svc_notifications_2.member_concern.' . ($safeguarding ? 'safeguarding_alert' : $alert),
                $subjectKey,
                $bodyKey,
                ['report_id' => $reportId],
                $safeguarding ? 'danger' : 'warning',
                excludeUserIds: [$reporterId, $reportedUserId],
                brokerLink: '/broker/moderation/reports',
            );
        } catch (\Throwable $e) {
            // The report is saved and visible in the queue; a failed alert must
            // not tell the member their report failed.
            Log::warning('Member concern report alert failed', ['report_id' => $reportId, 'error' => $e->getMessage()]);
        }

        return $reportId;
    }
}
