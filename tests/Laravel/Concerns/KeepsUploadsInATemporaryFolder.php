<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Concerns;

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Storage;

/**
 * Points every upload folder at a temporary one, laid out like the real one, so
 * a test that deletes a community can never touch files on the computer it runs
 * on: the test database does not own them.
 */
trait KeepsUploadsInATemporaryFolder
{
    private string $uploadSandbox = '';

    private function useTemporaryUploadFolders(): void
    {
        $this->uploadSandbox = sys_get_temp_dir() . '/nexus-uploads-' . bin2hex(random_bytes(8));
        $folders = [
            'local'           => 'storage/app/private',
            'public'          => 'storage/app/public',
            'uploads'         => 'uploads',
            'legacy_httpdocs' => 'httpdocs',
        ];
        foreach ($folders as $disk => $folder) {
            File::ensureDirectoryExists("{$this->uploadSandbox}/{$folder}");
            config()->set("filesystems.disks.{$disk}.root", "{$this->uploadSandbox}/{$folder}");
            Storage::forgetDisk($disk);
        }
        File::ensureDirectoryExists("{$this->uploadSandbox}/httpdocs/uploads");
        $this->app->useStoragePath("{$this->uploadSandbox}/storage");
        $this->app->usePublicPath("{$this->uploadSandbox}/public");
        $before = getenv('STORAGE_PATH');
        putenv("STORAGE_PATH={$this->uploadSandbox}/storage");

        $this->beforeApplicationDestroyed(function () use ($before): void {
            putenv($before === false ? 'STORAGE_PATH' : "STORAGE_PATH={$before}");
            File::deleteDirectory($this->uploadSandbox);
        });
    }

    /** Puts a file in the temporary folder and returns its full path. */
    private function putFile(string $relative, string $contents = 'x'): string
    {
        $file = "{$this->uploadSandbox}/{$relative}";
        File::ensureDirectoryExists(dirname($file));
        file_put_contents($file, $contents);

        return $file;
    }

    /** A file name as the platform makes them. */
    private function photoName(string $extension = 'jpg'): string
    {
        return bin2hex(random_bytes(16)) . '.' . $extension;
    }

    /**
     * @param  list<string>  $files
     * @return list<string> those still on disk, relative to the temporary folder
     */
    private function stillThere(array $files): array
    {
        clearstatcache();

        return array_values(array_map(
            fn (string $file): string => substr($file, strlen($this->uploadSandbox) + 1),
            array_filter($files, 'is_file'),
        ));
    }

    /** @return array{0: int, 1: string} the number and web name of a new, deactivated community */
    private function deactivatedCommunity(?string $slug = null): array
    {
        $slug ??= 'files-' . bin2hex(random_bytes(5));

        return [(int) DB::table('tenants')->insertGetId([
            'name' => 'Files ' . $slug, 'slug' => $slug, 'parent_id' => $this->testTenantId,
            'is_active' => 0, 'created_at' => now(), 'updated_at' => now(),
        ]), $slug];
    }
}
