<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\TenantProvisioning;

use App\Models\User;
use App\Services\MediaThumbnailService;
use App\Services\TenantHierarchyService;
use App\Services\TenantProvisioning\TenantFiles;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Tests\Laravel\Concerns\KeepsUploadsInATemporaryFolder;
use Tests\Laravel\TestCase;

/** The list of a community's files that a permanent deletion and its preview share (E-153). */
final class TenantFilesTest extends TestCase
{
    use DatabaseTransactions;
    use KeepsUploadsInATemporaryFolder;

    protected function setUp(): void
    {
        parent::setUp();
        Http::fake();
        $this->useTemporaryUploadFolders();
    }

    public function test_the_master_community_has_no_list(): void
    {
        $this->expectException(\InvalidArgumentException::class);
        TenantFiles::of((object) ['id' => 1, 'slug' => 'master']);
    }

    public function test_an_earlier_web_name_is_found_in_the_audit_log(): void
    {
        [$id, $slug] = $this->deactivatedCommunity();
        $old = $this->putFile("httpdocs/uploads/tenants/{$slug}/pages/a.jpg");
        $this->assertTrue(TenantHierarchyService::updateTenant($id, ['slug' => $slug . '-new'])['success']);
        $new = $this->putFile("httpdocs/uploads/tenants/{$slug}-new/pages/b.jpg");

        $files = $this->deleteFiles($id);

        $this->assertSame([], $this->stillThere([$old, $new]));
        $this->assertSame([], $files->left());
    }

    public function test_an_earlier_web_name_nobody_recorded_loses_what_the_records_name_and_is_reported(): void
    {
        [$id, $slug] = $this->deactivatedCommunity();
        $url = "/uploads/tenants/{$slug}-old/blog/" . $this->photoName();
        $named = $this->putFile('httpdocs' . $url);
        $this->blogPost($id, $url);
        $unnamed = $this->putFile("httpdocs/uploads/tenants/{$slug}-old/pages/a.jpg");

        $files = $this->deleteFiles($id);

        $this->assertFileDoesNotExist($named);
        $this->assertFileExists($unnamed);
        $this->assertSame(["{$this->uploadSandbox}/httpdocs/uploads/tenants/{$slug}-old"], $files->left());
        $this->assertStringContainsString('earlier web name', implode(' ', $files->problems()));
    }

    public function test_a_member_who_moved_in_takes_their_own_photo_and_nothing_else_from_the_old_folder(): void
    {
        [$id] = $this->deactivatedCommunity();
        [$other, $otherSlug] = $this->deactivatedCommunity();
        [$photo, $photoUrl] = $this->picture($otherSlug, 'profiles');
        [$shared, $sharedUrl] = $this->picture($otherSlug, 'profiles');
        [$poster, $posterUrl] = $this->picture($otherSlug, 'events');
        $theirs = $this->putFile("httpdocs/uploads/tenants/{$otherSlug}/profiles/" . $this->photoName());
        User::factory()->create(['tenant_id' => $id, 'avatar_url' => $photoUrl]);
        User::factory()->create(['tenant_id' => $id, 'avatar_url' => $sharedUrl]);
        User::factory()->create(['tenant_id' => $other, 'avatar_url' => $sharedUrl]);
        // A pasted address is not a file this community put there.
        $this->blogPost($id, $posterUrl);
        [$masters, $mastersUrl] = $this->picture('master', 'pages');
        $this->blogPost($id, $mastersUrl);

        $files = $this->deleteFiles($id);

        $this->assertFileDoesNotExist($photo);
        $this->assertCount(4, $this->stillThere([$shared, $poster, $theirs, $masters]));
        $this->assertSame([], $files->left());
    }

