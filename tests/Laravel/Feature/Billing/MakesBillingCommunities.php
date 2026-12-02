<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Billing;

use Illuminate\Support\Facades\DB;

/**
 * One community row in `tenants`, placed under a parent, for the billing tests.
 *
 * The slug is random, so communities made in one test never collide. It is
 * letters only, never a digit: a billing email prints the community's address
 * in its "copy this link" line, and tests check that text for figures that
 * must not be there (a price, a member number). A slug of random hex held the
 * digits "987" about once in 500 runs and failed such a test by chance.
 */
trait MakesBillingCommunities
{
    private function makeCommunity(string $name, int $parentId, string $parentPath, bool $hub = false): int
    {
        $id = (int) DB::table('tenants')->insertGetId([
            'name' => $name,
            'slug' => 'auto-' . strtr(bin2hex(random_bytes(5)), '0123456789', 'ghijklmnop'),
            'is_active' => 1,
            'parent_id' => $parentId,
            'allows_subtenants' => $hub ? 1 : 0,
            'depth' => substr_count($parentPath, '/') - 1,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('tenants')->where('id', $id)->update(['path' => "{$parentPath}{$id}/"]);

        return $id;
    }
}
