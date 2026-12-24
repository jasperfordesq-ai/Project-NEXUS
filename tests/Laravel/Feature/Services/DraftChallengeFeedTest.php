<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Services;

use App\Core\TenantContext;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * A challenge saved as a draft is not announced (24 Dec 2026). Creating one wrote its title and
 * description to the community feed whatever its status, so every member could read a draft there.
 */
class DraftChallengeFeedTest extends TestCase
{
    use DatabaseTransactions;

    public function test_the_feed_shows_a_challenge_only_while_members_may_see_it(): void
    {
        $features = json_decode((string) DB::table('tenants')->where('id', $this->testTenantId)->value('features'), true) ?: [];
        DB::table('tenants')->where('id', $this->testTenantId)
            ->update(['features' => json_encode(['ideation_challenges' => true] + $features)]);
        TenantContext::setById($this->testTenantId);
        $account = fn (string $role) => User::factory()->forTenant($this->testTenantId)
            ->create(['status' => 'active', 'is_approved' => true, 'role' => $role]);
        [$admin, $member] = [$account('admin'), $account('member')];

        Sanctum::actingAs($admin, ['*']);
        $id = $this->apiPost('/v2/ideation-challenges', [
            'title' => 'Draft feed challenge', 'description' => 'Not ready to be read.', 'status' => 'draft',
        ])->assertStatus(201)->json('data.id');

        Sanctum::actingAs($member, ['*']);
        $shown = [];
        foreach (['draft', 'open', 'closed', 'archived'] as $status) {
            DB::table('ideation_challenges')->where('id', $id)->update(['status' => $status]);
            $feed = $this->apiGet('/v2/feed?type=challenges')->assertOk()->getContent();
            $shown[$status] = str_contains((string) $feed, 'Draft feed challenge');
        }

        $this->assertSame(['draft' => false, 'open' => true, 'closed' => true, 'archived' => false], $shown);
    }
}
