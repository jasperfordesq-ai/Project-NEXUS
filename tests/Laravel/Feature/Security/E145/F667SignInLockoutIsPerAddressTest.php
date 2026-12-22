<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E145;

use App\Core\ApiErrorCodes;
use App\Core\ClientIp;
use App\Core\RateLimiter;
use App\Jobs\SendPasswordResetEmail;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Queue;
use Illuminate\Testing\TestResponse;
use Tests\Laravel\TestCase;

/**
 * F-667 (E-145 r2-signin-01) — nobody can keep a named member out of password
 * sign-in, or quietly use up their reset emails, from somewhere else.
 *
 * Before: the sign-in lock-out counted failures per account only (10 in 5
 * minutes, from any address), so ~10 requests every 5 minutes from anywhere
 * kept a member or an administrator locked out with their correct password
 * refused. The forgot-password cap (10 an hour) was keyed on the email alone,
 * so requests to a community where the address has no account used up the
 * member's allowance in their own community.
 *
 * Now: the 10-in-5-minutes lock-out counts failures per account AND client
 * address (ClientIp, the address the per-address lock-out already uses), and
 * a separate account-wide count with a much higher threshold still caps
 * guessing spread over many addresses. The per-address lock-out (F-110, F-167)
 * is unchanged.
 */
final class F667SignInLockoutIsPerAddressTest extends TestCase
{
    use DatabaseTransactions;

    private const PASSWORD = 'correct-horse-battery-staple-667';

    private ?string $originalRemoteAddr = null;

    protected function setUp(): void
    {
        parent::setUp();
        $this->originalRemoteAddr = $_SERVER['REMOTE_ADDR'] ?? null;
        Queue::fake();
    }

    protected function tearDown(): void
    {
        if ($this->originalRemoteAddr === null) {
            unset($_SERVER['REMOTE_ADDR']);
        } else {
            $_SERVER['REMOTE_ADDR'] = $this->originalRemoteAddr;
        }
        ClientIp::clearCache();

        parent::tearDown();
    }

    // ---------------------------------------------------------------
    // Sign-in
    // ---------------------------------------------------------------

    /** @return array<string, array{0: bool}> */
    public static function accountKinds(): array
    {
        return ['member' => [false], 'administrator' => [true]];
    }

    /** @dataProvider accountKinds */
    public function test_failures_from_one_address_do_not_lock_the_account_out_from_another(bool $admin): void
    {
        $victim = $this->makeAccount($admin);

        for ($i = 1; $i <= 10; $i++) {
            $this->loginFrom('203.0.113.41', $victim->email, 'wrong-guess-' . $i)->assertStatus(401);
        }

        // The attacking address is stopped, even with the right password...
        $this->loginFrom('203.0.113.41', $victim->email, self::PASSWORD)
            ->assertStatus(429)
            ->assertJsonPath('errors.0.code', ApiErrorCodes::RATE_LIMIT_EXCEEDED);

        // ...but the account holder, somewhere else, is not.
        $response = $this->loginFrom('198.51.100.77', $victim->email, self::PASSWORD);
        $this->assertNotSame(
            ApiErrorCodes::RATE_LIMIT_EXCEEDED,
            $response->json('errors.0.code'),
            'Failures from another address locked the account holder out'
        );
        $response->assertStatus(200);
    }

    public function test_failures_spread_over_many_addresses_do_not_lock_out_a_fresh_address_below_the_account_ceiling(): void
    {
        $victim = $this->makeAccount(false);

        // The original reproduction: one failure from each of ten addresses.
        for ($i = 1; $i <= 10; $i++) {
            $this->loginFrom('203.0.113.' . (10 + $i), $victim->email, 'wrong-' . $i)->assertStatus(401);
        }

        $this->loginFrom('198.51.100.200', $victim->email, self::PASSWORD)
            ->assertStatus(200)
            ->assertJsonMissingPath('retry_after');
    }

    public function test_one_address_is_still_stopped_even_if_it_clears_its_own_address_count(): void
    {
        $victim = $this->makeAccount(false);
        $attackerOwn = $this->makeAccount(false);

        for ($i = 1; $i <= 9; $i++) {
            $this->loginFrom('203.0.113.50', $victim->email, 'wrong-' . $i)->assertStatus(401);
        }

        // A successful sign-in to the attacker's own account clears the
        // address's own lock-out count; it must not reset the guesses made
        // against the victim from that address.
        $this->loginFrom('203.0.113.50', $attackerOwn->email, self::PASSWORD)->assertStatus(200);

        $this->loginFrom('203.0.113.50', $victim->email, 'wrong-10')->assertStatus(401);
        $this->loginFrom('203.0.113.50', $victim->email, 'wrong-11')
            ->assertStatus(429)
            ->assertJsonPath('errors.0.code', ApiErrorCodes::RATE_LIMIT_EXCEEDED);
        $this->loginFrom('203.0.113.50', $victim->email, self::PASSWORD)->assertStatus(429);

        // The victim elsewhere is unaffected.
        $this->loginFrom('198.51.100.78', $victim->email, self::PASSWORD)->assertStatus(200);
    }

    public function test_the_address_lock_out_still_covers_every_account(): void
    {
        $victim = $this->makeAccount(false);
        $other = $this->makeAccount(false);

        for ($i = 1; $i <= 10; $i++) {
            $this->loginFrom('203.0.113.60', $victim->email, 'wrong-' . $i)->assertStatus(401);
        }

        // F-110 / F-167: the per-address lock-out is unchanged.
        $this->loginFrom('203.0.113.60', $other->email, self::PASSWORD)
            ->assertStatus(429)
            ->assertJsonPath('errors.0.code', ApiErrorCodes::RATE_LIMIT_EXCEEDED);
    }

