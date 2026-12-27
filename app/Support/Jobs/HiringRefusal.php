<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Support\Jobs;

use App\Models\JobApplication;
use App\Models\JobInterview;
use App\Models\JobOffer;
use App\Support\CommunityDeadline;

/**
 * Why an offer or an interview was refused, read after the refusal.
 *
 * Null means there is nothing more to say, or that the person asking is not
 * part of this application and must not learn anything about it.
 */
final class HiringRefusal
{
    private const MESSAGES = [
        'APPLICATION_CLOSED' => 'api.job_application_closed',
        'JOB_FILLED' => 'api.job_already_filled',
        'OFFER_ALREADY_OPEN' => 'api.job_offer_already_open',
        'OFFER_EXPIRED' => 'api.job_offer_expired',
        'OFFER_WITHDRAWN' => 'api.job_offer_was_withdrawn',
        'OFFER_ALREADY_ANSWERED' => 'api.job_offer_already_answered',
        'INTERVIEW_TIME_INVALID' => 'api.job_interview_time_invalid',
        'INTERVIEW_CANCELLED' => 'api.job_interview_was_cancelled',
        'INTERVIEW_ALREADY_ANSWERED' => 'api.job_interview_already_answered',
    ];

    public static function message(string $code): string
    {
        return __(self::MESSAGES[$code]);
    }

    public static function newOffer(int $applicationId, int $posterId): ?string
    {
        $application = self::applicationTo($applicationId, $posterId);
        if ($application === null) {
            return null;
        }

        return self::blocked($application)
            ?? (JobOffer::where('application_id', $applicationId)->first()?->hasEnded() === false ? 'OFFER_ALREADY_OPEN' : null);
    }

    public static function newInterview(int $applicationId, int $posterId, mixed $scheduledAt): ?string
    {
        $application = self::applicationTo($applicationId, $posterId);
        if ($application === null) {
            return null;
        }
        try {
            $timeIsGood = CommunityDeadline::parse($scheduledAt)?->isFuture() ?? false;
        } catch (\InvalidArgumentException) {
            $timeIsGood = false;
        }

        return self::blocked($application) ?? ($timeIsGood ? null : 'INTERVIEW_TIME_INVALID');
    }

    public static function offer(int $offerId, int $userId): ?string
    {
        $offer = JobOffer::find($offerId);
        $application = self::applicationOf($offer?->application_id, $userId);
        if ($offer === null || $application === null) {
            return null;
        }
        $filled = $application->vacancy?->status === 'filled';

        return match (true) {
            in_array($offer->status, ['pending', 'withdrawn'], true) && $filled => 'JOB_FILLED',
            $offer->status === 'withdrawn' => 'OFFER_WITHDRAWN',
            $offer->status !== 'pending' => 'OFFER_ALREADY_ANSWERED',
            $offer->hasEnded() => 'OFFER_EXPIRED',
            $application->isClosed() => 'APPLICATION_CLOSED',
            default => null,
        };
    }

    public static function interview(int $interviewId, int $userId): ?string
    {
        $interview = JobInterview::find($interviewId);
        $application = self::applicationOf($interview?->application_id, $userId);
        if ($interview === null || $application === null) {
            return null;
        }

        return match (true) {
            $interview->status === 'cancelled' => 'INTERVIEW_CANCELLED',
            in_array($interview->status, ['accepted', 'declined'], true) => 'INTERVIEW_ALREADY_ANSWERED',
            $application->isClosed() => 'APPLICATION_CLOSED',
            default => null,
        };
    }

    /** The application, when it is to a job this person posted. */
    private static function applicationTo(int $applicationId, int $posterId): ?JobApplication
    {
        $application = JobApplication::with('vacancy')->find($applicationId);

        return $application?->vacancy?->user_id === $posterId ? $application : null;
    }

    private static function blocked(JobApplication $application): ?string
    {
        return match (true) {
            $application->isClosed() => 'APPLICATION_CLOSED',
            $application->vacancy->status === 'filled' => 'JOB_FILLED',
            default => null,
        };
    }

    /** The application, when this person made it or posted its job. */
    private static function applicationOf(?int $applicationId, int $userId): ?JobApplication
    {
        $application = $applicationId === null ? null : JobApplication::with('vacancy')->find($applicationId);

        return $application !== null && in_array($userId, [(int) $application->user_id, (int) $application->vacancy?->user_id], true)
            ? $application
            : null;
    }
}
