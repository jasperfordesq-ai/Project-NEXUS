// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * The decision half of the gentle "new version available" prompt.
 *
 * Every "false" case below is a member who must NOT be nagged: a server that could
 * not be reached, a version the server got wrong, a copy already newer than the
 * server thinks, or a member who has just said "not now".
 */

import { api } from '@/lib/api/client';
import {
  DISMISS_FOR_MS,
  fetchStoreVersion,
  isOlderVersion,
  shouldOfferStoreUpdate,
  type StoreVersionInfo,
} from './storeVersionCheck';

jest.mock('@/lib/api/client', () => ({ api: { get: jest.fn() } }));

const mockedGet = api.get as jest.Mock;

const INFO: StoreVersionInfo = {
  latestVersion: '1.13.0',
  storeUrl: 'https://play.google.com/store/apps/details?id=ie.project.nexus',
};

beforeEach(() => {
  mockedGet.mockReset();
});

describe('isOlderVersion', () => {
  it.each([
    ['1.12.0', '1.13.0', true],
    ['1.9.0', '1.10.0', true],
    ['1.13.0', '2.0.0', true],
    ['1.13.0', '1.13.0', false],
    ['1.14.0', '1.13.0', false],
    ['1.13', '1.13.0', false],
    ['', '1.13.0', false],
    ['1.13.0', '', false],
    ['1.13.0', 'abc', false],
    ['abc', '1.13.0', false],
  ])('isOlderVersion(%p, %p) === %p', (installed, latest, expected) => {
    expect(isOlderVersion(installed, latest)).toBe(expected);
  });
});

describe('fetchStoreVersion', () => {
  it('uses the platform the phone is on', async () => {
    mockedGet.mockResolvedValue({ data: { latest_version: '1.12.0', store_url: 'https://apps.apple.com/app/id1' } });

    await fetchStoreVersion('ios');

    expect(mockedGet).toHaveBeenCalledWith('/api/app/store-version', { platform: 'ios' });
  });

  it('returns the latest version and link from the server', async () => {
    mockedGet.mockResolvedValue({ data: { latest_version: '1.13.0', store_url: INFO.storeUrl } });

    await expect(fetchStoreVersion('android')).resolves.toEqual(INFO);
  });

  it('stays silent when the request fails', async () => {
    mockedGet.mockRejectedValue(new Error('offline'));

    await expect(fetchStoreVersion('android')).resolves.toBeNull();
  });

  it('stays silent when the reply has the wrong shape', async () => {
    mockedGet.mockResolvedValue({ nothing: true });

    await expect(fetchStoreVersion('android')).resolves.toBeNull();
  });

  it('refuses a store link that is not https', async () => {
    mockedGet.mockResolvedValue({ data: { latest_version: '1.13.0', store_url: 'javascript:alert(1)' } });

    const info = await fetchStoreVersion('android');

    expect(info?.storeUrl).toBe('');
  });
});

describe('shouldOfferStoreUpdate', () => {
  const now = 1_800_000_000_000;

  it('offers when the store has a newer version and nothing was dismissed', () => {
    expect(shouldOfferStoreUpdate({ installed: '1.12.0', info: INFO, dismissal: null, now })).toBe(true);
  });

  it('stays silent when the server could not be reached', () => {
    expect(shouldOfferStoreUpdate({ installed: '1.12.0', info: null, dismissal: null, now })).toBe(false);
  });

  it('stays silent when latest is malformed', () => {
    const info = { ...INFO, latestVersion: 'soon' };
    expect(shouldOfferStoreUpdate({ installed: '1.12.0', info, dismissal: null, now })).toBe(false);
  });

  it('stays silent when there is no store link', () => {
    const info = { ...INFO, storeUrl: '' };
    expect(shouldOfferStoreUpdate({ installed: '1.12.0', info, dismissal: null, now })).toBe(false);
  });

  it('stays silent when this copy is already up to date', () => {
    expect(shouldOfferStoreUpdate({ installed: '1.13.0', info: INFO, dismissal: null, now })).toBe(false);
  });

  it('respects a recent "not now" for the same version', () => {
    const dismissal = { version: '1.13.0', at: now - 24 * 60 * 60 * 1000 };
    expect(shouldOfferStoreUpdate({ installed: '1.12.0', info: INFO, dismissal, now })).toBe(false);
  });

  it('offers again once the 7 days are up', () => {
    const dismissal = { version: '1.13.0', at: now - DISMISS_FOR_MS - 1 };
    expect(shouldOfferStoreUpdate({ installed: '1.12.0', info: INFO, dismissal, now })).toBe(true);
  });

  it('offers a newer version even if an older one was just dismissed', () => {
    const dismissal = { version: '1.12.5', at: now - 60_000 };
    expect(shouldOfferStoreUpdate({ installed: '1.12.0', info: INFO, dismissal, now })).toBe(true);
  });

  it('is 7 days', () => {
    expect(DISMISS_FOR_MS).toBe(7 * 24 * 60 * 60 * 1000);
  });
});
