// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * The root navigator's redirect effect, as a sequence of renders. `app/_layout.tsx`
 * cannot be rendered in a test (module-scope side effects, six providers), so the effect
 * lives in a hook and is driven here exactly as React drives it: one render per state
 * change, including the render after a navigation where `usePathname()` has not caught
 * up yet.
 */

import { renderHook } from '@testing-library/react-native';
import { useAuthRedirectEffect, type AuthRedirectEffectInput } from './useAuthRedirectEffect';
import { pendingRecoveryLinkStore } from './pendingRecoveryLinkStore';
import { runningLinkOwner } from './runningLinkOwner';

function harness(overrides: Partial<AuthRedirectEffectInput> = {}) {
  const navigate = jest.fn<'navigated' | 'external' | 'ignored', [string]>(() => 'navigated');
  const replace = jest.fn();
  const setPendingDeepLink = jest.fn();
  const base: AuthRedirectEffectInput = {
    isLoading: true,
    isAuthenticated: false,
    onboardingCompleted: true,
    hasSelectedTenant: true,
    pathname: '/',
    pendingDeepLink: null,
    setPendingDeepLink,
    navigate,
    replace,
    ...overrides,
  };
  const hook = renderHook((props: AuthRedirectEffectInput) => useAuthRedirectEffect(props), {
    initialProps: base,
  });
  return {
    navigate,
    replace,
    setPendingDeepLink,
    next: (patch: Partial<AuthRedirectEffectInput>) => {
      Object.assign(base, patch);
      hook.rerender({ ...base });
    },
  };
}

describe('useAuthRedirectEffect', () => {
  it('keeps the screen a push tap opened through the stale-pathname render that follows', () => {
    const h = harness();
    expect(h.navigate).not.toHaveBeenCalled();
    expect(h.replace).not.toHaveBeenCalled();

    // The link arrived before auth resolved; auth now resolves while still on the spinner.
    h.next({ isLoading: false, isAuthenticated: true, pendingDeepLink: '/messages/7' });
    expect(h.navigate).toHaveBeenCalledWith('/messages/7');
    expect(h.setPendingDeepLink).toHaveBeenCalledWith(null);

    // One render later the queue is empty and usePathname() still says '/'.
    h.next({ pendingDeepLink: null, pathname: '/' });
    expect(h.replace).not.toHaveBeenCalled();

    // The pathname catches up: nothing to do.
    h.next({ pathname: '/thread' });
    expect(h.replace).not.toHaveBeenCalled();
    expect(h.navigate).toHaveBeenCalledTimes(1);

    // Much later the member is back on the spinner for real: the guard has released.
    h.next({ pathname: '/' });
    expect(h.replace).toHaveBeenCalledWith('/(tabs)/home');
  });

  it('still falls through to Home when the link opened nothing', () => {
    const h = harness();
    h.navigate.mockReturnValue('ignored');

    h.next({ isLoading: false, isAuthenticated: true, pendingDeepLink: '/route-nobody-has/1' });
    expect(h.navigate).toHaveBeenCalledTimes(1);

    h.next({ pendingDeepLink: null, pathname: '/' });
    expect(h.replace).toHaveBeenCalledWith('/(tabs)/home');
  });

  it('replaces to Home once on a plain cold start, not again on the stale render', () => {
    const h = harness();

    h.next({ isLoading: false, isAuthenticated: true });
    expect(h.replace).toHaveBeenCalledTimes(1);
    expect(h.replace).toHaveBeenCalledWith('/(tabs)/home');

    // Re-render with everything unchanged except a new object identity (what a provider
    // update does) while usePathname() has not moved off '/' yet.
    h.next({});
    expect(h.replace).toHaveBeenCalledTimes(1);
  });

  it('drops a queued account-recovery link once the member is signed in, and goes home', () => {
    pendingRecoveryLinkStore.remember('nexus://reset-password?token=used');
    const h = harness();

    h.next({ isLoading: false, isAuthenticated: true, pendingDeepLink: 'nexus://reset-password?token=used' });

    expect(h.setPendingDeepLink).toHaveBeenCalledWith(null);
    expect(h.navigate).not.toHaveBeenCalled();
    expect(pendingRecoveryLinkStore.consume()).toBeNull();
  });

  it('leaves a recovery link alone while the community picker is open, which consumes it itself', () => {
    const h = harness();

    h.next({
      isLoading: false,
      isAuthenticated: false,
      hasSelectedTenant: true,
      pathname: '/select-tenant',
      pendingDeepLink: 'nexus://reset-password?token=fresh',
    });

    expect(h.navigate).not.toHaveBeenCalled();
    expect(h.replace).not.toHaveBeenCalled();
  });

  it('sends a signed-out member to login and clears nothing it did not queue', () => {
    const h = harness();

    h.next({ isLoading: false, isAuthenticated: false, pathname: '/messages' });
    expect(h.replace).toHaveBeenCalledWith('/(auth)/login');
    expect(h.navigate).not.toHaveBeenCalled();
  });
});

