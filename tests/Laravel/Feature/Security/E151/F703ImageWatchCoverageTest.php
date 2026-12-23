<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E151;

use PHPUnit\Framework\TestCase;

/**
 * F-703 (E-151): the weekly watch on the PHP, nginx and Node images never took
 * effect. Two older Dependabot entries covered the same folders without an
 * ignore list, and Dependabot ran those, so nobody was offered a security
 * release. The Node image of the accessible site was also held in an ARG, which
 * Dependabot does not read.
 */
final class F703ImageWatchCoverageTest extends TestCase
{
    /** Folders whose images reach production, and the images each must expose. */
    private const WATCHED = [
        '/' => ['Dockerfile' => ['php'], 'Dockerfile.prod' => ['php'], 'Dockerfile.bluegreen' => ['php']],
        '/react-frontend' => [
            'Dockerfile' => ['node'],
            'Dockerfile.prod' => ['node', 'nginx'],
            'Dockerfile.bluegreen' => ['node', 'nginx'],
        ],
        '/web-uk' => ['Dockerfile' => ['node']],
    ];

    private string $root;

    protected function setUp(): void
    {
        parent::setUp();
        $this->root = dirname(__DIR__, 5);
    }

    public function test_each_folder_belongs_to_exactly_one_docker_entry(): void
    {
        $entries = $this->dockerEntries();
        $count = [];
        foreach ($entries as $entry) {
            foreach ($this->folders($entry) as $folder) {
                $count[$folder] = ($count[$folder] ?? 0) + 1;
            }
        }

        foreach ($count as $folder => $times) {
            self::assertSame(1, $times, "{$folder} is named by {$times} docker entries; Dependabot does not combine them");
        }
        foreach (array_keys(self::WATCHED) as $folder) {
            self::assertArrayHasKey($folder, $count, "No docker entry watches {$folder}");
        }
    }

    public function test_the_entry_stays_on_the_current_php_and_nginx_line(): void
    {
        foreach ($this->dockerEntries() as $entry) {
            if (array_intersect($this->folders($entry), array_keys(self::WATCHED)) === []) {
                continue;
            }
            foreach (['php', 'nginx'] as $image) {
                self::assertEqualsCanonicalizing(
                    ['version-update:semver-major', 'version-update:semver-minor'],
                    $this->ignoredUpdates($entry, $image),
                    "Without this, Dependabot offers only the newest {$image} line and never a security release of ours"
                );
            }
            // Node ships security fixes in minor releases, so only majors are held back.
            self::assertSame(['version-update:semver-major'], $this->ignoredUpdates($entry, 'node'));
        }
    }

    public function test_production_images_are_written_where_dependabot_can_read_them(): void
    {
        foreach (self::WATCHED as $folder => $files) {
            foreach ($files as $file => $images) {
                $path = rtrim($folder, '/') . '/' . $file;
                $source = $this->read(ltrim($path, '/'));
                foreach ($images as $image) {
                    self::assertMatchesRegularExpression(
                        '/^FROM ' . $image . ':\d+\.\d+\.\d+-\S+/m',
                        $source,
                        "{$path} must name {$image} with an exact release on a FROM line"
                    );
                }
            }
        }
    }

    /**
     * The docker entries as text, without comments. The project has no YAML
     * parser, and the file uses one plain shape throughout.
     *
     * @return list<string>
     */
    private function dockerEntries(): array
    {
        $config = preg_replace('/^\s*#.*\R/m', '', $this->read('.github/dependabot.yml'));
        $entries = preg_split('/^  - package-ecosystem:\s*/m', (string) $config);
        self::assertIsArray($entries);
        $docker = array_values(array_filter($entries, static fn (string $entry): bool => str_starts_with($entry, 'docker')));
        self::assertNotEmpty($docker, 'No docker entry was read from .github/dependabot.yml');

        return $docker;
    }

    /** @return list<string> */
    private function folders(string $entry): array
    {
        self::assertSame(1, preg_match('/^    director(?:y|ies):\s*(.+?)\s*$/m', $entry, $match), 'A docker entry names no folder');

        return array_map(static fn (string $folder): string => trim($folder, " '\""), explode(',', trim($match[1], '[]')));
    }

    /** @return list<string> */
    private function ignoredUpdates(string $entry, string $image): array
    {
        $found = preg_match("/dependency-name:\s*{$image}\s+update-types:\s*\[([^\]]*)\]/", $entry, $match);

        return $found === 1
            ? array_map(static fn (string $type): string => trim($type, " '\""), explode(',', $match[1]))
            : [];
    }

    private function read(string $path): string
    {
        $source = file_get_contents($this->root . '/' . $path);
        self::assertIsString($source, "{$path} is missing");

        return $source;
    }
}
