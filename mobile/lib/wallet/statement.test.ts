// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

const mockGet = jest.fn(async (..._args: unknown[]) => ({}));
const mockIdentities: { token: string; tenantSlug: string; assertCurrent: jest.Mock }[] = [];
const mockIdentity = jest.fn();
jest.mock('@/lib/api/client', () => ({
  api: { get: (...args: unknown[]) => mockGet(...args) },
  ApiResponseError: class extends Error {
    status: number;
    constructor(status: number, message: string) { super(message); this.status = status; }
  },
  authenticatedApiIdentity: () => mockIdentity(),
}));
jest.mock('@/lib/constants', () => ({ API_BASE_URL: 'https://api.example.test', API_V2: '/api/v2', APP_VERSION: '9.9.9' }));
let mockLanguage = 'en';
jest.mock('i18next', () => ({ __esModule: true, default: { t: (key: string) => key, get language() { return mockLanguage; } } }));
const mockRelease = jest.fn();
const mockDispose = jest.fn();
jest.mock('@/lib/auditedExportCache', () => ({
  createAuditedExportDirectory: () => ({ directory: { uri: 'file:///cache/nexus-audited-export-1/' }, release: () => mockRelease(), dispose: () => mockDispose() }),
}));
jest.mock('expo-file-system', () => ({ File: class { uri: string; constructor(directory: { uri: string }, name: string) { this.uri = `${directory.uri}${name}`; } } }));
const mockDownload = jest.fn();
const mockCreate = jest.fn();
let mockCsv = '';
jest.mock('expo-file-system/legacy', () => ({
  createDownloadResumable: (...args: unknown[]) => { mockCreate(...args); return { downloadAsync: () => mockDownload(), cancelAsync: jest.fn(async () => undefined) }; },
  readAsStringAsync: async () => mockCsv,
}));
const mockAvailable = jest.fn(async () => true);
const mockShareFile = jest.fn(async (..._args: unknown[]) => undefined);
jest.mock('expo-sharing', () => ({ isAvailableAsync: () => mockAvailable(), shareAsync: (...args: unknown[]) => mockShareFile(...args) }));

import { Share } from 'react-native';

import { shareWalletStatement, statementRange, toDay } from './statement';

const answer = (status = 200, type = 'text/csv; charset=UTF-8') => ({ status, headers: { 'Content-Type': type }, uri: 'file' });
const here = () => true;
let current: jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  mockIdentities.length = 0;
  current = jest.fn(async () => undefined);
  mockIdentity.mockImplementation(async () => ({ token: 'secret', tenantSlug: 'hour-timebank', assertCurrent: current }));
  mockDownload.mockResolvedValue(answer());
  mockAvailable.mockResolvedValue(true);
  mockCsv = '\ufeffDate,Hours\r\n2026-09-01,2.00\r\n';
});

describe('the dates', () => {
  it('uses the member’s own calendar day, not the UTC one', () => {
    expect(toDay(new Date(2026, 8, 1, 0, 5))).toBe('2026-09-01');
    expect(toDay(new Date(2026, 8, 1, 23, 55))).toBe('2026-09-01');
  });

  it.each([
    ['thisMonth', { start: '2026-05-01', end: '2026-05-31' }],
    // There is no 31 February.
    ['lastThreeMonths', { start: '2026-02-28', end: '2026-05-31' }],
    ['thisYear', { start: '2026-01-01', end: '2026-05-31' }],
    ['all', { start: null, end: null }],
  ] as const)('%s on 31 May 2026', (period, range) => {
    expect(statementRange(period, new Date(2026, 4, 31, 12))).toEqual(range);
  });

  it('crosses the new year', () => {
    expect(statementRange('lastThreeMonths', new Date(2026, 0, 15))).toEqual({ start: '2025-10-15', end: '2026-01-15' });
  });
});

describe('sharing the statement', () => {
  it('downloads the server’s file for the chosen dates and shares it as a .csv', async () => {
    await expect(shareWalletStatement({ start: '2026-09-01', end: '2026-09-30' }, 'Wallet statement', here)).resolves.toBe('shared');
    const [url, target, options] = mockCreate.mock.calls[0] as [string, string, { headers: Record<string, string> }];
    expect(url).toBe('https://api.example.test/api/v2/wallet/statement?start_date=2026-09-01&end_date=2026-09-30&locale=en');
    expect(target).toMatch(/^file:\/\/\/cache\/nexus-audited-export-1\/wallet-statement-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(options.headers).toMatchObject({ Authorization: 'Bearer secret', 'X-Tenant-Slug': 'hour-timebank' });
    expect(mockShareFile).toHaveBeenCalledWith(target, expect.objectContaining({ mimeType: 'text/csv', dialogTitle: 'Wallet statement' }));
    // F-121: left for the app that received it, and removed by the hourly and sign-out sweeps.
    expect(mockRelease).toHaveBeenCalledTimes(1);
    expect(mockDispose).not.toHaveBeenCalled();
  });

  // The server otherwise writes it in the language saved on the account, which this app never changes.
  it.each([['de', 'de'], ['pt-BR', 'pt'], ['', 'en']])('asks for the language the app is showing (%s)', async (language, locale) => {
    mockLanguage = language;
    await shareWalletStatement({ start: null, end: null }, 'x', here);
    expect(new URL(mockCreate.mock.calls[0]![0] as string).searchParams.get('locale')).toBe(locale);
    mockLanguage = 'en';
  });

  it('does not share, and deletes, a file that arrived after the member signed out (F-121)', async () => {
    mockDownload.mockImplementation(async () => { current.mockRejectedValue(new Error('unauthorized')); return answer(); });
    await expect(shareWalletStatement({ start: null, end: null }, 'x', here)).rejects.toThrow('unauthorized');
    expect(mockShareFile).not.toHaveBeenCalled();
    expect(mockDispose).toHaveBeenCalledTimes(1);
  });

  it('never shares a refusal or a web page as if it were a statement', async () => {
    mockDownload.mockResolvedValueOnce(answer(429, 'application/json'));
    await expect(shareWalletStatement({ start: null, end: null }, 'x', here)).rejects.toMatchObject({ status: 429 });
    mockDownload.mockResolvedValueOnce(answer(200, 'text/html'));
    await expect(shareWalletStatement({ start: null, end: null }, 'x', here)).rejects.toThrow();
    expect(mockShareFile).not.toHaveBeenCalled();
    expect(mockDispose).toHaveBeenCalledTimes(2);
  });

  it('says when there is nothing in those dates instead of sharing an empty file', async () => {
    mockCsv = '\ufeffDate,Hours\r\n';
    await expect(shareWalletStatement({ start: null, end: null }, 'x', here)).resolves.toBe('empty');
    expect(mockShareFile).not.toHaveBeenCalled();
    expect(mockDispose).toHaveBeenCalledTimes(1);
  });

  it('drops the file when the member has closed the sheet', async () => {
    await expect(shareWalletStatement({ start: null, end: null }, 'x', () => false)).resolves.toBe('cancelled');
    expect(mockShareFile).not.toHaveBeenCalled();
    expect(mockDispose).toHaveBeenCalledTimes(1);
  });

  it('shares the text on a device that cannot share files', async () => {
    mockAvailable.mockResolvedValue(false);
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never);
    await shareWalletStatement({ start: null, end: null }, 'x', here);
    expect(share).toHaveBeenCalledWith({ message: mockCsv });
    expect(mockDispose).toHaveBeenCalledTimes(1);
    share.mockRestore();
  });
});
