<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Events;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\AI\AIServiceFactory;
use App\Services\AI\Contracts\AIProviderInterface;
use App\Services\ListingsDigestService;
use App\Services\TenantSettingsService;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Laravel\Sanctum\Sanctum;
use Mockery;
use ReflectionProperty;
use Tests\Laravel\TestCase;

/**
 * The events in the offers-and-requests email, and those handed to the AI that
 * drafts a newsletter: only what every member may see, a repeating event once,
 * and as a date somebody can sign up for.
 */
final class EventsInRoundUpAndNewsletterDraftTest extends TestCase
{
    use DatabaseTransactions;

    private User $admin;

    protected function setUp(): void
    {
        parent::setUp();
        $this->admin = User::factory()->forTenant($this->testTenantId)->admin()->create(['status' => 'active', 'is_approved' => true]);
        // The lists are short: nothing that was there before may take a place.
        DB::table('events')->where('tenant_id', $this->testTenantId)->where('start_time', '>', now())
            ->update(['start_time' => now()->subDays(3), 'end_time' => now()->subDays(2)]);
    }

    protected function tearDown(): void
    {
        AIServiceFactory::clearCache();
        parent::tearDown();
    }

    public function test_the_email_lists_a_repeating_event_once_and_links_to_its_next_date(): void
    {
        [$template, $dates] = $this->series('Weekly walk', 6);
        $single = $this->event('Book swap', now()->addDays(20));

        self::assertSame([$dates[0], $single], $this->emailed());

        // The first date is over: the series used to vanish from every later email.
        DB::table('events')->whereIn('id', [$template, $dates[0]])->update(['start_time' => now()->subDay(), 'end_time' => now()->subHours(20)]);
        self::assertSame([$dates[1], $single], $this->emailed());

        // Called off or put off: the date that is going ahead.
        DB::table('events')->where('id', $dates[1])->update(['status' => 'cancelled', 'operational_status' => 'postponed']);
        self::assertSame([$dates[2], $single], $this->emailed());
    }

    public function test_the_email_keeps_group_events_and_drafts_out(): void
    {
        [, $dates] = $this->series('Weekly walk', 3);
        DB::table('events')->where('id', $dates[0])->update(['group_id' => $this->group('public')]);
        $this->event('Not ready', now()->addDay(), ['status' => 'draft', 'publication_status' => 'draft']);

        self::assertSame([$dates[1]], $this->emailed());
    }

    /** Saved in UTC; Ireland is an hour ahead of it in summer. */
    public function test_both_give_the_day_and_time_on_the_clock_where_the_event_is(): void
    {
        $this->travelTo(Carbon::parse('2026-07-01 12:00:00', 'UTC'));
        $irish = ['timezone' => 'Europe/Dublin'];
        $this->event('Late supper', Carbon::parse('2026-07-03 23:30:00', 'UTC'), $irish);
        $this->event('All-day fair', Carbon::parse('2026-07-09 23:00:00', 'UTC'), $irish + ['all_day' => 1]);
        // No timezone of its own: the community's.
        app(TenantSettingsService::class)->set($this->testTenantId, 'general.timezone', 'Europe/Dublin');
        $this->event('Older talk', Carbon::parse('2026-07-14 18:00:00', 'UTC'), ['timezone' => null]);

        $html = (string) app(ListingsDigestService::class)->preview($this->testTenantId, $this->admin->id, 'all', CarbonImmutable::now());
        self::assertStringContainsString('Sat 00:30', $html);
        self::assertStringContainsString('Fri · Hall', $html);
        self::assertStringContainsString('Tue 19:00', $html);
        self::assertStringNotContainsString('Fri 23:30', $html);

        $this->toldTheAi($prompt);
        self::assertStringContainsString('"Late supper" on Saturday, 4 July 2026', $prompt);
        self::assertStringContainsString('"All-day fair" on Friday, 10 July 2026', $prompt);
    }

    public function test_a_newsletter_draft_is_given_only_events_every_member_may_see(): void
    {
        $this->event('Open day', now()->addDays(9));
        $this->event('Public group supper', now()->addDays(8), ['group_id' => $this->group('public')]);
        // The administrator belongs to it, but the newsletter goes to everybody.
        $this->event('Private group talk', now()->addDays(1), ['group_id' => $this->group('private')]);
        $this->event('Secret group talk', now()->addDays(1), ['group_id' => $this->group('secret')]);
        $this->event('Unfinished draft', now()->addDays(2), ['status' => 'draft', 'publication_status' => 'draft']);
        $this->event('Waiting for approval', now()->addDays(2), ['status' => 'draft', 'publication_status' => 'pending_review']);
        $this->event('Called off', now()->addDays(3), ['status' => 'cancelled', 'operational_status' => 'cancelled']);
        $this->event('Put off', now()->addDays(3), ['status' => 'cancelled', 'operational_status' => 'postponed']);

        // Saved before these two columns were filled in.
        $this->event('Older event', now()->addDays(10), ['publication_status' => null, 'operational_status' => null]);

        self::assertSame(['Public group supper', 'Open day', 'Older event'], $this->toldTheAi());
    }

    public function test_closed_groups_other_communities_and_hidden_dates_stay_out_of_both(): void
    {
        $closed = $this->group('public');
        DB::table('groups')->where('id', $closed)->update(['status' => 'archived', 'is_active' => 0]);
        $this->event('Closed group walk', now()->addDays(1), ['group_id' => $closed]);
        $this->event('Another community', now()->addDays(1), ['tenant_id' => 999]);
        [, $dates] = $this->series('Weekly walk', 3);
        DB::table('events')->where('id', $dates[0])->update(['group_id' => $this->group('private')]);

        self::assertSame([$dates[1]], $this->emailed());
        self::assertSame(['Weekly walk'], $this->toldTheAi($prompt));
        self::assertStringContainsString(Carbon::parse(DB::table('events')->where('id', $dates[1])->value('start_time'))->isoFormat('LL'), $prompt);
    }

