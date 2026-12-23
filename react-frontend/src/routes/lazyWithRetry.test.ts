// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ATTEMPT_SERIES_RESET_MS,
  MAX_RECOVERY_ATTEMPTS,
  RELOAD_GRACE_MS,
  handlePreloadErrorEvent,
  importWithChunkRecovery,
  isChunkLoadError,
  requestStaleChunkRecovery,
} from './lazyWithRetry';

/** Collect the reload/purge order so escalation can be asserted precisely. */
function makeHarness() {
  const calls: string[] = [];
  const reload = vi.fn(() => { calls.push('reload'); });
  const purge = vi.fn(() => { calls.push('purge'); return Promise.resolve(); });
  const schedule = vi.fn(() => { /* timeout guard never fires in tests */ });
  return { calls, reload, purge, schedule };
}

describe('dynamic import chunk recovery', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    sessionStorage.clear();
  });

  it('recognizes the deployed stale-chunk error variants', () => {
    expect(isChunkLoadError(new Error('Failed to fetch dynamically imported module'))).toBe(true);
    expect(isChunkLoadError(new Error('Unable to preload CSS for /assets/app.css'))).toBe(true);

    const namedError = new Error('chunk failed');
    namedError.name = 'ChunkLoadError';
    expect(isChunkLoadError(namedError)).toBe(true);
    expect(isChunkLoadError(new Error('ordinary API failure'))).toBe(false);
  });

  it('recognizes the Safari wording of a stale-chunk failure', () => {
    // REGRESSION (Sentry NEXUS-REACT-16, 2026-10-24): an iPhone left open across
    // a deploy hit Safari's "Importing a module script failed." on /members. The
    // matcher only knew the Chrome and Firefox wording, so no reload was tried
    // and the member got the crash screen.
    const safariError = new TypeError('Importing a module script failed.');
    expect(isChunkLoadError(safariError)).toBe(true);

    const { reload, purge, schedule } = makeHarness();
    expect(requestStaleChunkRecovery(safariError, { reload, purge, schedule })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('never reloads or wipes the offline copy while the device is offline', () => {
    // REGRESSION (2026-11-12, CI E2E "clean installation restarts the public
    // shell"): offline, a toast asked for a part of the app that had not been
    // saved yet. The failed load was taken for a deploy, the saved offline pages
    // were wiped and the page reloaded, and the member was left with a blank
    // screen. Nothing changed on the server, so a reload can only lose the page.
    const onLine = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    try {
      const { reload, purge, schedule } = makeHarness();
      const error = new Error('Failed to fetch dynamically imported module');
      for (let attempt = 1; attempt <= MAX_RECOVERY_ATTEMPTS; attempt += 1) {
        expect(requestStaleChunkRecovery(error, { reload, purge, schedule, now: () => attempt * 1_000 })).toBe(false);
      }
      expect(reload).not.toHaveBeenCalled();
      expect(purge).not.toHaveBeenCalled();
      expect(sessionStorage.length).toBe(0);
    } finally {
      onLine.mockRestore();
    }
  });

  it('returns a successfully imported module unchanged', async () => {
    const module = { value: 'loaded' };
    await expect(importWithChunkRecovery(async () => module)).resolves.toBe(module);
  });

  it('preserves active text entry and surfaces a retryable chunk failure', async () => {
    const input = document.createElement('input');
    document.body.append(input);
    input.focus();
    const error = new Error('Loading chunk 42 failed');

    expect(requestStaleChunkRecovery(error)).toBe(false);
    expect(sessionStorage.length).toBe(0);
    await expect(importWithChunkRecovery(async () => Promise.reject(error))).rejects.toBe(error);
  });

  it('retries more than once before giving up', async () => {
    // REGRESSION (2026-09-13): recovery used to allow a single reload per route
    // per 30s and then fall through to the crash screen. A deploy reliably
    // produces two failures in a row — the reload re-requests the same stale
    // shell — so one attempt was never enough and users saw "Something went
    // wrong" instead of a recovered app.
    const error = new Error('Failed to fetch dynamically imported module');
    const { reload, purge, schedule } = makeHarness();

    for (let attempt = 1; attempt <= MAX_RECOVERY_ATTEMPTS; attempt += 1) {
      expect(requestStaleChunkRecovery(error, {
        reload, purge, schedule, now: () => attempt * 1_000,
      })).toBe(true);
      await Promise.resolve();
    }

    expect(reload).toHaveBeenCalledTimes(MAX_RECOVERY_ATTEMPTS);
    expect(MAX_RECOVERY_ATTEMPTS).toBeGreaterThan(1);
  });

  it('gives up once the attempt budget is spent so the error surfaces', async () => {
    const error = new Error('Failed to fetch dynamically imported module');
    const { reload, purge, schedule } = makeHarness();

    for (let attempt = 1; attempt <= MAX_RECOVERY_ATTEMPTS; attempt += 1) {
      requestStaleChunkRecovery(error, { reload, purge, schedule, now: () => attempt * 1_000 });
      await Promise.resolve();
    }

    // One past the budget: no further reload, so the boundary can render.
    expect(requestStaleChunkRecovery(error, {
      reload, purge, schedule, now: () => (MAX_RECOVERY_ATTEMPTS + 1) * 1_000,
    })).toBe(false);
    expect(reload).toHaveBeenCalledTimes(MAX_RECOVERY_ATTEMPTS);
  });

  it('purges cached HTML shells before every retry after the first', async () => {
    // A plain reload asks the service worker for the same URL and gets the same
    // previous-build shell back. Dropping the caches that can hold HTML forces
    // the navigation to the network.
    const error = new Error('Failed to fetch dynamically imported module');
    const { calls, reload, purge, schedule } = makeHarness();

    requestStaleChunkRecovery(error, { reload, purge, schedule, now: () => 1_000 });
    await Promise.resolve();
    expect(calls).toEqual(['reload']);
    expect(purge).not.toHaveBeenCalled();

    requestStaleChunkRecovery(error, { reload, purge, schedule, now: () => 2_000 });
    await Promise.resolve();
    expect(calls).toEqual(['reload', 'purge', 'reload']);
  });

  it('still reloads when the cache purge rejects or hangs', async () => {
    const error = new Error('Failed to fetch dynamically imported module');
    const reload = vi.fn();
    const schedule = vi.fn();
    const rejecting = vi.fn(() => Promise.reject(new Error('Cache API unavailable')));

    requestStaleChunkRecovery(error, { reload, purge: rejecting, schedule, now: () => 1_000 });
    requestStaleChunkRecovery(error, { reload, purge: rejecting, schedule, now: () => 2_000 });
    await Promise.resolve();
    await Promise.resolve();

    expect(reload).toHaveBeenCalledTimes(2);

    // And a hung purge is rescued by the scheduled timeout guard.
    const hanging = vi.fn(() => new Promise<void>(() => { /* never settles */ }));
    const guarded = vi.fn();
    const laterReload = vi.fn();
    requestStaleChunkRecovery(error, {
      reload: laterReload, purge: hanging, schedule: guarded, now: () => 3_000,
    });
    expect(guarded).toHaveBeenCalledTimes(1);
    expect(laterReload).not.toHaveBeenCalled();
    const guardCallback = guarded.mock.calls[0]?.[0];
    expect(guardCallback).toBeTypeOf('function');
    (guardCallback as () => void)();
    expect(laterReload).toHaveBeenCalledTimes(1);
  });

  it('starts a fresh attempt budget after a quiet period', async () => {
    const error = new Error('Failed to fetch dynamically imported module');
    const { reload, purge, schedule } = makeHarness();

    for (let attempt = 1; attempt <= MAX_RECOVERY_ATTEMPTS; attempt += 1) {
      requestStaleChunkRecovery(error, { reload, purge, schedule, now: () => attempt * 1_000 });
      await Promise.resolve();
    }
    expect(requestStaleChunkRecovery(error, {
      reload, purge, schedule, now: () => MAX_RECOVERY_ATTEMPTS * 1_000,
    })).toBe(false);

    // The page ran fine for a while, then a later deploy broke it again.
    const quiet = MAX_RECOVERY_ATTEMPTS * 1_000 + ATTEMPT_SERIES_RESET_MS + 1;
    expect(requestStaleChunkRecovery(error, {
      reload, purge, schedule, now: () => quiet,
    })).toBe(true);
  });

  it('upgrades the legacy single-timestamp record without losing its attempt', () => {
    // Sessions open across the deploy that ships this change still hold the old
    // bare-timestamp value. It must count as one spent attempt, not crash.
    const error = new Error('Failed to fetch dynamically imported module');
    const { reload, purge, schedule } = makeHarness();
    sessionStorage.setItem(`chunk_reload_${window.location.pathname}`, '1000');

    expect(requestStaleChunkRecovery(error, {
      reload, purge, schedule, now: () => 2_000,
    })).toBe(true);
    expect(purge).toHaveBeenCalledTimes(1);
  });

  describe('together with Vite’s own preload handling', () => {
    /** What Vite's built `__vitePreload` helper does when a chunk fails to load. */
    function vitePreload<T>(error: Error, onEvent: (event: Event) => void): Promise<T> {
      return Promise.reject(error).catch((reason: unknown) => {
        const event = new Event('vite:preloadError', { cancelable: true });
        (event as Event & { payload?: unknown }).payload = reason;
        onEvent(event);
        if (!event.defaultPrevented) throw reason;
        return undefined as T;
      });
    }

    it('never hands React an empty module, and spends one reload per failure', async () => {
      // REGRESSION (Sentry NEXUS-REACT-17, 2026-12-23): the listener called
      // preventDefault(), so Vite resolved the import with `undefined` and
      // React.lazy crashed reading `.default` while the reload was starting.
      vi.useFakeTimers();
      try {
        const { calls, reload, purge, schedule } = makeHarness();
        const error = new Error('Failed to fetch dynamically imported module');
        const settled = vi.fn();
        const outcome = importWithChunkRecovery(() => vitePreload(error, (event) => {
          handlePreloadErrorEvent(event, { reload, purge, schedule });
        })).then((value) => settled('resolved', value), (reason) => settled('rejected', reason));

        // Still waiting on the reload: the loading state stays, no crash screen.
        await vi.advanceTimersByTimeAsync(RELOAD_GRACE_MS - 1);
        expect(settled).not.toHaveBeenCalled();
        expect(calls).toEqual(['reload']);
        const stored = sessionStorage.getItem(`chunk_reload_${window.location.pathname}`);
        expect(JSON.parse(stored ?? '{}')).toMatchObject({ attempts: 1 });

        // The reload never came: the real error reaches the boundary.
        await vi.advanceTimersByTimeAsync(1);
        await outcome;
        expect(settled).toHaveBeenCalledWith('rejected', error);
      } finally {
        vi.useRealTimers();
      }
    });

    it('leaves an ordinary import error alone', async () => {
      const { reload, purge, schedule } = makeHarness();
      const error = new Error('module threw while starting');
      await expect(importWithChunkRecovery(() => vitePreload(error, (event) => {
        handlePreloadErrorEvent(event, { reload, purge, schedule });
      }))).rejects.toBe(error);
      expect(reload).not.toHaveBeenCalled();
    });
  });
});
