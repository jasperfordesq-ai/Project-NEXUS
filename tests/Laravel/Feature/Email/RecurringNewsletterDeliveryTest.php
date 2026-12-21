<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Email;

use App\Core\TenantContext;
use App\Models\Tenant;
use App\Models\User;
use App\Services\CronJobRunner;
use App\Services\EmailDispatchService;
use App\Services\NewsletterService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/**
 * E-145 round 2, r2-email-01: recurring newsletters reached only the first
 * inline batch, and leftover queue rows starved every other newsletter.
 *
 * processRecurring() called sendNow(), which sends only what fits in a
 * ten-second budget and leaves the rest to the every-minute drainer, and then
 * immediately set the newsletter back to 'scheduled'. The drainer only drains
 * newsletters that are 'sending', so the rest of the audience never received
 * the issue, the same first members got every issue, and if the admin had set
 * a start date the five-minute job sent the newsletter again. The drainer's
 * candidate query (LIMIT 5, no status filter, no ORDER BY) then filled its five
 * slots with those leftovers and stopped finishing any other newsletter.
 *
 * Runs against the shared test database inside a transaction; every other due
 * newsletter is parked so only this file's newsletters are processed.
 */
final class RecurringNewsletterDeliveryTest extends TestCase
{
    use DatabaseTransactions;

    /** @var list<string> */
    public static array $sent = [];

    protected function setUp(): void
    {
        parent::setUp();
        self::$sent = [];
        $this->app->instance(EmailDispatchService::class, new class extends EmailDispatchService {
            public function send(string $to, string $subject, string $body, array $options = []): bool
            {
                RecurringNewsletterDeliveryTest::$sent[] = strtolower($to);

                return true;
            }
        });

        // Park everything else in the shared test database (rolled back).
        DB::table('newsletters')->where('is_recurring', 1)->update(['recurring_next_send' => now()->addYear()]);
        DB::table('newsletters')->where('status', 'scheduled')->update(['scheduled_at' => now()->addYear()]);
        DB::table('newsletters')->where('status', 'sending')->update(['status' => 'draft']);
    }

    public function test_each_recurrence_reaches_every_member_exactly_once_when_the_audience_exceeds_the_inline_batch(): void
    {
        // 60 members: more than the inline send can manage in its budget
        // (INLINE_SEND_BATCH_SIZE x 0.25 s throttle per email), so part of the
        // audience can only be reached by the drainer.
        [$tenantId, $emails, $creator] = $this->community(60);
        $id = $this->newsletter($tenantId, $creator, [
            'is_recurring' => 1,
            'recurring_frequency' => 'weekly',
            'recurring_next_send' => now()->subMinute(),
            'scheduled_at' => null,
        ]);

        TenantContext::reset();
        $this->assertSame(1, NewsletterService::processRecurring());

        $this->drain();
        $this->drain();

        $counts = array_count_values(self::$sent);
        $this->assertSame([], array_values(array_diff($emails, array_keys($counts))), 'every member receives the issue');
        $this->assertSame([], array_keys(array_filter($counts, static fn (int $n): bool => $n > 1)), 'nobody receives it twice');
        $this->assertSame(0, DB::table('newsletter_queue')->where('newsletter_id', $id)->whereIn('status', ['pending', 'processing', 'failed'])->count());

        $row = DB::table('newsletters')->where('id', $id)->first();
        $this->assertSame('scheduled', $row->status, 'ready for the next recurrence once the whole audience is reached');
        $this->assertNotNull($row->recurring_next_send);
        $this->assertGreaterThan(now()->getTimestamp(), strtotime((string) $row->recurring_next_send));
    }

