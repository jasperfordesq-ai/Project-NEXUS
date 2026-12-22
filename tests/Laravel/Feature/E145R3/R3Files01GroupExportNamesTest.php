<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Jobs\GenerateGroupDataExport;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\Storage;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * E-145 r3-files-01 (F-616) and r3-files-12 (O-054).
 *
 * The export is built by a queued job, which has no signed-in viewer, so what
 * it may contain has to follow the person who asked for it: a group owner who
 * is not staff gets first names (owner decision O-269) and never learns who
 * reported something; staff get full names and the whole moderation record.
 */
final class R3Files01GroupExportNamesTest extends TestCase
{
    use DatabaseTransactions;

    protected function setUp(): void
    {
        parent::setUp();
        Storage::fake('local');
        Queue::fake();
    }

    public function test_an_ordinary_group_owner_gets_first_names_and_no_reporter(): void
    {
        [$export, $json] = $this->exportAs('member');

        $names = array_column($export['members'], 'name');
        sort($names);
        $this->assertSame(['Mia', 'Olga'], $names);
        $this->assertSame('Mia', $export['discussions'][0]['author']);
        $this->assertStringNotContainsString('Zsurname', $json);

        $this->assertCount(1, $export['moderation']);
        $this->assertSame('spam', $export['moderation'][0]['reason']);
        $this->assertArrayNotHasKey('reported_by', $export['moderation'][0]);
        $this->assertArrayNotHasKey('moderator_notes', $export['moderation'][0]);
        $this->assertStringNotContainsString('STAFFNOTE', $json);
    }

    public function test_staff_who_run_the_group_get_full_names_and_the_whole_record(): void
    {
        foreach (['admin', 'broker'] as $role) {
            [$export] = $this->exportAs($role);

            $names = array_column($export['members'], 'name');
            sort($names);
            $this->assertSame(['Mia Zsurname', 'Olga Zsurname'], $names, $role);
            $this->assertSame('Mia Zsurname', $export['discussions'][0]['author'], $role);
            $this->assertSame('STAFFNOTE', $export['moderation'][0]['moderator_notes'], $role);
            $this->assertNotEmpty($export['moderation'][0]['reported_by'], $role);
        }
    }

    /** @return array{0: array<string, mixed>, 1: string} */
    private function exportAs(string $role): array
    {
        $owner = $this->person('Olga', $role);
        $member = $this->person('Mia', 'member');
        $groupId = (int) DB::table('groups')->insertGetId([
            'tenant_id' => $this->testTenantId, 'owner_id' => $owner->id, 'name' => 'Export ' . uniqid(),
            'description' => 'x', 'visibility' => 'private', 'status' => 'active', 'is_active' => true,
            'created_at' => now(), 'updated_at' => now(),
        ]);
        foreach ([[$owner, 'owner'], [$member, 'member']] as [$user, $groupRole]) {
            DB::table('group_members')->insert([
                'tenant_id' => $this->testTenantId, 'group_id' => $groupId, 'user_id' => $user->id,
                'role' => $groupRole, 'status' => 'active', 'created_at' => now(), 'updated_at' => now(),
            ]);
        }
        DB::table('group_discussions')->insert([
            'tenant_id' => $this->testTenantId, 'group_id' => $groupId, 'user_id' => $member->id,
            'title' => 'Hello', 'created_at' => now(), 'updated_at' => now(),
        ]);
        DB::table('group_content_flags')->insert([
            'tenant_id' => $this->testTenantId, 'content_type' => 'group', 'content_id' => $groupId,
            'reported_by' => $member->id, 'reason' => 'spam', 'moderator_notes' => 'STAFFNOTE',
            'created_at' => now(),
        ]);

        Sanctum::actingAs($owner, ['*']);
        $exportId = (string) $this->apiPost("/v2/groups/{$groupId}/exports")->assertStatus(202)->json('data.id');
        // A queue worker has nobody signed in.
        $this->app['auth']->forgetGuards();
        (new GenerateGroupDataExport($exportId, $this->testTenantId))->handle();

        Sanctum::actingAs($owner, ['*']);
        $json = $this->apiGet("/v2/groups/{$groupId}/exports/{$exportId}/download")->assertStatus(200)->streamedContent();

        return [json_decode($json, true, 512, JSON_THROW_ON_ERROR), $json];
    }

    private function person(string $firstName, string $role): User
    {
        return User::factory()->forTenant($this->testTenantId)->create([
            'first_name' => $firstName, 'last_name' => 'Zsurname', 'name' => $firstName . ' Zsurname',
            'role' => $role, 'status' => 'active', 'is_approved' => true,
        ]);
    }
}
