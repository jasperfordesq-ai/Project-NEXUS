<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Auth;

use App\Core\TenantContext;
use App\Services\Auth\AccountSetupLinkMailer;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Laravel\TestCase;

/**
 * An update in March 2026 gave every account a sign-in date, used or not, so
 * the rules for people who never signed in passed them by (E-152, fault 20).
 * The migration takes a filled-in date away unless something proves a sign-in.
 */
class FilledInSignInDatesTest extends TestCase
{
    use DatabaseTransactions;

    private const MIGRATION = '2026_12_24_100000_clear_filled_in_sign_in_dates.php';

    protected function setUp(): void
    {
        parent::setUp();
        TenantContext::setById($this->testTenantId);
    }

    protected function tearDown(): void
    {
        DB::statement('SET FOREIGN_KEY_CHECKS = 1');
        parent::tearDown();
    }

    /** @param array<string, mixed> $values */
    private function member(array $values = []): int
    {
        $key = uniqid('', true);

        return (int) DB::table('users')->insertGetId(array_merge([
            'tenant_id' => $this->testTenantId,
            'first_name' => 'Older',
            'last_name' => 'Tester',
            'email' => "filled.{$key}@example.test",
            'username' => 'fi_' . substr(md5($key), 0, 12),
            'status' => 'active',
            'is_approved' => 1,
            'onboarding_completed' => 0,
            'last_active_at' => null,
            'created_at' => '2022-10-14 09:00:00',
            'updated_at' => '2025-05-05 05:05:05',
            'last_login_at' => '2022-10-14 09:00:00',
        ], $values));
    }

    private function migrate(): void
    {
        (require database_path('migrations/' . self::MIGRATION))->up();
    }

    private function signInDate(int $id): ?string
    {
        return DB::table('users')->where('id', $id)->value('last_login_at');
    }

    public function test_a_filled_in_date_without_proof_is_taken_away_and_no_mail_goes_out(): void
    {
        Mail::fake();
        $id = $this->member();
        $this->assertFalse(AccountSetupLinkMailer::isFor((array) DB::table('users')->find($id)));

        $this->migrate();
        $this->migrate();

        $row = (array) DB::table('users')->find($id);
        $this->assertNull($row['last_login_at']);
        $this->assertSame('2025-05-05 05:05:05', (string) $row['updated_at']);
        $this->assertTrue(AccountSetupLinkMailer::isFor($row), '"Forgot password?" must now send the 7-day invitation');
        Mail::assertNothingOutgoing();
    }

    public function test_a_real_date_stays_even_when_no_proof_is_left(): void
    {
        $id = $this->member(['last_login_at' => '2026-03-20 08:00:00']);

        $this->migrate();

        $this->assertSame('2026-03-20 08:00:00', $this->signInDate($id));
    }

    /** @return array<string, array{string, string, array<string, mixed>}> */
    public static function proofs(): array
    {
        $day = '2026-02-01 10:00:00';

        return [
            'seen on the site' => ['user_presence', 'user_id', []],
            'sign-in streak' => ['user_streaks', 'user_id', ['streak_type' => 'login']],
            'terms accepted after signing in' => ['user_legal_acceptances', 'user_id', ['document_id' => 1, 'version_id' => 1, 'version_number' => '1', 'acceptance_method' => 'login_prompt']],
            'sign-in list' => ['activity_log', 'user_id', ['action' => 'login']],
            'sign-in token' => ['personal_access_tokens', 'tokenable_id', ['tokenable_type' => 'App\Models\User', 'name' => 'web', 'token' => 'filled-in-date-test']],
            'kept session' => ['refresh_token_sessions', 'user_id', ['family_hash' => 'filled-in-a', 'jti_hash' => 'filled-in-b', 'issued_at' => $day, 'expires_at' => $day, 'family_expires_at' => $day]],
            'session activity' => ['refresh_session_activity', 'user_id', ['family_hash' => 'filled-in-a', 'last_activity_at' => $day]],
            'passkey' => ['webauthn_credentials', 'user_id', ['credential_id' => 'filled-in-date-test', 'public_key' => 'k', 'user_handle' => 'h']],
            'browser messages' => ['push_subscriptions', 'user_id', ['endpoint' => 'https://example.test/p']],
            'phone messages' => ['fcm_device_tokens', 'user_id', ['token' => 'filled-in-date-test']],
            'message sent' => ['messages', 'sender_id', ['receiver_id' => 1]],
            'comment' => ['comments', 'user_id', ['target_type' => 'post', 'target_id' => 1, 'content' => 'c']],
            'like' => ['likes', 'user_id', ['target_type' => 'post', 'target_id' => 1]],
            'post' => ['feed_posts', 'user_id', ['content' => 'p']],
            'connection asked for' => ['connections', 'requester_id', ['receiver_id' => 1]],
            'review written' => ['reviews', 'reviewer_id', ['receiver_id' => 1, 'rating' => 5]],
        ];
    }

    /** @param array<string, mixed> $row */
    #[DataProvider('proofs')]
    public function test_the_date_stays_when_something_proves_a_sign_in(string $table, string $column, array $row): void
    {
        $id = $this->member();
        $other = $this->member();
        DB::statement('SET FOREIGN_KEY_CHECKS = 0');
        if (\Illuminate\Support\Facades\Schema::hasColumn($table, 'tenant_id')) {
            $row['tenant_id'] = $this->testTenantId;
        }
        DB::table($table)->insert([$column => $id] + $row);

        $this->migrate();

        $this->assertNotNull($this->signInDate($id));
        $this->assertNull($this->signInDate($other), 'one member\'s proof must not count for another');
    }

    public function test_activity_and_finished_welcome_steps_prove_a_sign_in(): void
    {
        $active = $this->member(['last_active_at' => '2026-01-10 10:00:00']);
        $welcomed = $this->member(['onboarding_completed' => 1]);

        $this->migrate();

        $this->assertNotNull($this->signInDate($active));
        $this->assertNotNull($this->signInDate($welcomed));
    }

    public function test_what_staff_can_enter_for_a_member_proves_nothing(): void
    {
        $id = $this->member();
        DB::statement('SET FOREIGN_KEY_CHECKS = 0');
        DB::table('listings')->insert(['tenant_id' => $this->testTenantId, 'user_id' => $id, 'title' => 't', 'description' => 'd', 'type' => 'offer']);
        DB::table('user_legal_acceptances')->insert(['user_id' => $id, 'document_id' => 1, 'version_id' => 1, 'version_number' => '1', 'acceptance_method' => 'registration']);

        $this->migrate();

        $this->assertNull($this->signInDate($id));
    }
}
