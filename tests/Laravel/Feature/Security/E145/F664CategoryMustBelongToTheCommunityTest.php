<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E145;

use App\Core\ApiErrorCodes;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * F-664 (E-145 r2-xtenant-02) — a resource, a blog post or a help article may
 * only be filed under a category of the caller's own community.
 *
 * Before: resource store/update (any member), admin blog store/update and
 * help (knowledge base) article store/update saved any category_id, and the
 * lists joined categories with no community condition, so another
 * community's category name was shown. Same class as F-256 (attribute
 * categories), fixed the same way: the write is refused (422, on category_id)
 * and the joins match the record's own community, so rows stored before this
 * fix show no foreign name.
 */
final class F664CategoryMustBelongToTheCommunityTest extends TestCase
{
    use DatabaseTransactions;

    private int $otherTenantId;

    /** @var list<string> files present in the upload directory before the test */
    private array $uploadsBefore = [];

    protected function setUp(): void
    {
        parent::setUp();
        $this->otherTenantId = $this->testTenantId === 1 ? 2 : 1;
        $this->uploadsBefore = $this->uploadedFiles();
    }

    protected function tearDown(): void
    {
        // The upload directory is in the bind-mounted checkout: remove anything
        // a store that succeeded (the control, or the old code) left behind.
        foreach (array_diff($this->uploadedFiles(), $this->uploadsBefore) as $created) {
            @unlink($created);
        }

        parent::tearDown();
    }

    // ---------------------------------------------------------------
    // Resources (any member)
    // ---------------------------------------------------------------

    public function test_a_member_cannot_upload_a_resource_under_another_communitys_category(): void
    {
        $this->enableFeatures(['resources']);
        $foreign = $this->category($this->otherTenantId, 'resource');
        $own = $this->category($this->testTenantId, 'resource');
        Sanctum::actingAs($this->member(), ['*']);

        $title = 'F664 resource ' . bin2hex(random_bytes(4));
        $refused = $this->apiPost('/v2/resources', [
            'title' => $title,
            'category_id' => $foreign,
            'file' => UploadedFile::fake()->createWithContent('f664.txt', "f664\n"),
        ]);

        $refused->assertStatus(422)
            ->assertJsonPath('errors.0.code', ApiErrorCodes::VALIDATION_INVALID_VALUE)
            ->assertJsonPath('errors.0.field', 'category_id');
        $this->assertFalse(
            DB::table('resources')->where('tenant_id', $this->testTenantId)->where('title', $title)->exists(),
            'A refused upload must not be saved'
        );
        $this->assertSame([], array_values(array_diff($this->uploadedFiles(), $this->uploadsBefore)), 'A refused upload must leave no file behind');

        // Control: the community's own category still works.
        $this->apiPost('/v2/resources', [
            'title' => $title . ' own',
            'category_id' => $own,
            'file' => UploadedFile::fake()->createWithContent('f664-own.txt', "f664\n"),
        ])->assertStatus(201);
        $this->assertSame(
            $own,
            (int) DB::table('resources')->where('tenant_id', $this->testTenantId)->where('title', $title . ' own')->value('category_id')
        );
    }

    public function test_a_member_cannot_move_their_resource_into_another_communitys_category(): void
    {
        $this->enableFeatures(['resources']);
        $foreign = $this->category($this->otherTenantId, 'resource');
        $own = $this->category($this->testTenantId, 'resource');
        $member = $this->member();
        Sanctum::actingAs($member, ['*']);
        $resourceId = $this->resource($member->id, null);

        $this->apiPut('/v2/resources/' . $resourceId, ['category_id' => $foreign])
            ->assertStatus(422)
            ->assertJsonPath('errors.0.field', 'category_id');
        $this->assertNull(DB::table('resources')->where('id', $resourceId)->value('category_id'));

        $this->apiPut('/v2/resources/' . $resourceId, ['category_id' => $own])->assertStatus(200);
        $this->assertSame($own, (int) DB::table('resources')->where('id', $resourceId)->value('category_id'));

        // Clearing the category is still allowed.
        $this->apiPut('/v2/resources/' . $resourceId, ['category_id' => ''])->assertStatus(200);
        $this->assertNull(DB::table('resources')->where('id', $resourceId)->value('category_id'));
    }

    public function test_the_resource_library_never_shows_another_communitys_category_name(): void
    {
        $this->enableFeatures(['resources']);
        $foreignName = 'F664 foreign resource category ' . bin2hex(random_bytes(4));
        $foreign = $this->category($this->otherTenantId, 'resource', $foreignName);
        $member = $this->member();
        Sanctum::actingAs($member, ['*']);
        // A row stored before this fix.
        $resourceId = $this->resource($member->id, $foreign);

        $response = $this->apiGet('/v2/resources?resource_id=' . $resourceId)->assertStatus(200);
        $this->assertNotSame([], $response->json('data'));
        foreach ($response->json('data') as $item) {
            $this->assertNull($item['category'] ?? null, 'Another community\'s category was shown');
        }
        $this->assertStringNotContainsString($foreignName, (string) $response->getContent());
    }

