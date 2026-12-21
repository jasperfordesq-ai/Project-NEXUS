<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E145;

use App\Services\MediaThumbnailService;
use Tests\Laravel\TestCase;

/**
 * F-680 (E-145 r2-files-05): the public picture-resizing address
 * (GET /v2/media/thumbnail, no sign-in) could still reach legacy
 * knowledge-base attachments, which the web server refuses.
 *
 * Attachments written before F-556 still sit on the public disk at
 * storage/app/public/tenant_{id}/kb_attachments/. httpdocs/.htaccess (dev) and
 * docker/apache/storage-alias.conf (production) refuse
 * /storage/tenant_{id}/kb_attachments/ so the draft-article rule in the API
 * download route cannot be skipped. The thumbnail renderer refused only the
 * /uploads folders (F-290), so for an image attachment it made a resized copy
 * for anyone who knew the file's name.
 *
 * What is pinned:
 *  - the renderer refuses every spelling of a kb_attachments path, root
 *    relative, absolute, and a doubled slash that reaches the same file;
 *  - ordinary public-disk pictures still resolve;
 *  - the /storage folder rules the renderer mirrors are exactly the folder
 *    deny rules of both Apache files, so the two cannot drift apart.
 */
final class F680ThumbnailRefusesKnowledgeBaseAttachmentsTest extends TestCase
{
    /** @var list<string> */
    private array $createdFiles = [];

    protected function tearDown(): void
    {
        foreach ($this->createdFiles as $file) {
            @unlink($file);
        }
        $this->createdFiles = [];
        parent::tearDown();
    }

    public function test_the_renderer_refuses_legacy_knowledge_base_attachments(): void
    {
        $tenant = $this->testTenantId;
        $name = bin2hex(random_bytes(16)) . '.png';
        $this->placePng("tenant_{$tenant}/kb_attachments/{$name}");

        $svc = app(MediaThumbnailService::class);
        foreach ([
            "/storage/tenant_{$tenant}/kb_attachments/{$name}",
            "https://app.example/storage/tenant_{$tenant}/kb_attachments/{$name}",
            "/storage//tenant_{$tenant}/kb_attachments/{$name}",
            "/storage/tenant_{$tenant}//kb_attachments/{$name}",
        ] as $src) {
            $this->assertNull($svc->resolveSourcePath($src), "the renderer must refuse what Apache refuses: {$src}");
        }

        $this->get(
            '/api/v2/media/thumbnail?src=' . rawurlencode("/storage/tenant_{$tenant}/kb_attachments/{$name}"),
            $this->withTenantHeader(),
        )->assertStatus(404);
    }

    public function test_control_an_ordinary_public_disk_picture_still_resolves(): void
    {
        $tenant = $this->testTenantId;
        $name = bin2hex(random_bytes(16)) . '.png';
        $this->placePng("tenant_{$tenant}/marketplace/{$name}");

        $this->assertNotNull(
            app(MediaThumbnailService::class)->resolveSourcePath("/storage/tenant_{$tenant}/marketplace/{$name}"),
            'an ordinary public-disk picture must still resolve'
        );
    }

    /**
     * Drift alarm: the /storage folder deny rules in httpdocs/.htaccess and in
     * docker/apache/storage-alias.conf must be exactly the ones the renderer
     * mirrors. The script-extension rule is excluded: it refuses file types,
     * not folders, and the renderer only ever reads image files.
     */
    public function test_the_storage_folder_rules_of_both_apache_files_are_the_ones_mirrored(): void
    {
        $htaccess = (string) file_get_contents(base_path('httpdocs/.htaccess'));
        preg_match_all('@^RewriteRule \^(storage/\S+) - \[F[^\]]*\]@m', $htaccess, $rewrites);
        $fromHtaccess = array_values(array_filter(
            array_map(static fn (string $rule): string => '^/' . $rule, $rewrites[1]),
            static fn (string $rule): bool => !str_contains($rule, 'php'),
        ));

        $alias = (string) file_get_contents(base_path('docker/apache/storage-alias.conf'));
        preg_match_all('@<LocationMatch "(\^/storage/[^"]+)">\s*Require all denied\s*</LocationMatch>@', $alias, $locations);
        $fromAlias = $locations[1];

        $this->assertNotEmpty($fromHtaccess, 'the /storage deny rules in httpdocs/.htaccess could not be parsed');
        $this->assertNotEmpty($fromAlias, 'the /storage deny rules in storage-alias.conf could not be parsed');
        sort($fromHtaccess);
        sort($fromAlias);
        $this->assertSame($fromHtaccess, $fromAlias, 'the dev and production /storage folder rules differ');
        $this->assertSame(
            $fromHtaccess,
            MediaThumbnailService::APACHE_DENIED_STORAGE_FOLDERS,
            'Apache /storage folder deny rules changed: mirror them in MediaThumbnailService (F-680).'
        );
    }

    private function placePng(string $relative): void
    {
        $path = base_path('storage/app/public/' . $relative);
        if (!is_dir(dirname($path))) {
            mkdir(dirname($path), 0775, true);
        }
        file_put_contents($path, base64_decode(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
        ));
        $this->createdFiles[] = $path;
    }
}
