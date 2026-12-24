<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Support\DemoCommunity;

use Illuminate\Support\Facades\DB;

/**
 * Keeps every page of a demo community at the same address.
 *
 * A refill removes each row and writes it again. Left to the database, each one
 * would get a new number, and a page somebody had open, or a link they had
 * saved, would say that it does not exist.
 *
 * The numbers are remembered from the first fill by what the made-up content
 * calls each row, not by what is in the database now. So it makes no difference
 * what was renamed or removed on screen in between.
 */
final class DemoCommunityNumbers
{
    private const SETTING = 'demo.page_numbers';

    /** The first of these columns that a row has says what it is called. */
    private const NAMES = ['email', 'title', 'name', 'question', 'label', 'content', 'body', 'comment', 'message', 'description'];

    /** @var array<string, array<string, int>> table => name => rows with that name written so far */
    private array $written = [];

    /** @param array<string, array<string, list<int>>> $numbers table => name => the numbers of the rows with that name, in the order they are written */
    private function __construct(private readonly int $tenantId, private array $numbers)
    {
    }

    /** Ask for this before the community is cleared, because the list is kept in its settings. */
    public static function of(int $tenantId): self
    {
        $saved = DB::table('tenant_settings')->where('tenant_id', $tenantId)->where('setting_key', self::SETTING)->value('setting_value');

        return new self($tenantId, $saved === null ? [] : json_decode((string) $saved, true, 512, JSON_THROW_ON_ERROR));
    }

    /**
     * Write a row under the number it had before, or a new one the first time.
     *
     * @param array<string, mixed> $row
     */
    public function insert(string $table, array $row): int
    {
        $name = $this->nameOf($row);
        $turn = $this->written[$table][$name] ?? 0;
        $this->written[$table][$name] = $turn + 1;

        // The number is looked for in every community on purpose. Only a rebuilt
        // database could have given it to somebody else, and then it is theirs.
        $number = $this->numbers[$table][$name][$turn] ?? null;
        if ($number !== null && DB::table($table)->where('id', $number)->doesntExist()) {
            DB::table($table)->insert(['id' => $number] + $row);

            return $number;
        }

        return $this->numbers[$table][$name][$turn] = (int) DB::table($table)->insertGetId($row);
    }

    /**
     * The number that the first row called this has had since it was first written.
     *
     * @param array<string, mixed> $row
     */
    public function numberOf(string $table, array $row): ?int
    {
        return $this->numbers[$table][$this->nameOf($row)][0] ?? null;
    }

    public function save(): void
    {
        DB::table('tenant_settings')->updateOrInsert(
            ['tenant_id' => $this->tenantId, 'setting_key' => self::SETTING],
            ['setting_value' => json_encode($this->numbers, JSON_THROW_ON_ERROR), 'setting_type' => 'json', 'updated_at' => now()],
        );
    }

    /** @param array<string, mixed> $row */
    private function nameOf(array $row): string
    {
        foreach (self::NAMES as $column) {
            if (is_string($row[$column] ?? null)) {
                return hash('crc32b', $row[$column]);
            }
        }

        return '';
    }
}