    // ---------------------------------------------------------------
    // Blog posts (admins)
    // ---------------------------------------------------------------

    public function test_an_admin_cannot_file_a_blog_post_under_another_communitys_category(): void
    {
        $this->enableFeatures(['blog']);
        $foreign = $this->category($this->otherTenantId, 'blog');
        $own = $this->category($this->testTenantId, 'blog');
        Sanctum::actingAs($this->admin());

        $title = 'F664 blog ' . bin2hex(random_bytes(4));
        $this->apiPost('/v2/admin/blog', ['title' => $title, 'content' => '<p>x</p>', 'category_id' => $foreign])
            ->assertStatus(422)
            ->assertJsonPath('errors.0.code', ApiErrorCodes::VALIDATION_INVALID_VALUE)
            ->assertJsonPath('errors.0.field', 'category_id');
        $this->assertFalse(DB::table('posts')->where('tenant_id', $this->testTenantId)->where('title', $title)->exists());

        $created = $this->apiPost('/v2/admin/blog', ['title' => $title, 'content' => '<p>x</p>', 'category_id' => $own]);
        $created->assertStatus(201);
        $postId = (int) $created->json('data.id');

        $this->apiPut('/v2/admin/blog/' . $postId, ['category_id' => $foreign])
            ->assertStatus(422)
            ->assertJsonPath('errors.0.field', 'category_id');
        $this->assertSame($own, (int) DB::table('posts')->where('id', $postId)->value('category_id'));

        $this->apiPut('/v2/admin/blog/' . $postId, ['category_id' => null])->assertStatus(200);
        $this->assertNull(DB::table('posts')->where('id', $postId)->value('category_id'));
    }

    public function test_the_admin_blog_screens_never_show_another_communitys_category_name(): void
    {
        $this->enableFeatures(['blog']);
        $foreignName = 'F664 foreign blog category ' . bin2hex(random_bytes(4));
        $foreign = $this->category($this->otherTenantId, 'blog', $foreignName);
        $admin = $this->admin();
        Sanctum::actingAs($admin);

        // A row stored before this fix.
        $postId = (int) DB::table('posts')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'author_id' => $admin->id,
            'title' => 'F664 old blog post',
            'slug' => 'f664-old-' . bin2hex(random_bytes(4)),
            'content' => '<p>x</p>',
            'status' => 'draft',
            'category_id' => $foreign,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $show = $this->apiGet('/v2/admin/blog/' . $postId)->assertStatus(200);
        $this->assertNull($show->json('data.category_name'));

        $list = $this->apiGet('/v2/admin/blog?search=' . urlencode('F664 old blog post'))->assertStatus(200);
        $this->assertStringNotContainsString($foreignName, (string) $list->getContent());
    }

    // ---------------------------------------------------------------
    // Help (knowledge base) articles (admins)
    // ---------------------------------------------------------------

    public function test_an_admin_cannot_file_a_help_article_under_another_communitys_category(): void
    {
        $this->enableFeatures(['knowledge_base', 'resources']);
        $foreign = $this->category($this->otherTenantId, 'resource');
        $own = $this->category($this->testTenantId, 'resource');
        Sanctum::actingAs($this->admin());

        $title = 'F664 kb ' . bin2hex(random_bytes(4));
        $this->apiPost('/v2/kb', ['title' => $title, 'content' => '<p>x</p>', 'category_id' => $foreign])
            ->assertStatus(422)
            ->assertJsonPath('errors.0.code', ApiErrorCodes::VALIDATION_INVALID_VALUE)
            ->assertJsonPath('errors.0.field', 'category_id');
        $this->assertFalse(
            DB::table('knowledge_base_articles')->where('tenant_id', $this->testTenantId)->where('title', $title)->exists()
        );

        $created = $this->apiPost('/v2/kb', ['title' => $title, 'content' => '<p>x</p>', 'category_id' => $own]);
        $created->assertStatus(201);
        $articleId = (int) DB::table('knowledge_base_articles')
            ->where('tenant_id', $this->testTenantId)->where('title', $title)->value('id');
        $this->assertSame($own, (int) DB::table('knowledge_base_articles')->where('id', $articleId)->value('category_id'));

        $this->apiPut('/v2/kb/' . $articleId, ['category_id' => $foreign])
            ->assertStatus(422)
            ->assertJsonPath('errors.0.field', 'category_id');
        $this->assertSame($own, (int) DB::table('knowledge_base_articles')->where('id', $articleId)->value('category_id'));

        $this->apiPut('/v2/kb/' . $articleId, ['category_id' => null])->assertStatus(200);
        $this->assertNull(DB::table('knowledge_base_articles')->where('id', $articleId)->value('category_id'));
    }

