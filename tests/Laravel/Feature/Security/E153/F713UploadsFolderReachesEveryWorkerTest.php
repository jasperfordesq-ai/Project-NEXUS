<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E153;

use App\Jobs\PurgeTenantJob;
use App\Models\User;
use App\Services\TenantProvisioning\TenantPurgeService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Tests\Laravel\Concerns\KeepsUploadsInATemporaryFolder;
use Tests\Laravel\TestCase;

/**
 * E-153 / F-713: a deletion ordered on screen runs in the background worker, and
 * that container did not have the uploads folder attached. It saw the image's
 * own empty folder, so it reported that there was nothing to delete.
 */
final class F713UploadsFolderReachesEveryWorkerTest extends TestCase
{
    use DatabaseTransactions;
    use KeepsUploadsInATemporaryFolder;

    /** @return array<string, array{0: string, 1: string, 2: list<string>}> */
    public static function stacks(): array
    {
        return [
            'live' => ['compose.bluegreen.yml', '/var/www/html/httpdocs/uploads', ['app', 'queue', 'scheduler']],
            'development' => ['compose.yml', '/var/www/html/httpdocs/uploads', ['app', 'queue']],
        ];
    }

    /** @param list<string> $services */
    #[\PHPUnit\Framework\Attributes\DataProvider('stacks')]
    public function test_every_container_that_runs_the_platforms_code_has_the_same_uploads_folder(string $file, string $folder, array $services): void
    {
        $volumes = [];
        foreach ($services as $service) {
            $volumes[$service] = $this->volumeMountedAt($file, $service, $folder);
            $this->assertNotNull($volumes[$service], "{$file}: the {$service} container has nothing attached at {$folder}, so it would work on an empty copy.");
        }
        $this->assertCount(1, array_unique($volumes), json_encode($volumes) ?: '');
    }

    public function test_nothing_is_deleted_when_no_uploaded_file_can_be_seen(): void
    {
        Http::fake();
        $this->useTemporaryUploadFolders();
        mkdir("{$this->uploadSandbox}/httpdocs/uploads/tenants");
        [$id, $slug] = $this->deactivatedCommunity();
        [$other, $otherSlug] = $this->deactivatedCommunity();
        $member = User::factory()->create(['tenant_id' => $id, 'avatar_url' => "/uploads/tenants/{$slug}/profiles/" . $this->photoName()]);
        User::factory()->create(['tenant_id' => $other, 'avatar_url' => "/uploads/tenants/{$otherSlug}/profiles/" . $this->photoName()]);

        (new PurgeTenantJob($id))->handle();

        $this->assertNotNull(DB::table('tenants')->find($id), 'it can be ordered again once the folder is attached');
        $this->assertNotNull(DB::table('users')->find($member->id));
        $entry = DB::table('super_admin_audit_log')->where('action_type', 'tenant_purged')->where('target_id', $id)->first();
        $this->assertSame('failed', json_decode((string) $entry->new_values, true)['stage']);
        $this->assertStringContainsString('Nothing was deleted', (string) $entry->description);
        $this->assertStringContainsString('httpdocs/uploads', (string) $entry->description);

        // Attached again: one file of anybody's is enough to tell.
        $this->putFile("httpdocs/uploads/tenants/{$otherSlug}/profiles/" . $this->photoName());
        $this->assertTrue(TenantPurgeService::purge($id)['complete'] ?? false);
    }

    private function volumeMountedAt(string $file, string $service, string $folder): ?string
    {
        $inServices = $inService = false;
        foreach (preg_split('/\R/', (string) file_get_contents(dirname(__DIR__, 5) . '/' . $file)) ?: [] as $line) {
            if (preg_match('/^([A-Za-z0-9_-]+):/', $line, $m) === 1) {
                $inServices = $m[1] === 'services';
            } elseif ($inServices && preg_match('/^  ([A-Za-z0-9_-]+):\s*$/', $line, $m) === 1) {
                $inService = $m[1] === $service;
            } elseif ($inServices && $inService && preg_match('~^\s+-\s*["\']?([A-Za-z0-9_.-]+):' . preg_quote($folder, '~') . '(?::rw)?["\']?\s*(?:#.*)?$~', $line, $m) === 1) {
                return $m[1];
            }
        }

        return null;
    }
}
