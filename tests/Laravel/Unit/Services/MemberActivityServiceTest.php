<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Unit\Services;

use App\Models\Connection;
use App\Models\FeedPost;
use App\Services\MemberActivityService;
use Illuminate\Support\Facades\DB;
use Mockery;
use Tests\Laravel\TestCase;

/**
 * The hours figures are tested with real rows in
 * Feature/Wallet/HoursGivenMeansHelpGivenTest.
 *
 * @runTestsInSeparateProcesses
 * @preserveGlobalState disabled
 */
class MemberActivityServiceTest extends TestCase
{
    private MemberActivityService $service;
    private $connectionAlias;

    protected function setUp(): void
    {
        parent::setUp();
        $this->connectionAlias = Mockery::mock('alias:' . Connection::class);
        $this->service = new MemberActivityService();
    }

    public function test_getConnectionStats_returns_counts(): void
    {
        $query = Mockery::mock();
        $query->shouldReceive('where')->andReturnSelf();
        $query->shouldReceive('orWhere')->andReturnSelf();
        $query->shouldReceive('count')->andReturn(5);
        $this->connectionAlias->shouldReceive('query')->andReturn($query);

        $pendingQuery = Mockery::mock();
        $pendingQuery->shouldReceive('where')->andReturnSelf();
        $pendingQuery->shouldReceive('count')->andReturn(2);
        $this->connectionAlias->shouldReceive('query')->andReturn($pendingQuery);

        DB::shouldReceive('table')->andReturnSelf();
        DB::shouldReceive('join')->andReturnSelf();
        DB::shouldReceive('where')->andReturnSelf();
        DB::shouldReceive('count')->andReturn(3);

        $result = $this->service->getConnectionStats(1);

        $this->assertArrayHasKey('total_connections', $result);
        $this->assertArrayHasKey('pending_requests', $result);
        $this->assertArrayHasKey('groups_joined', $result);
    }
}
