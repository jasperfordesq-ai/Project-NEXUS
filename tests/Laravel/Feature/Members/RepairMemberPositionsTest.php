<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Members;

use App\Models\User;
use App\Services\GeocodingService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Tests\Laravel\TestCase;

/** members:repair-positions, with a made-up map: nothing here touches the network. */
final class RepairMemberPositionsTest extends TestCase
{
    use DatabaseTransactions;

    /** Town => its places, each as Nominatim gives it: south, north, west, east. */
    private const MAP = [
        'Galway' => [['53.20', '53.35', '-9.15', '-8.95']],
        'Newport' => [['51.50', '51.65', '-3.05', '-2.90'], ['41.40', '41.55', '-71.40', '-71.25']],
        'Ireland' => [['51.2', '55.6', '-11.0', '-5.3']],
    ];

    private bool $mapIsDown = false;

    protected function setUp(): void
    {
        parent::setUp();
        Cache::flush();
        $this->interval(0);
        // Members already in the test database are not part of this; rolled back afterwards.
        DB::table('users')->update(['latitude' => null, 'longitude' => null]);

        Http::fake(function ($request) {
            if ($this->mapIsDown) {
                return Http::response('', 503);
            }
            parse_str((string) parse_url((string) $request->url(), PHP_URL_QUERY), $query);
            $town = (string) $query['q'];
            $boxes = $town === 'Springfield' ? array_fill(0, 40, ['1', '2', '1', '2']) : (self::MAP[$town] ?? []);

            return Http::response(array_map(
                static fn (array $box): array => ['lat' => $box[0], 'lon' => $box[2], 'boundingbox' => $box],
                $boxes
            ));
        });
    }

    protected function tearDown(): void
    {
        $this->interval(1_000_000);
        parent::tearDown();
    }

    public function test_it_reports_a_left_behind_position_and_changes_nothing_by_itself(): void
    {
        $moved = $this->member('Galway', 51.9, -8.47);

        $output = $this->runRepair();

        $this->assertStringContainsString('wrong=1 forgotten=0', $output);
        $this->assertStringContainsString((string) $moved->id, $output);
        $this->assertStringNotContainsString('Galway', $output, 'a town is personal data and is printed only when asked for');
        $details = $this->runRepair(['--details' => true]);
        $this->assertStringContainsString('Galway', $details);
        $this->assertStringContainsString('51.90000000, -8.47000000', $details, 'the way back');
        $this->assertNotNull($this->row($moved)->latitude);
    }

    public function test_apply_forgets_it_and_the_ordinary_lookup_finds_the_new_town(): void
    {
        $moved = $this->member('Galway', 51.9, -8.47, ['geocode_attempted_at' => now()]);
        $copied = $this->listing($moved, 'Galway', 51.9, -8.47);
        $elsewhere = $this->listing($moved, 'Newport', 51.6, -3.0);

        $this->assertStringContainsString('forgotten=1', $this->runRepair(['--apply' => true]));

        $this->assertNull($this->row($moved)->latitude);
        $this->assertNull($this->row($moved)->longitude);
        $this->assertNull(DB::table('listings')->where('id', $copied)->value('latitude'));
        $this->assertNotNull(DB::table('listings')->where('id', $elsewhere)->value('latitude'), 'a listing somewhere else keeps its own place');

        GeocodingService::geocodePendingUsers(500, 30.0);
        $this->assertEqualsWithDelta(53.2, (float) $this->row($moved)->latitude, 0.001);
        $this->assertStringContainsString('wrong=0', $this->runRepair(), 'running it again finds nothing left to do');
    }

    public function test_it_leaves_everyone_alone_who_may_be_right(): void
    {
        $right = [
            'in town' => $this->member('Galway', 53.27, -9.05),
            'just outside it' => $this->member('Galway', 53.40, -9.05),
            'the other place of that name' => $this->member('Newport', 41.49, -71.31),
            'somewhere in a whole country' => $this->member('Ireland', 53.0, -8.0),
            'a town the map does not know' => $this->member('Nowhereville', 51.9, -8.47),
            'a name found too often to tell' => $this->member('Springfield', 51.9, -8.47),
        ];

        $this->assertStringContainsString('checked=6 agree=4 unsure=2 wrong=0 forgotten=0', $this->runRepair(['--apply' => true]));
        foreach ($right as $why => $member) {
            $this->assertNotNull($this->row($member)->latitude, $why);
        }
    }

