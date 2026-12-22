<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Core\TenantContext;
use App\Models\Tenant;
use App\Models\User;
use App\Services\EmailDispatchService;
use App\Services\NewsletterService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/**
 * E-145 (left over from round 2): a repeating newsletter with a first date in
 * the future went out at the next scheduler run instead of on that date.
 */
class RecurringNewsletterStartDateTest extends TestCase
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
                RecurringNewsletterStartDateTest::$sent[] = $to;

                return true;
            }
        });
        DB::table('newsletters')->where('is_recurring', 1)->update(['recurring_next_send' => now()->addYear()]);
    }

    public function test_nothing_is_sent_before_the_first_date(): void
    {
        $tenantId = (int) Tenant::factory()->create(['slug' => 'nlstart-' . uniqid(), 'domain' => null, 'is_active' => 1])->id;
        $member = User::factory()->forTenant($tenantId)->create(['status' => 'active', 'is_approved' => 1, 'email' => uniqid('nl') . '@member.example.org']);
        $id = (int) DB::table('newsletters')->insertGetId([
            'tenant_id' => $tenantId, 'name' => 'start', 'subject' => 'start', 'content' => '<p>Hello</p>', 'content_format' => 'richtext',
            'status' => 'scheduled', 'target_audience' => 'all_members', 'created_by' => $member->id, 'created_at' => now(),
            'is_recurring' => 1, 'recurring_frequency' => 'weekly', 'recurring_next_send' => null, 'scheduled_at' => now()->addDays(5),
        ]);

        TenantContext::reset();
        $this->assertSame(0, NewsletterService::processRecurring());
        $this->assertSame([], self::$sent);

        // The date arrives.
        DB::table('newsletters')->where('id', $id)->update(['scheduled_at' => now()->subMinute()]);
        $this->assertSame(1, NewsletterService::processRecurring());
        $this->assertSame([(string) $member->email], self::$sent);
        $this->assertNotNull(DB::table('newsletters')->where('id', $id)->value('recurring_next_send'));
    }
}