    public function test_a_photo_in_a_shared_folder_goes_only_when_no_other_community_names_it(): void
    {
        [$id] = $this->deactivatedCommunity();
        [$other] = $this->deactivatedCommunity();
        [$mine, $both, $nobodys, $elsewhere] = array_map(fn (): string => 'uploads/posts/post_' . $this->photoName(), range(1, 4));
        $this->feedPost($id, '/' . $mine);
        $this->feedPost($id, '/' . $both);
        $this->feedPost($other, '/' . $both);
        $this->feedPost($id, 'https://example.org/' . $elsewhere);
        // Attempts to point outside the uploads folder, or at another community's.
        $outside = $this->putFile('httpdocs/index.php');
        $this->feedPost($id, '/uploads/../index.php');
        $this->picture('somebody', 'pages');
        $this->feedPost($id, '/uploads/tenants/../posts/a.jpg');
        $numbered = "uploads/{$other}/resources/" . $this->photoName();
        $this->feedPost($id, '/' . $numbered);
        $paths = array_map(fn (string $path): string => $this->putFile("httpdocs/{$path}"), [$mine, $both, $nobodys, $elsewhere, $numbered]);
        symlink($paths[2], "{$this->uploadSandbox}/httpdocs/uploads/posts/linked.jpg");
        $this->feedPost($id, '/uploads/posts/linked.jpg');

        $files = $this->deleteFiles($id);

        $this->assertSame(["httpdocs/{$both}", "httpdocs/{$nobodys}", "httpdocs/{$elsewhere}", "httpdocs/{$numbered}"], $this->stillThere($paths));
        $this->assertFileExists($outside);
        $this->assertSame([], $files->left(), 'and nobody is sent to look at a folder that is not this community\'s');
    }

    /** An idea has no community number of its own: it belongs to the community of its challenge. */
    public function test_a_picture_in_a_shared_folder_that_an_idea_names_goes_only_when_no_other_community_names_it(): void
    {
        [$id] = $this->deactivatedCommunity();
        [$other] = $this->deactivatedCommunity();
        [$mine, $both, $theirs] = array_map(fn (): string => 'uploads/demo/ideas/' . $this->photoName(), range(1, 3));
        $this->idea($id, '/' . $mine);
        $this->idea($id, '/' . $both);
        $this->idea($other, '/' . $both);
        $this->idea($other, '/' . $theirs);
        $paths = array_map(fn (string $path): string => $this->putFile("httpdocs/{$path}"), [$mine, $both, $theirs]);

        $this->deleteFiles($id);

        $this->assertSame(["httpdocs/{$both}", "httpdocs/{$theirs}"], $this->stillThere($paths));
    }

    public function test_a_community_that_had_the_web_name_before_keeps_the_pictures_of_its_ideas(): void
    {
        [$id, $slug] = $this->deactivatedCommunity();
        [$other] = $this->deactivatedCommunity();
        [$theirs, $theirUrl] = $this->picture($slug, 'ideas');
        [$mine, $myUrl] = $this->picture($slug, 'ideas');
        $this->idea($other, $theirUrl);
        $this->idea($id, $myUrl);

        $files = $this->deleteFiles($id);

        $this->assertFileExists($theirs);
        $this->assertFileDoesNotExist($mine);
        $this->assertStringContainsString('another community uses or has used this web name', implode(' ', $files->problems()));
    }

    /**
     * A table without a community number is easy to forget, and then a picture it
     * names is neither deleted with its community nor kept for another one.
     */
    public function test_every_table_that_can_hold_the_address_of_a_file_is_read(): void
    {
        $holdNone = [
            'federation_topics',            // the name of an icon
            'identity_provider_mappings',   // which sign-in field means what
            'laravel_migration_registry',   // names of code files
            'link_previews',                // pictures on other websites
            'menu_items',                   // the name of an icon
        ];
        $list = new \ReflectionClass(TenantFiles::class);
        $can = DB::table('information_schema.COLUMNS AS c')
            ->join('information_schema.TABLES AS t', fn ($join) => $join->on('t.TABLE_SCHEMA', '=', 'c.TABLE_SCHEMA')->on('t.TABLE_NAME', '=', 'c.TABLE_NAME'))
            ->where('c.TABLE_SCHEMA', DB::getDatabaseName())->where('t.TABLE_TYPE', 'BASE TABLE')
            ->whereIn('c.DATA_TYPE', ['varchar', 'text', 'mediumtext', 'longtext'])
            ->get(['c.TABLE_NAME AS table_name', 'c.COLUMN_NAME AS column_name'])
            ->filter(static fn (object $row): bool => preg_match($list->getConstant('ADDRESS_COLUMN'), $row->column_name) === 1)
            ->pluck('table_name')->unique()->values()->all();
        $this->assertGreaterThan(50, count($can), 'the search itself has stopped working');

        $read = array_keys($list->getMethod('addressColumns')->invoke(null));
        $this->assertSame([], array_values(array_diff($can, $read, $list->getConstant('COPIED_RECORDS'), $holdNone)),
            'If members\' files are named here, add the table to TenantFiles::THROUGH_A_PARENT. If not, add it to the list in this test.');
    }

