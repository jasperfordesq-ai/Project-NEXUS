<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use App\Core\TenantContext;
use Illuminate\Support\Facades\DB;

/**
 * PollExportService — Eloquent-based service for poll export.
 *
 * Replaces the legacy DI wrapper that delegated to
 */
class PollExportService
{
    /**
     * Export poll results as CSV string.
     *
     * @return string|null CSV content, or null if poll not found / not authorized
     */
    public function exportToCsv(int $pollId, int $userId): ?string
    {
        $poll = DB::table('polls')->where('tenant_id', TenantContext::getId())->where('id', $pollId)->first();

        if (! $poll) {
            return null;
        }

        // Only the creator can export
        if ((int) $poll->user_id !== $userId) {
            return null;
        }

        $lines = [];
        $lines[] = implode(',', ['Option', 'Votes']);

        foreach ($this->resultRows($poll) as [$text, $votes]) {
            // CSV injection prevention: prefix formula-trigger characters
            if (is_string($text) && preg_match('/^[=+\-@\t\r]/', $text)) {
                $text = "'" . $text;
            }
            $lines[] = implode(',', [
                '"' . str_replace('"', '""', $text) . '"',
                $votes,
            ]);
        }

        return implode("\n", $lines);
    }

    /**
     * Each option with its votes, as the results screen shows them.
     *
     * @return list<array{0: mixed, 1: int}>
     */
    private function resultRows(object $poll): array
    {
        $pollId = (int) $poll->id;

        // A ranked poll stores its answers in poll_rankings, never in poll_votes.
        if (($poll->poll_type ?? 'standard') === 'ranked') {
            return array_map(
                static fn (array $row): array => [$row['text'], (int) $row['votes']],
                app(PollRankingService::class)->calculateResults($pollId)['results'],
            );
        }

        $rows = [];
        foreach (DB::table('poll_options')->where('poll_id', $pollId)->get() as $option) {
            $rows[] = [$option->label, DB::table('poll_votes')->where('option_id', $option->id)->count()];
        }

        return $rows;
    }
}
