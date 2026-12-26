<?php

// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E162;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\BlockUserService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/** F-742: job talent search does not show a candidate and an employer who have a block between them to each other. */
final class F742TalentSearchHonoursABlockTest extends TestCase
{
    use DatabaseTransactions;

    public function test_a_candidate_is_hidden_from_an_employer_when_either_of_them_blocked_the_other(): void
    {
        $features = json_decode((string) DB::table('tenants')->where('id', $this->testTenantId)->value('features'), true) ?: [];
        DB::table('tenants')->where('id', $this->testTenantId)->update(['features' => json_encode(['job_vacancies' => true] + $features)]);
        TenantContext::setById($this->testTenantId);
        [$employer, $otherEmployer] = [$this->member(['role' => 'admin']), $this->member(['role' => 'admin'])];
        [$open, $blocker, $blocked] = array_map(fn (): User => $this->member(['resume_searchable' => 1, 'resume_headline' => 'Zorblyn carpenter']), range(1, 3));
        BlockUserService::block($blocker->id, $employer->id);
        BlockUserService::block($employer->id, $blocked->id);

        $seen = $this->ask($employer, '/v2/jobs/talent-search?keywords=Zorblyn')->assertOk()->json('data');
        self::assertSame([$open->id], array_column($seen['items'], 'id'));
        self::assertSame(1, $seen['total']);
        foreach ([$blocker, $blocked] as $hidden) {
            self::assertSame(404, $this->ask($employer, "/v2/jobs/talent-search/{$hidden->id}")->status());
            self::assertSame(200, $this->ask($otherEmployer, "/v2/jobs/talent-search/{$hidden->id}")->status());
        }
        self::assertSame(200, $this->ask($employer, "/v2/jobs/talent-search/{$open->id}")->status());
        self::assertSame(3, $this->ask($otherEmployer, '/v2/jobs/talent-search?keywords=Zorblyn')->json('data.total'));
    }

    private function ask(User $viewer, string $uri): \Illuminate\Testing\TestResponse
    {
        app('auth')->forgetGuards();
        Sanctum::actingAs($viewer, ['*']);

        return $this->apiGet($uri);
    }

    private function member(array $with = []): User
    {
        return User::factory()->forTenant($this->testTenantId)->create($with + ['status' => 'active', 'is_approved' => true]);
    }
}
