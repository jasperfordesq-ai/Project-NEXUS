<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Services\TenantProvisioning;

use App\Services\Enterprise\GdprService;
use App\Services\MediaThumbnailService;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Storage;

/**
 * Every file a community's members have put on the server.
 *
 * {@see TenantPurgeService} uses this one list for the permanent deletion and
 * for its preview, so the two cannot disagree (E-153 F-712). Build it while the
 * community's rows still exist: some files can only be found through them.
 *
 * What is on it:
 *   - every folder named by the community's number (NUMBERED_FOLDERS), and its
 *     analytics reports, which are filed by subscription number;
 *   - its picture folder, uploads/tenants/{web name}, under the present web name
 *     and every earlier one the audit log knows;
 *   - single files in folders that communities share, when this community's
 *     records name them and nobody else's do;
 *   - its members' data exports, which are named by member number;
 *   - podcast audio kept on storage away from this server.
 *
 * What it never does (F-714):
 *   - 🔴 Empty a folder another community uses or has used. A web name can be given
 *     up and taken by another community, and pictures stay where they were put.
 *     Only single files go from such a folder, and it is reported.
 *   - 🔴 Delete a picture that somebody who stays still uses: a member who moved to
 *     another community, or an administrator who is moved instead of deleted.
 *   - 🔴 Follow a link.
 *
 * A new upload folder named by the community's number has to be added to
 * NUMBERED_FOLDERS. TenantFilesCoverEveryUploadFolderTest fails until it is.
 */
final class TenantFiles
{
    /** By storage root, see roots(). {id} is the community's number and ends the folder name. */
    public const NUMBERED_FOLDERS = [
        'private' => [
            'message-media/{id}',
            'groups/{id}',
            'job-applications/{id}',
            'volunteer-expenses/{id}',
            'volunteer-credentials/{id}',
            'support-reports/{id}',
            'caring-paper-onboarding/{id}',
            'podcasts/{id}',
            'tenant_{id}',
            'tenants/{id}',
        ],
        'public' => [
            'tenant_{id}',
            'uploads/marketplace/videos/{id}',
            'groups/{id}',
        ],
        'uploads' => [
            '{id}',
            'posts/{id}',
            'stories/{id}',
            'insurance/{id}',
            'team_documents/{id}',
        ],
    ];

    /** Folders ImageUploader uses for the master community and for one without a web name. */
    private const SHARED_NAMES = ['master', 'default'];

    /** Records {@see \App\Services\UserTenantContentMover} takes along when a member changes community. */
    private const MOVES_WITH_A_MEMBER = ['users', 'listings'];

    /** Copies of other platforms' members: no reason to keep a file here. */
    private const COPIED_RECORDS = ['federation_members'];

    /** Records without a community number of their own: table => [its column, the table that column points at]. */
    private const THROUGH_A_PARENT = ['challenge_ideas' => ['challenge_id', 'ideation_challenges']];

    /** Column names that can hold the address of an uploaded file. */
    private const ADDRESS_COLUMN = '/image|photo|picture|avatar|logo|icon|cover|artwork|banner|thumbnail|attachment|media|audio|video|document|certificate|receipt|resume|cv_|evidence|file/';

    /** @var array<string, true> folders to empty, by real path */
    private array $folders = [];

    /** @var array<string, true> single files to delete, by real path */
    private array $files = [];

    /** @var array<string, true> files inside those folders that stay, by real path */
    private array $kept = [];

    /** @var array<string, string> place => why it is not emptied */
    private array $refused = [];

    /** @var array<string, string> folder => why a person has to look at what is left in it */
    private array $doubtful = [];

    /** @var array<string, int> storage away from this server => podcast episodes kept there */
    private array $podcastDisks = [];

    /** @var array<string, bool> */
    private array $belongsToAnother = [];

    private ?string $blocker = null;

    /** @param list<int> $staying administrators who are moved to the parent community, not deleted */
    private function __construct(
        private readonly int $tenantId,
        private readonly string $webName,
        private readonly array $staying,
    ) {
    }

    /** @param object $tenant the community's row, read before anything is deleted */
    public static function of(object $tenant): self
    {
        $tenantId = (int) $tenant->id;
        if ($tenantId <= 1) {
            throw new \InvalidArgumentException('The master community cannot be deleted, so its files are never listed.');
        }

        $list = new self(
            $tenantId,
            (string) ($tenant->slug ?? ''),
            DB::table('users')->where('tenant_id', $tenantId)->where(TenantPurgeService::platformSuperAdminScope())
                ->pluck('id')->map(static fn ($id): int => (int) $id)->all(),
        );
        $list->findNumberedFolders();
        $list->findMembersExports();
        $list->findPodcastsElsewhere();
        $list->findByWebNameAndRecords();

        return $list;
    }

