// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Share } from 'react-native';
import { File } from 'expo-file-system';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import i18n from 'i18next';

import { api, ApiResponseError, authenticatedApiIdentity } from '@/lib/api/client';
import { walletStatementPath } from '@/lib/api/wallet';
import { createAuditedExportDirectory } from '@/lib/auditedExportCache';
import { API_BASE_URL, API_V2, APP_VERSION } from '@/lib/constants';

export const STATEMENT_PERIODS = ['thisMonth', 'lastThreeMonths', 'thisYear', 'all', 'custom'] as const;
export type StatementPeriod = typeof STATEMENT_PERIODS[number];
export interface StatementRange { start: string | null; end: string | null }

const TIMEOUT_MS = 60_000;

/** A calendar day where the member is. `toISOString` would give yesterday late at night. */
export function toDay(date: Date): string {
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function statementRange(period: Exclude<StatementPeriod, 'custom'>, today = new Date()): StatementRange {
  if (period === 'all') return { start: null, end: null };
  const end = toDay(today);
  if (period === 'thisMonth') return { start: toDay(new Date(today.getFullYear(), today.getMonth(), 1)), end };
  if (period === 'thisYear') return { start: toDay(new Date(today.getFullYear(), 0, 1)), end };
  // From 31 May, three months back is the last day of February, not 3 March.
  const lastDay = new Date(today.getFullYear(), today.getMonth() - 2, 0).getDate();
  return { start: toDay(new Date(today.getFullYear(), today.getMonth() - 3, Math.min(today.getDate(), lastDay))), end };
}

/** The first line is the headings. */
function hasRows(csv: string): boolean {
  return csv.split(/\r?\n/).filter((line) => line.trim() !== '').length > 1;
}

/**
 * Download the server's own statement and hand it to the share sheet.
 *
 * 🔴 F-121: the file is a record of one member's credits. It is written to a directory that is
 * swept an hour after sharing and at once on sign-out, and it is handed on only if the member who
 * asked is still the one signed in. The server neutralises spreadsheet formulas (F-120).
 */
export async function shareWalletStatement(range: StatementRange, dialogTitle: string, isActive: () => boolean): Promise<'shared' | 'empty' | 'cancelled'> {
  const origin = await authenticatedApiIdentity();
  // Renews an expired session through the ordinary client; the download below cannot.
  await api.get(`${API_V2}/users/me`);
  await origin.assertCurrent();
  const identity = await authenticatedApiIdentity();
  const assertCurrent = async () => { await origin.assertCurrent(); await identity.assertCurrent(); };
  await assertCurrent();

  const lease = createAuditedExportDirectory();
  let handedOn = false;
  try {
    const target = new File(lease.directory, `wallet-statement-${toDay(new Date())}.csv`).uri;
    const locale = (i18n.language || 'en').split('-')[0] || 'en';
    const url = new URL(walletStatementPath({ ...range, locale }), new URL(API_BASE_URL).origin).toString();
    const download = FileSystem.createDownloadResumable(url, target, {
      headers: {
        Accept: 'text/csv',
        Authorization: `Bearer ${identity.token}`,
        'X-Tenant-Slug': identity.tenantSlug,
        'X-Nexus-Mobile': '1',
        'X-Nexus-Mobile-Version': APP_VERSION,
      },
    });
    const timeout = setTimeout(() => { void download.cancelAsync().catch(() => undefined); }, TIMEOUT_MS);
    const result = await download.downloadAsync().finally(() => clearTimeout(timeout));
    if (!result) throw new ApiResponseError(0, i18n.t('common:errors.timeout'));
    // A refusal is downloaded like any other body, and must never be shared as a statement.
    if (result.status < 200 || result.status >= 300) {
      throw new ApiResponseError(result.status, i18n.t('common:errors.requestFailedWithStatus', { status: result.status }));
    }
    const type = Object.entries(result.headers ?? {}).find(([name]) => name.toLowerCase() === 'content-type')?.[1] ?? '';
    if (!type.toLowerCase().startsWith('text/csv')) throw new Error('invalid_statement_response');

    const csv = await FileSystem.readAsStringAsync(target);
    await assertCurrent();
    if (!isActive()) return 'cancelled';
    if (!hasRows(csv)) return 'empty';
    if (await Sharing.isAvailableAsync()) {
      await assertCurrent();
      handedOn = true;
      await Sharing.shareAsync(target, { mimeType: 'text/csv', UTI: 'public.comma-separated-values-text', dialogTitle });
    } else {
      // Nothing on this device can receive a file, so the text itself is better than nothing.
      await assertCurrent();
      await Share.share({ message: csv });
    }
    return 'shared';
  } finally {
    // Another app may still be reading a file it was handed; the hourly sweep removes that one.
    if (handedOn) lease.release();
    else try { lease.dispose(); } catch { /* The hourly and sign-out sweeps retry. */ }
  }
}
