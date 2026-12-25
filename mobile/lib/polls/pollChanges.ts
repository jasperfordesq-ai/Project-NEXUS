// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Tells the polls list what happened to a poll on its own page, so the list can show it
 * without a reload. A reload would throw away the member's place (see polls.tsx). The feed
 * shows polls too, so its lists hear it as well.
 */

import type { Poll } from '@/lib/api/polls';
import { announceFeedPoll, announceFeedRemoval } from '@/lib/feed/feedListEdits';

export type PollChange = { type: 'updated'; poll: Poll } | { type: 'deleted'; id: number };

type Listener = (change: PollChange) => void;

const listeners = new Set<Listener>();

export function announcePollChange(change: PollChange): void {
  listeners.forEach((listener) => listener(change));
  if (change.type === 'updated') {
    announceFeedPoll(change.poll);
  } else {
    announceFeedRemoval({ type: 'poll', id: change.id });
  }
}

export function onPollChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