    /** Why the deletion must not start at all, or null. */
    public function blocker(): ?string
    {
        return $this->blocker;
    }

    /**
     * What will be deleted, and how many pictures stay because somebody still uses them.
     *
     * @return array{count: int, bytes: int, places: array<string, int>, kept: int}
     */
    public function summary(): array
    {
        $summary = $this->nothing();
        foreach ($this->eachFile() as $file => $place) {
            self::add($summary, $place, self::size($file));
        }
        foreach ($this->podcastDisks as $disk => $episodes) {
            self::add($summary, $this->podcastPlace($disk), 0, $episodes);
        }

        return $summary;
    }

    /**
     * Deletes them.
     *
     * @return array{count: int, bytes: int, places: array<string, int>, kept: int} what is gone
     */
    public function delete(): array
    {
        $gone = $this->nothing();
        $pictures = false;
        foreach ($this->eachFile() as $file => $place) {
            $size = self::size($file);
            if (!@unlink($file)) {
                continue;   // left() reports it
            }
            self::add($gone, $place, $size);
            $pictures = $pictures || preg_match('/\.(?:jpe?g|png|gif|webp|avif)$/i', $file) === 1;
        }
        foreach (array_keys($this->folders) as $folder) {
            foreach ([...self::contents($folder), $folder] as $path) {
                if (is_dir($path) && !is_link($path)) {
                    @rmdir($path);   // refuses, as it should, while a file that stays is in it
                }
            }
        }
        foreach ($this->podcastDisks as $disk => $episodes) {
            if ($this->deletePodcastsOn($disk)) {
                unset($this->podcastDisks[$disk]);
                self::add($gone, $this->podcastPlace($disk), 0, $episodes);
            }
        }
        // After the originals, or a visitor could have one made again in between.
        if ($pictures && !app(MediaThumbnailService::class)->clear()) {
            $this->refused[self::label(storage_path('app/public/thumbnails'))] = 'resized copies of the deleted pictures could not all be removed';
        }

        return $gone;
    }

    /**
     * What is still there, looked up again: files that could not be deleted and
     * places nobody emptied. Pictures kept on purpose are not in it.
     *
     * @return list<string>
     */
    public function left(): array
    {
        clearstatcache();
        $left = [];
        foreach (array_keys($this->folders) as $folder) {
            foreach ([...self::contents($folder), $folder] as $path) {
                $folderWithContents = is_dir($path) && !is_link($path) && self::contents($path) !== [];
                if (!isset($this->kept[$path]) && !$folderWithContents && (is_link($path) || file_exists($path))) {
                    $left[] = self::label($path);
                }
            }
        }
        foreach (array_keys($this->files) as $file) {
            if (file_exists($file)) {
                $left[] = self::label($file);
            }
        }
        foreach (array_keys($this->podcastDisks) as $disk) {
            $left[] = $this->podcastPlace($disk);
        }

        return array_values(array_unique([...$left, ...array_keys($this->problems())]));
    }

    /**
     * Places that are not emptied, and why, in words for the person who ordered the deletion.
     *
     * @return array<string, string>
     */
    public function problems(): array
    {
        $problems = $this->refused;
        foreach ($this->doubtful as $folder => $why) {
            foreach (self::contents($folder) as $path) {
                if (!isset($this->files[$path]) && (is_link($path) || !is_dir($path))) {
                    $problems[self::label($folder)] = $why;
                    break;
                }
            }
        }

        return $problems;
    }

    private function findNumberedFolders(): void
    {
        foreach (self::NUMBERED_FOLDERS as $where => $folders) {
            foreach (self::roots($where) as $root) {
                foreach ($folders as $folder) {
                    $this->addFolder($root, str_replace('{id}', (string) $this->tenantId, $folder));
                }
            }
        }
        foreach (DB::table('regional_analytics_subscriptions')->where('tenant_id', $this->tenantId)->pluck('id') as $subscription) {
            $this->addFolder(self::roots('private')[0], 'regional-analytics/' . (int) $subscription);
        }
    }

