<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E153;

use App\Models\User;
use App\Services\TenantProvisioning\TenantPurgeService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Tests\Laravel\Concerns\KeepsUploadsInATemporaryFolder;
use Tests\Laravel\TestCase;

/**
 * E-153 / F-712: deleting a community for good removed one of its upload folders
 * and called the deletion complete. Everything its members had put on the server
 * has to go, nobody else's may, and the preview has to say the same.
 */
final class F712CommunityDeletionRemovesFilesTest extends TestCase
{
    use DatabaseTransactions;
    use KeepsUploadsInATemporaryFolder;

    /** One file as each part of the platform writes it, or used to. Written out here, not read from the code under test. */
    private const PLACES = [
        'httpdocs/uploads/tenants/{slug}/profiles/a.jpg',
        'httpdocs/uploads/tenants/{slug}/profiles/a.webp',
        'httpdocs/uploads/{id}/resources/a.pdf',
        'httpdocs/uploads/{id}/voice_messages/a.webm',
        'httpdocs/uploads/{id}/message_attachments/a.pdf',
        'httpdocs/uploads/posts/{id}/9/a.jpg',
        'httpdocs/uploads/posts/{id}/9/thumbs/a.jpg',
        'httpdocs/uploads/stories/{id}/5/a.webm',
        'httpdocs/uploads/insurance/{id}/5/a.pdf',
        'httpdocs/uploads/team_documents/{id}/7/a.pdf',
        'storage/app/private/message-media/{id}/voice/a.webm',
        'storage/app/private/message-media/{id}/attachments/a.pdf',
        'storage/app/private/groups/{id}/7/a.pdf',
        'storage/app/private/groups/{id}/7/media/a.jpg',
        'storage/app/private/job-applications/{id}/a.pdf',
        'storage/app/private/volunteer-expenses/{id}/a.pdf',
        'storage/app/private/volunteer-credentials/{id}/a.pdf',
        'storage/app/private/caring-paper-onboarding/{id}/a.pdf',
        'storage/app/private/support-reports/{id}/3/a.png',
        'storage/app/private/podcasts/{id}/shows/1/episodes/1/a.mp3',
        'storage/app/private/tenant_{id}/kb_attachments/a.pdf',
        'storage/app/private/tenants/{id}/safeguarding/a.pdf',
        'storage/app/public/tenant_{id}/marketplace/a.jpg',
        'storage/app/public/uploads/marketplace/videos/{id}/a.mp4',
        'storage/app/public/groups/{id}/7/media/a.jpg',
        'public/uploads/insurance/{id}/5/a.pdf',
        'public/uploads/{id}/voice_messages/a.webm',
        'public/uploads/tenants/{slug}/vetting/documents/a.pdf',
        'uploads/team_documents/{id}/7/a.pdf',
    ];

    protected function setUp(): void
    {
        parent::setUp();
        Http::fake();
        $this->useTemporaryUploadFolders();
    }

    public function test_every_file_goes_with_the_community_and_nobody_elses_does(): void
    {
        [$id, $slug] = $this->deactivatedCommunity();
        [$neighbour, $neighbourSlug] = $this->deactivatedCommunity();
        $theirs = $this->fillEveryPlace($id, $slug);
        $others = [
            ...$this->fillEveryPlace($neighbour, $neighbourSlug),
            // Numbers and names that only look like this community's.
            ...$this->fillEveryPlace((int) ($id . '0'), $slug . '-2'),
            ...$this->fillEveryPlace((int) substr((string) $id, 0, -1), 'x' . $slug),
            $this->putFile("httpdocs/uploads/posts/{$neighbour}/{$id}/a.jpg"),
            $this->putFile('httpdocs/uploads/posts/post_' . $this->photoName()),
        ];

        $preview = TenantPurgeService::purge($id, ['dry_run' => true]);

        $this->assertTrue($preview['success'], $preview['error'] ?? '');
        $this->assertSame(count($theirs), $preview['external']['files']['count'] ?? null, 'the preview counts every file');
        $this->assertSame(count($theirs), $preview['external']['files']['bytes'], 'one byte each');
        $this->assertStringContainsString(count($theirs) . ' files', $preview['external']['uploads']);
        $this->assertSame([], $preview['warnings']);
        $this->assertCount(count($theirs), $this->stillThere($theirs), 'a preview deletes nothing');

        $report = TenantPurgeService::purge($id);

        $this->assertTrue($report['success'], $report['error'] ?? '');
        $this->assertSame([], $this->stillThere($theirs));
        $this->assertSame([], array_diff($others, array_filter($others, 'is_file')), 'nobody else loses a file');
        $this->assertDirectoryDoesNotExist("{$this->uploadSandbox}/httpdocs/uploads/{$id}");
        $this->assertTrue($report['complete'], json_encode($report['warnings']) ?: '');
        $this->assertSame([], $report['files_left']);
        $this->assertSame(count($theirs), $report['external']['files']['count']);
        $recorded = json_decode((string) DB::table('super_admin_audit_log')->where('action_type', 'tenant_purged')->where('target_id', $id)->value('new_values'), true);
        $this->assertSame('completed', $recorded['stage']);
        $this->assertSame(count($theirs), $recorded['files_deleted']);
    }

