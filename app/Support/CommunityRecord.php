<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Support;

use App\Core\TenantContext;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * F-683: a record number sent by a client must name a record of the current
 * community before it is stored, or a later screen could show another
 * community's record through it.
 */
final class CommunityRecord
{
    /**
     * @param string $table   A table with `id` and `tenant_id`.
     * @param mixed  $id      As sent. Empty means "none" and is accepted.
     * @param mixed  $current The number already stored. Sending it back unchanged
     *                        is accepted, so a record whose link has since been
     *                        deleted can still be edited.
     *
     * @throws ValidationException When the record is not one of this community's.
     */
    public static function assertOurs(string $table, mixed $id, string $field, string $message, mixed $current = null): void
    {
        if (empty($id)) {
            return;
        }

        $recordId = is_scalar($id) ? (int) $id : 0;
        if (! empty($current) && $recordId === (int) $current) {
            return;
        }

        if (! DB::table($table)->where('id', $recordId)->where('tenant_id', TenantContext::getId())->exists()) {
            throw ValidationException::withMessages([$field => $message]);
        }
    }
}