    private function findMembersExports(): void
    {
        $members = array_flip(DB::table('users')->where('tenant_id', $this->tenantId)->whereNotIn('id', $this->staying)->pluck('id')->all());
        $exports = GdprService::exportDirectory();
        foreach (glob($exports . '/nexus_data_export_*.zip') ?: [] as $file) {
            if (preg_match('/^nexus_data_export_(\d+)_/', basename($file), $m) === 1 && isset($members[$m[1]]) && !is_link($file)) {
                $this->files[(string) realpath($file)] = true;
            }
        }
        foreach (["{$exports}/gdpr" => '/^(\d+)_/', dirname($exports) . '/uploads/users' => '/^(\d+)$/'] as $root => $name) {
            foreach (glob($root . '/*', GLOB_ONLYDIR) ?: [] as $folder) {
                if (preg_match($name, basename($folder), $m) === 1 && isset($members[$m[1]])) {
                    $this->addFolder($root, basename($folder));
                }
            }
        }
    }

    private function findPodcastsElsewhere(): void
    {
        $episodes = DB::table('podcast_episodes')->where('tenant_id', $this->tenantId)->whereNotNull('audio_storage_path')
            ->groupBy('audio_storage_disk')->selectRaw('audio_storage_disk AS disk, COUNT(*) AS episodes')->pluck('episodes', 'disk')->all();
        // Deletions that failed before and were put aside to be tried again.
        $waiting = DB::table('podcast_media_cleanup_tasks')->where('tenant_id', $this->tenantId)->whereNull('completed_at')
            ->groupBy('disk')->selectRaw('disk, COUNT(*) AS files')->pluck('files', 'disk')->all();
        foreach ([$episodes, $waiting] as $counts) {
            foreach ($counts as $disk => $count) {
                if (!in_array((string) $disk, ['', 'local'], true)) {
                    $this->podcastDisks[$disk] = ($this->podcastDisks[$disk] ?? 0) + (int) $count;
                }
            }
        }
    }

    /**
     * The picture folder is named by the web name, which other communities can
     * have had, and older pictures sit in folders everyone shares. Whose file it
     * is can then only be told from the records that name it.
     */
    private function findByWebNameAndRecords(): void
    {
        $named = [];   // address => whether the record that names it moves with a member
        foreach ($this->addresses(ours: true) as $address => $table) {
            $named[$address] = ($named[$address] ?? false) || in_array($table, self::MOVES_WITH_A_MEMBER, true);
        }

        $names = $this->webNames();
        $inUse = $stays = $claimed = [];
        $othersHaveUploads = false;
        foreach ($this->addresses(ours: false) as $address => $table) {
            $othersHaveUploads = $othersHaveUploads || str_starts_with($address, 'uploads/');
            if (isset($named[$address])) {
                $inUse[$address] = true;
            }
            $holder = self::holder($address);
            if ($holder === $this->tenantId) {
                $stays[$address] = true;
            } elseif (is_string($holder) && in_array($holder, $names, true)) {
                if (in_array($table, self::MOVES_WITH_A_MEMBER, true)) {
                    $stays[$address] = true;
                } else {
                    // Nothing else moves, so that community put it there: it had this web name once.
                    $claimed[$holder] = true;
                }
            }
        }

        $emptied = [];
        foreach ($names as $name) {
            if (preg_match('/^[A-Za-z0-9_-][A-Za-z0-9._-]*$/', $name) !== 1 || str_contains($name, '..')) {
                $this->refused[self::label(self::roots('uploads')[0]) . '/tenants/' . $name] = 'this web name is not a safe folder name';
            } elseif (in_array($name, self::SHARED_NAMES, true) || isset($claimed[$name]) || $this->belongsToAnother($name)) {
                $this->doubt($name, "another community uses or has used this web name, so only the files this community's records name are deleted");
            } else {
                $emptied[$name] = true;
                foreach (self::roots('uploads') as $root) {
                    $this->addFolder($root, 'tenants/' . $name);
                }
            }
        }
        foreach (array_keys($stays) as $address) {
            foreach (self::onDisk((string) $address) as $file) {
                $this->kept[$file] = true;
            }
        }

        foreach ($named as $address => $movesWithAMember) {
            $holder = self::holder((string) $address);
            // A numbered folder is emptied whole if it is ours, and never touched if it is not.
            if (isset($inUse[$address]) || is_int($holder) || ($holder !== null && isset($emptied[$holder]))) {
                continue;
            }
            if ($holder !== null && !in_array($holder, $names, true)) {
                if ($holder === 'master' || $this->belongsToAnother($holder)) {
                    // Another community's folder: only the photo a member brought with them.
                    if (!$movesWithAMember || preg_match('#/(?:profiles|listings)/[0-9a-f]{32}\.[a-z]+$#i', (string) $address) !== 1) {
                        continue;
                    }
                } elseif ($holder !== 'default' && !$movesWithAMember) {
                    $this->doubt($holder, 'this looks like an earlier web name of the community, so only the files its records name are deleted');
                }
            }
            foreach (self::onDisk((string) $address) as $file) {
                $this->files[$file] = true;
            }
        }

        $this->checkUploadsAreAttached(array_keys($named), $othersHaveUploads);
    }

