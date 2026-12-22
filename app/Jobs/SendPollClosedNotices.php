<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Jobs;

use App\Core\TenantContext;
use App\Services\PollNotificationService;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;

/** Announces the result of a poll somebody has just closed. Safe to run twice. */
final class SendPollClosedNotices implements ShouldQueue
{
    use Dispatchable;
    use InteractsWithQueue;
    use Queueable;
    use SerializesModels;

    public int $tries = 1;

    /** Longer than the worker's 55 s, below the Redis queue's retry_after (90 s). */
    public int $timeout = 80;

    public function __construct(
        public readonly int $tenantId,
        public readonly int $pollId,
    ) {
        $this->onQueue('default');
    }

    public function handle(): void
    {
        TenantContext::runForTenant($this->tenantId, fn (): int => PollNotificationService::sendClosed($this->pollId));
    }
}
