<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use App\Support\CsvExportSanitizer;
use App\Support\Wallet\WalletHistory;
use Illuminate\Support\Facades\Log;

/**
 * Generates a member's own wallet statement as CSV, from the same rows and the
 * same wording as the wallet page ({@see WalletHistory}).
 */
class TransactionExportService
{
    /**
     * Export a personal transaction statement as CSV.
     *
     * @param int   $userId  The user requesting the statement.
     * @param array $filters Optional filters: startDate, endDate, type.
     * @return array{success: bool, csv?: string, filename?: string, message?: string}
     */
    public function exportPersonalStatementCSV(int $userId, array $filters = []): array
    {
        try {
            $csv = $this->buildCSV((new WalletHistory())->statement($userId, $filters));

            // Generate filename
            $dateRange = '';
            if (!empty($filters['startDate']) || !empty($filters['endDate'])) {
                $start = $filters['startDate'] ?? 'start';
                $end = $filters['endDate'] ?? 'now';
                $dateRange = "_{$start}_to_{$end}";
            }

            $filename = "statement_{$userId}{$dateRange}_" . date('Ymd_His') . '.csv';

            return [
                'success' => true,
                'csv' => $csv,
                'filename' => $filename,
            ];
        } catch (\Throwable $e) {
            Log::error('[TransactionExportService] exportPersonalStatementCSV failed: ' . $e->getMessage());

            return [
                'success' => false,
                'message' => __('svc_notifications_2.transaction_export.failed'),
            ];
        }
    }

    /**
     * Send CSV content as a downloadable file response and exit.
     *
     * @param string $csv      CSV content string.
     * @param string $filename Download filename.
     */
    public function sendCSVDownload(string $csv, string $filename): void
    {
        // In test environments, throw instead of calling exit() so PHPUnit survives.
        if (($_ENV['APP_ENV'] ?? getenv('APP_ENV')) === 'testing' || (function_exists('app') && app()->environment('testing'))) {
            throw new \Symfony\Component\HttpKernel\Exception\HttpException(
                200,
                $csv,
                null,
                ['Content-Type' => 'text/csv; charset=utf-8', 'Content-Disposition' => 'attachment; filename="' . $filename . '"']
            );
        }
        header('Content-Type: text/csv; charset=utf-8');
        header('Content-Disposition: attachment; filename="' . $filename . '"');
        header('Content-Length: ' . strlen($csv));
        header('Cache-Control: no-cache, no-store, must-revalidate');
        header('Pragma: no-cache');
        header('Expires: 0');

        echo $csv;
        exit;
    }

    /**
     * Build the CSV: a UTF-8 BOM so Excel reads accents, translated headings, one
     * line per row. Amounts are plain numbers ("1234.50") so a spreadsheet can
     * add them up in any language.
     *
     * @param iterable<array<string, mixed>> $rows Rows as {@see WalletHistory} presents them.
     */
    private function buildCSV(iterable $rows): string
    {
        $headings = array_map(
            static fn (string $column): string => __("wallet_history.statement.{$column}"),
            ['date', 'type', 'description', 'other_party', 'debit', 'credit', 'status']
        );
        $output = "\xEF\xBB\xBF" . $this->line($headings);

        foreach ($rows as $row) {
            $amount = number_format((float) $row['amount'], 2, '.', '');
            // A partner's withdrawn delivery came in and went out again. The
            // statement has one line for it, so it shows both and nets to nothing.
            $withdrawn = $row['transaction_type'] === 'federation' && $row['status'] === 'cancelled';

            $output .= $this->line([
                $row['created_at'] === null ? '' : date('Y-m-d H:i', (int) strtotime($row['created_at'])),
                WalletHistory::kindLabel(isset($row['federation']) ? 'federation' : (string) $row['transaction_type']),
                (string) $row['description'],
                (string) $row['other_user']['name'],
                $row['type'] === 'debit' ? $amount : '',
                $row['type'] === 'credit' || $withdrawn ? $amount : '',
                __('wallet_history.status.' . $row['status']),
            ]);
        }

        return $output;
    }

    /** @param list<string> $cells */
    private function line(array $cells): string
    {
        return implode(',', array_map(fn (string $cell): string => $this->escapeCSV($cell), $cells)) . "\r\n";
    }

    /**
     * Escape a value for CSV: quote it when it contains a separator, a quote or a
     * line break, and neutralise spreadsheet formulas first.
     *
     * F-565 (E-089): this used to apply its own rule that looked only at the very
     * first character, so a trigger behind leading whitespace or a control
     * character (" =1+1", "\x01+1+1") went through untouched. Every CSV the
     * platform writes now neutralises through the one shared CsvExportSanitizer.
     */
    private function escapeCSV(string $value): string
    {
        $value = CsvExportSanitizer::cell($value);

        if (str_contains($value, ',') || str_contains($value, '"') || str_contains($value, "\n") || str_contains($value, "\r")) {
            return '"' . str_replace('"', '""', $value) . '"';
        }

        return $value;
    }
}
