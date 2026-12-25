// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useMemo, useRef } from 'react';
import { api, type ApiResponse } from '@/lib/api';

type ReactionCounts = Record<string, number>;
type HasReactions = { id: number; reactions?: ReactionCounts };

/** What `POST /v2/messages/{id}/reactions` answers, for one-to-one and group messages alike. */
export interface ReactionAnswer {
  action?: 'added' | 'removed';
  /** The message's totals after the change. Absent from a server older than 25 Dec 2026. */
  counts?: ReactionCounts;
}

export interface SentReaction {
  response: ApiResponse<ReactionAnswer>;
  /** Puts the answer into the loaded messages. */
  update: <M extends HasReactions>(messages: M[]) => M[];
}

/**
 * The totals to show after your own reaction.
 *
 * Set from the server's `counts`, never worked out here: a second emoji can
 * replace the first, and the live update for the same reaction often arrives
 * before the answer, so adding one showed an old emoji or counted twice.
 */
function reactionsAfter(current: ReactionCounts | undefined, emoji: string, answer: ReactionAnswer | undefined): ReactionCounts | undefined {
  if (answer?.counts) return { ...answer.counts };
  if (answer?.action !== 'added' && answer?.action !== 'removed') return current;

  const next = { ...current };
  const count = (next[emoji] ?? 0) + (answer.action === 'added' ? 1 : -1);
  if (count > 0) next[emoji] = count;
  else delete next[emoji];
  return next;
}

/**
 * Sends the member's reactions and keeps the newest totals on screen.
 *
 * - Reactions to one message go out one after another, so the server handles
 *   them in the order they were pressed and the last answer is the newest.
 * - `noteOwnEvent`: the live update for a reaction still waiting for its answer
 *   carries the same totals, and anything shown after it is newer. The answer
 *   is then left out. The action tells it from a late update for the press
 *   before, because pressing one emoji again does the opposite.
 * - `startLoad`: call when totals are requested; the function it returns says
 *   whether they may still be shown for a message when they arrive.
 */
export function useReactionSender() {
  const queue = useRef(new Map<number, Promise<unknown>>());
  const waiting = useRef(new Map<number, { emoji: string; settledBy?: ReactionAnswer['action'] }>());
  const answeredAt = useRef(new Map<number, number>());
  const clock = useRef(0);

  return useMemo(() => ({
    send(messageId: number, emoji: string): Promise<SentReaction> {
      const run = async (): Promise<SentReaction> => {
        const mine: { emoji: string; settledBy?: ReactionAnswer['action'] } = { emoji };
        waiting.current.set(messageId, mine);
        try {
          const response = await api.post<ReactionAnswer>(`/v2/messages/${messageId}/reactions`, { emoji });
          if (response.success && response.data?.counts) {
            clock.current += 1;
            answeredAt.current.set(messageId, clock.current);
          }
          const isAlreadyShown = mine.settledBy !== undefined && mine.settledBy === response.data?.action;
          return {
            response,
            update: (messages) => (!response.success || isAlreadyShown ? messages : messages.map((message) => (
              message.id === messageId ? { ...message, reactions: reactionsAfter(message.reactions, emoji, response.data) } : message
            ))),
          };
        } finally {
          waiting.current.delete(messageId);
        }
      };
      const sent = (queue.current.get(messageId) ?? Promise.resolve()).then(run);
      // A failed reaction must not hold up the next one.
      const settled = sent.then(() => undefined, () => undefined);
      queue.current.set(messageId, settled);
      void settled.then(() => {
        if (queue.current.get(messageId) === settled) queue.current.delete(messageId);
      });
      return sent;
    },

    noteOwnEvent(messageId: number, emoji: string, action: 'added' | 'removed'): void {
      const mine = waiting.current.get(messageId);
      if (mine?.emoji === emoji) mine.settledBy = action;
    },

    startLoad(): (messageId: number) => boolean {
      const startedAt = clock.current;
      return (messageId) => (answeredAt.current.get(messageId) ?? 0) <= startedAt;
    },
  }), []);
}
