<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Models\User;
use App\Services\EmailDispatchService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/**
 * E-145 r3-jobs-08: at the yearly safeguarding check a member whose email address
 * no longer works got no in-app reminder and was never followed up by staff, and
 * one dead staff address made every other member of staff get the same alert again
 * each month.
 */
class R3Jobs08SafeguardingReviewTest extends TestCase
{
    use DatabaseTransactions;

    /** @var list<string> */
    public static array $sent = [];

    /** @var list<string> */
    public static array $dead = [];

    private int $tenantId;

    protected function setUp(): void
    {
        parent::setUp();
        self::$sent = [];
        self::$dead = [];
        $this->tenantId = (int) DB::table('tenants')->insertGetId([
            'name' => 'r3-jobs-08', 'slug' => 'r3j08-' . bin2hex(random_bytes(4)), 'parent_id' => $this->testTenantId,
            'is_active' => 1, 'created_at' => now(), 'updated_at' => now(),
        ]);
        $this->instance(EmailDispatchService::class, new class extends EmailDispatchService {
            public function __construct()
            {
            }

            public function send(string $to, string $subject, string $body, array $options = []): bool
            {
                if (in_array($to, R3Jobs08SafeguardingReviewTest::$dead, true)) {
                    return false;
                }
                R3Jobs08SafeguardingReviewTest::$sent[] = $to;

                return true;
            }
        });
    }

    public function test_a_member_without_a_working_email_is_reminded_in_the_app_and_then_followed_up_by_staff(): void
    {
        $admin = $this->user(['role' => 'admin']);
        $member = $this->user();
        $preference = $this->preference((int) $member->id);
        self::$dead = [(string) $member->email];

        $this->artisan('safeguarding:review-flags')->run();
        $this->artisan('safeguarding:review-flags')->run();

        $this->assertSame(1, $this->bells((int) $member->id, 'safeguarding_review_reminder'), 'one notice, not one per run');
        $this->assertNotNull(DB::table('user_safeguarding_preferences')->where('id', $preference)->value('review_reminder_sent_at'));

        DB::table('user_safeguarding_preferences')->where('id', $preference)->update(['review_reminder_sent_at' => now()->subDays(31)]);
        $this->artisan('safeguarding:review-flags')->run();

        $this->assertSame(1, $this->bells((int) $admin->id, 'safeguarding_review_escalation'));
        $this->assertNotNull(DB::table('user_safeguarding_preferences')->where('id', $preference)->value('review_escalated_at'));
    }

    public function test_one_dead_staff_address_does_not_repeat_the_alert_for_everybody_else(): void
    {
        $reachable = $this->user(['role' => 'admin']);
        $dead = $this->user(['role' => 'admin']);
        self::$dead = [(string) $dead->email];
        $preference = $this->preference((int) $this->user()->id, ['review_reminder_sent_at' => now()->subDays(40)]);

        for ($run = 0; $run < 3; $run++) {
            $this->artisan('safeguarding:review-flags')->run();
        }

        $this->assertCount(1, array_keys(self::$sent, (string) $reachable->email, true));
        $this->assertSame(1, $this->bells((int) $reachable->id, 'safeguarding_review_escalation'));
        $this->assertSame(1, $this->bells((int) $dead->id, 'safeguarding_review_escalation'));
        $this->assertNotNull(DB::table('user_safeguarding_preferences')->where('id', $preference)->value('review_escalated_at'));
    }

    /** @param array<string,mixed> $overrides */
    private function user(array $overrides = []): User
    {
        return User::factory()->create($overrides + [
            'tenant_id' => $this->tenantId, 'status' => 'active', 'preferred_language' => 'en',
            'email' => 'r3j08-' . bin2hex(random_bytes(5)) . '@example.org',
        ]);
    }

    /** @param array<string,mixed> $overrides */
    private function preference(int $userId, array $overrides = []): int
    {
        $option = DB::table('tenant_safeguarding_options')->insertGetId([
            'tenant_id' => $this->tenantId, 'option_key' => 'r3j08', 'option_type' => 'checkbox', 'label' => 'x',
        ]);

        return (int) DB::table('user_safeguarding_preferences')->insertGetId($overrides + [
            'tenant_id' => $this->tenantId, 'user_id' => $userId, 'option_id' => $option, 'selected_value' => '1',
            'consent_given_at' => now()->subDays(500), 'created_at' => now()->subDays(500),
        ]);
    }

    private function bells(int $userId, string $type): int
    {
        return DB::table('notifications')->where('user_id', $userId)->where('type', $type)->count();
    }
}