    public function test_a_place_that_cannot_be_emptied_is_named_and_the_result_says_incomplete(): void
    {
        [$id] = $this->deactivatedCommunity();
        $elsewhere = $this->putFile('elsewhere/not-this-communitys.pdf');
        $gone = $this->putFile("storage/app/private/job-applications/{$id}/a.pdf");
        mkdir("{$this->uploadSandbox}/storage/app/private/groups");
        // A link is never followed: what it points at may be anybody's.
        symlink(dirname($elsewhere), $link = "{$this->uploadSandbox}/storage/app/private/groups/{$id}");

        $preview = TenantPurgeService::purge($id, ['dry_run' => true]);
        $this->assertStringContainsString($link, implode(' ', $preview['warnings']));

        $this->artisan('tenant:purge', ['id' => $id, '--force' => true])
            ->expectsOutputToContain($link)
            ->expectsOutputToContain('Purge INCOMPLETE — some rows or files could not be deleted')
            ->assertSuccessful();

        $this->assertFileExists($elsewhere);
        $this->assertFileDoesNotExist($gone);
        $entry = DB::table('super_admin_audit_log')->where('action_type', 'tenant_purged')->where('target_id', $id)->first();
        $this->assertSame('incomplete', json_decode((string) $entry->new_values, true)['stage']);
        $this->assertSame([$link], json_decode((string) $entry->new_values, true)['files_left']);
        $this->assertStringContainsString($link, (string) $entry->description);
    }

    public function test_the_members_data_exports_and_shared_folder_photos_go_too(): void
    {
        [$id] = $this->deactivatedCommunity();
        $member = User::factory()->create(['tenant_id' => $id]);
        $photo = 'uploads/posts/post_' . $this->photoName();
        DB::table('feed_posts')->insert(['tenant_id' => $id, 'user_id' => $member->id, 'content' => 'x', 'image_url' => '/' . $photo, 'created_at' => now()]);
        $files = [
            $this->putFile("storage/exports/nexus_data_export_{$member->id}_20261223_101112.zip"),
            $this->putFile("storage/exports/gdpr/{$member->id}_1766484672/data.json"),
            $this->putFile("storage/uploads/users/{$member->id}/a.jpg"),
            $this->putFile('httpdocs/' . $photo),
        ];
        // Another member's export, and one whose number only starts the same.
        $others = [
            $this->putFile('storage/exports/nexus_data_export_' . ($member->id + 1) . '_20261223_101112.zip'),
            $this->putFile("storage/exports/nexus_data_export_{$member->id}0_20261223_101112.zip"),
            $this->putFile("storage/uploads/users/{$member->id}0/a.jpg"),
        ];

        $report = TenantPurgeService::purge($id);

        $this->assertSame([], $this->stillThere($files));
        $this->assertCount(count($others), $this->stillThere($others));
        $this->assertTrue($report['complete'], json_encode($report['warnings']) ?: '');
    }

    /** @return list<string> */
    private function fillEveryPlace(int $id, string $slug): array
    {
        return array_map(
            fn (string $place): string => $this->putFile(strtr($place, ['{id}' => (string) $id, '{slug}' => $slug])),
            self::PLACES,
        );
    }
}