    public function test_a_position_without_a_town_is_forgotten_without_asking_the_map(): void
    {
        $blank = $this->member('', 51.9, -8.47);
        $none = $this->member('', 51.9, -8.47);
        DB::table('users')->where('id', $none->id)->update(['location' => null]);

        $output = $this->runRepair(['--apply' => true]);

        $this->assertStringContainsString('no town given', $output);
        $this->assertStringContainsString('wrong=2 forgotten=2', $output);
        $this->assertNull($this->row($blank)->latitude);
        $this->assertNull($this->row($none)->latitude);
        Http::assertNothingSent();
    }

    public function test_members_named_in_except_are_left_as_they_are(): void
    {
        $right = $this->member('Galway', 51.9, -8.47);
        $wrong = $this->member('Galway', 51.9, -8.47);

        $this->assertStringContainsString('forgotten=1', $this->runRepair(['--apply' => true, '--except' => "{$right->id}, 1"]));

        $this->assertNotNull($this->row($right)->latitude);
        $this->assertNull($this->row($wrong)->latitude);
        $this->runRepair(['--apply' => true, '--except' => 'all'], 2);
    }

    public function test_a_failing_map_service_changes_nobody_and_says_so(): void
    {
        $members = array_map(fn (int $i): User => $this->member("Town {$i}", 51.9, -8.47), range(1, 5));
        $this->mapIsDown = true;

        $output = $this->runRepair(['--apply' => true], 1);

        $this->assertStringContainsString('checked=0 agree=0 unsure=0 wrong=0 forgotten=0 not_checked=5', $output);
        Http::assertSentCount(3);
        $this->assertNotNull($this->row($members[0])->latitude);
    }

    public function test_a_member_who_moved_after_the_check_is_not_touched(): void
    {
        $member = $this->member('Galway', 51.9, -8.47);
        $wrong = GeocodingService::findMisplacedMembers(10.0)['wrong'];
        DB::table('users')->where('id', $member->id)->update(['location' => 'Newport', 'latitude' => 51.6, 'longitude' => -3.0]);

        $this->assertFalse(GeocodingService::forgetPosition($wrong[0]));
        $this->assertNotNull($this->row($member)->latitude);
    }

    public function test_it_can_be_kept_to_one_community(): void
    {
        $other = (int) DB::table('tenants')->where('id', '<>', $this->testTenantId)->orderBy('id')->value('id');
        $here = $this->member('Galway', 51.9, -8.47);
        $there = $this->member('Galway', 51.9, -8.47, [], $other);

        $this->assertStringContainsString('wrong=1 forgotten=1', $this->runRepair(['--apply' => true, '--tenant' => (string) $this->testTenantId]));
        $this->assertNull($this->row($here)->latitude);
        $this->assertNotNull($this->row($there)->latitude);
    }

    /** @param array<string, mixed> $options */
    private function runRepair(array $options = [], int $exitCode = 0): string
    {
        $this->assertSame($exitCode, Artisan::call('members:repair-positions', $options));

        return Artisan::output();
    }

    /** @param array<string, mixed> $extra */
    private function member(string $town, float $latitude, float $longitude, array $extra = [], ?int $tenantId = null): User
    {
        return User::factory()->forTenant($tenantId ?? $this->testTenantId)
            ->create(['location' => $town, 'latitude' => $latitude, 'longitude' => $longitude, ...$extra]);
    }

    private function listing(User $owner, string $town, float $latitude, float $longitude): int
    {
        return (int) DB::table('listings')->insertGetId([
            'tenant_id' => $owner->tenant_id, 'user_id' => $owner->id, 'title' => 'Lifts', 'description' => 'Lifts to town',
            'type' => 'offer', 'status' => 'active', 'location' => $town, 'latitude' => $latitude, 'longitude' => $longitude,
            'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    private function row(User $member): object
    {
        return DB::table('users')->where('id', $member->id)->first();
    }

    private function interval(int $microseconds): void
    {
        (new \ReflectionProperty(GeocodingService::class, 'minRequestIntervalUs'))->setValue(null, $microseconds);
        (new \ReflectionProperty(GeocodingService::class, 'lastRequestAt'))->setValue(null, null);
    }
}
