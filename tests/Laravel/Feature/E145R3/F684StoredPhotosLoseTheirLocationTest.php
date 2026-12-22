<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\Storage;
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * F-684 (E-145 r3-files-04) — a phone photo put in a group's photos, files or
 * team documents, or sent as an expense receipt, must not keep the place it was
 * taken, and must stay the right way up once its orientation flag is gone.
 */
final class F684StoredPhotosLoseTheirLocationTest extends TestCase
{
    use DatabaseTransactions;
    use MakesPhonePhotos;

    private User $member;
    private int $groupId;

    protected function setUp(): void
    {
        parent::setUp();
        Storage::fake('local');
        Queue::fake();
        DB::table('tenants')->where('id', $this->testTenantId)->update([
            'features' => json_encode(['groups' => true, 'volunteering' => true, 'ideation_challenges' => true]),
        ]);
        \App\Core\TenantContext::reset();
        \App\Core\TenantContext::setById($this->testTenantId);

        $this->member = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
        $this->groupId = (int) DB::table('groups')->insertGetId([
            'tenant_id' => $this->testTenantId, 'owner_id' => $this->member->id, 'name' => 'Photos ' . uniqid(),
            'description' => 'x', 'visibility' => 'private', 'status' => 'active', 'is_active' => true,
            'created_at' => now(), 'updated_at' => now(),
        ]);
        DB::table('group_members')->insert([
            'tenant_id' => $this->testTenantId, 'group_id' => $this->groupId, 'user_id' => $this->member->id,
            'role' => 'owner', 'status' => 'active', 'created_at' => now(), 'updated_at' => now(),
        ]);
        Sanctum::actingAs($this->member, ['*']);
    }

    protected function tearDown(): void
    {
        $this->removePhonePhotoFiles();
        parent::tearDown();
    }

    public function test_group_photos_are_cleaned_and_upright(): void
    {
        $this->send("/v2/groups/{$this->groupId}/media", ['file' => $this->phonePhoto()])->assertStatus(201);

        $row = DB::table('group_media')->where('group_id', $this->groupId)->first();
        $bytes = (string) Storage::disk('local')->get($row->file_path);
        $this->assertCleanAndUpright($bytes);
        $this->assertSame([40, 60, strlen($bytes)], [(int) $row->width, (int) $row->height, (int) $row->file_size]);
    }

    public function test_group_files_and_team_documents_are_cleaned_and_upright(): void
    {
        foreach (['files', 'documents'] as $surface) {
            $this->send("/v2/groups/{$this->groupId}/{$surface}", ['file' => $this->phonePhoto(), 'title' => 'Photo'])->assertStatus(201);

            $row = DB::table('group_files')->where('group_id', $this->groupId)->orderByDesc('id')->first();
            $bytes = (string) Storage::disk('local')->get($row->file_path);
            $this->assertCleanAndUpright($bytes);
            $this->assertSame(strlen($bytes), (int) $row->file_size, $surface);
        }
    }

    public function test_a_group_file_that_is_not_a_picture_is_stored_as_sent(): void
    {
        $text = "Exif\0\0 is only a word here\n";
        $this->send("/v2/groups/{$this->groupId}/files", [
            'file' => $this->uploadOf(str_replace("\0", ' ', $text), 'notes.txt', 'text/plain'),
        ])->assertStatus(201);

        $path = DB::table('group_files')->where('group_id', $this->groupId)->value('file_path');
        $this->assertSame(str_replace("\0", ' ', $text), Storage::disk('local')->get($path));
    }

    public function test_an_expense_receipt_photo_is_cleaned_and_upright(): void
    {
        $this->claim($this->phonePhoto())->assertStatus(201);

        $this->assertCleanAndUpright((string) Storage::disk('local')->get(
            (string) DB::table('vol_expenses')->where('user_id', $this->member->id)->value('receipt_path'),
        ));
    }

    /** GD only warns about such a file and reads it, so it is a good picture. */
    public function test_a_png_with_an_odd_colour_profile_is_still_accepted(): void
    {
        $this->claim($this->oddProfilePng())->assertStatus(201);
        $this->send("/v2/groups/{$this->groupId}/media", ['file' => $this->oddProfilePng()])->assertStatus(201);
        $this->send("/v2/groups/{$this->groupId}/files", ['file' => $this->oddProfilePng(), 'title' => 'Photo'])->assertStatus(201);
    }

    public function test_an_expense_receipt_of_absurd_dimensions_is_refused(): void
    {
        $this->claim($this->hugePng())
            ->assertStatus(422)
            ->assertJsonPath('errors.0.field', 'receipt');

        $this->assertSame(0, DB::table('vol_expenses')->where('user_id', $this->member->id)->count());
        $this->assertSame([], Storage::disk('local')->allFiles('volunteer-expenses'));
    }

    public function test_a_pdf_receipt_is_stored_as_sent(): void
    {
        $pdf = "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n";
        $this->claim($this->uploadOf($pdf, 'receipt.pdf', 'application/pdf'))->assertStatus(201);

        $path = (string) DB::table('vol_expenses')->where('user_id', $this->member->id)->value('receipt_path');
        $this->assertSame($pdf, Storage::disk('local')->get($path));
    }

    private function claim(UploadedFile $receipt): TestResponse
    {
        $orgId = (int) DB::table('vol_organizations')->insertGetId([
            'tenant_id' => $this->testTenantId, 'user_id' => $this->member->id, 'name' => 'Org ' . uniqid(), 'status' => 'approved',
        ]);
        DB::table('org_members')->insert([
            'tenant_id' => $this->testTenantId, 'organization_id' => $orgId, 'user_id' => $this->member->id,
            'role' => 'member', 'status' => 'active',
        ]);

        return $this->send('/v2/volunteering/expenses', [
            'organization_id' => $orgId, 'expense_type' => 'travel', 'amount' => 1, 'description' => 'Bus', 'receipt' => $receipt,
        ]);
    }

    /** @param array<string, mixed> $data */
    private function send(string $path, array $data): TestResponse
    {
        return $this->post('/api' . $path, $data, $this->withTenantHeader(['Accept' => 'application/json']));
    }
}
