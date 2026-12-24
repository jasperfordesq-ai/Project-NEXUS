<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Commands;

use App\Services\TenantHierarchyService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Tests\Laravel\TestCase;

/**
 * What the tests of the made-up demonstration community share: a community
 * with a name of its own, and ways to compare the whole database.
 */
abstract class DemoCommunityTestCase extends TestCase
{
    use DatabaseTransactions;

    /** Rows that have a page of their own: table => what says which page it is. */
    private const PAGES = [
        'users' => 'email', 'listings' => 'title', 'groups' => 'name', 'group_discussions' => 'title',
        'exchange_requests' => "CONCAT(listing_id, ' ', requester_id, ' ', status)",
        'events' => "CONCAT(title, ' ', status)", 'feed_posts' => 'content', 'polls' => 'question', 'ideation_challenges' => 'title',
        'vol_organizations' => 'name', 'vol_opportunities' => 'title', 'job_vacancies' => 'title', 'goals' => 'title', 'posts' => 'title',
        'resources' => 'title', 'knowledge_base_articles' => 'title', 'group_exchanges' => 'title', 'messages' => 'body',
        'match_approvals' => 'listing_id', 'newsletters' => 'subject',
    ];

    protected string $slug;

    protected function setUp(): void
    {
        parent::setUp();

        // A name of its own each time. Uploaded files are cleared by name, so
        // a test must never use the name of the demo kept on this machine.
        $this->slug = 'demo-test-' . bin2hex(random_bytes(4));
    }

    protected function tearDown(): void
    {
        foreach (DB::table('tenants')->where('slug', 'like', $this->slug . '%')->pluck('slug', 'id') as $id => $slug) {
            foreach ($this->uploads((int) $id, $slug) as $folder) {
                File::deleteDirectory($folder);
            }
        }
        parent::tearDown();
    }

    /** @param array<string, mixed> $options */
    protected function refill(array $options = [], ?string $slug = null): int
    {
        // The search index is shared with the development site, so tests leave it alone.
        return Artisan::call('tenant:refill-demo', ['slug' => $slug ?? $this->slug, '--skip-search' => true] + $options);
    }

    protected function fill(?string $slug = null): void
    {
        $this->assertSame(0, $this->refill(['--create' => true], $slug), Artisan::output());
    }

    /** The number of the account with this name in its address. */
    protected function presenter(string $name): int
    {
        return (int) DB::table('users')->where('tenant_id', $this->demoId())->where('email', "{$name}@{$this->slug}.test")->value('id');
    }

    protected function demoId(): int
    {
        return (int) DB::table('tenants')->where('slug', $this->slug)->value('id');
    }

    protected function slugOf(int $tenantId): string
    {
        return (string) DB::table('tenants')->where('id', $tenantId)->value('slug');
    }

    /** @return list<string> every folder that can hold files for one community */
    protected function uploads(int $id, string $slug): array
    {
        return [
            base_path("httpdocs/uploads/tenants/{$slug}"),
            base_path("httpdocs/uploads/{$id}"),
            base_path("httpdocs/uploads/posts/{$id}"),
            base_path("httpdocs/uploads/stories/{$id}"),
            base_path("httpdocs/uploads/insurance/{$id}"),
            storage_path("app/private/podcasts/{$id}"),
            storage_path("app/private/volunteer-credentials/{$id}"),
            storage_path("app/public/tenant_{$id}"),
            storage_path("app/private/message-media/{$id}"),
            storage_path("app/private/groups/{$id}"),
            storage_path("app/private/job-applications/{$id}"),
            storage_path("app/private/volunteer-expenses/{$id}"),
        ];
    }

    protected function ordinaryCommunity(int $parentId = 1): int
    {
        DB::table('tenants')->where('id', $parentId)->update(['allows_subtenants' => 1]);
        $result = TenantHierarchyService::createTenant(['name' => 'An ordinary timebank', 'slug' => 'ordinary-' . bin2hex(random_bytes(4))], $parentId);
        $this->assertTrue($result['success'], $result['error'] ?? '');

        return (int) $result['tenant_id'];
    }