    /**
     * F-713: a program without the uploads folder attached sees an empty one, and
     * would report that there was nothing to delete.
     *
     * @param list<int|string> $named
     */
    private function checkUploadsAreAttached(array $named, bool $othersHaveUploads): void
    {
        $root = self::roots('uploads')[0];
        $ours = array_filter($named, static fn ($address): bool => str_starts_with((string) $address, 'uploads/'));
        if ($ours === [] || self::hasAnyFile($root)) {
            return;
        }
        $place = self::label($root);
        $why = "no uploaded file can be seen in {$place}, although the records name some, so that folder is probably not attached to the program running the deletion";
        if ($othersHaveUploads) {
            $this->blocker = ucfirst($why) . '.';
        } else {
            $this->refused[$place] = $why;
        }
    }

    /** @return list<string> the present web name and every earlier one that was recorded */
    private function webNames(): array
    {
        $recorded = DB::table('super_admin_audit_log')->where('target_type', 'tenant')->where('target_id', $this->tenantId)
            ->selectRaw("JSON_VALUE(old_values, '$.slug') AS before_name, JSON_VALUE(new_values, '$.slug') AS after_name")->get();
        $names = [$this->webName, ...$recorded->pluck('before_name')->all(), ...$recorded->pluck('after_name')->all()];

        return array_values(array_unique(array_filter($names, static fn ($name): bool => is_string($name) && $name !== '')));
    }

    /** Whether a community that still exists has this web name, or is recorded as having had it. */
    private function belongsToAnother(string $name): bool
    {
        return $this->belongsToAnother[$name] ??=
            DB::table('tenants')->where('id', '<>', $this->tenantId)->where('slug', $name)->exists()
            || DB::table('super_admin_audit_log AS log')->join('tenants AS t', 't.id', '=', 'log.target_id')
                ->where('log.target_type', 'tenant')->where('t.id', '<>', $this->tenantId)
                ->where(static fn (Builder $q) => $q->whereRaw("JSON_VALUE(log.old_values, '$.slug') = ?", [$name])
                    ->orWhereRaw("JSON_VALUE(log.new_values, '$.slug') = ?", [$name]))
                ->exists();
    }

    /**
     * Addresses of uploaded files in this community's records, or in everybody
     * else's. Reading the others' is deliberate: the only question is whether
     * somebody who stays still uses a file, and nothing about them is returned.
     *
     * @return \Generator<string, string> "uploads/…" or "storage/…" => the table that names it
     */
    private function addresses(bool $ours): \Generator
    {
        foreach (self::addressColumns() as $table => $columns) {
            $rows = DB::table($table)->select($columns)
                ->where(static function (Builder $q) use ($columns): void {
                    foreach ($columns as $column) {
                        $q->orWhere($column, 'like', '%uploads%')->orWhere($column, 'like', '%storage%');
                    }
                })
                ->where(fn (Builder $q) => $this->whose($q, $table, $ours));
            foreach ($rows->cursor() as $row) {
                foreach ($columns as $column) {
                    foreach (self::addressesIn((string) $row->{$column}, $ours) as $address) {
                        yield $address => $table;
                    }
                }
            }
        }
    }

