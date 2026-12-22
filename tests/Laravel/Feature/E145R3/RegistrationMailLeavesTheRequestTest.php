<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Core\TenantContext;
use App\Events\UserRegistered;
use App\Jobs\SendRegistrationNotices;
use App\Listeners\NotifyAdminOfNewRegistration;
use App\Listeners\SendWelcomeNotification;
use App\Models\User;
use App\Services\EmailDispatchService;
use App\Services\RegistrationStaffEmailDeliveryLedger;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;
use Laravel\Horizon\Contracts\MasterSupervisorRepository;
use Tests\Laravel\TestCase;

/**
 * E-145 r3b-limits-04 — joining must not wait for the welcome email and one
 * alert per staff member. When queue workers are running both leave the page
 * request; when none are, they are still sent there, so a dead worker can never
 * lock a new member out (ActivationEmailQueueResilienceTest).
 */
final class RegistrationMailLeavesTheRequestTest extends TestCase
{
    use DatabaseTransactions;

    /** @var list<array{to: string, subject: string, tenant: int|null, locale: string}> */
    public static array $mail = [];

    public static string $failFor = '';

    private int $tenantId;

    protected function setUp(): void
    {
        parent::setUp();
        self::$mail = [];
        self::$failFor = '';
        $this->app->instance(EmailDispatchService::class, new class extends EmailDispatchService {
            public function __construct()
            {
            }

            public function send(string $to, string $subject, string $body, array $options = []): bool
            {
                RegistrationMailLeavesTheRequestTest::$mail[] = [
                    'to' => $to, 'subject' => $subject,
                    'tenant' => TenantContext::currentId(), 'locale' => app()->getLocale(),
                ];
                if ($to === RegistrationMailLeavesTheRequestTest::$failFor) {
                    throw new \RuntimeException('the mail company did not answer');
                }

                return true;
            }
        });
        $this->tenantId = (int) DB::table('tenants')->insertGetId([
            'name' => 'E145R3 joining', 'slug' => 'e145r3-joining-' . uniqid(),
            'is_active' => 1, 'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    public function test_with_workers_running_nothing_is_mailed_in_the_request(): void
    {
        [$member, $staff] = $this->registration();
        Queue::fake();
        $this->actAsAWebRequest(['running']);

        event(new UserRegistered($member, $this->tenantId, '/events/5'));

        $this->assertSame([], self::$mail);
        Queue::assertPushed(SendRegistrationNotices::class, 2);
        $jobs = [];
        Queue::assertPushed(SendRegistrationNotices::class, function (SendRegistrationNotices $job) use (&$jobs): bool {
            $jobs[$job->listener] = $job;

            return true;
        });
        $this->assertCount(2, $jobs);
        foreach ($jobs as $job) {
            $this->assertContains($job->queue, config('horizon.defaults.supervisor-1.queue'));
            $this->assertLessThan(config('queue.connections.redis.retry_after'), $job->timeout);
            $this->assertStringNotContainsString((string) $member->getAuthPassword(), serialize($job));
        }

        // The worker: nobody's community in force, one alert failing. Run twice,
        // as after a repeated delivery.
        $this->actAsAWorker();
        self::$failFor = (string) $staff[0]->email;
        foreach ([...array_values($jobs), ...array_values($jobs)] as $job) {
            unserialize(serialize($job))->handle();
        }

        $to = array_column(self::$mail, 'to');
        sort($to);
        $expected = [(string) $member->email, (string) $staff[0]->email, (string) $staff[1]->email];
        sort($expected);
        $this->assertSame($expected, $to, 'Each person is mailed once, and one failure does not stop the rest');
        $this->assertSame([$this->tenantId], array_values(array_unique(array_column(self::$mail, 'tenant'))));
        $byAddress = array_column(self::$mail, 'locale', 'to');
        $this->assertSame('fr', $byAddress[$member->email]);
        $this->assertSame('de', $byAddress[$staff[1]->email]);
        $this->assertNull(TenantContext::currentId());
        $this->assertTrue(DB::table('email_verification_tokens')->where('user_id', $member->id)->exists());
        $this->assertSame(1, DB::table('notifications')->where('user_id', $member->id)->where('type', 'welcome')->count());
        $this->assertSame(1, DB::table('notifications')->where('user_id', $staff[1]->id)->count());
    }

    /** @dataProvider withoutWorkers */
    public function test_without_a_running_worker_they_are_still_sent_at_once(?array $masters): void
    {
        [$member, $staff] = $this->registration();
        Queue::fake();
        $this->actAsAWebRequest($masters);

        event(new UserRegistered($member, $this->tenantId));

        Queue::assertNotPushed(SendRegistrationNotices::class);
        $this->assertCount(3, self::$mail);
    }

    /** @return array<string, array{0: list<string>|null}> */
    public static function withoutWorkers(): array
    {
        return ['none' => [[]], 'paused' => [['paused']], 'cannot tell' => [null]];
    }

    /** @return array{0: User, 1: list<User>} */
    private function registration(): array
    {
        $make = fn (array $a): User => User::factory()->forTenant($this->tenantId)->create($a + ['status' => 'active']);
        $staff = [
            $make(['role' => 'admin', 'preferred_language' => 'en']),
            $make(['role' => 'broker', 'preferred_language' => 'de']),
        ];
        $member = $make(['status' => 'pending', 'email_verified_at' => null, 'preferred_language' => 'fr']);
        DB::transaction(function () use ($member, $staff): void {
            foreach ($staff as $person) {
                RegistrationStaffEmailDeliveryLedger::captureInTransaction($this->tenantId, (int) $member->id, (int) $person->id);
            }
        });
        Cache::flush();
        TenantContext::reset();

        return [$member, $staff];
    }

    /** @param list<string>|null $masters statuses Horizon reports; null = it cannot be asked */
    private function actAsAWebRequest(?array $masters): void
    {
        config(['queue.default' => 'redis']);
        $this->setConsole(false);
        $repository = \Mockery::mock(MasterSupervisorRepository::class);
        $masters === null
            ? $repository->shouldReceive('all')->andThrow(new \RuntimeException('no Redis'))
            : $repository->shouldReceive('all')->andReturn(array_map(static fn (string $s): object => (object) ['status' => $s], $masters));
        $this->app->instance(MasterSupervisorRepository::class, $repository);
    }

    private function actAsAWorker(): void
    {
        $this->setConsole(true);
        TenantContext::reset();
        app()->setLocale('en');
    }

    private function setConsole(bool $console): void
    {
        (new \ReflectionProperty($this->app, 'isRunningInConsole'))->setValue($this->app, $console);
    }
}