    public function test_guessing_spread_over_many_addresses_is_capped_for_the_whole_account(): void
    {
        $victim = $this->makeAccount(false);

        // 50 failures, five from each of ten addresses: no single address is
        // near its own limit, but the account as a whole has reached its ceiling.
        $this->plantFailures($victim->email, 10, 5);

        $this->loginFrom('198.51.100.201', $victim->email, self::PASSWORD)
            ->assertStatus(429)
            ->assertJsonPath('errors.0.code', ApiErrorCodes::RATE_LIMIT_EXCEEDED);
    }

    public function test_one_failure_below_the_account_ceiling_still_lets_the_holder_in(): void
    {
        $victim = $this->makeAccount(false);

        // 49 failures from seven addresses, seven each.
        $this->plantFailures($victim->email, 7, 7);

        $this->loginFrom('198.51.100.202', $victim->email, self::PASSWORD)->assertStatus(200);
    }

    // ---------------------------------------------------------------
    // Forgot password
    // ---------------------------------------------------------------

    public function test_reset_requests_to_another_community_do_not_use_up_the_members_allowance(): void
    {
        $this->requireStorableResetCounter();
        $victim = $this->makeAccount(false);
        $otherTenantId = $this->testTenantId === 1 ? 2 : 1;

        // Ten requests to a community where the address has no account, from
        // ten addresses (so the per-address route limit is not what stops them).
        for ($i = 1; $i <= 10; $i++) {
            $this->forgotFrom('203.0.113.' . (100 + $i), $victim->email, $otherTenantId)->assertStatus(200);
        }

        $this->forgotFrom('198.51.100.120', $victim->email, $this->testTenantId)->assertStatus(200);
        Queue::assertPushed(
            SendPasswordResetEmail::class,
            fn (SendPasswordResetEmail $job): bool => $job->email === $victim->email
                && $job->requestTenantId === $this->testTenantId
        );
    }

    public function test_the_reset_allowance_still_caps_requests_within_one_community(): void
    {
        $this->requireStorableResetCounter();
        $victim = $this->makeAccount(false);

        for ($i = 1; $i <= 10; $i++) {
            $this->forgotFrom('203.0.113.' . (140 + $i), $victim->email, $this->testTenantId)->assertStatus(200);
        }

        $this->forgotFrom('198.51.100.121', $victim->email, $this->testTenantId)
            ->assertStatus(429)
            ->assertJsonPath('errors.0.code', ApiErrorCodes::RATE_LIMIT_EXCEEDED);
    }

    // ---------------------------------------------------------------

    private function makeAccount(bool $admin): User
    {
        $factory = User::factory()->forTenant($this->testTenantId);
        if ($admin) {
            $factory = $factory->admin();
        }

        return $factory->create([
            'email' => 'f667-' . ($admin ? 'admin' : 'member') . '-' . bin2hex(random_bytes(6)) . '@example.test',
            'password_hash' => Hash::make(self::PASSWORD),
            'status' => 'active',
            'is_approved' => true,
            'email_verified_at' => now(),
        ]);
    }

    private function useAddress(string $ip): void
    {
        ClientIp::clearCache();
        $_SERVER['REMOTE_ADDR'] = $ip;
        $this->withServerVariables(['REMOTE_ADDR' => $ip]);
    }

    private function loginFrom(string $ip, string $email, string $password): TestResponse
    {
        $this->useAddress($ip);
        $response = $this->apiPost('/auth/login', ['email' => $email, 'password' => $password]);
        ClientIp::clearCache();

        return $response;
    }

    private function forgotFrom(string $ip, string $email, int $tenantId): TestResponse
    {
        $this->useAddress($ip);
        $response = $this->postJson('/api/auth/forgot-password', ['email' => $email], [
            'X-Tenant-ID' => (string) $tenantId,
            'Accept' => 'application/json',
        ]);
        ClientIp::clearCache();

        return $response;
    }

    /**
     * The forgot-password cap is counted by App\Core\RateLimiter::attempt(),
     * which falls back to files under sys_get_temp_dir() when APCu is off
     * (it is off in every image) and fails silently if it cannot write them.
     * In the local container a root test run leaves that directory root-owned,
     * so a www-data run (the pre-commit hook) cannot count at all and both
     * tests below would prove nothing. Say so rather than pass vacuously.
     */
    private function requireStorableResetCounter(): void
    {
        $dir = sys_get_temp_dir() . '/nexus_ratelimit';
        if (is_dir($dir) && !is_writable($dir)) {
            $this->markTestSkipped(
                "The forgot-password counter cannot be stored here: {$dir} is not writable by this user, "
                . 'so the cap never counts (typically left root-owned by a root test run in the local container).'
            );
        }
    }

    private function plantFailures(string $email, int $addresses, int $perAddress): void
    {
        $identifier = RateLimiter::emailIdentifierFor($email, $this->testTenantId);
        for ($a = 1; $a <= $addresses; $a++) {
            for ($n = 0; $n < $perAddress; $n++) {
                DB::table('login_attempts')->insert([
                    'identifier' => $identifier,
                    'type' => 'email',
                    'ip_address' => '192.0.2.' . $a,
                    'success' => 0,
                    'attempted_at' => now()->subSeconds(30),
                ]);
            }
        }
    }
}
