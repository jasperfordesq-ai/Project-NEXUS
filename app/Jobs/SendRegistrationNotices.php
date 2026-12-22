<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Jobs;

use App\Events\UserRegistered;
use App\Listeners\NotifyAdminOfNewRegistration;
use App\Listeners\SendWelcomeNotification;
use App\Models\User;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Log;
use Laravel\Horizon\Contracts\MasterSupervisorRepository;

/**
 * Runs one of the two registration listeners (the member's welcome email, the
 * staff alerts) in a queue worker, so that joining does not wait for the mail
 * company once per email (E-145 r3b-limits-04).
 *
 * 🔴 Registration mail must never DEPEND on a queue worker: a dead worker would
 * lock new members out unnoticed (ActivationEmailQueueResilienceTest). So the
 * listeners stay ordinary listeners and hand over here only while Horizon
 * reports a running master; otherwise they send at once, as before. If a worker
 * dies with the job in hand, the scheduled emails:resend-stuck-activations and
 * emails:recover-captured-registration-staff commands send what is missing.
 *
 * One attempt. The listeners' own guards (the done key, the per-recipient
 * ledger) stop a repeated delivery from mailing anyone twice.
 */
final class SendRegistrationNotices implements ShouldQueue
{
    use Dispatchable;
    use InteractsWithQueue;
    use Queueable;
    use SerializesModels;

    /** What the listeners read. Never the whole row: that includes the password hash. */
    private const MEMBER_FIELDS = [
        'id', 'tenant_id', 'first_name', 'name', 'email', 'status', 'email_verified_at', 'preferred_language',
    ];

    public int $tries = 1;

    /** Below the Redis queue's retry_after (90 s). */
    public int $timeout = 80;

    /**
     * @param class-string<SendWelcomeNotification|NotifyAdminOfNewRegistration> $listener
     * @param array<string, mixed> $member raw values of MEMBER_FIELDS at sign-up
     */
    public function __construct(
        public readonly string $listener,
        public readonly array $member,
        public readonly int $tenantId,
        public readonly ?string $returnTo,
        public readonly ?bool $awaitingApproval,
    ) {
        $this->onQueue('emails');
    }

    /**
     * Hand the listener's work to a worker. False means: do it now yourself.
     *
     * @param class-string<SendWelcomeNotification|NotifyAdminOfNewRegistration> $listener
     */
    public static function handedOver(string $listener, UserRegistered $event): bool
    {
        try {
            if (app()->runningInConsole() || !self::workersAreRunning()) {
                return false;
            }

            dispatch((new self(
                $listener,
                array_intersect_key($event->user->getAttributes(), array_flip(self::MEMBER_FIELDS)),
                $event->tenantId,
                $event->returnTo,
                $event->awaitingApproval,
            ))->afterCommit());

            return true;
        } catch (\Throwable $e) {
            Log::warning('Registration notices could not be queued; sending now', [
                'tenant_id' => $event->tenantId,
                'error' => $e->getMessage(),
            ]);

            return false;
        }
    }

    public function handle(): void
    {
        $member = (new User())->setRawAttributes($this->member, true);

        app($this->listener)->handle(new UserRegistered(
            $member,
            $this->tenantId,
            $this->returnTo,
            $this->awaitingApproval,
        ));
    }

    /** Horizon drops a master that has not reported for 15 seconds. */
    private static function workersAreRunning(): bool
    {
        if (config('queue.default') !== 'redis') {
            return false;
        }

        foreach (app(MasterSupervisorRepository::class)->all() as $master) {
            if (($master->status ?? null) === 'running') {
                return true;
            }
        }

        return false;
    }
}
