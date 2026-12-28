<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use App\Core\TenantContext;
use App\Models\JobSavedProfile;

/**
 * The cover message a member keeps for their next job application.
 *
 * Failures are thrown, not answered as "nothing saved": a member whose letter
 * cannot be read must not be told that they have none.
 */
class JobSavedProfileService
{
    /** As long as the accessible site's form, which would cut off the rest. */
    public const MAX_COVER_TEXT = 5000;

    /** @return array{headline: ?string, cover_text: ?string, updated_at: ?string}|null */
    public static function get(int $userId): ?array
    {
        return self::forClient(self::find($userId));
    }

    /**
     * Keep the message, or forget it when what is left is empty.
     *
     * Only the text is taken from the request. `cv_path` used to be as well, and
     * erasing an account deletes the file it names (F-781).
     *
     * @param array<string, mixed> $data
     * @return array{headline: ?string, cover_text: ?string, updated_at: ?string}|null
     */
    public static function save(int $userId, array $data): ?array
    {
        $profile = self::find($userId)
            ?? new JobSavedProfile(['tenant_id' => TenantContext::getId(), 'user_id' => $userId]);

        // An empty field arrives as null; one that was not sent stays as it is.
        if (array_key_exists('cover_text', $data) && is_string($data['cover_text'] ?? '')) {
            $profile->cover_text = trim($data['cover_text'] ?? '');
        }
        if (array_key_exists('headline', $data) && is_string($data['headline'] ?? '')) {
            $profile->headline = mb_substr(trim($data['headline'] ?? ''), 0, 160);
        }

        if (blank($profile->cover_text) && blank($profile->headline)) {
            if ($profile->exists) {
                $profile->delete();
            }
            return null;
        }

        // An upsert, so that two requests at once do not end in a duplicate-key error.
        JobSavedProfile::upsert(
            [$profile->only(['tenant_id', 'user_id', 'cv_path', 'cv_filename', 'cv_size', 'headline', 'cover_text'])],
            ['tenant_id', 'user_id'],
            ['headline', 'cover_text'],
        );

        return self::get($userId);
    }

    private static function find(int $userId): ?JobSavedProfile
    {
        return JobSavedProfile::where('tenant_id', TenantContext::getId())
            ->where('user_id', $userId)
            ->first();
    }

    private static function forClient(?JobSavedProfile $profile): ?array
    {
        if ($profile === null || (blank($profile->cover_text) && blank($profile->headline))) {
            return null;
        }

        return [
            'headline'   => $profile->headline,
            'cover_text' => $profile->cover_text,
            'updated_at' => $profile->updated_at?->toIso8601String(),
        ];
    }
}
