<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Core\TenantContext;
use App\Models\Listing;
use App\Models\User;
use App\Services\EmailDispatchService;
use App\Services\GoalReminderService;
use App\Services\JobExpiryNotificationService;
use App\Services\JobModerationService;
use App\Services\ListingModerationService;
use App\Services\VolunteeringConfigurationService;
use App\Services\VolunteerReminderService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/**
 * E-145 r3-jobs-12: titles made safe for HTML were reused in plain text, so a
 * member read "Mum&#039;s bread &amp; jam" in a notice or an email subject.
 * The HTML itself must stay escaped, which every case checks as well.
 */
class R3Jobs12PlainTextTitlesTest extends TestCase
{
    use DatabaseTransactions;

    private const TITLE = "Mum's bread & <b>jam</b>";

    /** @var list<array{to:string,subject:string,body:string}> */
    public static array $mail = [];

    private int $tenantId;

    private User $member;

    protected function setUp(): void
    {
        parent::setUp();
        self::$mail = [];
        $this->tenantId = (int) DB::table('tenants')->insertGetId([
            'name' => 'r3-jobs-12', 'slug' => 'r3j12-' . bin2hex(random_bytes(4)), 'parent_id' => $this->testTenantId,
            'is_active' => 1, 'created_at' => now(), 'updated_at' => now(),
        ]);
        TenantContext::setById($this->tenantId);
        $this->member = $this->user();
        $this->instance(EmailDispatchService::class, new class extends EmailDispatchService {
            public function __construct()
            {
            }

            public function send(string $to, string $subject, string $body, array $options = []): bool
            {
                R3Jobs12PlainTextTitlesTest::$mail[] = compact('to', 'subject', 'body');

                return true;
            }
        });
    }

    public function test_listing_decisions(): void
    {
        $admin = $this->user(['role' => 'admin']);
        foreach (['approve', 'reject'] as $decision) {
            $listing = Listing::factory()->create(['tenant_id' => $this->tenantId, 'user_id' => $this->member->id, 'title' => self::TITLE, 'status' => 'pending']);
            DB::table('listings')->where('id', $listing->id)->update(['moderation_status' => 'pending_review']);
            $service = app(ListingModerationService::class);
            $this->assertTrue($decision === 'approve'
                ? $service->approve($this->tenantId, (int) $listing->id, (int) $admin->id)
                : $service->reject($this->tenantId, (int) $listing->id, (int) $admin->id, 'Can\'t & won\'t'));
            $this->assertBellIsPlain();
        }
        $this->assertStringContainsString("Can't & won't", $this->bell());
        $this->assertBodyIsEscaped();
    }

    public function test_saved_search_alert(): void
    {
        DB::table('saved_searches')->insert([
            'tenant_id' => $this->tenantId, 'user_id' => $this->member->id, 'name' => self::TITLE,
            'query_params' => json_encode(['q' => 'r3jobs12']), 'notify_on_new' => 1,
            'created_at' => now()->subDays(3), 'updated_at' => now()->subDays(3),
        ]);
        Listing::factory()->create(['tenant_id' => $this->tenantId, 'user_id' => $this->user()->id, 'title' => 'r3jobs12', 'status' => 'active', 'created_at' => now()]);

        $this->artisan('listings:process-search-alerts')->run();

        $this->assertBellIsPlain();
    }

    public function test_job_refused(): void
    {
        $this->assertTrue(JobModerationService::rejectJob($this->job(), (int) $this->user(['role' => 'admin'])->id, 'x'));
        $this->assertMailIsRight();
    }

    public function test_job_about_to_expire(): void
    {
        $this->job(['deadline' => now()->addDays(2)]);
        JobExpiryNotificationService::notifyExpiringSoon();
        $this->assertMailIsRight();
        $this->assertBellIsPlain();
    }

