<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Gdpr;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\Enterprise\GdprService;
use App\Services\MemberDataExportService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/**
 * F-650 (E-145 privacy-02) — volunteer qualification records (October 2026)
 * survived erasure and were missing from both data exports.
 *
 * Erasure anonymises the users row in place, so the ON DELETE CASCADE on
 * vol_qualifications.user_id never fires; nothing else removed the rows. Both
 * the staff export (GdprService::collectUserData) and the member's own
 * download (MemberDataExportService::buildArchive) left them out.
 *
 * What is pinned:
 *  - the member's own qualifications and their history go on erasure;
 *  - another volunteer's qualification, and its history row where the erased
 *    member was only the ACTOR (an organisation manager confirming it), stay
 *    exactly as they were — that record belongs to the other volunteer, and
 *    like the other audit trails erasure keeps the actor id, whose identity
 *    the users-row anonymisation removes;
 *  - both exports carry the member's qualifications and their history, with
 *    the staff actor reduced to 'staff' (never another person's account id).
 *
 * Every value is synthetic.
 */
final class VolunteerQualificationErasureTest extends TestCase
{
    use DatabaseTransactions;

    private ?string $originalStoragePath = null;

    protected function setUp(): void
    {
        parent::setUp();
        // Erasure may write a final export; keep it out of the real storage tree.
        $this->originalStoragePath = getenv('STORAGE_PATH') ?: null;
        putenv('STORAGE_PATH=' . rtrim(sys_get_temp_dir(), '/\\') . '/f650-' . getmypid());
        TenantContext::setById($this->testTenantId);
    }

    protected function tearDown(): void
    {
        if ($this->originalStoragePath === null) {
            putenv('STORAGE_PATH');
        } else {
            putenv('STORAGE_PATH=' . $this->originalStoragePath);
        }
        parent::tearDown();
    }

    public function test_erasure_deletes_the_members_qualifications_and_their_history_only(): void
    {
        $member = $this->member();
        $staff = $this->member(['role' => 'admin']);
        $otherVolunteer = $this->member();

        $ownId = $this->qualification((int) $member->id, 'F650-OWN-REF');
        $this->event($ownId, (int) $member->id, 'recorded');
        $this->event($ownId, (int) $staff->id, 'confirmed');

        // The member, as an organisation manager, confirmed ANOTHER volunteer's
        // qualification. That record is the other volunteer's.
        $otherId = $this->qualification((int) $otherVolunteer->id, 'F650-OTHER-REF', [
            'status' => 'confirmed',
            'confirmed_by' => $member->id,
            'confirmed_at' => now(),
            'confirmation_method' => 'saw_original',
        ]);
        $otherEventId = $this->event($otherId, (int) $member->id, 'confirmed');

        (new GdprService($this->testTenantId))->executeAccountDeletion((int) $member->id);

        $this->assertNotNull(
            DB::table('users')->where('id', $member->id)->value('anonymized_at'),
            'precondition: erasure ran'
        );

        $this->assertSame(
            0,
            DB::table('vol_qualifications')->where('tenant_id', $this->testTenantId)->where('user_id', $member->id)->count(),
            "the erased member's qualifications must be deleted"
        );
        $this->assertSame(
            0,
            DB::table('vol_qualification_events')->where('tenant_id', $this->testTenantId)->where('qualification_id', $ownId)->count(),
            "the history of the erased member's qualifications must be deleted"
        );

        $other = DB::table('vol_qualifications')->where('id', $otherId)->first();
        $this->assertNotNull($other, "another volunteer's qualification must survive");
        $this->assertSame('F650-OTHER-REF', $other->reference_number);
        $this->assertSame('confirmed', $other->status);

        $otherEvent = DB::table('vol_qualification_events')->where('id', $otherEventId)->first();
        $this->assertNotNull($otherEvent, "another volunteer's history must survive");
        $this->assertSame('confirmed', $otherEvent->event);
    }

    public function test_both_exports_carry_the_members_qualifications_and_history(): void
    {
        $member = $this->member();
        $staff = $this->member(['role' => 'admin']);

        $qualificationId = $this->qualification((int) $member->id, 'F650-EXPORT-REF');
        $this->event($qualificationId, (int) $member->id, 'recorded');
        $this->event($qualificationId, (int) $staff->id, 'confirmed');
        $this->event($qualificationId, null, 'reminder_sent');

        // Staff export (Article 15 request handled by an admin, and the final
        // export taken during a DPO-managed erasure).
        $gdpr = new GdprService($this->testTenantId);
        $collect = new \ReflectionMethod($gdpr, 'collectUserData');
        $data = $collect->invoke($gdpr, (int) $member->id);

        $detailed = $data['volunteer_detailed'] ?? [];
        $this->assertArrayHasKey('qualifications', $detailed, 'staff export must include qualifications');
        $this->assertSame(['F650-EXPORT-REF'], array_column($detailed['qualifications'], 'reference_number'));
        $this->assertSame('F650 private note', $detailed['qualifications'][0]['notes'] ?? null);
        $this->assertArrayHasKey('qualification_events', $detailed, 'staff export must include qualification history');
        $this->assertEqualsCanonicalizing(
            ['you', 'staff', 'system'],
            array_column($detailed['qualification_events'], 'actor')
        );
        $this->assertArrayNotHasKey('actor_user_id', $detailed['qualification_events'][0], 'staff identity is not disclosed');

        // The member's own self-service download.
        $archive = app(MemberDataExportService::class)->buildArchive((int) $member->id);
        $this->assertArrayHasKey('volunteer_qualifications', $archive, 'member download must include qualifications');
        $section = $archive['volunteer_qualifications'];
        $this->assertSame(['F650-EXPORT-REF'], array_column($section['qualifications'], 'reference_number'));
        $this->assertSame('F650 Issuer Ltd', $section['qualifications'][0]['issuer'] ?? null);
        $this->assertEqualsCanonicalizing(
            ['you', 'staff', 'system'],
            array_column($section['events'], 'actor')
        );
        $this->assertStringNotContainsString(
            '"actor_user_id"',
            (string) json_encode($section),
            'staff identity is not disclosed in the member download'
        );
    }

    /**
     * @param array<string, mixed> $overrides
     */
    private function member(array $overrides = []): User
    {
        return User::factory()->forTenant($this->testTenantId)->create(array_merge([
            'status' => 'active',
            'is_approved' => true,
            'role' => 'member',
        ], $overrides));
    }

    /**
     * @param array<string, mixed> $overrides
     */
    private function qualification(int $userId, string $reference, array $overrides = []): int
    {
        return (int) DB::table('vol_qualifications')->insertGetId(array_merge([
            'tenant_id' => $this->testTenantId,
            'user_id' => $userId,
            'qualification_type' => 'first_aid',
            'title' => 'F650 first aid',
            'issuer' => 'F650 Issuer Ltd',
            'reference_number' => $reference,
            'obtained_at' => '2026-01-01',
            'status' => 'recorded',
            'notes' => 'F650 private note',
            'created_at' => now(),
            'updated_at' => now(),
        ], $overrides));
    }

    private function event(int $qualificationId, ?int $actorId, string $event): int
    {
        return (int) DB::table('vol_qualification_events')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'qualification_id' => $qualificationId,
            'actor_user_id' => $actorId,
            'event' => $event,
            'details' => null,
            'created_at' => now(),
        ]);
    }
}