    public function test_analytics_reports_are_found_by_subscription(): void
    {
        [$id] = $this->deactivatedCommunity();
        [$other] = $this->deactivatedCommunity();
        $mine = $this->putFile("storage/app/private/regional-analytics/{$this->subscription($id)}/2026-11_ab12cd34.pdf");
        $theirs = $this->putFile("storage/app/private/regional-analytics/{$this->subscription($other)}/2026-11_ab12cd34.pdf");

        $this->deleteFiles($id);

        $this->assertFileDoesNotExist($mine);
        $this->assertFileExists($theirs);
    }

    /** Communities without a web name all share the folder called "default". */
    public function test_without_a_web_name_the_shared_default_folder_keeps_what_others_put_there(): void
    {
        [$id] = $this->deactivatedCommunity();
        DB::table('tenants')->where('id', $id)->update(['slug' => null]);
        [$mine, $url] = $this->picture('default', 'profiles');
        [$theirs] = $this->picture('default', 'profiles');
        // The folder the old code would have looked in: another community's real name.
        $lookalike = $this->putFile("httpdocs/uploads/tenants/tenant-{$id}/profiles/a.jpg");
        User::factory()->create(['tenant_id' => $id, 'avatar_url' => $url]);

        $this->deleteFiles($id);

        $this->assertFileDoesNotExist($mine);
        $this->assertCount(2, $this->stillThere([$theirs, $lookalike]));

        // Nor does being called "default" make the folder its own.
        TenantFiles::of((object) ['id' => $id, 'slug' => 'default'])->delete();
        $this->assertFileExists($theirs);
    }

    public function test_an_unsafe_web_name_never_leaves_the_uploads_folder(): void
    {
        [$id] = $this->deactivatedCommunity();
        $outside = $this->putFile('httpdocs/uploads/2/resources/a.pdf');
        foreach (['..', '../2', 'a/../../2', '.', 'a\\b'] as $name) {
            $files = TenantFiles::of((object) ['id' => $id, 'slug' => $name]);
            $files->delete();
            $this->assertFileExists($outside, $name);
            $this->assertStringContainsString('not a safe folder name', implode(' ', $files->problems()), $name);
        }
    }

    public function test_a_link_inside_a_folder_is_removed_without_touching_what_it_points_at(): void
    {
        [$id] = $this->deactivatedCommunity();
        $elsewhere = $this->putFile('elsewhere/a.pdf');
        $this->putFile("storage/app/private/groups/{$id}/7/b.pdf");
        symlink(dirname($elsewhere), "{$this->uploadSandbox}/storage/app/private/groups/{$id}/7/linked");
        symlink($elsewhere, "{$this->uploadSandbox}/storage/app/private/groups/{$id}/c.pdf");

        $files = $this->deleteFiles($id);

        $this->assertFileExists($elsewhere);
        $this->assertDirectoryDoesNotExist("{$this->uploadSandbox}/storage/app/private/groups/{$id}");
        $this->assertSame([], $files->left());
    }

    public function test_podcasts_kept_on_other_storage_go_too_or_are_reported(): void
    {
        [$id] = $this->deactivatedCommunity();
        config()->set('filesystems.disks.s3', ['driver' => 'local', 'root' => "{$this->uploadSandbox}/cloud"]);
        Storage::forgetDisk('s3');
        $this->podcastEpisode($id, 's3');
        $mine = $this->putFile("cloud/podcasts/{$id}/shows/1/episodes/1/audio.mp3");
        $theirs = $this->putFile("cloud/podcasts/{$id}0/shows/1/episodes/1/audio.mp3");

        $this->assertSame([], $this->deleteFiles($id)->left());
        $this->assertFileDoesNotExist($mine);
        $this->assertFileExists($theirs);

        config()->set('filesystems.disks.s3', ['driver' => 'not-set-up']);
        Storage::forgetDisk('s3');
        $this->assertSame(["podcasts/{$id} on the storage called s3"], $this->deleteFiles($id)->left());
    }

