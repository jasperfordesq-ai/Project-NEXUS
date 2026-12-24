<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Support\DemoCommunity;

use App\Support\Authorization\ManagerDelegate;
use Illuminate\Support\Facades\DB;

/**
 * Decides whether a community is the made-up one that `tenant:refill-demo`
 * and `tenant:reset-live-demo` may empty and fill again.
 *
 * 🔴 The mark is written only by those commands, on a community they made themselves.
 * It is not enough on its own: the other checks refuse a marked community that
 * real people have started to use. Each one must keep failing closed.
 */
final class DemoCommunityGuard
{
    public const MARK = 'demo.made_up_data';

    /** Every account in a demo community is on this address, which no mail server can deliver to. */
    public static function emailDomain(string $slug): string
    {
        return $slug . '.test';
    }

    /** Record that the command made this community. Called for a new community, and again after each clear. */
    public static function mark(int $tenantId): void
    {
        DB::table('tenant_settings')->updateOrInsert(
            ['tenant_id' => $tenantId, 'setting_key' => self::MARK],
            ['setting_value' => '1', 'setting_type' => 'boolean', 'updated_at' => now()],
        );
    }

    /**
     * Every demonstration community. Figures that add all communities together
     * leave these out, because nobody in them is real.
     *
     * @return list<int>
     */
    public static function ids(): array
    {
        return DB::table('tenant_settings')->where('setting_key', self::MARK)->where('setting_value', '1')
            ->pluck('tenant_id')->map(static fn (mixed $id): int => (int) $id)->values()->all();
    }

    /** Why this community must be left alone, or null when the command may clear it. */
    public static function reasonToRefuse(int $tenantId): ?string
    {
        $tenant = DB::table('tenants')->where('id', $tenantId)->first(['slug', 'parent_id', 'stripe_customer_id']);
        if ($tenant === null) {
            return 'it does not exist';
        }

        $marked = DB::table('tenant_settings')
            ->where('tenant_id', $tenantId)
            ->where('setting_key', self::MARK)
            ->where('setting_value', '1')
            ->exists();
        if (! $marked) {
            return 'this command did not make it';
        }
        if ($tenant->parent_id === null) {
            return 'it is a top-level community';
        }
        if (DB::table('tenants')->where('parent_id', $tenantId)->exists()) {
            return 'it has communities below it';
        }
        if ((string) $tenant->stripe_customer_id !== '') {
            return 'it is set up to pay or be paid';
        }

        $accounts = static fn () => DB::table('users')->where('tenant_id', $tenantId);
        if ($accounts()->where(static fn ($senior) => $senior
            ->where('is_super_admin', 1)->orWhere('is_tenant_super_admin', 1)->orWhere('is_god', 1))->exists()) {
            return 'it holds a senior account';
        }

        // A manager who opened the demo from the community above it acts
        // through a stand-in account, which is not a member and cannot sign in.
        // Deleting a member leaves an emptied account behind, with a new address.
        $real = $accounts()
            ->where('email', 'not like', '%@' . self::emailDomain((string) $tenant->slug))
            ->whereNull('anonymized_at')
            ->where(static fn ($account) => $account
                ->where('status', '<>', ManagerDelegate::STATUS)->orWhereNull('status'))
            ->count();

        return $real > 0 ? "it holds {$real} account(s) that are not made up" : null;
    }
}
