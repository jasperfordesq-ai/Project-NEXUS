<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Feature;

use App\Jobs\CreateSupportJiraTicket;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Tests\Laravel\TestCase;

/**
 * A hub can have its own support agent: a report from the hub, or from any
 * community below it, is assigned to that agent instead of the default
 * assignee (support_jira.hub_routes). "Below" is TenantAdminScope's rule —
 * never a parent, never a sibling. Jira is always faked.
 */
class SupportJiraHubRoutingTest extends TestCase
{
    use DatabaseTransactions;

    private const SITE = 'https://helpdesk.example.test';
    private const OWNER = '712020:owner-account-id';
    private const HUB_AGENT = '712020:hub-agent-id';
    private const PARENT_AGENT = '712020:parent-agent-id';
    private const WATCHER = '712020:watcher-account-id';

    private int $topId;
    private int $hubId;
    private int $childId;
    private int $grandchildId;
    private int $siblingId;
    private int $unrelatedId;

    protected function setUp(): void
    {
        parent::setUp();
        // A call the fake Jira does not answer must fail, never reach the network.
        Http::preventStrayRequests();

        // top -> hub -> child -> grandchild; top -> sibling; unrelated root.
        $this->topId = $this->tenant(null, 'Top Network');
        $this->hubId = $this->tenant($this->topId, 'Routing Hub');
        $this->childId = $this->tenant($this->hubId, 'Routing Child');
        $this->grandchildId = $this->tenant($this->childId, 'Routing Grandchild');
        $this->siblingId = $this->tenant($this->topId, 'Routing Sibling');
        $this->unrelatedId = $this->tenant(null, 'Unrelated Community');

        config([
            'support_jira.enabled' => true,
            'support_jira.send_member_email' => false,
            'support_jira.site_url' => self::SITE,
            'support_jira.cloud_id' => '',
            'support_jira.service_desk_id' => '2',
            'support_jira.email' => 'bot@serviceaccount.atlassian.com',
            'support_jira.api_token' => 'token',
            'support_jira.assignee_account_id' => self::OWNER,
            'support_jira.watcher_account_ids' => [],
            'support_jira.hub_routes' => $this->hubId . ':' . self::HUB_AGENT,
            'support_jira.hub_routes_copy_default' => true,
        ]);
    }

    public function test_a_report_from_the_hub_itself_goes_to_the_hub_agent(): void
    {
        $this->fakeJira();

        $this->runJob($this->insertReport($this->hubId));

        $this->assertAssignedTo(self::HUB_AGENT);
        $this->assertNotAssignedTo(self::OWNER);
    }

    public function test_reports_from_communities_below_the_hub_go_to_the_hub_agent(): void
    {
        foreach ([$this->childId, $this->grandchildId] as $tenantId) {
            $this->resetHttp();
            $this->fakeJira();

            $this->runJob($this->insertReport($tenantId));

            $this->assertAssignedTo(self::HUB_AGENT);
        }
    }

    public function test_reports_from_above_or_beside_the_hub_keep_the_default_assignee(): void
    {
        foreach ([$this->topId, $this->siblingId, $this->unrelatedId] as $tenantId) {
            $this->resetHttp();
            $this->fakeJira();

            $this->runJob($this->insertReport($tenantId));

            $this->assertAssignedTo(self::OWNER);
            $this->assertNotAssignedTo(self::HUB_AGENT);
            Http::assertNotSent(fn (Request $r) => $this->labelsOf($r) !== null
                && in_array('hub-' . $this->slugOf($this->hubId), $this->labelsOf($r), true));
        }
    }

    public function test_a_routed_ticket_copies_the_default_assignee_in_as_a_watcher(): void
    {
        config(['support_jira.watcher_account_ids' => [self::WATCHER]]);
        $this->fakeJira();

        $this->runJob($this->insertReport($this->childId));

        $this->assertWatcher(self::OWNER);
        $this->assertWatcher(self::WATCHER);
    }

    public function test_the_default_assignee_is_left_out_when_copying_is_switched_off(): void
    {
        config(['support_jira.hub_routes_copy_default' => false]);
        $this->fakeJira();

        $this->runJob($this->insertReport($this->childId));

        $this->assertAssignedTo(self::HUB_AGENT);
        Http::assertNotSent(fn (Request $r) => str_ends_with($r->url(), '/watchers')
            && $r->body() === json_encode(self::OWNER));
    }

    public function test_an_unrouted_ticket_does_not_add_the_default_assignee_as_a_watcher(): void
    {
        $this->fakeJira();

        $this->runJob($this->insertReport($this->unrelatedId));

        Http::assertNotSent(fn (Request $r) => str_ends_with($r->url(), '/watchers'));
    }

    public function test_a_routed_ticket_is_labelled_with_its_hub_and_says_why_in_the_description(): void
    {
        $this->fakeJira();

        $this->runJob($this->insertReport($this->grandchildId));

        Http::assertSent(fn (Request $r) => $this->labelsOf($r) !== null
            && in_array('hub-' . $this->slugOf($this->hubId), $this->labelsOf($r), true)
            && in_array('tenant-' . $this->slugOf($this->grandchildId), $this->labelsOf($r), true));
        Http::assertSent(fn (Request $r) => str_ends_with($r->url(), '/rest/servicedeskapi/request')
            && str_contains((string) ($r->data()['requestFieldValues']['description'] ?? ''), 'Routed to: Routing Hub support'));
    }

