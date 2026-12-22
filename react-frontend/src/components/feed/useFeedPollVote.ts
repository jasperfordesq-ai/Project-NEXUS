// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useRef } from 'react';
import { useToast } from '@/contexts';
import { api } from '@/lib/api';
import { logError } from '@/lib/logger';
import type { FeedItem, PollData } from './types';

/** Put a poll's new state on its card, leaving every other item as it was. */
export function withPollData(items: FeedItem[], pollId: number, poll: PollData): FeedItem[] {
  return items.map((item) => (item.id === pollId && item.type === 'poll' ? { ...item, poll_data: poll } : item));
}

const hasOptions = (body: unknown): body is PollData =>
  typeof body === 'object' && body !== null && Array.isArray((body as Partial<PollData>).options);

/**
 * Vote on a poll in any feed. A refused vote is explained in the server's own
 * words and the card is brought up to date, because the usual reason is that
 * the poll closed, or the member voted, somewhere else.
 */
export function useFeedPollVote(onPoll: (pollId: number, poll: PollData) => void, failedMessage: string) {
  const toast = useToast();
  const latest = useRef({ toast, onPoll, failedMessage });
  latest.current = { toast, onPoll, failedMessage };

  return useCallback(async (pollId: number, optionId: number): Promise<void> => {
    try {
      const response = await api.post<PollData>(`/v2/feed/polls/${pollId}/vote`, { option_id: optionId });
      if (response.success && hasOptions(response.data)) {
        latest.current.onPoll(pollId, response.data);
        return;
      }
      if (!response.success) latest.current.toast.error(response.error || latest.current.failedMessage);
    } catch (err) {
      logError('Failed to vote', err);
      latest.current.toast.error(latest.current.failedMessage);
      return;
    }

    try {
      const current = await api.get<PollData>(`/v2/feed/polls/${pollId}`, { cacheTtlMs: 0 });
      if (current.success && hasOptions(current.data)) latest.current.onPoll(pollId, current.data);
    } catch (err) {
      logError('Failed to refresh poll', err);
    }
  }, []);
}