    public function test_members_never_see_another_communitys_category_name_on_help_articles(): void
    {
        $this->enableFeatures(['knowledge_base', 'resources']);
        $foreignName = 'F664 foreign kb category ' . bin2hex(random_bytes(4));
        $foreign = $this->category($this->otherTenantId, 'resource', $foreignName);
        $admin = $this->admin();

        // A row stored before this fix.
        $title = 'F664 old kb ' . bin2hex(random_bytes(4));
        $articleId = (int) DB::table('knowledge_base_articles')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'title' => $title,
            'slug' => 'f664-old-kb-' . bin2hex(random_bytes(4)),
            'content' => '<p>x</p>',
            'content_type' => 'html',
            'category_id' => $foreign,
            'sort_order' => 0,
            'is_published' => 1,
            'created_by' => $admin->id,
            'views_count' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        Sanctum::actingAs($this->member(), ['*']);
        $list = $this->apiGet('/v2/kb?category_id=' . $foreign)->assertStatus(200);
        $this->assertStringNotContainsString($foreignName, (string) $list->getContent());

        $show = $this->apiGet('/v2/kb/' . $articleId)->assertStatus(200);
        $this->assertStringNotContainsString($foreignName, (string) $show->getContent());
    }

    public function test_the_admin_help_article_list_never_shows_another_communitys_category_name(): void
    {
        // AdminResourcesController::index joined categories on id alone, so a
        // row stored before this fix showed another community's category name
        // to this community's admins.
        $this->enableFeatures(['knowledge_base', 'resources']);
        $foreignName = 'F664 foreign admin kb category ' . bin2hex(random_bytes(4));
        $foreign = $this->category($this->otherTenantId, 'resource', $foreignName);
        $ownName = 'F664 own admin kb category ' . bin2hex(random_bytes(4));
        $own = $this->category($this->testTenantId, 'resource', $ownName);
        $admin = $this->admin();
        foreach ([$foreign, $own] as $i => $categoryId) {
            DB::table('knowledge_base_articles')->insert([
                'tenant_id' => $this->testTenantId,
                'title' => 'F664 admin list ' . $i . ' ' . bin2hex(random_bytes(4)),
                'slug' => 'f664-admin-list-' . bin2hex(random_bytes(5)),
                'content' => '<p>x</p>',
                'content_type' => 'html',
                'category_id' => $categoryId,
                'sort_order' => 0,
                'is_published' => 1,
                'created_by' => $admin->id,
                'views_count' => 0,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        Sanctum::actingAs($admin, ['*']);
        $list = $this->apiGet('/v2/admin/resources?search=F664%20admin%20list&limit=50')->assertStatus(200);
        $this->assertStringNotContainsString($foreignName, (string) $list->getContent());
        $this->assertStringContainsString($ownName, (string) $list->getContent(), 'control: its own category still shows');
    }

    // ---------------------------------------------------------------

    /** @param list<string> $features */
    private function enableFeatures(array $features): void
    {
        $current = DB::table('tenants')->where('id', $this->testTenantId)->value('features');
        $decoded = is_string($current) ? (json_decode($current, true) ?: []) : [];
        foreach ($features as $feature) {
            $decoded[$feature] = true;
        }
        DB::table('tenants')->where('id', $this->testTenantId)->update(['features' => json_encode($decoded)]);
    }

    private function category(int $tenantId, string $type, ?string $name = null): int
    {
        $name ??= 'F664 ' . $type . ' ' . bin2hex(random_bytes(4));

        return (int) DB::table('categories')->insertGetId([
            'tenant_id' => $tenantId,
            'name' => $name,
            'slug' => 'f664-' . $type . '-' . bin2hex(random_bytes(5)),
            'type' => $type,
            'color' => 'red',
            'created_at' => now(),
        ]);
    }

    private function member(): User
    {
        return User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
    }

    private function admin(): User
    {
        return User::factory()->forTenant($this->testTenantId)->admin()->create();
    }

    private function resource(int $userId, ?int $categoryId): int
    {
        return (int) DB::table('resources')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'user_id' => $userId,
            'category_id' => $categoryId,
            'title' => 'F664 existing resource ' . bin2hex(random_bytes(4)),
            'description' => '',
            'file_path' => 'f664-' . bin2hex(random_bytes(8)) . '.txt',
            'file_type' => 'text/plain',
            'file_size' => 5,
            'created_at' => now(),
        ]);
    }

    /** @return list<string> */
    private function uploadedFiles(): array
    {
        $dir = base_path('httpdocs/uploads/' . $this->testTenantId . '/resources');

        return is_dir($dir) ? (glob($dir . '/*') ?: []) : [];
    }
}