    /** @return array<string, bool> */
    protected function features(int $tenantId): array
    {
        return json_decode((string) DB::table('tenants')->where('id', $tenantId)->value('features'), true);
    }

    /** @return array<string, array<int, string>> table => the number in the address => what is shown there */
    protected function pages(): array
    {
        $pages = [];
        foreach (self::PAGES as $table => $name) {
            $pages[$table] = DB::table($table)->where('tenant_id', $this->demoId())->orderBy('id')->selectRaw("id, {$name} AS name")->pluck('name', 'id')->all();
            $this->assertNotEmpty($pages[$table], $table);
        }
        $pages['challenge_ideas'] = DB::table('challenge_ideas')->whereIn('challenge_id', array_keys($pages['ideation_challenges']))
            ->orderBy('id')->pluck('title', 'id')->all();

        return $pages;
    }

    /** @return array<string, int> rows per table, for one community */
    protected function rowCounts(int $tenantId): array
    {
        $counts = [];
        foreach ($this->tables() as $table => $columns) {
            if (in_array('tenant_id', $columns, true)) {
                $counts[$table] = DB::table($table)->where('tenant_id', $tenantId)->count();
            }
        }
        $counts['challenge_ideas'] = DB::table('challenge_ideas')
            ->whereIn('challenge_id', DB::table('ideation_challenges')->where('tenant_id', $tenantId)->select('id'))->count();

        return array_filter($counts);
    }

    /**
     * A count and a checksum of every row in the database that is not the
     * given community's (null: every row).
     *
     * A few tables have no community column (ideas, votes, menu items). There
     * the rows that existed at the start are compared: `$lastIds` remembers
     * where each of those tables ended, and anything after it is the demo's.
     *
     * @param array<string, int> $lastIds
     * @return array<string, string>
     */
    protected function rowsOfEveryoneBut(?int $tenantId, array &$lastIds = []): array
    {
        $firstTime = $lastIds === [];
        $parts = [];
        foreach ($this->tables() as $table => $columns) {
            $where = '1 = 1';
            if (in_array('tenant_id', $columns, true)) {
                $where = $tenantId === null ? '1 = 1' : "(tenant_id IS NULL OR tenant_id <> {$tenantId})";
            } elseif (in_array('id', $columns, true)) {
                if ($firstTime) {
                    $lastIds[$table] = (int) DB::table($table)->max('id');
                }
                $where = 'id <= ' . $lastIds[$table];
            } else {
                continue;
            }
            $all = implode(', ', array_map(static fn (string $column): string => "`{$column}`", $columns));
            $parts[] = "SELECT '{$table}' AS t, COUNT(*) AS c, COALESCE(BIT_XOR(CRC32(CONCAT_WS('|', {$all}))), 0) AS s FROM `{$table}` WHERE {$where}";
        }

        $sums = [];
        foreach (array_chunk($parts, 40) as $chunk) {
            foreach (DB::select(implode(' UNION ALL ', $chunk)) as $row) {
                $sums[$row->t] = $row->c . ':' . $row->s;
            }
        }

        return $sums;
    }

    /** @return array<string, list<string>> columns of every table in the database */
    protected function tables(): array
    {
        static $tables = null;

        return $tables ??= DB::table('information_schema.COLUMNS as c')
            ->join('information_schema.TABLES as t', fn ($join) => $join->on('t.TABLE_SCHEMA', '=', 'c.TABLE_SCHEMA')->on('t.TABLE_NAME', '=', 'c.TABLE_NAME'))
            ->whereRaw('c.TABLE_SCHEMA = DATABASE()')
            ->where('t.TABLE_TYPE', 'BASE TABLE')
            ->orderBy('c.ORDINAL_POSITION')
            ->get(['c.TABLE_NAME as table_name', 'c.COLUMN_NAME as column_name'])
            ->groupBy('table_name')
            ->map(fn ($rows) => $rows->pluck('column_name')->all())
            ->sortKeys()
            ->all();
    }
}
