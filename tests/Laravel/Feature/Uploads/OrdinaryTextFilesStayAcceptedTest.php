<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Uploads;

use App\Core\MessageAttachmentUploader;
use App\Core\TenantContext;
use App\Models\Group;
use App\Models\User;
use App\Services\KnowledgeBaseAttachmentService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * Each PHP version gives more ordinary text a type of its own. PHP 8.5 calls
 * minutes that start "Date:" an email and a two-column CSV holding a link a web
 * page, so every document upload refused files it had always taken.
 */
final class OrdinaryTextFilesStayAcceptedTest extends TestCase
{
    use DatabaseTransactions;

    private const TEXT = [
        'minutes.txt' => "Date: 12 March 2026\nPresent: Mary, Tom\nThe hall is booked.\n",
        'notice.txt' => "To: All members\nThe hall is closed on Friday.\n",
        'letter.txt' => "Subject: Summer picnic\nPlease bring a dish.\n",
        'thanks.txt' => "From the committee\nThank you all for your help.\n",
        'postscript.txt' => "PS please bring chairs.\n",
        'rooms.txt' => "We meet upstairs (function room, first floor).\n",
        'names.txt' => "Mary, Tom, Ann\nJoe, Sue, Bob\n",
        'offers.txt' => "The wide range of offers is on the board.\n",
        'captions.txt' => "1\n00:00:01,000 --> 00:00:03,000\nHello and welcome\n",
    ];

    private const TABLE = "title,description\n"
        . "Bike,\"Good bike <a href=\"\"https://example.test/bike\"\">more</a>\"\n"
        . "Lamp,\"Blue lamp <a href=\"\"https://example.test/lamp\"\">more</a>\"\n"
        . "Chair,\"Oak chair <a href=\"\"https://example.test/chair\"\">more</a>\"\n";

    /** PHP 8.5 calls it a film. */
    private const FILMS = "MOVIE,HOURS\nJaws,2\nAlien,3\n";

    private const REFUSED = [
        'page.txt' => "<!DOCTYPE html><html><script>alert(1)</script></html>\n",
        'page.csv' => "<html><head><title>x</title></head><script>alert(1)</script></html>\n",
        'code.txt' => "<?php system(\$_GET['c']);\n",
        'hidden.txt' => "Date: 12 March\n<script>alert(1)</script>\n",
        'binary.txt' => "Date: \x00\x01\x02\x03\n",
    ];

    private User $member;

    /** @var list<string> */
    private array $made = [];

