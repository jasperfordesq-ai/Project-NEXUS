<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Support;

use App\Core\TenantContext;
use App\I18n\LocaleContext;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * Runs a live update, email or push once the OUTERMOST database transaction has
 * committed, or at once when none is open.
 *
 * Calling an outside service with a transaction open keeps its row locks for as
 * long as that service takes to answer, so other members' actions wait as well
 * (E-145 r3b-limits-01). It also announces something that may still be undone:
 * a rolled-back action now sends nothing.
 *
 * The community and language in force when the action happened are put back for
 * the call, because the caller may have moved on by the time of the commit. A
 * failure is logged and never reaches the caller — the action is already saved.
 */
final class AfterCommit
{
    /** @param callable(): mixed $send */
    public static function run(string $what, callable $send): void
    {
        $tenantId = TenantContext::currentId();
        $locale = app()->getLocale();

        DB::afterCommit(static function () use ($what, $send, $tenantId, $locale): void {
            try {
                LocaleContext::withLocale($locale, static function () use ($send, $tenantId): void {
                    if ($tenantId === null || TenantContext::currentId() === $tenantId) {
                        $send();
                        return;
                    }

                    TenantContext::runForTenant($tenantId, $send);
                });
            } catch (\Throwable $e) {
                Log::warning('Send after commit failed', ['what' => $what, 'error' => $e->getMessage()]);
            }
        });
    }
}