    public function test_if_the_hub_agent_cannot_be_assigned_the_ticket_falls_back_to_the_default_assignee(): void
    {
        $this->fakeJira(refuseAccount: self::HUB_AGENT);

        $reportId = $this->insertReport($this->childId);
        $this->runJob($reportId);

        $this->assertAssignedTo(self::OWNER);
        $row = DB::table('support_reports')->where('id', $reportId)->first();
        $this->assertSame('HELP-60', $row->jira_issue_key);
        $this->assertStringContainsString('Routing Hub', (string) $row->jira_last_error);
    }

    public function test_the_deepest_matching_hub_wins(): void
    {
        config(['support_jira.hub_routes' => $this->topId . ':' . self::PARENT_AGENT . ',' . $this->hubId . ':' . self::HUB_AGENT]);
        $this->fakeJira();
        $this->runJob($this->insertReport($this->grandchildId));
        $this->assertAssignedTo(self::HUB_AGENT);

        $this->resetHttp();
        $this->fakeJira();
        $this->runJob($this->insertReport($this->siblingId));
        $this->assertAssignedTo(self::PARENT_AGENT);
    }

    public function test_empty_or_malformed_routes_keep_todays_behaviour(): void
    {
        foreach (['', 'nonsense', ':' . self::HUB_AGENT, 'abc:' . self::HUB_AGENT, $this->hubId . ':', ' , '] as $routes) {
            $this->resetHttp();
            config(['support_jira.hub_routes' => $routes]);
            $this->fakeJira();

            $this->runJob($this->insertReport($this->childId));

            $this->assertAssignedTo(self::OWNER);
            $this->assertNotAssignedTo(self::HUB_AGENT);
        }
    }

    /** A fresh fake: requests recorded for an earlier report must not satisfy the next assertion. */
    private function resetHttp(): void
    {
        $this->app->forgetInstance(\Illuminate\Http\Client\Factory::class);
        Http::clearResolvedInstances();
        Http::preventStrayRequests();
    }

    private function slugOf(int $tenantId): string
    {
        return (string) DB::table('tenants')->where('id', $tenantId)->value('slug');
    }

    private function runJob(int $reportId): void
    {
        $tenantId = (int) DB::table('support_reports')->where('id', $reportId)->value('tenant_id');
        (new CreateSupportJiraTicket($reportId, $tenantId))->handle();
    }

    private function fakeJira(?string $refuseAccount = null): void
    {
        Http::fake([
            self::SITE . '/rest/servicedeskapi/request' => Http::response(['issueKey' => 'HELP-60'], 201),
            self::SITE . '/rest/api/3/issue/HELP-60/assignee' => fn (Request $r) => ($r->data()['accountId'] ?? null) === $refuseAccount
                ? Http::response(['errorMessages' => ['User cannot be assigned']], 400)
                : Http::response(null, 204),
            self::SITE . '/rest/api/3/issue/HELP-60/watchers' => Http::response(null, 204),
            self::SITE . '/rest/api/3/issue/HELP-60' => Http::response(null, 204),
            self::SITE . '/rest/servicedeskapi/request/HELP-60/attachment' => Http::response(null, 201),
            self::SITE . '/rest/servicedeskapi/servicedesk/2/attachTemporaryFile' => Http::response(['temporaryAttachments' => [['temporaryAttachmentId' => 't1']]], 201),
        ]);
    }

    private function assertAssignedTo(string $accountId): void
    {
        Http::assertSent(fn (Request $r) => $r->method() === 'PUT'
            && str_ends_with($r->url(), '/rest/api/3/issue/HELP-60/assignee')
            && ($r->data()['accountId'] ?? null) === $accountId);
    }

    private function assertNotAssignedTo(string $accountId): void
    {
        Http::assertNotSent(fn (Request $r) => $r->method() === 'PUT'
            && str_ends_with($r->url(), '/rest/api/3/issue/HELP-60/assignee')
            && ($r->data()['accountId'] ?? null) === $accountId);
    }

    private function assertWatcher(string $accountId): void
    {
        Http::assertSent(fn (Request $r) => $r->method() === 'POST'
            && str_ends_with($r->url(), '/rest/api/3/issue/HELP-60/watchers')
            && $r->body() === json_encode($accountId));
    }

    /** @return list<string>|null the labels a field-edit call sets, or null for any other call */
    private function labelsOf(Request $r): ?array
    {
        if ($r->method() !== 'PUT' || !str_ends_with($r->url(), '/rest/api/3/issue/HELP-60')) {
            return null;
        }
        $labels = $r->data()['fields']['labels'] ?? null;

        return is_array($labels) ? $labels : null;
    }

    private function tenant(?int $parentId, string $name): int
    {
        $tenant = Tenant::factory()->create([
            'name' => $name,
            'slug' => \Illuminate\Support\Str::slug($name) . '-' . substr(uniqid('', false), -6),
            'domain' => null,
            'parent_id' => $parentId,
            'depth' => $parentId === null ? 0 : 1,
            'allows_subtenants' => true,
            'is_active' => true,
        ]);
        $id = (int) $tenant->id;
        $parentPath = $parentId === null ? '/' : (string) Tenant::whereKey($parentId)->value('path');
        Tenant::whereKey($id)->update(['path' => $parentPath . $id . '/']);

        return $id;
    }

    private function insertReport(int $tenantId): int
    {
        $member = User::factory()->forTenant($tenantId)->create();

        return (int) DB::table('support_reports')->insertGetId([
            'tenant_id' => $tenantId,
            'user_id' => $member->id,
            'reference' => 'NXR-H-' . strtoupper(bin2hex(random_bytes(4))),
            'source' => 'in_app',
            'request_type' => 'broken',
            'summary' => 'Wallet will not load',
            'description' => 'The wallet page spins for ever when I open it.',
            'impact' => 'minor',
            'status' => 'open',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }
}
