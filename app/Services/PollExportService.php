<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use App\Core\TenantContext;
use App\Support\CsvExportSanitizer;
use Illuminate\Support\Facades\DB;

/** A poll's result as a spreadsheet, for its creator. */
class PollExportService
{
    /**
     * Every option with its votes. A ranked poll lists first choices, then the
     * outcome, then each counting round.
     *
     * @return string|null CSV content, or null if the poll is not this member's
     */
    public function exportToCsv(int $pollId, int $userId): ?string
    {
        $poll = DB::table('polls')->where('tenant_id', TenantContext::getId())->where('id', $pollId)->first();
        if (! $poll || (int) $poll->user_id !== $userId) {
            return null;
        }

        $rows = ($poll->poll_type ?? 'standard') === 'ranked'
            ? $this->rankedRows(app(PollRankingService::class)->calculateResults($pollId))
            : $this->standardRows($pollId);

        return implode("\n", array_map(
            static fn (array $row): string => implode(',', array_map(
                static fn (string|int $cell): string => is_int($cell)
                    ? (string) $cell
                    : '"' . str_replace('"', '""', CsvExportSanitizer::cell($cell)) . '"',
                $row,
            )),
            $rows,
        ));
    }

    /** @return list<list<string|int>> */
    private function standardRows(int $pollId): array
    {
        $tenantId = TenantContext::getId();
        $votes = DB::table('poll_votes')->where('tenant_id', $tenantId)->where('poll_id', $pollId)
            ->selectRaw('option_id, COUNT(*) AS total')->groupBy('option_id')->pluck('total', 'option_id');

        $rows = [[__('api.poll_export_option'), __('api.poll_export_votes')]];
        foreach (DB::table('poll_options')->where('tenant_id', $tenantId)->where('poll_id', $pollId)
            ->orderBy('id')->get(['id', 'label']) as $option) {
            $rows[] = [(string) $option->label, (int) ($votes[$option->id] ?? 0)];
        }

        return $rows;
    }

    /**
     * @param array<string, mixed> $result {@see PollRankingService::count()}
     * @return list<list<string|int>>
     */
    private function rankedRows(array $result): array
    {
        $rows = [[__('api.poll_export_option'), __('api.poll_export_votes')]];
        foreach ($result['results'] as $row) {
            $rows[] = [$row['text'], $row['votes']];
        }

        $outcome = match (true) {
            $result['winner'] !== null => __('api.poll_export_winner', ['option' => $result['winner']['text']]),
            $result['is_tie'] => __('api.poll_export_tie', ['options' => implode(', ', array_column($result['tied'], 'text'))]),
            default => __('api.poll_export_no_votes'),
        };
        $rows[] = [];
        $rows[] = [__('api.poll_export_result'), $outcome];
        if ($result['rounds'] === []) {
            return $rows;
        }

        $rows[] = [];
        $rows[] = [
            __('api.poll_export_round'), __('api.poll_export_option'), __('api.poll_export_votes'), __('api.poll_export_outcome'),
        ];
        foreach ($result['rounds'] as $round) {
            $out = array_column($round['eliminated'], 'option_id');
            foreach ($round['counts'] as $row) {
                $rows[] = [
                    $round['number'], $row['text'], $row['votes'],
                    in_array($row['option_id'], $out, true) ? __('api.poll_export_eliminated') : '',
                ];
            }
        }

        return $rows;
    }
}
