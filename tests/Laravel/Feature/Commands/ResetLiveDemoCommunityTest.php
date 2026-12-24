<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Commands;

use App\Console\Commands\ResetLiveDemoCommunity;
use App\Core\TenantContext;
use App\Models\User;
use App\Services\Enterprise\GdprService;
use App\Services\Identity\RegistrationPolicyService;
use App\Services\TokenService;
use App\Services\TotpService;
use App\Services\TwoFactorPolicy;
use App\Services\UserService;
use App\Support\DemoCommunity\DemoCommunityPeople;
use Closure;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Hash;
use OTPHP\TOTP;
use PHPUnit\Framework\Attributes\DataProvider;
use RuntimeException;
use Throwable;

/**
 * `tenant:reset-live-demo` — the demonstration community of the live site.
 *
 * Demo accounts with a published password were once found on the live site
 * (F-398). This command may run there because it cannot do either of the two
 * things that went wrong: it makes no password, and it cannot be pointed at
 * another community. These tests are what keeps that true.
 */
class ResetLiveDemoCommunityTest extends DemoCommunityTestCase
{
    /** Goals are written late: by then everything is cleared and most of it is written again. */
    private const FIRST_GOAL = 'insert into `goals`';

    private bool $asRoot = false;

    /** What the command said the last time. */
    private string $said = '';

    protected function setUp(): void
    {
        parent::setUp();

        // Its one community gets a name of its own for each test. What ships is checked below.
        config(['demo_community.slug' => $this->slug]);
        $this->app['env'] = 'production';

        // The tests themselves may be run by root, so here the answer is set by hand.
        $asRoot = fn (): bool => $this->asRoot;
        $this->app->bind(ResetLiveDemoCommunity::class, static fn (): ResetLiveDemoCommunity => new class($asRoot) extends ResetLiveDemoCommunity
        {
            public function __construct(private readonly Closure $asRoot)
            {
                parent::__construct();
            }

            protected function runsAsRoot(): bool
            {
                return ($this->asRoot)();
            }
        });
    }

    // ------------------------------------------------------- what it can be told

    public function test_it_knows_one_community_and_cannot_be_given_another(): void
    {
        $this->assertSame(['slug' => 'nexus-demo', 'parent_id' => 1], require config_path('demo_community.php'));
        $this->assertStringNotContainsString('env(', (string) file_get_contents(config_path('demo_community.php')), 'A setting on the server must not be able to change it.');

        $takes = $this->app->make(Kernel::class)->all()['tenant:reset-live-demo']->getNativeDefinition();
        $this->assertSame([], $takes->getArguments());
        $this->assertEqualsCanonicalizing(['create', 'dry-run', 'force', 'skip-search'], array_keys($takes->getOptions()));
        foreach ($takes->getOptions() as $option) {
            $this->assertFalse($option->acceptValue(), "--{$option->getName()} is a yes or a no.");
        }
    }

    /** With nobody at the keyboard, as here and in a timed job, no answer counts as no. */
    public function test_on_the_live_site_it_does_nothing_until_somebody_says_yes(): void
    {
        $this->assertSame(1, Artisan::call('tenant:reset-live-demo', ['--create' => true, '--skip-search' => true]));

        $this->assertStringContainsString('cancelled', Artisan::output());
        $this->assertDatabaseMissing('tenants', ['slug' => $this->slug]);
    }

    /** In a folder that root made, the website cannot save a photo. An earlier demonstration had this. */
    public function test_on_the_live_site_it_does_not_run_as_root(): void
    {
        $this->asRoot = true;

        $this->assertSame(1, $this->reset(['--create' => true]));

        $this->assertStringContainsString('-u www-data', $this->said);
        $this->assertDatabaseMissing('tenants', ['slug' => $this->slug]);
    }

    #[DataProvider('namesThatAreNone')]
    public function test_it_does_nothing_without_a_usable_name(mixed $name): void
    {
        config(['demo_community.slug' => $name]);
        $communities = DB::table('tenants')->count();

        $this->assertSame(1, $this->reset(['--create' => true]));

        $this->assertSame($communities, DB::table('tenants')->count());
    }

