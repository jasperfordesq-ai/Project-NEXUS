<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E153;

use App\Models\User;
use App\Services\TenantHierarchyService;
use App\Services\TenantProvisioning\TenantPurgeService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Tests\Laravel\Concerns\KeepsUploadsInATemporaryFolder;
use Tests\Laravel\TestCase;

/**
 * E-153 / F-714: a community's picture folder is named after its web name, and a
 * picture stays in it when its owner moves to another community, when an
 * administrator is moved instead of deleted, and when the community changes its
 * web name. Deleting the folder whole took those people's pictures with it.
 */
final class F714CommunityDeletionKeepsOtherPeoplesFilesTest extends TestCase
{
    use DatabaseTransactions;
    use KeepsUploadsInATemporaryFolder;

    protected function setUp(): void
    {
        parent::setUp();
        Http::fake();
        $this->useTemporaryUploadFolders();
    }

    public function test_people_who_stay_keep_their_pictures(): void
    {
        [$id, $slug] = $this->deactivatedCommunity();
        [$other] = $this->deactivatedCommunity();
        [$photo, $photoUrl] = $this->picture($slug, 'profiles');
        $smallerCopy = $this->putFile(substr($photo, strlen($this->uploadSandbox) + 1, -3) . 'webp');
        [$listingPhoto, $listingUrl] = $this->picture($slug, 'listings');
        [$adminPhoto, $adminUrl] = $this->picture($slug, 'profiles', 'png');
        [$leaverPhoto, $leaverUrl] = $this->picture($slug, 'profiles');
        $banner = $this->putFile("httpdocs/uploads/tenants/{$slug}/pages/" . $this->photoName());

        $mover = User::factory()->create(['tenant_id' => $id, 'avatar_url' => $photoUrl]);
        DB::table('listings')->insert([
            'tenant_id' => $id, 'user_id' => $mover->id, 'title' => 'Bread', 'description' => 'Bread', 'type' => 'offer',
            'status' => 'active', 'image_url' => $listingUrl, 'created_at' => now(),
        ]);
        User::factory()->create(['tenant_id' => $id, 'avatar_url' => $leaverUrl]);
        $admin = User::factory()->create(['tenant_id' => $id, 'avatar_url' => $adminUrl, 'is_super_admin' => true]);
        $this->assertSame([], User::moveTenant((int) $mover->id, $other)['failed']);
        $exports = array_map(fn (User $user): string => $this->putFile("storage/exports/nexus_data_export_{$user->id}_20261223_101112.zip"), [$mover, $admin]);

        $preview = TenantPurgeService::purge($id, ['dry_run' => true]);
        $this->assertSame(['count' => 2, 'kept' => 4], array_intersect_key($preview['external']['files'], ['count' => 0, 'kept' => 0]));

        $report = TenantPurgeService::purge($id);

        $this->assertTrue($report['success'], $report['error'] ?? '');
        $this->assertCount(4, $this->stillThere([$photo, $smallerCopy, $listingPhoto, $adminPhoto]));
        $this->assertCount(2, $this->stillThere($exports), 'nor do they lose the copy of their data they asked for');
        $this->assertSame([], $this->stillThere([$leaverPhoto, $banner]));
        $this->assertTrue($report['complete'], 'pictures kept on purpose are not left-overs: ' . json_encode($report['warnings']));
        $this->assertSame(4, $report['external']['files']['kept']);
    }

    /** @return array<string, array{0: string}> */
    public static function waysAnotherCommunityHadTheWebName(): array
    {
        return [
            'it changed to another name' => ['renamed'],
            'it was created with it' => ['created'],
            'its own pictures are in the folder' => ['pictures'],
        ];
    }

    #[\PHPUnit\Framework\Attributes\DataProvider('waysAnotherCommunityHadTheWebName')]
    public function test_a_web_name_another_community_had_before_is_not_emptied(string $how): void
    {
        [$first, $slug] = $this->deactivatedCommunity();
        $picnic = $this->putFile("httpdocs/uploads/tenants/{$slug}/pages/picnic.jpg");
        if ($how === 'renamed') {
            $this->assertTrue(TenantHierarchyService::updateTenant($first, ['slug' => $slug . '-new'])['success']);
        } else {
            DB::table('tenants')->where('id', $first)->update(['slug' => $slug . '-new']);
        }
        if ($how === 'created') {
            DB::table('super_admin_audit_log')->insert([
                'actor_user_id' => 1, 'actor_tenant_id' => 1, 'actor_name' => 'Test', 'actor_email' => 'test@example.org',
                'action_type' => 'tenant_created', 'target_type' => 'tenant', 'target_id' => $first, 'target_name' => 'First',
                'new_values' => json_encode(['parent_id' => 1, 'slug' => $slug]), 'created_at' => now(),
            ]);
        }
        if ($how === 'pictures') {
            [, $eventUrl] = $this->picture($slug, 'events');
            DB::table('blog_posts')->insert([
                'tenant_id' => $first, 'title' => 'Picnic', 'slug' => 'picnic-' . $first, 'content' => 'x',
                'author_id' => User::factory()->create(['tenant_id' => $first])->id, 'featured_image' => $eventUrl, 'created_at' => now(),
            ]);
        }
        [$second] = $this->deactivatedCommunity($slug);
        [$mine, $myUrl] = $this->picture($slug, 'profiles');
        User::factory()->create(['tenant_id' => $second, 'avatar_url' => $myUrl]);

        $report = TenantPurgeService::purge($second);

        $this->assertTrue($report['success'], $report['error'] ?? '');
        $this->assertNotNull(DB::table('tenants')->find($first));
        $this->assertFileExists($picnic);
        $this->assertFileDoesNotExist($mine, 'a file only the deleted community names still goes');
        $this->assertFalse($report['complete'], 'what is left in a shared folder has to be looked at by a person');
        $this->assertStringContainsString("httpdocs/uploads/tenants/{$slug}", implode(' ', $report['files_left']));
        $this->assertStringContainsString('another community', implode(' ', $report['warnings']));
    }

    /** @return array{0: string, 1: string} the file and its web address */
    private function picture(string $slug, string $folder, string $extension = 'jpg'): array
    {
        $url = "/uploads/tenants/{$slug}/{$folder}/" . $this->photoName($extension);

        return [$this->putFile('httpdocs' . $url), $url];
    }
}
