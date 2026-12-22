<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\FCMPushService;
use App\Services\WebPushService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Minishlink\WebPush\WebPush;
use Tests\Laravel\TestCase;

/**
 * F-688 (sender safeguard) — a device registration that outlives a suspension,
 * ban or erasure must not keep receiving other members' news. The senders check
 * the account themselves, whatever route closed it.
 */
final class F688PushSkipsClosedAccountsTest extends TestCase
{
    use DatabaseTransactions;

    protected function setUp(): void
    {
        parent::setUp();
        Http::fake(fn ($request) => Http::response(['data' => str_contains($request->url(), 'getReceipts')
            ? array_fill_keys($request->data()['ids'], ['status' => 'ok'])
            : array_map(
                static fn (int $i): array => ['status' => 'ok', 'id' => "e145r3-{$i}"],
                range(1, array_is_list($request->data()) ? count($request->data()) : 1),
            )]));
    }

    /**
     * @dataProvider accounts
     * @param array<string, mixed> $account
     */
    public function test_only_open_accounts_are_sent_to(array $account, bool $sent): void
    {
        $user = $this->memberWithDevices($account);
        $browser = $this->browserSender();

        $phone = FCMPushService::sendToUser((int) $user->id, 'New comment', 'Al commented', ['type' => 'comment']);
        $browser->sendToUser((int) $user->id, 'New comment', 'Al commented', '/feed');

        $this->assertSame($sent ? 1 : 0, $phone['sent']);
        $this->assertSame([], $phone['errors']);
        $this->assertSame($sent, $browser->asked, 'browser push');
    }

    /** @return array<string, array{0: array<string, mixed>, 1: bool}> */
    public static function accounts(): array
    {
        return [
            'active' => [['status' => 'active'], true],
            'waiting for approval' => [['status' => 'pending'], true],
            'staff delegate' => [['status' => 'delegate', 'role' => 'admin', 'password_hash' => null], true],
            'suspended' => [['status' => 'suspended'], false],
            'banned' => [['status' => 'banned'], false],
            'deleted' => [['deleted_at' => '2026-01-01 00:00:00'], false],
            'erased' => [['status' => 'inactive', 'anonymized_at' => '2026-01-01 00:00:00'], false],
        ];
    }

    public function test_a_group_send_leaves_closed_accounts_out(): void
    {
        $open = $this->memberWithDevices(['status' => 'active']);
        $closed = array_map(
            fn (array $a): int => (int) $this->memberWithDevices($a)->id,
            [['status' => 'suspended'], ['status' => 'banned'], ['deleted_at' => now()], ['anonymized_at' => now()]],
        );

        $result = FCMPushService::sendToUsers([(int) $open->id, ...$closed], 'Hello', 'Hello', ['type' => 'announcement']);

        $this->assertSame(1, $result['sent']);
        Http::assertSent(fn ($request): bool => str_contains($request->url(), 'getReceipts')
            || (str_contains($request->body(), 'e145r3-' . $open->id . ']')
                && array_filter($closed, fn (int $id): bool => str_contains($request->body(), "e145r3-{$id}]")) === []));
    }

    private function browserSender(): WebPushService
    {
        return new class extends WebPushService {
            public bool $asked = false;

            protected function createWebPushInstance(): ?WebPush
            {
                $this->asked = true;

                return null;
            }
        };
    }

    /** @param array<string, mixed> $account */
    private function memberWithDevices(array $account): User
    {
        $user = User::factory()->forTenant($this->testTenantId)->create($account + ['status' => 'active']);
        DB::table('fcm_device_tokens')->insert([
            'user_id' => $user->id, 'tenant_id' => $this->testTenantId,
            'token' => 'ExponentPushToken[e145r3-' . $user->id . ']', 'platform' => 'ios',
            'created_at' => now(), 'updated_at' => now(),
        ]);
        DB::table('push_subscriptions')->insert([
            'user_id' => $user->id, 'tenant_id' => $this->testTenantId,
            'endpoint' => 'https://push.example.test/' . $user->id, 'p256dh_key' => 'k', 'auth_key' => 'a',
        ]);
        TenantContext::setById($this->testTenantId);

        return $user;
    }
}
