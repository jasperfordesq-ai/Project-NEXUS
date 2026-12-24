<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Middleware;

use App\Core\TenantContext;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Route;
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * PHP 8.5 warns when a number too big for a whole number is turned into one, and
 * Laravel makes a warning a server error. PHP 8.2 said nothing, so a silly page
 * number in an address gave the first page.
 */
final class ImpossibleNumbersTest extends TestCase
{
    use DatabaseTransactions;

    protected function setUp(): void
    {
        parent::setUp();
        DB::table('tenants')->where('id', $this->testTenantId)->update([
            'features' => json_encode(['courses' => true, 'podcasts' => true]),
        ]);
        TenantContext::reset();
        TenantContext::setById($this->testTenantId);
        Sanctum::actingAs(User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]), ['*']);
        Route::middleware('api')->post('/api/v2/_numbers', static fn () => ['n' => request()->integer('n'), 'page' => request()->input('page')]);
    }

    private function send(string $json): TestResponse
    {
        return $this->call('POST', '/api/v2/_numbers', [], [], [], $this->transformHeadersToServerVars(
            $this->withTenantHeader(['Accept' => 'application/json', 'Content-Type' => 'application/json']),
        ), $json);
    }

    public function test_a_page_far_past_the_end_of_a_list_is_an_empty_page(): void
    {
        $this->publishACourse('Hedge laying');

        foreach (['9223372036854775807', '99999999999999999999', '1e30'] as $page) {
            $this->apiGet("/v2/courses?page={$page}")->assertOk()->assertJsonCount(0, 'data');
            $this->apiGet("/v2/podcasts?page={$page}")->assertOk()->assertJsonCount(0, 'data');
        }
    }

    public function test_a_page_far_below_zero_is_the_first_page(): void
    {
        $this->publishACourse('Hedge laying');

        $this->apiGet('/v2/courses?page=-9223372036854775808')->assertOk()->assertJsonFragment(['title' => 'Hedge laying']);
        $this->apiGet('/v2/podcasts?page=-9223372036854775808')->assertOk();
    }

    private function publishACourse(string $title): void
    {
        DB::table('courses')->insert([
            'tenant_id' => $this->testTenantId, 'author_user_id' => auth()->id(), 'title' => $title, 'slug' => 'course-' . uniqid(),
            'status' => 'published', 'moderation_status' => 'approved', 'visibility' => 'public',
            'published_at' => now(), 'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    public function test_a_json_number_no_whole_number_can_hold_is_refused(): void
    {
        foreach (['1e30', '-1e30', '1e999', '9223372036854775808'] as $number) {
            $this->send('{"n":' . $number . '}')->assertStatus(422)->assertJsonPath('errors.0.code', 'validation_failed');
            $this->send('{"rows":[{"n":' . $number . '}]}')->assertStatus(422);
        }
    }

    public function test_an_absurd_page_sent_in_a_form(): void
    {
        foreach (['1e30' => 1_000_000, '-1e30' => 1, '7' => '7'] as $sent => $page) {
            $this->post('/api/v2/_numbers', ['page' => (string) $sent], $this->withTenantHeader([]))->assertOk()->assertJsonPath('page', $page);
        }
    }

    /** Browsers send their security reports under a type of their own. */
    public function test_json_sent_under_another_name_is_checked_too(): void
    {
        $send = fn (string $type, string $line): TestResponse => $this->call('POST', '/api/csp-report', [], [], [], $this->transformHeadersToServerVars(
            $this->withTenantHeader(['Accept' => 'application/json', 'Content-Type' => $type]),
        ), ' {"csp-report":{"line-number":' . $line . '}}');

        foreach (['application/csp-report', 'text/plain', ''] as $type) {
            $send($type, '12')->assertNoContent();
            $send($type, '1e30')->assertStatus(422);
        }
    }

    public function test_every_number_that_fits_is_let_through(): void
    {
        foreach (['9223372036854775807' => PHP_INT_MAX, '-9223372036854775808' => PHP_INT_MIN, '9e18' => 9 * 10 ** 18, '2.75' => 2, '"1e30"' => PHP_INT_MAX] as $number => $read) {
            $this->send('{"n":' . $number . '}')->assertOk()->assertJsonPath('n', $read);
        }
        $this->send('[]')->assertOk();
        $this->send('not json')->assertOk();
    }

    public function test_an_admin_list_that_reads_the_page_itself(): void
    {
        Sanctum::actingAs(User::factory()->forTenant($this->testTenantId)->admin()->create(), ['*']);

        foreach (['9223372036854775807', '1e30', '99999999999999999999abc', '1e30x', '-1e30x'] as $page) {
            $this->apiGet("/v2/admin/categories?page={$page}")->assertOk();
        }
    }

    public function test_the_two_lists_on_the_admin_podcast_page(): void
    {
        Sanctum::actingAs(User::factory()->forTenant($this->testTenantId)->admin()->create(), ['*']);

        $this->apiGet('/v2/admin/podcasts?shows_page=9223372036854775807')->assertOk();
        $this->apiGet('/v2/admin/podcasts?episodes_page=9223372036854775807')->assertOk();
    }

    /** The accessible site and the upload forms send a list as JSON inside a text field. */
    public function test_a_number_in_a_list_sent_as_text(): void
    {
        $showId = $this->apiPost('/v2/podcasts', ['title' => 'Impossible chapters', 'visibility' => 'public'])->assertCreated()->json('data.id');
        $episodeId = $this->apiPost("/v2/podcasts/{$showId}/episodes", [
            'title' => 'Chapters',
            'audio_url' => 'https://cdn.example.test/chapters.mp3',
            'chapters' => '[{"title":"Far away","starts_at_seconds":1e30},{"title":"Start","starts_at_seconds":-1e30},{"title":"Later","starts_at_seconds":75.9}]',
        ])->assertCreated()->json('data.id');

        self::assertSame(
            ['Start' => 0, 'Later' => 75, 'Far away' => 2147483647],
            DB::table('podcast_episode_chapters')->where('episode_id', $episodeId)->orderBy('position')->pluck('starts_at_seconds', 'title')->all(),
        );
        $this->apiPost('/v2/stories/highlights', ['title' => 'Impossible story', 'story_ids' => '[1e30]'])->assertCreated();
    }
}