    protected function setUp(): void
    {
        parent::setUp();
        Storage::fake('local');
        DB::table('tenants')->where('id', $this->testTenantId)->update([
            'features' => json_encode(['groups' => true, 'marketplace' => true, 'resources' => true]),
        ]);
        TenantContext::reset();
        TenantContext::setById($this->testTenantId);
        Sanctum::actingAs($this->member = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active', 'is_approved' => true,
        ]), ['*']);
    }

    protected function tearDown(): void
    {
        array_map(static fn (string $file): bool => @unlink($file), $this->made);
        parent::tearDown();
    }

    public function test_group_files(): void
    {
        $group = Group::factory()->forTenant($this->testTenantId)->create([
            'owner_id' => $this->member->id, 'status' => 'active', 'is_active' => true,
        ]);
        $send = function (string $name, string $content) use ($group) {
            $this->travel(1)->hours(); // Past the limit on uploads per minute.

            return $this->apiPost("/v2/groups/{$group->id}/files", ['file' => $this->file($name, $content)]);
        };

        foreach (self::TEXT + ['table.csv' => self::TABLE, 'films.csv' => self::FILMS, 'notes.md' => "Subject: Plan\n# Plan\n"] as $name => $content) {
            self::assertTrue($send($name, $content)->isSuccessful(), "{$name} was refused");
        }
        foreach (self::REFUSED as $name => $content) {
            self::assertSame(422, $send($name, $content)->status(), "{$name} was not refused");
        }

        $types = DB::table('group_files')->where('group_id', $group->id)->pluck('file_type', 'file_name')->all();
        self::assertSame('text/plain', $types['minutes.txt']);
        self::assertSame('text/csv', $types['table.csv']);
        self::assertSame('text/markdown', $types['notes.md']);
    }

    public function test_message_attachments(): void
    {
        foreach (self::TEXT + ['table.csv' => self::TABLE, 'films.csv' => self::FILMS] as $name => $content) {
            $stored = MessageAttachmentUploader::upload($this->asUpload($name, $content));
            $this->made[] = storage_path('app/private/' . $stored['path']);
            self::assertSame(str_ends_with($name, '.csv') ? 'text/csv' : 'text/plain', $stored['mime'], $name);
        }
        foreach (self::REFUSED as $name => $content) {
            try {
                $stored = MessageAttachmentUploader::upload($this->asUpload($name, $content));
                $this->made[] = storage_path('app/private/' . $stored['path']);
                self::fail("{$name} was not refused");
            } catch (\InvalidArgumentException) {
                $this->addToAssertionCount(1);
            }
        }
    }

    public function test_the_resource_library(): void
    {
        $folder = base_path('httpdocs/uploads/' . $this->testTenantId . '/resources');
        $before = glob($folder . '/*') ?: [];
        $send = fn (string $name, string $content): int => $this->apiPost('/v2/resources', [
            'title' => $name, 'file' => $this->file($name, $content),
        ])->status();

        $answers = [];
        foreach (self::TEXT + ['table.csv' => self::TABLE, 'films.csv' => self::FILMS] + self::REFUSED as $name => $content) {
            $this->travel(1)->hours();
            $answers[$name] = $send($name, $content);
        }
        $this->made = [...$this->made, ...array_diff(glob($folder . '/*') ?: [], $before)];

        foreach ($answers as $name => $status) {
            self::assertSame(isset(self::REFUSED[$name]) ? 400 : 201, $status, $name);
        }
    }

    public function test_help_centre_attachments(): void
    {
        $articleId = (int) DB::table('knowledge_base_articles')->insertGetId([
            'tenant_id' => $this->testTenantId, 'title' => 'Text files', 'slug' => 'text-files-' . uniqid(),
            'created_at' => now(), 'updated_at' => now(),
        ]);
        $send = fn (string $name, string $content): array => app(KnowledgeBaseAttachmentService::class)
            ->upload($articleId, $this->file($name, $content), $this->testTenantId);

        foreach (self::TEXT + ['table.csv' => self::TABLE, 'films.csv' => self::FILMS] as $name => $content) {
            self::assertSame(str_ends_with($name, '.csv') ? 'text/csv' : 'text/plain', $send($name, $content)['mime_type'] ?? 'refused', $name);
        }
        foreach (self::REFUSED as $name => $content) {
            self::assertArrayHasKey('error', $send($name, $content), "{$name} was not refused");
        }
    }

    public function test_the_marketplace_import(): void
    {
        $send = fn (string $name, string $content) => $this->post(
            '/api/v2/marketplace/listings/import-csv',
            ['file' => $this->file($name, $content)],
            $this->withTenantHeader(['Accept' => 'application/json']),
        );

        self::assertSame(3, $send('items.csv', self::TABLE)->assertStatus(201)->json('data.created'));
        $this->travel(1)->hours();
        // One row is short: it is left out, the others go in.
        self::assertSame(2, $send('rows.csv', "title,description\nHall (function room),Big\nLamp\nChair,Oak\n")->assertStatus(201)->json('data.created'));
        $this->travel(1)->hours();
        self::assertSame(1, $send('dated.csv', "Date:,title,description\n1 May,Bike,Good\nLamp\n")->assertStatus(201)->json('data.created'));
        $this->travel(1)->hours();
        $send('page.csv', self::REFUSED['page.csv'])->assertStatus(422);
    }

    /** A real upload: UploadedFile::fake() reports a type from the name, not the content. */
    private function file(string $name, string $content): UploadedFile
    {
        return new UploadedFile($this->asUpload($name, $content)['tmp_name'], $name, null, null, true);
    }

    /** @return array{name:string, tmp_name:string, error:int, size:int} */
    private function asUpload(string $name, string $content): array
    {
        $path = (string) tempnam(sys_get_temp_dir(), 'ordinarytext');
        file_put_contents($path, $content);
        $this->made[] = $path;

        return ['name' => $name, 'tmp_name' => $path, 'error' => UPLOAD_ERR_OK, 'size' => strlen($content)];
    }
}
