<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Support;

use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;

/**
 * Keeps scheduled work to communities that are switched on.
 *
 * Switching a community off (`tenants.is_active = 0`) locks everyone out, its
 * administrators included, so a message sent meanwhile links to a site nobody
 * can open and nobody there can stop it (E-145 r3-jobs-09). The caller leaves
 * the skipped rows as they are, so they are looked at again once the community
 * is switched back on. Not for erasure, security or clean-up work, which must
 * go on.
 */
final class SwitchedOnCommunities
{
    /**
     * @template T of Builder
     * @param T $query
     * @param string $tenantColumn Qualified column holding the community id, e.g. 'p.tenant_id'
     * @return T
     */
    public static function only(Builder $query, string $tenantColumn): Builder
    {
        return $query->whereExists(static function (Builder $community) use ($tenantColumn): void {
            $community->select(DB::raw(1))
                ->from('tenants as switched_on_community')
                ->whereColumn('switched_on_community.id', $tenantColumn)
                ->where('switched_on_community.is_active', 1);
        });
    }
}