    /** Only this community's records, or only everybody else's; one that is nobody's counts as somebody else's. */
    private function whose(Builder $query, string $table, bool $ours): Builder
    {
        if (isset(self::THROUGH_A_PARENT[$table])) {
            [$column, $parent] = self::THROUGH_A_PARENT[$table];
            $of = DB::table($parent)->where('tenant_id', $this->tenantId)->select('id');

            return $ours ? $query->whereIn($column, $of) : $query->whereNotIn($column, $of)->orWhereNull($column);
        }
        $community = $table === 'tenants' ? 'id' : 'tenant_id';
        if ($ours) {
            return $query->where($community, $this->tenantId)
                ->when($table === 'users', fn (Builder $q) => $q->whereNotIn('id', $this->staying));
        }

        return $query->where($community, '<>', $this->tenantId)->orWhereNull($community)
            ->when($table === 'users', fn (Builder $q) => $q->orWhereIn('id', $this->staying));
    }

    /**
     * Our own records have to give a plain address on this site, because the file
     * is deleted; another website can have a folder of the same name. Anybody
     * else's may give it in any form, because it only makes a file stay.
     *
     * @return list<string>
     */
    private static function addressesIn(string $value, bool $plain): array
    {
        $value = str_replace(['\\/', rtrim((string) config('app.url'), '/') . '/'], '/', $value);
        preg_match_all('#' . ($plain ? '(?<![A-Za-z0-9_.:/-])/?' : '') . '((?:uploads|storage)/[A-Za-z0-9_./-]+)#', $value, $matches);

        return array_values(array_filter(
            $matches[1],
            static fn (string $address): bool => !str_contains($address, '..') && !str_contains($address, '//'),
        ));
    }

    /**
     * Columns that can hold the address of an uploaded file. Read from the
     * database, so a new table is covered without anybody remembering this class.
     * TenantFilesTest fails for one without a community number, until it is added
     * to THROUGH_A_PARENT or known to name no member's file.
     *
     * @return array<string, list<string>>
     */
    private static function addressColumns(): array
    {
        static $found = null;
        if (is_array($found)) {
            return $found;
        }

        $rows = DB::select(
            "SELECT c.TABLE_NAME AS table_name, c.COLUMN_NAME AS column_name
               FROM information_schema.COLUMNS c
               JOIN information_schema.TABLES t ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME
              WHERE c.TABLE_SCHEMA = DATABASE() AND t.TABLE_TYPE = 'BASE TABLE'
                AND (c.COLUMN_NAME = 'tenant_id' OR c.DATA_TYPE IN ('varchar', 'text', 'mediumtext', 'longtext'))"
        );
        $columns = $owned = [];
        foreach ($rows as $row) {
            if ($row->column_name === 'tenant_id') {
                $owned[$row->table_name] = true;
            } elseif (preg_match(self::ADDRESS_COLUMN, (string) $row->column_name) === 1) {
                $columns[$row->table_name][] = (string) $row->column_name;
            }
        }
        // The community's own row: its sharing picture, and its logo inside the settings.
        $found = ['tenants' => ['og_image_url', 'configuration']]
            + array_diff_key(array_intersect_key($columns, $owned + self::THROUGH_A_PARENT), array_flip(self::COPIED_RECORDS));

        return $found;
    }

    /**
     * Whose folder an address is in: a community's number, a web name, or null
     * for a folder that communities share.
     */
    private static function holder(string $address): int|string|null
    {
        static $numbered = null;
        if ($numbered === null) {
            $folders = [];
            foreach (['uploads' => 'uploads/', 'public' => 'storage/'] as $where => $prefix) {
                foreach (self::NUMBERED_FOLDERS[$where] as $folder) {
                    $folders[] = $prefix . str_replace('{id}', '(\d+)', $folder);
                }
            }
            $numbered = '#^(?|' . implode('|', $folders) . ')/#';
        }
        if (preg_match('#^uploads/tenants/([^/]+)/#', $address, $m) === 1) {
            return $m[1];
        }

        return preg_match($numbered, $address, $m) === 1 ? (int) $m[1] : null;
    }

    /**
     * The file behind an address, with the .webp copy ImageUploader makes of a
     * JPEG or PNG. Nothing outside the uploads folders, and nothing behind a link.
     *
     * @return list<string> real paths
     */
    private static function onDisk(string $address): array
    {
        [$where, $relative] = explode('/', $address, 2);
        $found = [];
        foreach (self::roots($where === 'uploads' ? 'uploads' : 'public') as $root) {
            foreach (array_unique([$relative, (string) preg_replace('/\.(?:jpe?g|png)$/i', '.webp', $relative)]) as $file) {
                $real = realpath($root . '/' . $file);
                if ($real !== false && is_file($real) && $real === realpath($root) . '/' . $file) {
                    $found[] = $real;
                }
            }
        }

        return $found;
    }