    /** @return array<string, array{mixed}> */
    public static function namesThatAreNone(): array
    {
        return ['nothing' => [null], 'empty' => [''], 'a path' => ['../uploads'], 'a list' => [['nexus-demo', 'hour-timebank']]];
    }

    // ------------------------------------------------------------- what it makes

    public function test_it_is_made_once_and_only_when_asked(): void
    {
        $communities = DB::table('tenants')->count();

        $this->assertSame(1, $this->reset(), 'It is not there, and nobody asked to make it.');
        $this->assertSame(0, $this->reset(['--create' => true, '--dry-run' => true]));
        $this->assertSame($communities, DB::table('tenants')->count());

        $this->assertSame(0, $this->reset(['--create' => true]), $this->said);
        $this->assertStringContainsString('has been made', $this->said);
        $this->assertStringNotContainsString('signed out', $this->said, 'Nobody was there before.');
        $id = $this->demoId();
        $this->assertDatabaseHas('tenants', ['id' => $id, 'parent_id' => 1, 'is_active' => 1, 'allows_subtenants' => 0]);
        $this->assertTrue(RegistrationPolicyService::getEffectivePolicy($id)['is_closed']);

        $this->assertSame(0, $this->reset(['--create' => true]), $this->said);
        $this->assertStringContainsString('has been cleared', $this->said);
        $this->assertSame([$id, $communities + 1], [$this->demoId(), DB::table('tenants')->count()]);
        $this->assertStringNotContainsString('still there', $this->said, 'Nothing was left over, so there is nothing to warn about.');
    }

    public function test_it_makes_no_password_and_prints_none(): void
    {
        $this->assertSame(0, $this->reset(['--create' => true]), $this->said);
        $id = $this->demoId();

        $this->assertGreaterThan(30, DB::table('users')->where('tenant_id', $id)->count());
        foreach (['password_hash', 'password', 'remember_token', 'reset_token'] as $column) {
            $this->assertSame([], DB::table('users')->where('tenant_id', $id)->whereNotNull($column)->where($column, '<>', '')->pluck('email')->all(), $column);
        }
        foreach (['personal_access_tokens', 'refresh_token_sessions', 'webauthn_credentials', 'user_totp_settings', 'password_resets'] as $table) {
            $this->assertSame(0, DB::table($table)->where('tenant_id', $id)->count(), $table);
        }

        // It says whose password somebody has to set, and nothing that could be one.
        preg_match_all('/\S+@' . preg_quote($this->slug, '/') . '\.test/', $this->said, $named);
        $this->assertEqualsCanonicalizing($this->presenters(), array_map(static fn (string $email): string => trim($email, ',.'), $named[0]));
        $this->assertSame(1, substr_count(strtolower($this->said), 'password'), $this->said);
    }

    // ------------------------------------------------------------ what it refuses

    public function test_it_refuses_a_community_it_did_not_make(): void
    {
        $real = $this->ordinaryCommunity();   // nobody has joined it yet, so only the missing mark says that it is real
        config(['demo_community.slug' => $this->slugOf($real)]);
        $before = $this->rowsOfEveryoneBut(null);

        foreach ([[], ['--create' => true], ['--dry-run' => true]] as $options) {
            $this->assertSame(1, $this->reset($options), $this->said);
            $this->assertStringContainsString('did not make it', $this->said);
        }

        $this->assertSame($before, $this->rowsOfEveryoneBut(null));
    }

    /** "Add a member" is a likely thing to show, with whatever address comes to mind. */
    public function test_an_ordinary_address_stops_it_and_it_says_how_to_put_that_right(): void
    {
        $this->assertSame(0, $this->reset(['--create' => true]), $this->said);
        $id = $this->demoId();
        $added = User::factory()->create(['tenant_id' => $id, 'email' => $this->slug . '@example.org']);
        $before = $this->rowsOfEveryoneBut(null);

        $this->assertSame(1, $this->reset());
        $this->assertStringContainsString('1 account(s) that are not made up', $this->said);
        $this->assertStringContainsString('delete', $this->said);
        $this->assertStringContainsString("@{$this->slug}.test", $this->said);
        $this->assertStringNotContainsString('example.org', $this->said, 'It could be somebody’s real address.');
        $this->assertSame($before, $this->rowsOfEveryoneBut(null));

        TenantContext::setById($id);
        (new GdprService($id))->executeAccountDeletion((int) $added->id);
        $this->assertSame(0, $this->reset(), $this->said);
        $this->assertDatabaseMissing('users', ['id' => $added->id]);
    }

