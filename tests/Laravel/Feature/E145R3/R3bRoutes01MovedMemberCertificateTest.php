<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Core\TenantContext;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Queue;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/** E-145 r3b-routes-01 — a member who has moved community still gets the certificate they earned. */
final class R3bRoutes01MovedMemberCertificateTest extends TestCase
{
    use DatabaseTransactions;

    public function test_the_certificate_belongs_to_the_community_of_the_course(): void
    {
        Queue::fake();
        Mail::fake();
        DB::table('tenants')->whereIn('id', [$this->testTenantId, 999])->update(['features' => json_encode(['courses' => true])]);
        TenantContext::reset();
        TenantContext::setById($this->testTenantId);

        $author = User::factory()->forTenant(999)->create();
        $member = User::factory()->forTenant(999)->create([
            'first_name' => 'Morag', 'last_name' => 'Finisher', 'status' => 'active', 'is_approved' => true,
        ]);
        $courseId = (int) DB::table('courses')->insertGetId([
            'tenant_id' => 999, 'author_user_id' => $author->id, 'title' => 'Hedge laying', 'slug' => 'r3b-' . uniqid(),
            'status' => 'published', 'moderation_status' => 'approved', 'created_at' => now(),
        ]);
        DB::table('course_enrollments')->insert([
            'tenant_id' => 999, 'course_id' => $courseId, 'user_id' => $member->id,
            'status' => 'completed', 'progress_percent' => 100, 'completed_at' => now(),
        ]);
        $this->assertTrue((bool) (User::moveTenant($member->id, $this->testTenantId)['success'] ?? false));
        TenantContext::reset();
        TenantContext::setById($this->testTenantId);
        Sanctum::actingAs(User::withoutGlobalScopes()->findOrFail($member->id), ['*']);

        $first = $this->apiGet("/v2/courses/{$courseId}/certificate")->assertStatus(200);
        $second = $this->apiGet("/v2/courses/{$courseId}/certificate")->assertStatus(200);

        $html = (string) $first->json('data.html');
        $this->assertStringContainsString('Hedge laying', $html);
        $this->assertStringContainsString('Morag Finisher', $html);
        $this->assertStringContainsString(e((string) DB::table('tenants')->where('id', 999)->value('name')), $html);
        $this->assertSame([999], DB::table('course_certificates')->where('course_id', $courseId)->pluck('tenant_id')->map(intval(...))->all());
        $this->assertSame($first->json('data.certificate.serial'), $second->json('data.certificate.serial'));
        $this->assertSame($this->testTenantId, TenantContext::getId(), 'The request must end in the community it began in.');
    }
}
