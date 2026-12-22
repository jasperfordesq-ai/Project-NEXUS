<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Core\TenantContext;
use App\Jobs\SendPushNotification;
use App\Models\User;
use App\Services\FCMPushService;
use App\Services\NotificationDispatcher;
use App\Services\WebPushService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Queue;
use Minishlink\WebPush\VAPID;
use Tests\Laravel\TestCase;

/**
 * E-145 r3b-limits-02 — a phone or browser notification must not keep the member
 * waiting. The platform runs PHP inside Apache, where work done "after the
 * response" still holds the connection open, so a web request queues the push.
 */
final class QueuedPushNotificationTest extends TestCase
{
    use DatabaseTransactions;

    /** @var list<array{url: string, body: array<mixed>, options: array<string, mixed>}> */
    private array $requests = [];

    protected function setUp(): void
    {
        parent::setUp();
        Http::fake(function ($request, array $options) {
            // An accepted phone push also books a later receipt check; not a send.
            if (str_contains($request->url(), 'getReceipts')) {
                return Http::response(['data' => array_fill_keys($request->data()['ids'], ['status' => 'ok'])]);
            }
            $this->requests[] = ['url' => $request->url(), 'body' => $request->data(), 'options' => $options];

            return str_contains($request->url(), 'oauth2')
                ? Http::response(['access_token' => 't', 'expires_in' => 3600])
                : Http::response(['data' => ['status' => 'ok', 'id' => 'e145r3-' . count($this->requests)]]);
        });
        config(['services.vapid.public_key' => null, 'services.vapid.private_key' => null]);
    }

    public function test_a_web_request_queues_the_push_instead_of_sending_it(): void
    {
        $user = $this->memberWithPhone();
        Queue::fake();
        $this->actAsAWebRequest();

        NotificationDispatcher::fanOutPush((int) $user->id, 'new_topic', 'hello', '/groups/44', false, ['actor' => 'Al']);
        NotificationDispatcher::fanOutPush((int) $user->id, 'new_topic', 'hello', '/groups/44', false, ['actor' => 'Al']);
        $this->app->terminate();

        $this->assertSame([], $this->requests, 'The push provider was called by the web request');
        // One job (the repeat is dropped), on a queue Horizon works, never retried:
        // a second attempt could notify the same phone twice.
        Queue::assertPushed(SendPushNotification::class, 1);
        Queue::assertPushed(SendPushNotification::class, function (SendPushNotification $job) use ($user): bool {
            $this->assertContains($job->queue, config('horizon.defaults.supervisor-1.queue'));
            $this->assertSame(1, $job->tries);
            $this->assertLessThan(config('queue.connections.redis.retry_after'), $job->timeout);

            return $job->tenantId === $this->testTenantId && $job->userId === (int) $user->id;
        });
    }

    public function test_the_queued_push_is_sent_in_its_own_community_and_the_members_language(): void
    {
        $user = $this->memberWithPhone('de');
        $job = new SendPushNotification(
            $this->testTenantId, (int) $user->id, 'connection_request', 'Titel', 'Inhalt', '/connections', ['actor' => 'Al'],
        );
        TenantContext::reset();
        app()->setLocale('en');

        // As a worker runs it: serialised, with nobody's community in force.
        unserialize(serialize($job))->handle();

        $this->assertNull(TenantContext::currentId());
        $this->assertSame('en', app()->getLocale());
        $this->assertCount(1, $this->requests);
        $sent = json_encode($this->requests[0]['body'], JSON_UNESCAPED_UNICODE);
        $german = trans('notifications.push.connection_request.body', ['actor' => 'Al'], 'de');
        $this->assertNotSame(trans('notifications.push.connection_request.body', ['actor' => 'Al'], 'en'), $german);
        $this->assertStringContainsString('/connections', stripslashes((string) $sent));
        $this->assertStringContainsString($german, (string) $sent);
        $log = DB::table('push_log')->where('user_id', $user->id)->get();
        $this->assertCount(1, $log);
        $this->assertSame($this->testTenantId, (int) $log[0]->tenant_id);
        $this->assertSame('delivered', $log[0]->status);
    }

    public function test_a_web_request_still_sends_when_there_is_no_queue(): void
    {
        $user = $this->memberWithPhone();
        $this->assertSame('sync', config('queue.default'));
        $this->actAsAWebRequest();

        NotificationDispatcher::fanOutPush((int) $user->id, 'new_topic', 'hello', '/groups/44');

        $this->assertCount(1, $this->requests);
        $this->assertSame(1, DB::table('push_log')->where('user_id', $user->id)->count());
    }

    public function test_browser_push_gives_up_quickly(): void
    {
        $keys = VAPID::createVapidKeys();
        config(['services.vapid.public_key' => $keys['publicKey'], 'services.vapid.private_key' => $keys['privateKey']]);

        $webPush = (new \ReflectionMethod(WebPushService::class, 'createWebPushInstance'))->invoke(new WebPushService());
        $client = (new \ReflectionProperty($webPush, 'client'))->getValue($webPush);
        $options = (new \ReflectionProperty($client, 'config'))->getValue($client);

        $this->assertLessThanOrEqual(2, $options['connect_timeout'] ?? INF);
        $this->assertLessThanOrEqual(5, $options['timeout'] ?? INF);
    }

    public function test_the_google_sign_in_for_phone_push_gives_up_quickly(): void
    {
        $key = openssl_pkey_new(['private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA]);
        openssl_pkey_export($key, $pem);
        $file = tempnam(sys_get_temp_dir(), 'e145r3');
        file_put_contents($file, json_encode(['client_email' => 'test@example.test', 'private_key' => $pem]));
        config(['services.fcm.service_account_path' => $file]);
        $token = new \ReflectionProperty(FCMPushService::class, 'accessToken');
        $token->setValue(null, null);

        try {
            $this->assertSame('t', (new \ReflectionMethod(FCMPushService::class, 'getAccessToken'))->invoke(null));
        } finally {
            unlink($file);
            $token->setValue(null, null);
        }

        $this->assertLessThanOrEqual(2, $this->requests[0]['options']['connect_timeout'] ?? INF);
        $this->assertLessThanOrEqual(5, $this->requests[0]['options']['timeout'] ?? INF);
    }

    /** The suite runs in the console, which sends at once; a page request does not. */
    private function actAsAWebRequest(): void
    {
        (new \ReflectionProperty($this->app, 'isRunningInConsole'))->setValue($this->app, false);
    }

    private function memberWithPhone(string $language = 'en'): User
    {
        $user = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active', 'is_approved' => true, 'preferred_language' => $language,
        ]);
        DB::table('fcm_device_tokens')->insert([
            'user_id' => $user->id, 'tenant_id' => $this->testTenantId,
            'token' => 'ExponentPushToken[e145r3-' . $user->id . ']', 'platform' => 'ios',
            'created_at' => now(), 'updated_at' => now(),
        ]);
        TenantContext::setById($this->testTenantId);

        return $user;
    }
}