    public function test_the_five_minute_job_does_not_send_a_recurring_newsletter_a_second_time(): void
    {
        // An admin who sets a start date leaves scheduled_at in the past once it
        // has arrived; processScheduled() used to pick the newsletter up again
        // as soon as the recurring send handed it back.
        [$tenantId, $emails, $creator] = $this->community(3);
        $id = $this->newsletter($tenantId, $creator, [
            'is_recurring' => 1,
            'recurring_frequency' => 'weekly',
            'recurring_next_send' => now()->subMinute(),
            'scheduled_at' => now()->subHour(),
        ]);

        TenantContext::reset();
        $this->assertSame(1, NewsletterService::processRecurring());
        $this->assertCount(3, self::$sent);

        // Six minutes later the 300-second re-send guard no longer applies.
        DB::table('newsletters')->where('id', $id)->update(['sent_at' => now()->subSeconds(360)]);
        TenantContext::reset();
        $this->assertSame(0, NewsletterService::processScheduled());
        $this->drain();

        $this->assertCount(3, self::$sent, 'one copy per member per recurrence');
        $this->assertSame([], array_values(array_diff($emails, self::$sent)));
    }

    public function test_leftover_rows_of_newsletters_that_are_not_sending_do_not_starve_the_drainer(): void
    {
        [$tenantId, , $creator] = $this->community(1);

        // Five newsletters whose queue still holds pending rows although they
        // are not being sent (what the old recurring path left behind).
        for ($i = 0; $i < 5; $i++) {
            $stuck = $this->newsletter($tenantId, $creator, [
                'is_recurring' => 1,
                'recurring_frequency' => 'weekly',
                'recurring_next_send' => now()->addWeek(),
                'scheduled_at' => null,
            ]);
            $this->queueRows($tenantId, $stuck, 2);
        }

        $oneOff = $this->newsletter($tenantId, $creator, ['status' => 'sending', 'is_recurring' => 0, 'scheduled_at' => null]);
        $this->queueRows($tenantId, $oneOff, 2);

        TenantContext::reset();
        $this->drain();

        $this->assertSame(0, DB::table('newsletter_queue')->where('newsletter_id', $oneOff)->where('status', 'pending')->count(), 'the newsletter being sent is drained');
        $this->assertCount(2, self::$sent, 'only the newsletter being sent goes out');
    }

    /** @return array{0:int, 1:list<string>, 2:int} */
    private function community(int $members): array
    {
        $tenant = Tenant::factory()->create(['slug' => 'r2-email-01-' . uniqid(), 'domain' => null, 'is_active' => 1]);
        $tenantId = (int) $tenant->id;
        $this->withTenant($tenantId);

        $emails = [];
        $creator = null;
        for ($i = 0; $i < $members; $i++) {
            $email = sprintf('r2e01-%02d-%s@member.example.org', $i, uniqid());
            $user = User::factory()->forTenant($tenantId)->create(['email' => $email, 'status' => 'active', 'is_approved' => 1]);
            $creator ??= (int) $user->id;
            $emails[] = strtolower($email);
        }

        return [$tenantId, $emails, (int) $creator];
    }

    /** @param array<string,mixed> $extra */
    private function newsletter(int $tenantId, int $creator, array $extra): int
    {
        return (int) DB::table('newsletters')->insertGetId(array_merge([
            'tenant_id' => $tenantId,
            'name' => 'r2-email-01',
            'subject' => 'r2-email-01 subject',
            'content' => '<p>Hello</p>',
            'content_format' => 'richtext',
            'status' => 'scheduled',
            'target_audience' => 'all_members',
            'created_by' => $creator,
            'created_at' => now(),
        ], $extra));
    }

    private function queueRows(int $tenantId, int $newsletterId, int $rows): void
    {
        for ($i = 0; $i < $rows; $i++) {
            DB::table('newsletter_queue')->insert([
                'tenant_id' => $tenantId,
                'newsletter_id' => $newsletterId,
                'email' => "r2e01q{$newsletterId}-{$i}-" . uniqid() . '@member.example.org',
                'status' => 'pending',
                'unsubscribe_token' => bin2hex(random_bytes(16)),
                'tracking_token' => bin2hex(random_bytes(16)),
                'created_at' => now(),
            ]);
        }
    }

    /** One tick of the every-minute newsletter drainer. */
    private function drain(): void
    {
        $runner = app(CronJobRunner::class);
        $method = new \ReflectionMethod($runner, 'processNewsletterQueueInternal');
        $method->setAccessible(true);
        ob_start();
        try {
            $method->invoke($runner);
        } finally {
            ob_end_clean();
        }
    }
}
