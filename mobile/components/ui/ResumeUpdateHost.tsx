// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Brings over-the-air updates to members without their having to restart the app
 * themselves (owner, 18 Dec 2026): every published fix reaches a member either through
 * the "Update ready — Restart now" prompt or by the app restarting itself on return.
 *
 * Until now a downloaded update took effect only when the member fully closed and
 * reopened the app, or tapped "Restart now" on the "Update ready" prompt
 * (`UpdateReadyHost`). Switching away and back never counted, and the app only asked for
 * an update when it first opened. This host adds both halves:
 *
 * - when the app goes to the background it notes the time, and whether a text field had
 *   the keyboard;
 * - when it comes back, `decideOnResume` says whether to restart onto a waiting update
 *   (away 10 minutes or more, and nothing in the way, see `lib/updates/updateHolds`), to
 *   look for a new one (at most every 15 minutes), or to do nothing;
 * - while the app is open it looks for a new update every 15 minutes and downloads it
 *   quietly, so `UpdateReadyHost` can offer "Restart now" without the member leaving.
 *
 * It never restarts by itself while the app is in use: only at the moment of return, and only when
 * the member has been gone long enough to have finished what they were doing. Renders
 * nothing. Like `UpdateReadyHost`, it does nothing in development or Expo Go.
 */

import { useEffect, useRef } from 'react';
import { AppState, type AppStateStatus, TextInput } from 'react-native';
import * as Updates from 'expo-updates';

import { reportBreadcrumb, reportException } from '@/lib/observability/report';
import { CHECK_INTERVAL_MS, decideOnResume } from '@/lib/updates/resumeUpdatePolicy';
import { updateBlockers } from '@/lib/updates/updateHolds';

/** How often the open app looks at its clock to see whether a check is due. */
const FOREGROUND_TICK_MS = 60 * 1000;

function textFieldHasFocus(): boolean {
  try {
    return TextInput.State.currentlyFocusedInput() != null;
  } catch {
    // Unknown is treated as "typing": the cost of a missed restart is one more wait.
    return true;
  }
}

export default function ResumeUpdateHost(): null {
  const { isUpdatePending } = Updates.useUpdates();
  const pendingRef = useRef(isUpdatePending);
  pendingRef.current = isUpdatePending;

  // The app already asks once as it opens (`checkAutomatically: "ON_LOAD"`).
  const lastCheckAt = useRef(Date.now());
  const leftAt = useRef<number | null>(null);
  const typingWhenLeft = useRef(false);
  const busy = useRef(false);
  // Mounted as the app opens, so it starts in the foreground; the change events keep it true.
  const inForeground = useRef(true);

  useEffect(() => {
    if (!Updates.isEnabled) return undefined;

    const checkAndDownload = (now: number) => {
      busy.current = true;
      lastCheckAt.current = now;
      void (async () => {
        try {
          const result = await Updates.checkForUpdateAsync();
          if (result.isAvailable) {
            // Downloads only. `isUpdatePending` then turns true, the "Update ready"
            // prompt offers a restart, and the next return applies it.
            await Updates.fetchUpdateAsync();
          }
        } catch {
          // No connection, or the update service unreachable: an ordinary event on a
          // phone, retried at the next check. Not worth an error report.
          reportBreadcrumb('updates', 'Update check did not complete');
        } finally {
          busy.current = false;
        }
      })();
    };

    const onChange = (next: AppStateStatus) => {
      if (next === 'background') {
        inForeground.current = false;
        if (leftAt.current === null) {
          leftAt.current = Date.now();
          typingWhenLeft.current = textFieldHasFocus();
        }
        return;
      }
      if (next !== 'active') return;
      inForeground.current = true;

      const now = Date.now();
      const awayMs = leftAt.current === null ? 0 : now - leftAt.current;
      const wasTypingWhenLeft = typingWhenLeft.current;
      leftAt.current = null;
      typingWhenLeft.current = false;
      if (busy.current) return;

      const blockers = updateBlockers();
      const action = decideOnResume({
        enabled: Updates.isEnabled,
        updatePending: pendingRef.current,
        awayMs,
        blockers,
        wasTypingWhenLeft,
        lastCheckAt: lastCheckAt.current,
        now,
      });

      if (action === 'apply') {
        busy.current = true;
        reportBreadcrumb('updates', 'Applying a downloaded update on return', {
          away_minutes: String(Math.round(awayMs / 60000)),
        });
        // reloadAsync rejects when it cannot reload; that must never surface as a crash,
        // so it is reported and the member simply carries on with the current version.
        void Updates.reloadAsync().catch((error: unknown) => {
          busy.current = false;
          reportException(error, { context: 'update-apply-on-resume' }, 'update-apply-on-resume-failed');
        });
        return;
      }

      if (pendingRef.current && blockers.length > 0) {
        reportBreadcrumb('updates', 'Update waiting; held on return', { reasons: blockers.join(',') });
      }

      if (action === 'check') {
        checkAndDownload(now);
      }
    };

    // While the app is open: look for a new update once the last look is 15 minutes old.
    // A one-minute tick rather than a 15-minute timer, because timers stop while the app
    // is in the background and the clock, not the timer, decides when a check is due.
    const tick = setInterval(() => {
      if (!inForeground.current) return;
      if (busy.current || pendingRef.current) return;
      const now = Date.now();
      if (now - lastCheckAt.current < CHECK_INTERVAL_MS) return;
      checkAndDownload(now);
    }, FOREGROUND_TICK_MS);

    const subscription = AppState.addEventListener('change', onChange);
    return () => {
      subscription.remove();
      clearInterval(tick);
    };
  }, []);

  return null;
}