    private function addFolder(string $root, string $folder): void
    {
        $path = $root . '/' . $folder;
        $real = realpath($path);
        if ($real === false && !is_link($path)) {
            return;   // never used
        }
        if ($real !== realpath($root) . '/' . $folder) {
            $this->refused[self::label($path)] = 'it is a link to another place, and links are never followed';
        } elseif (is_dir($real)) {
            $this->folders[$real] = true;
        }
    }

    private function doubt(string $name, string $why): void
    {
        foreach (self::roots('uploads') as $root) {
            $folder = realpath($root . '/tenants/' . $name);
            if ($folder !== false) {
                $this->doubtful[$folder] = $why;
            }
        }
    }

    /** @return list<string> */
    private static function roots(string $where): array
    {
        return match ($where) {
            'private' => [(string) config('filesystems.disks.local.root')],
            // Served at /storage.
            'public' => [(string) config('filesystems.disks.public.root')],
            // Served at /uploads, then two places older code used.
            'uploads' => [
                config('filesystems.disks.legacy_httpdocs.root') . '/uploads',
                public_path('uploads'),
                (string) config('filesystems.disks.uploads.root'),
            ],
        };
    }

    /** @return \Generator<string, string> file => the place it is in */
    private function eachFile(): \Generator
    {
        foreach (array_keys($this->folders) as $folder) {
            foreach (self::contents($folder) as $path) {
                if (!isset($this->kept[$path]) && (is_link($path) || !is_dir($path))) {
                    yield $path => self::label($folder);
                }
            }
        }
        foreach (array_keys($this->files) as $file) {
            if (is_file($file)) {
                yield $file => self::label(dirname($file));
            }
        }
    }

    /** @return list<string> everything in a folder, the contents of each folder before the folder itself */
    private static function contents(string $folder): array
    {
        if (!is_dir($folder) || !is_readable($folder)) {
            return [];
        }

        // Without FOLLOW_SYMLINKS a link is an entry like any other and is not entered.
        return array_keys(iterator_to_array(new \RecursiveIteratorIterator(
            new \RecursiveDirectoryIterator($folder, \FilesystemIterator::SKIP_DOTS),
            \RecursiveIteratorIterator::CHILD_FIRST,
            \RecursiveIteratorIterator::CATCH_GET_CHILD,
        )));
    }

    private static function hasAnyFile(string $folder): bool
    {
        if (!is_dir($folder)) {
            return false;
        }
        $files = new \RecursiveIteratorIterator(
            new \RecursiveDirectoryIterator($folder, \FilesystemIterator::SKIP_DOTS),
            \RecursiveIteratorIterator::LEAVES_ONLY,
            \RecursiveIteratorIterator::CATCH_GET_CHILD,
        );
        foreach ($files as $file) {
            if (!str_starts_with($file->getFilename(), '.')) {   // .gitkeep and the like come with the code
                return true;
            }
        }

        return false;
    }

    private function deletePodcastsOn(string $disk): bool
    {
        $folder = 'podcasts/' . $this->tenantId;
        try {
            $storage = Storage::disk($disk);
            $storage->deleteDirectory($folder);

            return $storage->allFiles($folder) === [];
        } catch (\Throwable $e) {
            Log::error('TenantFiles: podcasts on other storage could not be deleted', [
                'tenant_id' => $this->tenantId, 'disk' => $disk, 'error' => $e->getMessage(),
            ]);

            return false;
        }
    }

    private function podcastPlace(string $disk): string
    {
        return "podcasts/{$this->tenantId} on the storage called {$disk}";
    }

    /** @return array{count: int, bytes: int, places: array<string, int>, kept: int} */
    private function nothing(): array
    {
        return ['count' => 0, 'bytes' => 0, 'places' => [], 'kept' => count($this->kept)];
    }

    /** @param array{count: int, bytes: int, places: array<string, int>, kept: int} $summary */
    private static function add(array &$summary, string $place, int $bytes, int $files = 1): void
    {
        $summary['count'] += $files;
        $summary['bytes'] += $bytes;
        $summary['places'][$place] = ($summary['places'][$place] ?? 0) + $files;
    }

    private static function size(string $file): int
    {
        return is_link($file) ? 0 : (int) @filesize($file);
    }

    private static function label(string $path): string
    {
        $base = base_path() . '/';

        return str_starts_with($path, $base) ? substr($path, strlen($base)) : $path;
    }
}