    public function test_it_changes_no_other_community(): void
    {
        $this->app['env'] = 'testing';
        $this->fill($this->slug . '-2');   // a neighbour with rows in every table it writes to or clears
        $this->app['env'] = 'production';
        $lastIds = [];
        $before = $this->rowsOfEveryoneBut(null, $lastIds);

        foreach (['made', 'reset'] as $run) {
            $this->assertSame(0, $this->reset(['--create' => true]), $this->said);
            $this->assertSame($before, $this->rowsOfEveryoneBut($this->demoId(), $lastIds), $run);
        }
    }

    // ------------------------------------------------------------ if it breaks

    public function test_a_reset_that_breaks_half_way_changes_nothing_at_all(): void
    {
        $connection = 'SELECT @@SESSION.sql_mode AS mode, @@SESSION.tx_isolation AS isolation, @@SESSION.foreign_key_checks AS links';
        $settings = DB::selectOne($connection);
        $this->assertSame(0, $this->reset(['--create' => true]), $this->said);
        $this->assertEquals($settings, DB::selectOne($connection));
        $id = $this->demoId();
        $this->givePassword('administrator');
        DB::table('groups')->where('tenant_id', $id)->orderBy('id')->limit(1)->update(['name' => 'Renamed on screen']);
        DB::table('listings')->where('tenant_id', $id)->orderBy('id')->limit(2)->delete();
        $photo = $this->uploads($id, $this->slug)[0] . '/photo.txt';
        File::ensureDirectoryExists(dirname($photo));
        File::put($photo, 'uploaded during a call');
        $guides = File::allFiles(base_path("httpdocs/uploads/{$id}"));
        $before = $this->rowsOfEveryoneBut(null);

        $this->before(self::FIRST_GOAL, static fn () => throw new RuntimeException('The connection was lost.'));

        $this->assertSame('The connection was lost.', $this->whyItBroke());
        $this->assertSame($before, $this->rowsOfEveryoneBut(null));
        $this->assertFileExists($photo);
        $this->assertGreaterThanOrEqual(4, count($guides));
        $this->assertEquals($guides, File::allFiles(base_path("httpdocs/uploads/{$id}")));
        $this->assertEquals($settings, DB::selectOne($connection));

        $this->assertSame(0, $this->reset(), 'Running it again is all it takes.');
        $this->assertDatabaseMissing('groups', ['tenant_id' => $id, 'name' => 'Renamed on screen']);
        $this->assertFileDoesNotExist($photo);
        $this->assertEquals($settings, DB::selectOne($connection));
    }

    /**
     * After a deadlock the database undoes everything so far, and saves each
     * later statement at once. If one of the platform's helpers hides that
     * error, the rest of the reset must not be saved on top of the old content.
     */
    public function test_it_stops_as_soon_as_the_database_has_undone_the_work(): void
    {
        $id = 0;
        $this->before(self::FIRST_GOAL, function () use (&$id): void {
            $id = $this->demoId();
            DB::connection()->getPdo()->exec('ROLLBACK');
            // On the live site the community would still be there, so nothing else would stop the next row.
            DB::connection()->getPdo()->exec('SET SESSION foreign_key_checks = 0');
            $this->before('', static fn () => throw new RuntimeException('It went on writing.'));
        });

        $this->whyItBroke(['--create' => true]);
        $written = DB::table('goals')->where('tenant_id', $id)->delete();
        DB::unprepared('SET SESSION foreign_key_checks = 1');
        // The test's own undo went with the rest, and Laravel still counts the one inside it.
        DB::unprepared('START TRANSACTION');
        while (DB::transactionLevel() > 1) {
            DB::unprepared('SAVEPOINT trans' . DB::transactionLevel());
            DB::rollBack();
        }

        $this->assertGreaterThan(0, $id);
        $this->assertSame(0, $written);
        $this->assertDatabaseMissing('tenants', ['id' => $id]);
    }

    // ------------------------------------------------------------- the sign-ins

