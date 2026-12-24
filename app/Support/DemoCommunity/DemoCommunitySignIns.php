<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Support\DemoCommunity;

use Illuminate\Support\Facades\DB;

/**
 * Carries the presenters' own passwords, phone codes and passkeys across a
 * reset of the live demonstration community, so nobody has to set them again.
 *
 * 🔴 Presenters only, and only what is needed to sign in. Open sign-ins,
 * remembered devices and everybody else's passwords are gone after a reset.
 */
final class DemoCommunitySignIns
{
    /** Kept on the account itself. */
    private const ON_THE_ACCOUNT = ['password_hash', 'totp_enabled', 'totp_setup_required'];

    /** Kept as whole rows, by the account's number. */
    private const TABLES = ['user_totp_settings', 'user_backup_codes', 'webauthn_credentials', 'user_password_history'];

    /**
     * @param array<int, array<string, mixed>> $accounts the account's number => what is kept on it
     * @param array<string, list<array<string, mixed>>> $rows table => rows
     */
    private function __construct(private readonly int $tenantId, private readonly array $accounts, private readonly array $rows)
    {
    }

    /** Read what the presenters have now. Call it before the community is cleared, in the same transaction. */
    public static function of(int $tenantId, string $slug, DemoCommunityNumbers $numbers): self
    {
        // By number: the address may have been changed on screen.
        $presenters = array_filter(array_map(
            static fn (string $name): ?int => $numbers->numberOf('users', ['email' => "{$name}@" . DemoCommunityGuard::emailDomain($slug)]),
            array_keys(DemoCommunityPeople::PRESENTERS),
        ));

        // Locked, so that a phone code used at this very moment cannot be used a second time.
        // An account somebody deleted on screen has nothing left to keep.
        $accounts = [];
        foreach (DB::table('users')->where('tenant_id', $tenantId)->whereIn('id', $presenters)->whereNull('anonymized_at')
            ->lockForUpdate()->get(['id', ...self::ON_THE_ACCOUNT]) as $account) {
            $accounts[(int) $account->id] = array_diff_key((array) $account, ['id' => null]);
        }
        $rows = [];
        foreach (self::TABLES as $table) {
            $rows[$table] = DB::table($table)->where('tenant_id', $tenantId)->whereIn('user_id', array_keys($accounts))
                ->orderBy('id')->lockForUpdate()->get()->map(static fn (object $row): array => (array) $row)->all();
        }

        return new self($tenantId, $accounts, $rows);
    }

    /** Give it back to the same accounts, which have the same numbers again. */
    public function putBack(): void
    {
        foreach ($this->accounts as $number => $kept) {
            DB::table('users')->where('tenant_id', $this->tenantId)->where('id', $number)->update($kept);
        }
        foreach ($this->rows as $table => $rows) {
            DB::table($table)->insert($rows);
        }
    }
}
