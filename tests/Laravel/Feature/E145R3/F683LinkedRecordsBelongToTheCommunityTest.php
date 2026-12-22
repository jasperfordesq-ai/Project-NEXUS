<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Models\Course;
use App\Models\Listing;
use App\Models\User;
use App\Services\ChallengeTemplateService;
use App\Services\CourseService;
use App\Services\GroupExchangeService;
use App\Services\IdeationChallengeService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/** F-683 (E-145 r3-xtenant-06) — a form never stores the number of another community's record. */
final class F683LinkedRecordsBelongToTheCommunityTest extends TestCase
{
    use DatabaseTransactions;

    private User $admin;

    protected function setUp(): void
    {
        parent::setUp();
        $this->admin = User::factory()->forTenant($this->testTenantId)->admin()->create(['status' => 'active', 'is_approved' => true]);
        Sanctum::actingAs($this->admin, ['*']);
    }

    public function test_a_resource_category_parent(): void
    {
        $own = $this->row('resource_categories', $this->testTenantId);
        $id = $this->row('resource_categories', $this->testTenantId);

        $this->apiPut("/v2/resources/categories/{$id}", ['parent_id' => $this->row('resource_categories', 999)])
            ->assertStatus(422)->assertJsonStructure(['errors' => [['details' => ['parent_id']]]]);
        $this->assertNull(DB::table('resource_categories')->where('id', $id)->value('parent_id'));

        $this->apiPut("/v2/resources/categories/{$id}", ['parent_id' => $own])->assertStatus(200);
        $this->assertSame($own, (int) DB::table('resource_categories')->where('id', $id)->value('parent_id'));
        $this->apiPut("/v2/resources/categories/{$id}", ['parent_id' => null])->assertStatus(200);
    }

    public function test_a_help_article_parent(): void
    {
        $foreign = $this->article(999);
        $own = $this->article($this->testTenantId);
        $id = $this->article($this->testTenantId);

        $this->apiPost('/v2/kb', ['title' => 'Child', 'content' => 'x', 'parent_article_id' => $foreign])
            ->assertStatus(422)->assertJsonStructure(['errors' => [['details' => ['parent_article_id']]]]);
        $this->apiPut("/v2/kb/{$id}", ['parent_article_id' => $foreign])
            ->assertStatus(422)->assertJsonStructure(['errors' => [['details' => ['parent_article_id']]]]);
        $this->assertSame(0, DB::table('knowledge_base_articles')->where('parent_article_id', $foreign)->count());

        $this->apiPost('/v2/kb', ['title' => 'Child', 'content' => 'x', 'parent_article_id' => $own])->assertStatus(201);
        $this->apiPut("/v2/kb/{$id}", ['parent_article_id' => $own])->assertStatus(200);
        $this->apiPut("/v2/kb/{$id}", ['parent_article_id' => null])->assertStatus(200);
    }

    public function test_a_challenge_and_a_challenge_template_category(): void
    {
        $foreign = $this->row('challenge_categories', 999);
        $own = $this->row('challenge_categories', $this->testTenantId);
        $challenges = app(IdeationChallengeService::class);
        $templates = app(ChallengeTemplateService::class);
        $challenge = ['title' => 'T', 'description' => 'D'];

        $this->assertRefused('category_id', fn () => $challenges->create($this->admin->id, $challenge + ['category_id' => $foreign]));
        $this->assertRefused('default_category_id', fn () => $templates->create($this->admin->id, ['title' => 'T', 'default_category_id' => $foreign]));

        $challengeId = $challenges->create($this->admin->id, $challenge + ['category_id' => $own]);
        $templateId = (int) $templates->create($this->admin->id, ['title' => 'T', 'default_category_id' => $own]);
        $this->assertRefused('category_id', fn () => $challenges->updateChallenge($challengeId, $this->admin->id, ['category_id' => $foreign]));
        $this->assertRefused('default_category_id', fn () => $templates->update($templateId, $this->admin->id, ['default_category_id' => $foreign]));

        $this->assertSame($own, (int) DB::table('ideation_challenges')->where('id', $challengeId)->value('category_id'));
        $this->assertSame($own, (int) DB::table('challenge_templates')->where('id', $templateId)->value('default_category_id'));
        $this->assertTrue($challenges->updateChallenge($challengeId, $this->admin->id, ['category_id' => null]));
        $this->assertTrue($templates->update($templateId, $this->admin->id, ['default_category_id' => null]));
    }

