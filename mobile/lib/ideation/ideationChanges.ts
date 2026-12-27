// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * What happened to a challenge or an idea on its own page, told to the lists behind it, so they
 * can show it without a reload. A reload would throw away the member's place, and every reading
 * of a challenge is counted by the server as one more view.
 */

import type { IdeationChallenge, IdeationIdea } from '@/lib/api/ideation';
import { announceFeedRemoval } from '@/lib/feed/feedListEdits';

export type IdeationChange =
  | { type: 'challenge'; id: number; fields: Partial<IdeationChallenge> }
  | { type: 'challenge-deleted'; id: number }
  /** A new challenge, or one whose place in a filtered list may have changed. */
  | { type: 'challenges-stale' }
  | { type: 'idea'; id: number; challengeId: number; fields: Partial<IdeationIdea> }
  | { type: 'idea-deleted'; id: number; challengeId: number }
  /** A new idea or draft: only the server knows its place in the list. */
  | { type: 'ideas-stale'; challengeId: number }
  /** The result of a challenge was recorded or changed. */
  | { type: 'outcome'; challengeId: number };

type Listener = (change: IdeationChange) => void;

const listeners = new Set<Listener>();

export function announceIdeationChange(change: IdeationChange): void {
  listeners.forEach((listener) => listener(change));
  if (change.type === 'challenge-deleted') announceFeedRemoval({ type: 'challenge', id: change.id });
}

export function onIdeationChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
