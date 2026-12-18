// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Restarting onto a downloaded update when the member returns. The assertions that
 * matter are about restraint: no restart after a short absence, none while something
 * unsaved or unsent is held, none in development.
 */

import React from 'react';
import { act, render } from '@testing-library/react-native';
import { AppState, TextInput } from 'react-native';

const mockReloadAsync = jest.fn().mockResolvedValue(undefined);
const mockCheckForUpdateAsync = jest.fn().mockResolvedValue({ isAvailable: false });
const mockFetchUpdateAsync = jest.fn().mockResolvedValue({});
let mockUpdatesState = { isUpdatePending: false };
let mockIsEnabled = true;

jest.mock('expo-updates', () => ({
  get isEnabled() {
    return mockIsEnabled;
  },
  useUpdates: () => mockUpdatesState,
  reloadAsync: (...args: unknown[]) => mockReloadAsync(...args),
  checkForUpdateAsync: (...args: unknown[]) => mockCheckForUpdateAsync(...args),
  fetchUpdateAsync: (...args: unknown[]) => mockFetchUpdateAsync(...args),
}));

jest.mock('@/lib/observability/report', () => ({
  reportException: jest.fn(),
  reportBreadcrumb: jest.fn(),
}));

import ResumeUpdateHost from './ResumeUpdateHost';
import { __resetUpdateHoldsForTests, holdUpdates } from '@/lib/updates/updateHolds';

let listener: ((state: string) => void) | null = null;
const MINUTE = 60_000;

function leaveFor(ms: number) {
  act(() => listener?.('background'));
  jest.setSystemTime(Date.now() + ms);
  act(() => listener?.('active'));
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(1_800_000_000_000);
  mockReloadAsync.mockClear();
  mockCheckForUpdateAsync.mockClear();
  mockFetchUpdateAsync.mockClear();
  mockUpdatesState = { isUpdatePending: false };
  mockIsEnabled = true;
  __resetUpdateHoldsForTests();
  listener = null;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
    listener = handler as (state: string) => void;
    return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
  });
  jest.spyOn(TextInput.State, 'currentlyFocusedInput').mockReturnValue(null as never);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('ResumeUpdateHost', () => {
  it('restarts onto a waiting update after ten minutes away', () => {
    mockUpdatesState = { isUpdatePending: true };
    render(<ResumeUpdateHost />);

    leaveFor(10 * MINUTE);

    expect(mockReloadAsync).toHaveBeenCalledTimes(1);
  });

  it('does not restart after a short time away', () => {
    mockUpdatesState = { isUpdatePending: true };
    render(<ResumeUpdateHost />);

    leaveFor(9 * MINUTE);

    expect(mockReloadAsync).not.toHaveBeenCalled();
  });

  it('does not restart while something unsaved is held', () => {
    mockUpdatesState = { isUpdatePending: true };
    holdUpdates('unsaved-changes');
    render(<ResumeUpdateHost />);

    leaveFor(60 * MINUTE);

    expect(mockReloadAsync).not.toHaveBeenCalled();
  });

  it('does not restart if a text field had the keyboard when the member left', () => {
    mockUpdatesState = { isUpdatePending: true };
    jest.spyOn(TextInput.State, 'currentlyFocusedInput').mockReturnValue({} as never);
    render(<ResumeUpdateHost />);

    leaveFor(60 * MINUTE);

    expect(mockReloadAsync).not.toHaveBeenCalled();
  });

  it('does nothing at all in development, where updates are not enabled', () => {
    mockIsEnabled = false;
    mockUpdatesState = { isUpdatePending: true };
    render(<ResumeUpdateHost />);

    expect(listener).toBeNull();
    expect(mockReloadAsync).not.toHaveBeenCalled();
  });

  it('looks for and downloads a new update on return, at most every fifteen minutes, without restarting', async () => {
    mockCheckForUpdateAsync.mockResolvedValue({ isAvailable: true });
    render(<ResumeUpdateHost />);

    leaveFor(16 * MINUTE);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(mockCheckForUpdateAsync).toHaveBeenCalledTimes(1);
    expect(mockFetchUpdateAsync).toHaveBeenCalledTimes(1);
    expect(mockReloadAsync).not.toHaveBeenCalled();

    leaveFor(5 * MINUTE);
    expect(mockCheckForUpdateAsync).toHaveBeenCalledTimes(1);
  });

  it('looks for an update every fifteen minutes while the app stays open, without restarting', async () => {
    mockCheckForUpdateAsync.mockResolvedValue({ isAvailable: true });
    render(<ResumeUpdateHost />);

    await act(async () => { jest.advanceTimersByTime(14 * MINUTE); });
    expect(mockCheckForUpdateAsync).not.toHaveBeenCalled();

    await act(async () => { jest.advanceTimersByTime(1 * MINUTE); await Promise.resolve(); await Promise.resolve(); });
    expect(mockCheckForUpdateAsync).toHaveBeenCalledTimes(1);
    expect(mockFetchUpdateAsync).toHaveBeenCalledTimes(1);
    expect(mockReloadAsync).not.toHaveBeenCalled();
  });

  it('stops looking while the app stays open once an update is waiting', async () => {
    mockUpdatesState = { isUpdatePending: true };
    render(<ResumeUpdateHost />);

    await act(async () => { jest.advanceTimersByTime(60 * MINUTE); });

    expect(mockCheckForUpdateAsync).not.toHaveBeenCalled();
    expect(mockReloadAsync).not.toHaveBeenCalled();
  });

  it('does not look while the app is in the background', async () => {
    render(<ResumeUpdateHost />);
    act(() => listener?.('background'));

    await act(async () => { jest.advanceTimersByTime(60 * MINUTE); });

    expect(mockCheckForUpdateAsync).not.toHaveBeenCalled();
  });
});