    public function test_goal_reminder(): void
    {
        $goal = DB::table('goals')->insertGetId([
            'tenant_id' => $this->tenantId, 'user_id' => $this->member->id, 'title' => self::TITLE, 'status' => 'active', 'created_at' => now(),
        ]);
        DB::table('goal_reminders')->insert([
            'tenant_id' => $this->tenantId, 'goal_id' => $goal, 'user_id' => $this->member->id, 'frequency' => 'weekly',
            'enabled' => 1, 'next_reminder_at' => now()->subHour(), 'created_at' => now(),
        ]);
        $this->assertSame(1, GoalReminderService::sendDueReminders());
        $this->assertMailIsRight();
        $this->assertBellIsPlain();
    }

    public function test_volunteer_shift_reminders(): void
    {
        VolunteeringConfigurationService::set(VolunteeringConfigurationService::CONFIG_REMINDER_PRE_SHIFT_ENABLED, true);
        VolunteeringConfigurationService::set(VolunteeringConfigurationService::CONFIG_REMINDER_POST_SHIFT_FEEDBACK_ENABLED, true);
        [$opportunity] = $this->shift(now()->addHours(3), now()->addHours(5));
        $this->assertSame(1, VolunteerReminderService::sendReminders($this->tenantId, $opportunity));
        $this->assertMailIsRight();

        $this->shift(now()->addHours(3), now()->addHours(5));
        VolunteerReminderService::sendPreShiftReminders();
        $this->assertMailIsRight();

        $this->shift(now()->subHours(3), now()->subHour());
        VolunteerReminderService::sendPostShiftFeedback();
        $this->assertMailIsRight();
    }

    /** The subject carries the title as written; the page carries it escaped, once. */
    private function assertMailIsRight(): void
    {
        $this->assertNotSame([], self::$mail);
        $this->assertStringContainsString(self::TITLE, end(self::$mail)['subject']);
        $this->assertBodyIsEscaped();
        self::$mail = [];
    }

    private function assertBodyIsEscaped(): void
    {
        $body = end(self::$mail)['body'];
        $this->assertStringContainsString('Mum&#039;s bread &amp; &lt;b&gt;jam', $body);
        $this->assertStringNotContainsString('<b>jam', $body);
        $this->assertStringNotContainsString('&amp;#039;', $body);
    }

    private function assertBellIsPlain(): void
    {
        $this->assertStringContainsString(self::TITLE, $this->bell());
    }

    private function bell(): string
    {
        return (string) DB::table('notifications')->where('user_id', $this->member->id)->orderByDesc('id')->value('message');
    }

    /** @param array<string,mixed> $overrides */
    private function user(array $overrides = []): User
    {
        return User::factory()->create($overrides + ['tenant_id' => $this->tenantId, 'status' => 'active', 'preferred_language' => 'en']);
    }

    /** @param array<string,mixed> $overrides */
    private function job(array $overrides = []): int
    {
        return (int) DB::table('job_vacancies')->insertGetId($overrides + [
            'tenant_id' => $this->tenantId, 'user_id' => $this->member->id, 'title' => self::TITLE, 'description' => 'x',
            'status' => 'open', 'created_at' => now(),
        ]);
    }

    /** @return array{0:int} */
    private function shift(\DateTimeInterface $start, \DateTimeInterface $end): array
    {
        $opportunity = (int) DB::table('vol_opportunities')->insertGetId([
            'tenant_id' => $this->tenantId, 'title' => self::TITLE, 'description' => 'x', 'is_active' => 1, 'created_at' => now(),
        ]);
        $shift = (int) DB::table('vol_shifts')->insertGetId([
            'tenant_id' => $this->tenantId, 'opportunity_id' => $opportunity, 'start_time' => $start, 'end_time' => $end, 'capacity' => 5,
        ]);
        DB::table('vol_applications')->insert([
            'tenant_id' => $this->tenantId, 'opportunity_id' => $opportunity, 'shift_id' => $shift,
            'user_id' => $this->member->id, 'status' => 'approved', 'created_at' => now(),
        ]);

        return [$opportunity];
    }
}
