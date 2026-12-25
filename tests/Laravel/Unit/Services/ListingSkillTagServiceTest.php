<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Unit\Services;

use App\Models\ListingSkillTag;
use App\Services\ListingSkillTagService;
use Illuminate\Support\Facades\DB;
use Mockery;
use Tests\Laravel\TestCase;

/**
 * @runTestsInSeparateProcesses
 * @preserveGlobalState disabled
 */
class ListingSkillTagServiceTest extends TestCase
{
    private ListingSkillTagService $service;
    private $listingSkillTagAlias;

    protected function setUp(): void
    {
        parent::setUp();
        $this->listingSkillTagAlias = Mockery::mock('alias:' . ListingSkillTag::class);
        $this->service = new ListingSkillTagService();
    }

    public function test_setTags_listing_not_found_returns_false(): void
    {
        DB::shouldReceive('table')->with('listings')->andReturnSelf();
        DB::shouldReceive('where')->andReturnSelf();
        DB::shouldReceive('exists')->andReturn(false);

        $this->assertFalse($this->service->setTags(999, ['gardening']));
    }

    public function test_getTags_returns_array(): void
    {
        $this->listingSkillTagAlias->shouldReceive('where')->andReturnSelf();
        $this->listingSkillTagAlias->shouldReceive('orderBy')->andReturnSelf();
        $this->listingSkillTagAlias->shouldReceive('pluck')->andReturn(collect(['cooking', 'gardening']));

        $result = $this->service->getTags(1);
        $this->assertSame(['cooking', 'gardening'], $result);
    }

    public function test_addTag_empty_tag_returns_false(): void
    {
        $this->assertFalse($this->service->addTag(1, ''));
    }

    public function test_addTag_max_tags_reached_returns_false(): void
    {
        $this->listingSkillTagAlias->shouldReceive('where')->andReturnSelf();
        $this->listingSkillTagAlias->shouldReceive('count')->andReturn(10);

        $this->assertFalse($this->service->addTag(1, 'new-tag'));
    }

    public function test_findListingsByTags_empty_tags_returns_empty(): void
    {
        $this->assertSame([], $this->service->findListingsByTags([]));
    }

    // What is suggested, and whose words are left out, is checked against the
    // database in Security/ListingOwnerVisibilityTest.
    public function test_autocompleteTags_short_prefix_returns_empty(): void
    {
        $this->assertSame([], $this->service->autocompleteTags('a'));
    }
}
