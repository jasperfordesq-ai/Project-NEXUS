// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * The gentle "new version available" prompt.
 *
 * As with `UpdateReadyHost`, the assertions that matter are about restraint: it must not
 * nag, must not appear alongside the blocking update screen or the restart toast, and must
 * not appear in development where there is no store build to update to.
 */

import React from 'react';
import { AppState, Platform, type AppStateStatus } from 'react-native';
import { act, render, waitFor } from '@testing-library/react-native';

const mockShow = jest.fn();
jest.mock('./AppToast', () => ({
  useAppToast: () => ({ show: mockShow, hide: jest.fn(), isToastVisible: false }),
}));

let mockUpdatesState = { isUpdatePending: false };
let mockIsEnabled = true;
jest.mock('expo-updates', () => ({
  get isEnabled() {
    return mockIsEnabled;
  },
  useUpdates: () => mockUpdatesState,
}));

const mockStore = new Map<string, string>();
jest.mock('@/lib/storage', () => ({
  storage: {
    get: jest.fn((key: string) => Promise.resolve(mockStore.get(key) ?? null)),
    set: jest.fn((key: string, value: string) => {
      mockStore.set(key, value);
      return Promise.resolve();
    }),
  },
}));

jest.mock('@/lib/constants', () => ({
  ...jest.requireActual('@/lib/constants'),
  APP_VERSION: '1.12.0',
}));

const mockOpenExternalUrl = jest.fn().mockResolvedValue('opened');
jest.mock('@/lib/utils/openExternalUrl', () => ({
  openExternalUrl: (...args: unknown[]) => mockOpenExternalUrl(...args),
}));

const mockFetchStoreVersion = jest.fn();
jest.mock('@/lib/updates/storeVersionCheck', () => ({
  ...jest.requireActual('@/lib/updates/storeVersionCheck'),
  fetchStoreVersion: (...args: unknown[]) => mockFetchStoreVersion(...args),
}));

import { STORAGE_KEYS } from '@/lib/constants';
import { updateRequiredStore } from '@/lib/updates/updateRequiredStore';
import StoreUpdateHost from './StoreUpdateHost';

const STORE_URL = 'https://play.google.com/store/apps/details?id=ie.project.nexus';
const HOUR = 60 * 60 * 1000;

let appStateListener: ((state: AppStateStatus) => void) | null = null;

function toastPayload(call = 0): Record<string, unknown> {
  return mockShow.mock.calls[call]?.[0] as Record<string, unknown>;
}

/** Lets the async check (storage reads, fetch, storage writes) run to completion. */
async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });
}