    public function test_a_course_category(): void
    {
        $foreign = $this->row('course_categories', 999);
        $own = $this->row('course_categories', $this->testTenantId);

        $this->assertRefused('category_id', fn () => CourseService::create($this->admin->id, ['title' => 'T', 'category_id' => $foreign]));

        $course = CourseService::create($this->admin->id, ['title' => 'T', 'category_id' => $own]);
        $this->assertRefused('category_id', fn () => CourseService::update($course, ['category_id' => $foreign]));
        $this->assertSame($own, (int) Course::query()->findOrFail($course->id)->category_id);
        $this->assertNull(CourseService::update($course, ['category_id' => null])->category_id);
    }

    public function test_the_listing_of_a_group_exchange(): void
    {
        $foreignOwner = User::factory()->forTenant(999)->create();
        $foreign = (int) Listing::factory()->forTenant(999)->create(['user_id' => $foreignOwner->id])->id;
        $own = (int) Listing::factory()->forTenant($this->testTenantId)->create(['user_id' => $this->admin->id])->id;
        $service = app(GroupExchangeService::class);
        $data = ['title' => 'T', 'total_hours' => 1];

        $this->assertRefused('listing_id', fn () => $service->create($this->admin->id, $data + ['listing_id' => $foreign]));
        $this->assertSame(0, DB::table('group_exchanges')->where('organizer_id', $this->admin->id)->count());

        $id = (int) $service->create($this->admin->id, $data + ['listing_id' => $own]);
        $this->assertGreaterThan(0, $id);
        $this->assertRefused('listing_id', fn () => $service->update($id, ['listing_id' => $foreign]));
        $this->assertSame($own, (int) DB::table('group_exchanges')->where('id', $id)->value('listing_id'));

        // The organiser can still edit once the listing itself is gone.
        DB::table('group_exchanges')->where('id', $id)->update(['listing_id' => 2_000_000_000]);
        $this->assertTrue($service->update($id, ['title' => 'New', 'listing_id' => 2_000_000_000]));
    }

    public function test_the_segment_and_template_of_a_newsletter(): void
    {
        foreach (['segment_id' => 'newsletter_segments', 'template_id' => 'newsletter_templates'] as $field => $table) {
            $foreign = $this->row($table, 999);
            $own = $this->row($table, $this->testTenantId);
            $body = ['name' => 'N', 'subject' => 'S', 'content' => 'x'];

            $this->apiPost('/v2/admin/newsletters', $body + [$field => $foreign])
                ->assertStatus(422)->assertJsonStructure(['errors' => [['details' => [$field]]]]);
            $this->assertSame(0, DB::table('newsletters')->where($field, $foreign)->count());

            $id = (int) $this->apiPost('/v2/admin/newsletters', $body + [$field => $own])->assertStatus(201)->json('data.id');
            $this->apiPut("/v2/admin/newsletters/{$id}", [$field => $foreign])
                ->assertStatus(422)->assertJsonStructure(['errors' => [['details' => [$field]]]]);
            $this->assertSame($own, (int) DB::table('newsletters')->where('id', $id)->value($field));

        }

        // The template was deleted since (a deleted segment is unlinked by the
        // database): the editor sends the old number back and must still save.
        DB::table('newsletter_templates')->where('id', $own)->delete();
        $this->apiPut("/v2/admin/newsletters/{$id}", ['subject' => 'S2', 'template_id' => $own])->assertStatus(200);
    }

    /** @param callable(): mixed $write */
    private function assertRefused(string $field, callable $write): void
    {
        try {
            $write();
        } catch (ValidationException $e) {
            $this->assertSame([$field], array_keys($e->errors()));

            return;
        }
        $this->fail("Another community's {$field} was accepted.");
    }

    private function row(string $table, int $tenantId): int
    {
        $extra = match ($table) {
            'newsletter_segments' => ['rules' => '{}'],
            'newsletter_templates' => ['subject' => 'S', 'content' => 'x'],
            default => ['slug' => 'f683-' . uniqid()],
        };

        return (int) DB::table($table)->insertGetId(['tenant_id' => $tenantId, 'name' => 'F683 ' . uniqid()] + $extra);
    }

    private function article(int $tenantId): int
    {
        return (int) DB::table('knowledge_base_articles')->insertGetId([
            'tenant_id' => $tenantId, 'title' => 'A', 'slug' => 'f683-' . uniqid(), 'content' => 'x', 'is_published' => 1,
            'created_at' => now(), 'updated_at' => now(),
        ]);
    }
}