    public function test_a_newsletter_draft_mentions_no_events_where_events_are_switched_off(): void
    {
        $this->event('Open day', now()->addDays(9));
        $features = json_decode((string) DB::table('tenants')->where('id', $this->testTenantId)->value('features'), true) ?: [];
        DB::table('tenants')->where('id', $this->testTenantId)->update(['features' => json_encode(['events' => false] + $features)]);
        TenantContext::setById($this->testTenantId);

        self::assertSame([], $this->toldTheAi());
    }

    public function test_a_newsletter_draft_is_given_a_repeating_event_once(): void
    {
        [$template, $dates] = $this->series('Weekly walk', 8);
        $this->event('Book swap', now()->addDays(40));

        self::assertSame(['Weekly walk', 'Book swap'], $this->toldTheAi($prompt));
        self::assertStringContainsString(Carbon::parse(DB::table('events')->where('id', $dates[0])->value('start_time'))->isoFormat('LL'), $prompt);

        DB::table('events')->whereIn('id', [$template, $dates[0]])->update(['start_time' => now()->subDay(), 'end_time' => now()->subHours(20)]);
        self::assertSame(['Weekly walk', 'Book swap'], $this->toldTheAi($prompt));
        self::assertStringContainsString(Carbon::parse(DB::table('events')->where('id', $dates[1])->value('start_time'))->isoFormat('LL'), $prompt);
    }

    public function test_what_the_ai_is_told_is_not_written_to_the_log(): void
    {
        $this->event('Open day', now()->addDays(9));
        $logged = [];
        Log::listen(static function ($entry) use (&$logged): void {
            $logged[] = $entry->message . json_encode($entry->context);
        });

        self::assertSame(['Open day'], $this->toldTheAi());
        self::assertStringNotContainsString('Open day', implode("\n", $logged));
    }

    /** @return list<int> ids of the events linked from the email */
    private function emailed(): array
    {
        $html = (string) app(ListingsDigestService::class)->preview($this->testTenantId, $this->admin->id, 'all', CarbonImmutable::now());
        preg_match_all('#/events/(\d+)#', $html, $links);

        return array_values(array_unique(array_map('intval', $links[1])));
    }

    /** @return list<string> titles under "Upcoming Events" in what the AI receives */
    private function toldTheAi(?string &$prompt = null): array
    {
        Sanctum::actingAs($this->admin, ['*']);
        foreach (['ai_enabled', 'ai_content_gen_enabled'] as $key) {
            DB::table('ai_settings')->updateOrInsert(['tenant_id' => $this->testTenantId, 'setting_key' => $key], ['setting_value' => '1']);
        }
        AIServiceFactory::clearCache();
        $provider = Mockery::mock(AIProviderInterface::class);
        $provider->shouldReceive('chat')->once()->andReturnUsing(static function (array $messages) use (&$prompt): array {
            $prompt = $messages[1]['content'];

            return ['content' => 'A draft.', 'tokens_input' => 1, 'tokens_output' => 1];
        });
        (new ReflectionProperty(AIServiceFactory::class, 'instances'))->setValue(null, [AIServiceFactory::getDefaultProvider() => $provider]);

        $this->apiPost('/ai/generate/newsletter', ['type' => 'content'])->assertOk()->assertJsonPath('data.content', 'A draft.');

        preg_match('/### Upcoming Events.*?\n(.*?)\n\n/s', (string) $prompt, $section);
        preg_match_all('/^- "(.*?)" on /m', $section[1] ?? '', $titles);

        return $titles[1];
    }

    private function group(string $visibility): int
    {
        $id = (int) DB::table('groups')->insertGetId([
            'tenant_id' => $this->testTenantId, 'owner_id' => $this->admin->id, 'name' => ucfirst($visibility) . ' walkers',
            'description' => 'Walks', 'visibility' => $visibility, 'status' => 'active', 'is_active' => 1, 'created_at' => now(),
        ]);
        DB::table('group_members')->insert([
            'tenant_id' => $this->testTenantId, 'group_id' => $id, 'user_id' => $this->admin->id, 'role' => 'owner', 'status' => 'active', 'created_at' => now(),
        ]);

        return $id;
    }

    /** @return array{0: int, 1: list<int>} the template and its weekly dates, last one saved first */
    private function series(string $title, int $weeks): array
    {
        $template = $this->event($title, now()->addDays(2), ['is_recurring_template' => 1]);
        $dates = [];
        for ($week = $weeks - 1; $week >= 0; $week--) {
            array_unshift($dates, $this->event($title, now()->addDays(2)->addWeeks($week), ['parent_event_id' => $template]));
        }

        return [$template, $dates];
    }

    /** @param array<string,mixed> $with */
    private function event(string $title, Carbon $start, array $with = []): int
    {
        return (int) DB::table('events')->insertGetId($with + [
            'tenant_id' => $this->testTenantId, 'user_id' => $this->admin->id, 'title' => $title, 'description' => 'Tea and a chat.',
            'location' => 'Hall', 'start_time' => $start, 'end_time' => $start->copy()->addHours(2), 'status' => 'active',
            'publication_status' => 'published', 'operational_status' => 'scheduled', 'is_recurring_template' => 0,
            'lifecycle_version' => 1, 'created_at' => now(), 'updated_at' => now(),
        ]);
    }
}
