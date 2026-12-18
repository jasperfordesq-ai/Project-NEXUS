// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * What to do about over-the-air updates when the member brings the app back to the front.
 * Pure, so every rule is tested without a phone.
 *
 * Owner decision, 18 December 2026: members should get a published fix without having to
 * restart the app themselves. A downloaded update only takes effect when the app
 * restarts, because the running app's code is already loaded in memory. So:
 *
 * - **apply**: an update is downloaded and waiting, the member was away at least
 *   `APPLY_AFTER_AWAY_MS`, nothing is in the way (`updateHolds`), and no text field had
 *   the keyboard when they left. The app restarts onto it as they return, which looks the
 *   same as the app starting fresh.
 * - **check**: nothing is waiting and the last check was at least `CHECK_INTERVAL_MS` ago.
 *   The app asks for a new update and downloads it quietly; it is applied on a later
 *   return, or by the "Update ready" prompt.
 * - **nothing**: otherwise.
 *
 * Ten minutes is the line because a member who has been gone that long has almost always
 * finished what they were doing, and a phone may well have closed the app by then anyway.
 * Coming back sooner is treated as still being in the middle of something.
 */

export const APPLY_AFTER_AWAY_MS = 10 * 60 * 1000;
/**
 * How often the app asks for a new update: while it is open (a timer) and when the member
 * comes back to it. 15 minutes (owner, 18 Dec 2026): a member who keeps the app open still
 * gets the "Update ready" prompt for a published fix within about a quarter of an hour.
 */
export const CHECK_INTERVAL_MS = 15 * 60 * 1000;

export type ResumeUpdateAction = 'apply' | 'check' | 'nothing';

export interface ResumeUpdateInput {
  /** `Updates.isEnabled`: false in development and Expo Go, where nothing can apply. */
  enabled: boolean;
  /** An update is downloaded and waiting for a restart. */
  updatePending: boolean;
  /** How long the app was in the background, in ms. */
  awayMs: number;
  /** `updateBlockers()` at the moment of return. */
  blockers: readonly string[];
  /** A text field had focus when the member left. */
  wasTypingWhenLeft: boolean;
  /** When the app last asked for an update (ms since epoch). */
  lastCheckAt: number;
  now: number;
}

export function decideOnResume(input: ResumeUpdateInput): ResumeUpdateAction {
  if (!input.enabled) return 'nothing';

  if (input.updatePending) {
    const safe = input.awayMs >= APPLY_AFTER_AWAY_MS
      && input.blockers.length === 0
      && !input.wasTypingWhenLeft;
    return safe ? 'apply' : 'nothing';
  }

  return input.now - input.lastCheckAt >= CHECK_INTERVAL_MS ? 'check' : 'nothing';
}
