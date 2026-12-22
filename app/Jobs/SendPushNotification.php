<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Jobs;

use App\Services\NotificationDispatcher;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;

/**
 * Sends one member's browser and phone push for NotificationDispatcher::fanOutPush().
 *
 * Queued, not sent after the response (E-145 r3b-limits-02): PHP runs inside
 * Apache here, which keeps the connection open until such work ends, so the
 * member waited for every push provider to answer.
 *
 * The browser title and body travel already rendered. The phone copy is rendered
 * when it is sent, in the member's own language (FCMPushService looks it up).
 *
 * Best-effort, as the inline send was: one attempt, because a second could
 * notify the same phone twice. The outcome is recorded in push_log.
 */
final class SendPushNotification implements ShouldQueue
{
    use Dispatchable;
    use InteractsWithQueue;
    use Queueable;
    use SerializesModels;

    public int $tries = 1;

    /**
     * Longer than the worker's 55 s, because the Expo retries alone can take
     * 45 s; below the Redis queue's retry_after (90 s).
     */
    public int $timeout = 80;

    /** @param array<string, string> $context sanitised by PushCopy::sanitiseContext() */
    public function __construct(
        public readonly ?int $tenantId,
        public readonly int $userId,
        public readonly string $type,
        public readonly string $title,
        public readonly string $content,
        public readonly string $link,
        public readonly array $context,
    ) {
        // 'default', beside the other member notifications; 'emails' can be long.
        $this->onQueue('default');
    }

    public function handle(): void
    {
        NotificationDispatcher::deliverPush(
            $this->tenantId,
            $this->userId,
            $this->type,
            $this->title,
            $this->content,
            $this->link,
            $this->context,
        );
    }
}
