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
 * E-145 round 2, r2-email-03: a community the platform team has switched off
 * (tenants.is_active = 0, the super panel's "delete") kept sending its
 * scheduled and recurring newsletters, and nobody in it could sign in to stop
 * them. The cron jobs now pass such newsletters by without touching their
 * status, so they carry on if the community is switched back on.
 *
 * Runs against the shared test database inside a transaction; every other due
 * newsletter is parked so only this file's newsletters are processed.
 */
final class SwitchedOffCommunityNewsletterTest extends TestCase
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
                SwitchedOffCommunityNewsletterTest::$sent[] = strtolower($to);

                return true;
            }
        });

        DB::table('newsletters')->where('is_recurring', 1)->update(['recurring_next_send' => now()->addYear()]);
        DB::table('newsletters')->where('status', 'scheduled')->update(['scheduled_at' => now()->addYear()]);
        DB::table('newsletters')->where('status', 'sending')->update(['status' => 'draft']);
    }

    public function test_scheduled_and_recurring_newsletters_wait_while_the_community_is_switched_off(): void
    {
        [$tenantId, $creator] = $this->community(3);
        $oneOff = $this->newsletter($tenantId, $creator, ['is_recurring' => 0, 'scheduled_at' => now()->subMinute()]);
        $recurringNext = now()->subMinute()->startOfMinute();
        $recurring = $this->newsletter($tenantId, $creator, [
            'is_recurring' => 1,
            'recurring_frequency' => 'weekly',
            'recurring_next_send' => $recurringNext,
            'scheduled_at' => null,
        ]);

        DB::table('tenants')->where('id', $tenantId)->update(['is_active' => 0]);
        TenantContext::reset();

        $this->assertSame(0, NewsletterService::processScheduled());
        $this->assertSame(0, NewsletterService::processRecurring());
        $this->assertSame([], self::$sent, 'a switched-off community sends nothing');

        // Left exactly as they were, so they can resume.
        $this->assertSame('scheduled', DB::table('newsletters')->where('id', $oneOff)->value('status'));
        $this->assertSame('scheduled', DB::table('newsletters')->where('id', $recurring)->value('status'));
        $this->assertSame(
            $recurringNext->format('Y-m-d H:i:s'),
            (string) DB::table('newsletters')->where('id', $recurring)->value('recurring_next_send')
        );
        $this->assertSame(0, DB::table('newsletter_queue')->whereIn('newsletter_id', [$oneOff, $recurring])->count());

        // Switched back on: both go out.
        DB::table('tenants')->where('id', $tenantId)->update(['is_active' => 1]);
        TenantContext::reset();
        $this->assertSame(1, NewsletterService::processScheduled());
        $this->assertSame(1, NewsletterService::processRecurring());
        $this->assertCount(6, self::$sent);
    }

    public function test_the_drainer_pauses_a_send_while_the_community_is_switched_off(): void
    {
        [$tenantId, $creator] = $this->community(1);
        $id = $this->newsletter($tenantId, $creator, ['status' => 'sending', 'is_recurring' => 0, 'scheduled_at' => null]);
        for ($i = 0; $i < 2; $i++) {
            DB::table('newsletter_queue')->insert([
                'tenant_id' => $tenantId,
                'newsletter_id' => $id,
                'email' => "r2e03q{$id}-{$i}-" . uniqid() . '@member.example.org',
                'status' => 'pending',
                'unsubscribe_token' => bin2hex(random_bytes(16)),
                'tracking_token' => bin2hex(random_bytes(16)),
                'created_at' => now(),
            ]);
        }

        DB::table('tenants')->where('id', $tenantId)->update(['is_active' => 0]);
        TenantContext::reset();
        $this->drain();

        $this->assertSame([], self::$sent);
        $this->assertSame(2, DB::table('newsletter_queue')->where('newsletter_id', $id)->where('status', 'pending')->count());
        $this->assertSame('sending', DB::table('newsletters')->where('id', $id)->value('status'));

        DB::table('tenants')->where('id', $tenantId)->update(['is_active' => 1]);
        TenantContext::reset();
        $this->drain();

        $this->assertCount(2, self::$sent, 'the send resumes when the community is switched back on');
    }

    /** @return array{0:int, 1:int} */
    private function community(int $members): array
    {
        $tenant = Tenant::factory()->create(['slug' => 'r2-email-03-' . uniqid(), 'domain' => null, 'is_active' => 1]);
        $tenantId = (int) $tenant->id;
        $this->withTenant($tenantId);

        $creator = null;
        for ($i = 0; $i < $members; $i++) {
            $user = User::factory()->forTenant($tenantId)->create([
                'email' => sprintf('r2e03-%02d-%s@member.example.org', $i, uniqid()),
                'status' => 'active',
                'is_approved' => 1,
            ]);
            $creator ??= (int) $user->id;
        }

        return [$tenantId, (int) $creator];
    }

    /** @param array<string,mixed> $extra */
    private function newsletter(int $tenantId, int $creator, array $extra): int
    {
        return (int) DB::table('newsletters')->insertGetId(array_merge([
            'tenant_id' => $tenantId,
            'name' => 'r2-email-03',
            'subject' => 'r2-email-03 subject',
            'content' => '<p>Hello</p>',
            'content_format' => 'richtext',
            'status' => 'scheduled',
            'target_audience' => 'all_members',
            'created_by' => $creator,
            'created_at' => now(),
        ], $extra));
    }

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
