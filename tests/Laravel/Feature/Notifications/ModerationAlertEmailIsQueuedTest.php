<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Notifications;

use App\Core\TenantContext;
use App\I18n\LocaleContext;
use App\Jobs\SendModerationAlertEmail;
use App\Models\User;
use App\Services\EmailDispatchService;
use App\Services\NotificationDispatcher;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;
use Tests\Laravel\TestCase;

/**
 * E-145 round 2, r2-files-07: when a member reported a person, message,
 * listing or post, NotificationDispatcher::notifyModerationAdmins() emailed
 * every coordinator and admin of the community one after another inside the
 * member's request. On a slow mail provider each email can take 15 s, so the
 * member could wait past the gateway timeout and believe a safeguarding report
 * had failed.
 *
 * The emails now go on the queue, one job per recipient, carrying the
 * recipient's preferred_language. The bell is still created in the request.
 */
final class ModerationAlertEmailIsQueuedTest extends TestCase
{
    use DatabaseTransactions;

    /** @var list<array{to: string, subject: string, category: ?string}> */
    public static array $sent = [];

    private int $tenantId = 0;

    protected function setUp(): void
    {
        parent::setUp();
        self::$sent = [];
        Queue::fake();
        Cache::flush();
        $this->app->instance(EmailDispatchService::class, new class extends EmailDispatchService {
            public function send(string $to, string $subject, string $body, array $options = []): bool
            {
                ModerationAlertEmailIsQueuedTest::$sent[] = ['to' => $to, 'subject' => $subject, 'category' => $options['category'] ?? null];

                return true;
            }
        });

        $slug = 'r2-files-07-' . bin2hex(random_bytes(4));
        $this->tenantId = (int) DB::table('tenants')->insertGetId([
            'name' => 'r2-files-07 ' . $slug, 'slug' => $slug, 'is_active' => 1,
            'created_at' => now(), 'updated_at' => now(),
        ]);
        TenantContext::reset();
        TenantContext::setById($this->tenantId);
    }

    public function test_report_alert_emails_are_queued_per_recipient_not_sent_in_the_request(): void
    {
        $admin = $this->account(['role' => 'admin', 'is_admin' => 1, 'preferred_language' => 'de']);
        $broker = $this->account(['role' => 'broker', 'preferred_language' => 'fr']);
        $member = $this->account(['role' => 'member']);

        $params = ['target_type' => 'post', 'reason' => 'spam', 'report_id' => 42];
        $count = NotificationDispatcher::notifyModerationAdmins(
            'content_report',
            '/admin/reports',
            'notifications.content_reported',
            'emails_misc.moderation.social_subject',
            'emails_misc.moderation.social_body',
            $params,
        );

        $this->assertSame(2, $count);
        $this->assertSame([], self::$sent, 'no staff email is sent while the member waits');

        // Bells stay inline.
        $this->assertSame(1, DB::table('notifications')->where('user_id', $admin->id)->count());
        $this->assertSame(1, DB::table('notifications')->where('user_id', $broker->id)->count());
        $this->assertSame(0, DB::table('notifications')->where('user_id', $member->id)->count());

        Queue::assertPushed(SendModerationAlertEmail::class, 2);
        /** @var array<int, SendModerationAlertEmail> $jobs */
        $jobs = [];
        Queue::assertPushed(SendModerationAlertEmail::class, function (SendModerationAlertEmail $job) use (&$jobs): bool {
            $jobs[$job->recipientUserId] = $job;

            return true;
        });
        $this->assertSame('de', $jobs[$admin->id]->preferredLanguage);
        $this->assertSame('fr', $jobs[$broker->id]->preferredLanguage);
        $this->assertSame($this->tenantId, $jobs[$admin->id]->tenantId);
        $this->assertSame('emails', $jobs[$admin->id]->queue);

        // The worker sends each email in the recipient's own language.
        TenantContext::reset();
        foreach ($jobs as $job) {
            $job->handle();
        }

        $byRecipient = collect(self::$sent)->keyBy('to');
        $this->assertCount(2, $byRecipient);
        $german = LocaleContext::withLocale('de', fn () => __('emails_misc.moderation.social_subject', $params));
        $english = LocaleContext::withLocale('en', fn () => __('emails_misc.moderation.social_subject', $params));
        $this->assertNotSame($english, $german, 'fixture: the subject has a German translation');
        $this->assertSame($german, $byRecipient[$admin->email]['subject']);
        $this->assertSame('moderation', $byRecipient[$admin->email]['category']);
        $this->assertSame(
            LocaleContext::withLocale('fr', fn () => __('emails_misc.moderation.social_subject', $params)),
            $byRecipient[$broker->email]['subject']
        );
    }

    /** @param array<string,mixed> $cols */
    private function account(array $cols): User
    {
        $user = User::factory()->forTenant($this->tenantId)->create(['status' => 'active', 'is_approved' => true]);
        DB::table('users')->where('id', $user->id)->update($cols);

        return User::find($user->id);
    }
}
