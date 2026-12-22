<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Unit\Services;

use App\Exceptions\PollClosedException;
use App\Exceptions\PollRefusedException;
use App\Models\User;
use App\Services\PollService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/**
 * The service on its own, for callers that are not the poll controllers. What
 * the endpoints answer is in tests/Laravel/Feature/Polls.
 */
class PollServiceTest extends TestCase
{
    use DatabaseTransactions;

    public function test_getById_returns_null_when_not_found(): void
    {
        $this->assertNull(PollService::getById(0));
    }

    public function test_vote_is_stored_once(): void
    {
        [$pollId, $optionId] = $this->poll();
        $voter = $this->member();

        $this->assertTrue(PollService::vote($pollId, $optionId, $voter));
        $this->assertFalse(PollService::vote($pollId, $optionId, $voter));
        $this->assertSame(1, DB::table('poll_votes')->where('poll_id', $pollId)->count());
    }

    public function test_vote_refuses_a_missing_poll_a_foreign_option_and_a_closed_poll(): void
    {
        [$pollId, $optionId] = $this->poll();
        [, $foreign] = $this->poll();
        $voter = $this->member();

        foreach ([[0, $optionId, 'RESOURCE_NOT_FOUND'], [$pollId, $foreign, 'INVALID_OPTION']] as [$id, $option, $code]) {
            try {
                PollService::vote($id, $option, $voter);
                $this->fail("{$code} was accepted");
            } catch (PollRefusedException $e) {
                $this->assertSame($code, $e->errorCode);
            }
        }

        DB::table('polls')->where('id', $pollId)->update(['is_active' => 0]);
        $this->expectException(PollClosedException::class);
        PollService::vote($pollId, $optionId, $voter);
    }

    public function test_only_the_owner_deletes_through_delete(): void
    {
        [$pollId, , $owner] = $this->poll();

        $this->assertFalse(PollService::delete($pollId, $this->member()));
        $this->assertTrue(PollService::delete($pollId, $owner));
        $this->assertFalse(PollService::deletePoll($pollId));
    }

    private function member(): int
    {
        return (int) User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true])->id;
    }

    /** @return array{0: int, 1: int, 2: int} poll, first option, owner */
    private function poll(): array
    {
        $owner = $this->member();
        $pollId = (int) PollService::create($owner, ['question' => 'Q?', 'options' => ['A', 'B']])->id;

        return [$pollId, (int) DB::table('poll_options')->where('poll_id', $pollId)->min('id'), $owner];
    }
}
