<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Unit\Services;

use App\Services\TenantProvisioning\TenantFiles;
use PHPUnit\Framework\TestCase;

/**
 * E-153: the deletion of a community knew one upload folder, and nothing noticed
 * each time the platform gained another. This reads the code for folder names
 * built from a community's number and fails for one that is not on the list.
 */
final class TenantFilesCoverEveryUploadFolderTest extends TestCase
{
    /** Built from a community's number, but not places where files are kept. */
    private const NOT_FOLDERS = ['/api/', 'api/'];

    /** Filed by another number; TenantFiles finds them through the table that holds it. */
    private const BY_ANOTHER_NUMBER = ['regional-analytics/'];

    /** These name the folders in order to clear them, not to put files there. */
    private const CLEARERS = ['TenantFiles.php', 'DemoCommunitySweeper.php'];

    public function test_every_folder_named_by_a_communitys_number_is_deleted_with_it(): void
    {
        $listed = [];
        foreach (TenantFiles::NUMBERED_FOLDERS as $folders) {
            foreach ($folders as $folder) {
                $listed[] = str_replace('{id}', '', $folder);
            }
        }

        $found = self::foldersInTheCode();
        $this->assertGreaterThan(12, count($found), 'the search itself has stopped working');

        $missing = array_diff_key($found, array_flip([...$listed, ...self::BY_ANOTHER_NUMBER]));
        $this->assertSame([], $missing, 'Add these to TenantFiles::NUMBERED_FOLDERS, or the files stay on the server when a community is deleted for good. '
            . 'If one is not a place for files, add it to NOT_FOLDERS here.');
        $this->assertSame([], array_diff(self::BY_ANOTHER_NUMBER, array_keys($found)), 'No longer written: take it off the list here.');
    }

    /** @return array<string, string> folder => the file that names it */
    private static function foldersInTheCode(): array
    {
        $number = '\{?\$(?:this->)?(?:tenantId|tenant_id|tid|tenant->id|[A-Za-z]+->tenant_id)\b';
        $patterns = [
            // "groups/{$tenantId}/…", "tenant_{$tenantId}"
            '~["/ ]((?:[A-Za-z0-9_.\-]+/)+|[A-Za-z0-9_./\-]*tenant_)' . $number . '~',
            // 'groups/' . $tenantId
            '~\'([A-Za-z0-9_./\-]*(?:/|tenant_))\'\s*\.\s*(?:\(int\)\s*)?\(?' . $number . '~',
            // sprintf('podcasts/%d/…', …)
            '~sprintf\(\s*["\']([A-Za-z0-9_./\-]+/)%d~',
        ];
        $found = [];
        $files = new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator(dirname(__DIR__, 4) . '/app', \FilesystemIterator::SKIP_DOTS));
        foreach ($files as $file) {
            if ($file->getExtension() !== 'php' || in_array($file->getBasename(), self::CLEARERS, true)) {
                continue;
            }
            $code = (string) file_get_contents($file->getPathname());
            foreach ($patterns as $pattern) {
                preg_match_all($pattern, $code, $matches);
                foreach ($matches[1] as $folder) {
                    foreach (self::NOT_FOLDERS as $prefix) {
                        if (str_starts_with($folder, $prefix)) {
                            continue 2;
                        }
                    }
                    $found[self::withoutRoot($folder)] = $file->getBasename();
                }
            }
        }
        ksort($found);

        return $found;
    }

    /** Leaves the part below the storage or uploads folder, which is how the list names it. */
    private static function withoutRoot(string $folder): string
    {
        // Kept in the public storage folder, where "uploads" is part of the name.
        if (str_ends_with($folder, 'uploads/marketplace/videos/')) {
            return 'uploads/marketplace/videos/';
        }

        return (string) preg_replace('~^/?(?:httpdocs/|public/)?(?:uploads/|storage/app/private/|storage/app/public/|app/private/|app/public/)?~', '', $folder);
    }
}