const mockCaptureMessage = jest.fn();
jest.mock('@sentry/react-native', () => ({
  addBreadcrumb: jest.fn(),
  captureMessage: (...args: unknown[]) => mockCaptureMessage(...args),
  captureException: jest.fn(),
}));
jest.mock('@/lib/storage', () => ({
  storage: { get: jest.fn().mockResolvedValue(null), set: jest.fn(), remove: jest.fn() },
}));

import { pushLanding } from '@/lib/observability/pushTrail';

describe('useAuthRedirectEffect push trail', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    pushLanding.current = null;
  });

  it('reports a push tap that ends on Home instead of its screen', () => {
    const h = harness();
    h.next({ isLoading: false, isAuthenticated: true, pendingDeepLink: '/messages/7' });
    expect(pushLanding.current).toEqual(expect.objectContaining({ link: '/messages/7', from: '/' }));

    h.next({ pendingDeepLink: null, pathname: '/' });
    h.next({ pathname: '/home' });

    expect(mockCaptureMessage).toHaveBeenCalledTimes(1);
    expect(mockCaptureMessage.mock.calls[0][0]).toContain('landed on Home');
  });

  it('expects no landing for a link that opened nothing', () => {
    const h = harness();
    h.navigate.mockReturnValue('ignored');
    h.next({ isLoading: false, isAuthenticated: true, pendingDeepLink: '/route-nobody-has/1' });

    expect(pushLanding.current).toBeNull();
  });
});

describe("useAuthRedirectEffect and the community's choice about the welcome steps", () => {
  it('does not send an unfinished member to steps the community does not require', () => {
    const h = harness({
      isLoading: false,
      isAuthenticated: true,
      onboardingCompleted: false,
      welcomeStepsCompulsory: false,
      pathname: '/home',
    });
    expect(h.replace).not.toHaveBeenCalled();
  });

  it('sends them there as soon as the community settings say the steps are compulsory', () => {
    const h = harness({
      isLoading: false,
      isAuthenticated: true,
      onboardingCompleted: false,
      welcomeStepsCompulsory: false,
      pathname: '/home',
    });
    h.next({ welcomeStepsCompulsory: true });
    expect(h.replace).toHaveBeenCalledWith('/(modals)/onboarding');
  });
});

describe('useAuthRedirectEffect and links that arrive while the app is running', () => {
  it('takes them only while a member is signed in', () => {
    const h = harness();
    expect(runningLinkOwner.isTaken()).toBe(false);
    h.next({ isLoading: false, isAuthenticated: true, pathname: '/home' });
    expect(runningLinkOwner.isTaken()).toBe(true);
    h.next({ isAuthenticated: false, pathname: '/login' });
    expect(runningLinkOwner.isTaken()).toBe(false);
  });
});
