<?php

// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Http\Controllers\Api\Concerns;

use App\Services\BlockUserService;
use App\Support\Members\MemberProfileVisibility;
use Illuminate\Http\JsonResponse;

/**
 * For an address that answers with part of another member's profile: refuse it
 * exactly as GET /v2/users/{id} would. A block either way is 403, and their
 * privacy_profile choice is 404 PROFILE_PRIVATE. (F-738 level and badges, F-739
 * reviews and their totals; F-246 covered the others.)
 */
trait FollowsMemberProfileVisibility
{
    /** The refusal to send, or null when the viewer may see this member's profile. */
    private function refuseIfProfileHidden(int $ownerId): ?JsonResponse
    {
        $viewerId = $this->getOptionalUserId();
        if ($viewerId !== null && $viewerId === $ownerId) {
            return null;
        }
        if ($viewerId !== null && BlockUserService::isBlockedEither($viewerId, $ownerId)) {
            return $this->respondWithError('FORBIDDEN', __('api.forbidden'), null, 403);
        }
        if (! MemberProfileVisibility::canView($ownerId, $viewerId)) {
            return $this->respondWithError('PROFILE_PRIVATE', __('api.user_profile_private'), null, 404);
        }

        return null;
    }
}
