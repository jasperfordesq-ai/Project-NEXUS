// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

vi.mock('@/lib/api', () => ({ api: { get: mocks.get, post: mocks.post } }));
vi.mock('@/lib/logger', () => ({ logError: vi.fn() }));
vi.mock('@/contexts', () => ({ useToast: () => mocks.toast }));

import { useFeedPollVote, withPollData } from './useFeedPollVote';
import type { FeedItem, PollData } from './types';

const poll: PollData = {
  id: 4, question: 'Choose', options: [], total_votes: 1, user_vote_option_id: 2, is_active: true,
};

function setup() {
  const onPoll = vi.fn();
  const { result } = renderHook(() => useFeedPollVote(onPoll, 'Vote failed'));
  return { vote: result.current, onPoll };
}

describe('useFeedPollVote', () => {
  beforeEach(() => vi.clearAllMocks());

  it('puts the poll the server returns on the card', async () => {
    mocks.post.mockResolvedValue({ success: true, data: poll });
    const { vote, onPoll } = setup();

    await vote(4, 2);

    expect(mocks.post).toHaveBeenCalledWith('/v2/feed/polls/4/vote', { option_id: 2 });
    expect(onPoll).toHaveBeenCalledWith(4, poll);
    expect(mocks.toast.error).not.toHaveBeenCalled();
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it("shows the server's reason for a refused vote and brings the card up to date", async () => {
    const closed = { ...poll, status: 'closed' as const };
    mocks.post.mockResolvedValue({ success: false, code: 'POLL_CLOSED', error: 'This poll has closed.' });
    mocks.get.mockResolvedValue({ success: true, data: closed });
    const { vote, onPoll } = setup();

    await vote(4, 2);

    expect(mocks.toast.error).toHaveBeenCalledWith('This poll has closed.');
    expect(onPoll).toHaveBeenCalledWith(4, closed);
  });

  it('falls back to a plain message when the request itself fails', async () => {
    mocks.post.mockRejectedValue(new Error('offline'));
    const { vote, onPoll } = setup();

    await vote(4, 2);

    expect(mocks.toast.error).toHaveBeenCalledWith('Vote failed');
    expect(onPoll).not.toHaveBeenCalled();
  });
});

describe('withPollData', () => {
  it('changes only the poll with that number, not a post that shares it', () => {
    const items = [{ id: 4, type: 'post' }, { id: 4, type: 'poll' }, { id: 5, type: 'poll' }] as FeedItem[];
    const next = withPollData(items, 4, poll);
    expect(next[0]).toBe(items[0]);
    expect(next[1]?.poll_data).toBe(poll);
    expect(next[2]).toBe(items[2]);
  });
});
