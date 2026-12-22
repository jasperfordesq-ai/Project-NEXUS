<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Jobs\CheckExpoPushReceipts;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Tests\Laravel\TestCase;

/**
 * E-145 r3-jobs-14 — one delivery receipt that is not ready must not throw away
 * the answers for every other phone, and only the missing one is asked again.
 */
final class R3Jobs14ArrivedReceiptsAreHandledTest extends TestCase
{
    use DatabaseTransactions;

    public function test_arrived_receipts_are_handled_and_only_missing_ones_are_asked_again(): void
    {
        $this->phone('gone');
        $this->phone('late');
        $asked = [];
        Http::fake(function ($request) use (&$asked) {
            $asked[] = $request->data()['ids'];
            $gone = ['status' => 'error', 'details' => ['error' => 'DeviceNotRegistered']];

            return Http::response(['data' => count($asked) === 1 ? ['t-ok' => ['status' => 'ok'], 't-gone' => $gone] : ['t-late' => $gone]]);
        });
        $job = new CheckExpoPushReceipts(['t-ok' => $this->token('ok'), 't-gone' => $this->token('gone'), 't-late' => $this->token('late')]);

        $first = $this->attempt($job);

        $this->assertStringContainsString('not ready', (string) $first, 'The job must still ask to be retried');
        $this->assertFalse($this->isRegistered('gone'), 'The phone reported gone is still registered');
        $this->assertTrue($this->isRegistered('late'));

        // The member installs the app again before the retry: that registration
        // must not be removed by the old answer.
        $this->phone('gone');
        $second = $this->attempt($job);

        $this->assertNull($second);
        $this->assertSame([['t-ok', 't-gone', 't-late'], ['t-late']], $asked);
        $this->assertTrue($this->isRegistered('gone'));
        $this->assertFalse($this->isRegistered('late'));
    }

    /** One attempt, from the stored payload as a worker reads it. */
    private function attempt(CheckExpoPushReceipts $job): ?string
    {
        try {
            unserialize(serialize($job))->handle();
        } catch (\RuntimeException $e) {
            return $e->getMessage();
        }

        return null;
    }

    private function token(string $name): string
    {
        return "ExponentPushToken[e145r3-{$name}]";
    }

    private function isRegistered(string $name): bool
    {
        return DB::table('fcm_device_tokens')->where('token', $this->token($name))->exists();
    }

    private function phone(string $name): void
    {
        DB::table('fcm_device_tokens')->insert([
            'user_id' => User::factory()->forTenant($this->testTenantId)->create()->id,
            'tenant_id' => $this->testTenantId, 'token' => $this->token($name), 'platform' => 'ios',
            'created_at' => now(), 'updated_at' => now(),
        ]);
    }
}
