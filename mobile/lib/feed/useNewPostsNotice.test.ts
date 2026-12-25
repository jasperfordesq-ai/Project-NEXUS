// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';

import type { FeedItem } from '@/lib/api/feed';
import { NEW_POSTS_CHECK_MS, useNewPostsNotice } from './useNewPostsNotice';

const START = new Date('2026-12-25T12:00:00Z').getTime();
const row = (id: number, createdAt: string, author = 2) =>
  ({ type: 'post', id, user_id: author, created_at: createdAt }) as unknown as FeedItem;
const loaded = [row(1, '2026-12-25T11:00:00Z')];
const newer = row(2, '2026-12-25T12:03:00Z');

let now = START;
let appStateHandler: ((state: string) => void) | null = null;

beforeEach(() => {
  now = START;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_event: string, handler: (state: string) => void) => {
    appStateHandler = handler;
    return { remove: jest.fn() };
  }) as never);
});
afterEach(() => jest.restoreAllMocks());

function setup(fetchLatest: () => Promise<FeedItem[]>, overrides: Record<string, unknown> = {}) {
  return renderHook((props: Record<string, unknown>) => useNewPostsNotice({
    enabled: true, items: loaded, isLoading: false, failed: false, ownUserId: 9, fetchLatest, ...overrides, ...props,
  }), { initialProps: {} });
}

describe('useNewPostsNotice', () => {
  it('says there is something new when the member returns to the app', async () => {
    const { result } = setup(jest.fn().mockResolvedValue([newer, loaded[0]]));
    expect(result.current.hasNewPosts).toBe(false);

    now += NEW_POSTS_CHECK_MS + 1;
    act(() => appStateHandler?.('active'));

    await waitFor(() => expect(result.current.hasNewPosts).toBe(true));
  });

  it('asks the server at most once in each interval', () => {
    const fetchLatest = jest.fn().mockResolvedValue([]);
    const { result } = setup(fetchLatest);

    act(() => result.current.check());
    expect(fetchLatest).not.toHaveBeenCalled();

    now += NEW_POSTS_CHECK_MS + 1;
    act(() => { result.current.check(); result.current.check(); });
    expect(fetchLatest).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['is already on screen', loaded[0]],
    ['is older than the list', row(3, '2026-12-24T09:00:00Z')],
    ['is the member’s own', row(4, '2026-12-25T12:03:00Z', 9)],
  ])('stays quiet when the newest thing %s', async (_label, latest) => {
    const fetchLatest = jest.fn().mockResolvedValue([latest]);
    const { result } = setup(fetchLatest);
    now += NEW_POSTS_CHECK_MS + 1;
    await act(async () => { result.current.check(); });
    expect(fetchLatest).toHaveBeenCalled();
    expect(result.current.hasNewPosts).toBe(false);
  });

  it('stays quiet when the check itself fails', async () => {
    const { result } = setup(jest.fn().mockRejectedValue(new Error('offline')));
    now += NEW_POSTS_CHECK_MS + 1;
    await act(async () => { result.current.check(); });
    expect(result.current.hasNewPosts).toBe(false);
  });

  it('clears once the list has been read again', async () => {
    const { result, rerender } = setup(jest.fn().mockResolvedValue([newer]));
    now += NEW_POSTS_CHECK_MS + 1;
    await act(async () => { result.current.check(); });
    expect(result.current.hasNewPosts).toBe(true);

    rerender({ isLoading: true });
    rerender({ isLoading: false, items: [newer, loaded[0]] });
    expect(result.current.hasNewPosts).toBe(false);
  });

  it('still finds what was written before a refresh that failed', async () => {
    const { result, rerender } = setup(jest.fn().mockResolvedValue([newer]));
    now = START + 10 * 60_000;
    rerender({ isLoading: true });
    rerender({ isLoading: false, failed: true });

    now += NEW_POSTS_CHECK_MS + 1;
    await act(async () => { result.current.check(); });
    expect(result.current.hasNewPosts).toBe(true);
  });

  it('counts from when the list was asked for, not from when it arrived', async () => {
    const { result, rerender } = setup(jest.fn().mockResolvedValue([newer]));
    now = START + 2 * 60_000;
    rerender({ isLoading: true });
    now = START + 4 * 60_000;
    rerender({ isLoading: false });

    now += NEW_POSTS_CHECK_MS + 1;
    await act(async () => { result.current.check(); });
    expect(result.current.hasNewPosts).toBe(true);
  });

  it('ignores an answer that arrives after the list was read again', async () => {
    let answer: (items: FeedItem[]) => void = () => {};
    const { result, rerender } = setup(() => new Promise((resolve) => { answer = resolve; }));
    now += NEW_POSTS_CHECK_MS + 1;
    act(() => result.current.check());
    rerender({ isLoading: true });
    rerender({ isLoading: false });
    await act(async () => answer([newer]));
    expect(result.current.hasNewPosts).toBe(false);
  });
});