    public function test_resized_copies_are_cleared_and_another_communitys_picture_still_shows(): void
    {
        [$id, $slug] = $this->deactivatedCommunity();
        [, $otherSlug] = $this->deactivatedCommunity();
        $thumbnails = app(MediaThumbnailService::class);
        $mine = $this->putFile("httpdocs/uploads/tenants/{$slug}/profiles/" . $this->photoName('png'), $this->png());
        $theirs = $this->putFile("httpdocs/uploads/tenants/{$otherSlug}/profiles/" . $this->photoName('png'), $this->png());
        $copies = [$thumbnails->ensureThumbnail($mine, 96, 96, 'cover'), $thumbnails->ensureThumbnail($theirs, 96, 96, 'cover')];

        $this->deleteFiles($id);

        $this->assertSame([], $this->stillThere([$mine, ...$copies]));
        $this->assertFileExists($theirs);
        $this->assertFileExists($thumbnails->ensureThumbnail($theirs, 96, 96, 'cover'));
    }

    public function test_the_copies_stay_when_no_picture_was_deleted(): void
    {
        [$id] = $this->deactivatedCommunity();
        $this->putFile("storage/app/private/groups/{$id}/7/b.pdf");
        $copy = $this->putFile('storage/app/public/thumbnails/ab/abcd.webp');

        $this->deleteFiles($id);

        $this->assertFileExists($copy);
    }

    private function deleteFiles(int $id): TenantFiles
    {
        $files = TenantFiles::of(DB::table('tenants')->find($id));
        $files->delete();

        return $files;
    }

    /** @return array{0: string, 1: string} the file and its web address */
    private function picture(string $slug, string $folder): array
    {
        $url = "/uploads/tenants/{$slug}/{$folder}/" . $this->photoName();

        return [$this->putFile('httpdocs' . $url), $url];
    }

    private function feedPost(int $tenantId, string $imageUrl): void
    {
        DB::table('feed_posts')->insert([
            'tenant_id' => $tenantId, 'user_id' => User::factory()->create(['tenant_id' => $tenantId])->id,
            'content' => 'x', 'image_url' => $imageUrl, 'created_at' => now(),
        ]);
    }

    private function idea(int $tenantId, string $imageUrl): void
    {
        $member = User::factory()->create(['tenant_id' => $tenantId])->id;
        $challenge = DB::table('ideation_challenges')->insertGetId(['tenant_id' => $tenantId, 'user_id' => $member, 'title' => 'Challenge', 'description' => 'x']);
        DB::table('challenge_ideas')->insert(['challenge_id' => $challenge, 'user_id' => $member, 'title' => 'Idea', 'description' => 'x', 'image_url' => $imageUrl]);
    }

    private function blogPost(int $tenantId, string $image): void
    {
        DB::table('blog_posts')->insert([
            'tenant_id' => $tenantId, 'title' => 'News', 'slug' => 'news-' . bin2hex(random_bytes(4)), 'content' => 'x',
            'author_id' => User::factory()->create(['tenant_id' => $tenantId])->id, 'featured_image' => $image, 'created_at' => now(),
        ]);
    }

    private function subscription(int $tenantId): int
    {
        return (int) DB::table('regional_analytics_subscriptions')->insertGetId([
            'tenant_id' => $tenantId, 'partner_name' => 'Partner', 'partner_type' => 'other', 'contact_email' => 'partner@example.org',
            'billing_email' => 'partner@example.org', 'subscription_token' => bin2hex(random_bytes(16)), 'created_at' => now(),
        ]);
    }

    private function podcastEpisode(int $tenantId, string $disk): void
    {
        $member = User::factory()->create(['tenant_id' => $tenantId])->id;
        $show = DB::table('podcast_shows')->insertGetId(['tenant_id' => $tenantId, 'owner_user_id' => $member, 'title' => 'Show', 'slug' => 'show', 'created_at' => now()]);
        DB::table('podcast_episodes')->insert([
            'tenant_id' => $tenantId, 'show_id' => $show, 'author_user_id' => $member, 'title' => 'One', 'slug' => 'one',
            'audio_url' => '', 'audio_storage_disk' => $disk, 'audio_storage_path' => "podcasts/{$tenantId}/shows/1/episodes/1/audio.mp3", 'created_at' => now(),
        ]);
    }

    private function png(): string
    {
        ob_start();
        imagepng(imagecreatetruecolor(20, 20));

        return (string) ob_get_clean();
    }
}