    /** How the presenters get their passwords: a person sets them on the member's page. */
    public function test_a_password_set_on_screen_works_and_still_works_after_a_reset(): void
    {
        $this->assertSame(0, $this->reset(['--create' => true]), $this->said);
        $id = $this->demoId();
        $password = 'Aa1-' . bin2hex(random_bytes(10));
        $member = $this->presenter('member2');

        $this->postJson("/api/v2/admin/users/{$member}/password", ['password' => $password], $this->asPlatformTeam())->assertOk();

        sleep(1);   // signing in during the very second a password changes is refused, on purpose
        $signIn = fn () => $this->postJson('/api/auth/login', ['email' => "member2@{$this->slug}.test", 'password' => $password], ['X-Tenant-ID' => (string) $id]);
        $token = (string) $signIn()->assertOk()->assertJsonPath('success', true)->json('access_token');
        $this->assertNotNull(app(TokenService::class)->validateToken($token));

        $this->assertSame(0, $this->reset(), $this->said);
        $this->assertStringNotContainsString("member2@{$this->slug}.test", $this->said, 'It has a password, so nobody has to set one.');
        $this->assertStringContainsString("member@{$this->slug}.test", $this->said, 'This one still has none.');

        $this->assertNull(app(TokenService::class)->validateToken($token), 'A reset signs everybody out.');
        $signIn()->assertOk()->assertJsonPath('success', true)->assertJsonPath('user.id', $member);
    }

    /** On the live site this is the only way in, so none of the six may be refused, the administrators least of all. */
    public function test_the_platform_team_can_set_all_six_passwords_in_a_row(): void
    {
        $this->assertSame(0, $this->reset(['--create' => true]), $this->said);
        $id = $this->demoId();
        $headers = $this->asPlatformTeam();
        $password = [];
        foreach (array_keys(DemoCommunityPeople::PRESENTERS) as $name) {
            $password[$name] = 'Aa1-' . bin2hex(random_bytes(10));
            $this->postJson("/api/v2/admin/users/{$this->presenter($name)}/password", ['password' => $password[$name]], $headers)->assertOk();
        }

        sleep(1);   // signing in during the very second a password changes is refused, on purpose
        foreach ($password as $name => $secret) {
            $answer = $this->postJson('/api/auth/login', ['email' => "{$name}@{$this->slug}.test", 'password' => $secret], ['X-Tenant-ID' => (string) $id])->assertOk();
            // Coordinators and administrators set up a phone code the first time.
            str_starts_with($name, 'member') ? $answer->assertJsonPath('success', true) : $answer->assertJsonPath('requires_2fa_setup', true);
        }

        $this->assertSame(0, $this->reset(), $this->said);
        foreach ($this->presenters() as $address) {
            $this->assertStringNotContainsString($address, $this->said, 'It has a password, so nobody has to set one.');
        }
    }

    public function test_only_what_a_presenter_needs_to_sign_in_is_kept(): void
    {
        $this->assertSame(0, $this->reset(['--create' => true]), $this->said);
        $id = $this->demoId();
        $administrator = $this->presenter('administrator');
        $member = $this->presenter('maureen');
        $hash = [];
        foreach (['administrator', 'maureen'] as $name) {
            $hash[$name] = $this->givePassword($name);
            $this->rememberDevice($this->presenter($name));
        }
        TenantContext::setById($id);
        $secret = TotpService::initializeSetup($administrator)['secret'];
        $this->assertTrue(TotpService::completeSetup($administrator, TOTP::createFromSecret($secret)->now())['success']);
        $spare = DB::table('user_backup_codes')->where('user_id', $administrator)->orderBy('id')->pluck('code_hash')->all();
        $this->assertNotEmpty($spare);
        // During a call somebody changes the account itself.
        DB::table('users')->where('id', $administrator)->update(['email' => "boss@{$this->slug}.test", 'first_name' => 'Boss', 'role' => 'member', 'status' => 'suspended']);

        $this->assertSame(0, $this->reset(), $this->said);

        $this->assertDatabaseHas('users', ['id' => $administrator, 'email' => "administrator@{$this->slug}.test", 'first_name' => 'Philippa',
            'role' => 'admin', 'status' => 'active', 'password_hash' => $hash['administrator'], 'totp_enabled' => 1, 'totp_setup_required' => 0]);
        $this->assertSame($spare, DB::table('user_backup_codes')->where('user_id', $administrator)->orderBy('id')->pluck('code_hash')->all());
        TenantContext::setById($id);
        $this->assertTrue(TotpService::verifyLogin($administrator, TOTP::createFromSecret($secret)->at(time() + 30), $id)['success'], 'The same phone still gives the right code.');

        $this->assertDatabaseHas('users', ['id' => $member, 'email' => "maureen@{$this->slug}.test", 'password_hash' => null]);
        $this->assertSame(0, DB::table('user_trusted_devices')->where('tenant_id', $id)->count(), 'A code is asked for again.');
    }