beforeEach(() => {
  mockShow.mockClear();
  mockFetchStoreVersion.mockReset();
  mockFetchStoreVersion.mockResolvedValue({ latestVersion: '1.13.0', storeUrl: STORE_URL });
  mockStore.clear();
  mockUpdatesState = { isUpdatePending: false };
  mockIsEnabled = true;
  updateRequiredStore.__resetForTests();
  jest.replaceProperty(Platform, 'OS', 'android');
  appStateListener = null;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    appStateListener = listener as (state: AppStateStatus) => void;
    return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
  });
  mockOpenExternalUrl.mockClear();
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('StoreUpdateHost', () => {
  it('renders nothing', () => {
    const { toJSON } = render(<StoreUpdateHost />);

    expect(toJSON()).toBeNull();
  });

  it('shows the prompt when the store has a newer version', async () => {
    render(<StoreUpdateHost />);

    await waitFor(() => expect(mockShow).toHaveBeenCalledTimes(1));
    expect(toastPayload().title).toBe('New version available');
    expect(toastPayload().description).toContain('1.13.0');
    expect(toastPayload().actionLabel).toBe('Update');
    expect(toastPayload().duration).toBe('persistent');
  });

  it('asks the server for the platform the phone is on', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');

    render(<StoreUpdateHost />);

    await waitFor(() => expect(mockFetchStoreVersion).toHaveBeenCalledWith('ios'));
  });

  it('opens the store link when Update is pressed', async () => {
    render(<StoreUpdateHost />);
    await waitFor(() => expect(mockShow).toHaveBeenCalled());

    (toastPayload().onActionPress as () => void)();

    expect(mockOpenExternalUrl).toHaveBeenCalledWith(STORE_URL);
  });

  it('does not crash when the phone cannot open the store link', async () => {
    mockOpenExternalUrl.mockResolvedValue('unopenable');
    render(<StoreUpdateHost />);
    await waitFor(() => expect(mockShow).toHaveBeenCalled());

    expect(() => (toastPayload().onActionPress as () => void)()).not.toThrow();
    await settle();
  });

  it('records the offer so it holds for 7 days', async () => {
    render(<StoreUpdateHost />);
    await waitFor(() => expect(mockShow).toHaveBeenCalled());
    await settle();

    const saved = JSON.parse(mockStore.get(STORAGE_KEYS.STORE_UPDATE_DISMISSAL) ?? '{}');
    expect(saved.version).toBe('1.13.0');
    expect(typeof saved.at).toBe('number');
  });

  it('respects a dismissal for 7 days', async () => {
    mockStore.set(
      STORAGE_KEYS.STORE_UPDATE_DISMISSAL,
      JSON.stringify({ version: '1.13.0', at: Date.now() - 24 * HOUR }),
    );

    render(<StoreUpdateHost />);
    await settle();

    expect(mockFetchStoreVersion).toHaveBeenCalled();
    expect(mockShow).not.toHaveBeenCalled();
  });

  it('stays silent when this copy is up to date', async () => {
    mockFetchStoreVersion.mockResolvedValue({ latestVersion: '1.12.0', storeUrl: STORE_URL });

    render(<StoreUpdateHost />);
    await settle();

    expect(mockShow).not.toHaveBeenCalled();
  });

  it('stays silent when the server cannot be reached', async () => {
    mockFetchStoreVersion.mockResolvedValue(null);

    render(<StoreUpdateHost />);
    await settle();

    expect(mockShow).not.toHaveBeenCalled();
  });

  it('does not ask again within 24 hours', async () => {
    mockStore.set(STORAGE_KEYS.STORE_UPDATE_LAST_CHECK, String(Date.now() - HOUR));

    render(<StoreUpdateHost />);
    await settle();

    expect(mockFetchStoreVersion).not.toHaveBeenCalled();
  });

  it('asks again on return to the foreground once 24 hours have passed', async () => {
    mockStore.set(STORAGE_KEYS.STORE_UPDATE_LAST_CHECK, String(Date.now() - HOUR));
    render(<StoreUpdateHost />);
    await settle();
    expect(mockFetchStoreVersion).not.toHaveBeenCalled();

    mockStore.set(STORAGE_KEYS.STORE_UPDATE_LAST_CHECK, String(Date.now() - 25 * HOUR));
    await act(async () => {
      appStateListener?.('active');
    });
    await settle();

    expect(mockFetchStoreVersion).toHaveBeenCalledTimes(1);
  });

  it('writes the check time before asking, so a failing server is asked once a day', async () => {
    mockFetchStoreVersion.mockResolvedValue(null);

    render(<StoreUpdateHost />);
    await settle();

    expect(Number(mockStore.get(STORAGE_KEYS.STORE_UPDATE_LAST_CHECK))).toBeGreaterThan(Date.now() - HOUR);
  });

  it('stays silent while an over-the-air update is pending', async () => {
    mockUpdatesState = { isUpdatePending: true };

    render(<StoreUpdateHost />);
    await settle();

    expect(mockShow).not.toHaveBeenCalled();
  });

  it('stays silent when the update-required screen is up', async () => {
    updateRequiredStore.require({
      clientVersion: '1.12.0',
      minimumVersion: '1.13.0',
      currentVersion: '1.13.0',
      updateUrl: 'https://mobile.project-nexus.ie',
    });

    render(<StoreUpdateHost />);
    await settle();

    expect(mockFetchStoreVersion).not.toHaveBeenCalled();
    expect(mockShow).not.toHaveBeenCalled();
  });

  it('stays silent in development builds, where there is no store build', async () => {
    mockIsEnabled = false;

    render(<StoreUpdateHost />);
    await settle();

    expect(mockFetchStoreVersion).not.toHaveBeenCalled();
  });

  it('stays silent on web', async () => {
    jest.replaceProperty(Platform, 'OS', 'web');

    render(<StoreUpdateHost />);
    await settle();

    expect(mockFetchStoreVersion).not.toHaveBeenCalled();
  });
});