    public function test_a_presenter_deleted_on_screen_comes_back_and_needs_a_password_again(): void
    {
        $this->assertSame(0, $this->reset(['--create' => true]), $this->said);
        $id = $this->demoId();
        $gone = ['member2' => $this->presenter('member2'), 'member' => $this->presenter('member')];
        array_map($this->givePassword(...), ['member2', 'member', 'coordinator']);

        TenantContext::setById($id);
        (new GdprService($id))->executeAccountDeletion($gone['member2']);   // "Delete" in the member list
        $this->assertTrue(UserService::deleteAccount($gone['member']));      // "Delete my account"
        $this->assertSame(0, $this->reset(), $this->said);

        foreach ($gone as $name => $number) {
            $this->assertDatabaseHas('users', ['id' => $number, 'email' => "{$name}@{$this->slug}.test", 'status' => 'active', 'password_hash' => null]);
            $this->assertStringContainsString("{$name}@{$this->slug}.test", $this->said);
        }
        $this->assertStringNotContainsString("coordinator@{$this->slug}.test", $this->said);
    }

    // --------------------------------------------------------------- helpers

    /** @param array<string, bool> $options */
    private function reset(array $options = []): int
    {
        // The search index is shared with the development site, so tests leave it alone.
        $exit = Artisan::call('tenant:reset-live-demo', ['--force' => true, '--skip-search' => true] + $options);
        $this->said = Artisan::output();   // reading it empties it

        return $exit;
    }

    /** Do something just before the first statement that begins like this. */
    private function before(string $statement, Closure $then): void
    {
        $waiting = true;
        DB::connection()->beforeExecuting(static function (string $query) use ($statement, $then, &$waiting): void {
            if ($waiting && str_starts_with($query, $statement)) {
                $waiting = false;
                $then();
            }
        });
    }

    /** @param array<string, bool> $options */
    private function whyItBroke(array $options = []): string
    {
        try {
            $this->reset($options);
        } catch (Throwable $e) {
            return $e->getMessage();
        }

        return 'It did not break.';
    }

    /** @return list<string> the addresses the presenters sign in with */
    private function presenters(): array
    {
        return array_map(fn (string $name): string => "{$name}@{$this->slug}.test", array_keys(DemoCommunityPeople::PRESENTERS));
    }

    /** @return array<string, string> what a request of the owner's own account carries: from community 1, looking in, phone code just given */
    private function asPlatformTeam(): array
    {
        $owner = User::factory()->create(['tenant_id' => 1, 'role' => 'admin', 'is_super_admin' => 1, 'is_god' => 1, 'status' => 'active']);

        return [
            'X-Tenant-ID' => (string) $this->demoId(),
            'Authorization' => 'Bearer ' . app(TokenService::class)->generateToken($owner->id, 1, TwoFactorPolicy::claims('totp')),
        ];
    }

    private function givePassword(string $name): string
    {
        $hash = Hash::make(bin2hex(random_bytes(12)));
        $this->assertSame(1, DB::table('users')->where('id', $this->presenter($name))->update(['password_hash' => $hash]));

        return $hash;
    }

    private function rememberDevice(int $userId): void
    {
        DB::table('user_trusted_devices')->insert([
            'user_id' => $userId, 'tenant_id' => $this->demoId(), 'device_token_hash' => hash('sha256', $this->slug . $userId),
            'ip_address' => '192.0.2.1', 'expires_at' => now()->addDays(30),
        ]);
    }
}
