// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import '@/global.css'; // Tailwind v4 + HeroUI Native styles — must be first
import { UgcTranslationPreferencesProvider } from '@/lib/context/UgcTranslationPreferencesContext';

import { useEffect, useMemo, useRef, useState } from 'react';
import { LogBox, View } from 'react-native';
import { Stack, router, usePathname } from 'expo-router';
import * as Linking from 'expo-linking';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { setRootBottomInset } from '@/lib/ui/rootInsets';
import { markAppReady } from '@/lib/startupTiming';
import { observeAuditedExportCleanup } from '@/lib/auditedExportCache';
import { registerLegalAcceptanceRequiredCallback, registerTenantMismatchCallback } from '@/lib/api/client';
import { flushPendingPaidCampaignOpen, observeNotificationResponses } from '@/lib/notifications';
import { ThemeProvider, DarkTheme, DefaultTheme, type Theme } from '@react-navigation/native';
import { HeroUINativeProvider } from 'heroui-native';

import { useTranslation } from 'react-i18next';
import '@/lib/i18n'; // initialise i18next before any screen renders
import { validateEnv } from '@/lib/env';
import { initHaptics } from '@/lib/haptics';
import { AuthProvider, useAuthContext } from '@/lib/context/AuthContext';
import { TenantProvider, useTenantContext } from '@/lib/context/TenantContext';
import { welcomeStepsMustBeFinished } from '@/lib/tenancy/welcomeSteps';
import { RealtimeProvider } from '@/lib/context/RealtimeContext';
import BiometricLockGate from '@/components/BiometricLockGate';
import CommunityPausedGate from '@/components/CommunityPausedGate';
import OfflineBanner from '@/components/OfflineBanner';
import ErrorBoundary from '@/components/ErrorBoundary';
import SessionNoticeHost from '@/components/ui/SessionNoticeHost';
import SessionRestoreGate from '@/components/SessionRestoreGate';
import UpdateReadyHost from '@/components/ui/UpdateReadyHost';
import ResumeUpdateHost from '@/components/ui/ResumeUpdateHost';
import { installNetworkWriteTracking } from '@/lib/updates/updateHolds';
import StoreUpdateHost from '@/components/ui/StoreUpdateHost';
import UpdateRequiredGate from '@/components/UpdateRequiredGate';
import { navigateToLink } from '@/lib/utils/navigateToLink';
import { isSignedOutOnlyLink } from '@/lib/navigation/authRedirect';
import { useAuthRedirectEffect } from '@/lib/navigation/useAuthRedirectEffect';
import { pendingRecoveryLinkStore } from '@/lib/navigation/pendingRecoveryLinkStore';
import { createTenantMismatchHandler } from '@/lib/navigation/tenantMismatch';
import { communityRepairStore } from '@/lib/tenancy/communityRepairStore';
import { sessionNoticeStore } from '@/lib/notices/sessionNoticeStore';
import { scrubSentryBreadcrumb, scrubSentryEvent } from '@/lib/observability/sentryScrubbing';
import { configureNativeTheme } from '@/lib/theme/nativeTheme';
import { holdSplash, releaseSplash } from '@/lib/ui/splash';
import { useTheme, useThemeController } from '@/lib/hooks/useTheme';
import * as Sentry from '@sentry/react-native';

// Cold deep links need a screen behind their destination so Back/Cancel can
// remove it (and trigger the unsaved-changes guard) instead of doing nothing.
export const unstable_settings = { anchor: '(tabs)' };

// Image lightbox always sits on black regardless of theme.
const IMAGE_VIEWER_BACKGROUND = '#000000';

// React Navigation otherwise defaults every navigator's scene background to its
// light theme, so any screen that doesn't paint `bg-background` would flash the
// wrong colour. Building the nav theme from the resolved scheme keeps the
// scene/card/border/text in sync with the active light or dark palette.
function useNavigationTheme(): { navTheme: Theme; scheme: 'light' | 'dark' } {
  const theme = useTheme();
  const { scheme } = useThemeController();
  const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
  return {
    scheme,
    navTheme: {
      ...base,
      colors: {
        ...base.colors,
        background: theme.bg,
        card: theme.surface,
        border: theme.border,
        text: theme.text,
      },
    },
  };
}

// Validate environment variables at startup — logs warnings for missing config
validateEnv();
configureNativeTheme();
/*
  Seeds the vibration preference from storage. Fire-and-forget: haptics default to on, so
  the only cost of the read losing a race with the first tap is one buzz a member who had
  switched them off did not want, once, at launch.
*/
void initHaptics();

/*
  🔴 Must run at module scope, before React renders anything. Without it the native splash
  hides as soon as the first component mounts — and the first component is app/index.tsx, a
  bare spinner — so a cold start showed the branded splash, then a blank spinner, then the
  real screen. `RootNavigator` releases it once there is something worth looking at; the
  hold expires on its own after five seconds so a provider that throws or a session check
  that never settles cannot strand a member on a splash screen. See lib/ui/splash.ts.
*/
holdSplash();

/*
  🔴 A LogBox banner is not only noise: it sits over the BOTTOM of the screen, on top of the
  tab bar, and swallows the tap. On 2026-08-24 that cost four of the nine nightly device
  flows — `02-auth-logout`, `03-browse-listings`, `04-browse-groups` and `08-search-flow`,
  each failing an assertion made after tapping "More" — while every unit test passed and the
  whole CI pipeline was green. Measured on a device: dismiss the banner and the same tap
  navigates immediately. So anything that raises a banner on a normal launch is a real
  problem, and the two below are here because they are known and accepted, not to hide them.
*/
/*
  🔴 THREE entries were removed on 2026-09-09 and must not come back:

    'VirtualizedLists should never be nested'
    'Each child in a list should have a unique'
    'Encountered two children with the same key'

  The last two are the platform's only warning for a duplicated row, and
  `usePaginatedApi` appended pages without de-duplicating them — so cursor pagination
  over a list the server re-orders (a post written between two page fetches, a refresh
  racing a load-more) handed React two children with the same key, and React rendered
  one of them unpredictably. The warning that would have shown this was switched off,
  which is why it survived. The hook now de-duplicates; if the warning ever fires again
  it is a real defect and must be visible.

  The first was checked rather than assumed. Every ScrollView nested near a FlatList in
  this app is HORIZONTAL inside a vertical list's header, which React Native does not
  warn about, and the only two vertical ones (marketplace-orders, marketplace-tools) are
  inside bottom sheets and render `.map()` output, not a list. Nothing in the app can
  raise it, so suppressing it only hid future mistakes.
*/
LogBox.ignoreLogs([
  'expo-notifications',
  'Non-serializable values were found in the navigation state',
  // The session payload genuinely exceeds SecureStore's 2 KB advisory size and stores
  // fine; expo warns on every write. Accepted, not hidden — if the write ever does fail,
  // `lib/storage.ts` reports it to Sentry and to our own API.
  'Value being stored in SecureStore is larger than 2048 bytes',
]);

/*
  🔴 In the device-test harness, suppress LogBox entirely.

  The banner covering the tab bar means ANY future warning silently breaks four flows, and
  a suite that can be broken by an unrelated warning cannot be trusted to report on the
  app. This is deliberately gated on an environment variable the harness sets, so a
  developer still sees every warning; `EXPO_PUBLIC_E2E` is written by
  `.github/workflows/mobile-device-tests.yml` and by `scripts/e2e.mjs`.
*/
if (process.env.EXPO_PUBLIC_E2E === '1') {
  LogBox.ignoreAllLogs(true);
}

Sentry.init({
  dsn: process.env.EXPO_PUBLIC_SENTRY_DSN ?? '',
  // Sample 10% of traces in production to reduce Sentry quota usage
  tracesSampleRate: 0.1,
  enabled: !!process.env.EXPO_PUBLIC_SENTRY_DSN,
  // Strip auth material before events leave the device. Tokens can ride along
  // in request headers (breadcrumbs) or extra context attached by API errors.
  sendDefaultPii: false,
  // Extracted to lib/observability/sentryScrubbing.ts so the one piece of code whose
  // failure would leak a bearer token can actually be tested. The extracted version
  // also matches header names case-insensitively; the inline one deleted only the
  // exact `Authorization`/`authorization` spellings, so an `AUTHORIZATION` header —
  // which HTTP permits — went out verbatim.
  beforeSend: scrubSentryEvent,
  beforeBreadcrumb: scrubSentryBreadcrumb,
});

/**
 * Root layout — wraps the entire app in providers and handles the
 * initial auth redirect (auth check → home or login).
 */
/**
 * Records the root-level bottom inset so UI inside Android modal screens
 * (where useSafeAreaInsets reports bottom: 0) can still clear the system
 * navigation bar. See lib/ui/rootInsets.ts.
 */
function RootInsetRecorder() {
  const insets = useSafeAreaInsets();
  setRootBottomInset(insets.bottom);
  return null;
}

/**
 * Records the moment the app first has something on screen — journey 7.16.
 *
 * An effect, so it runs after the first commit rather than during render, and empty deps
 * so it can only fire once. Renders nothing. `markAppReady` ignores later calls, which
 * matters under Fast Refresh: a re-mount would otherwise report a start-up of a few
 * milliseconds and hide a real regression.
 */
function StartupTimingProbe() {
  useEffect(() => {
    markAppReady();
  }, []);
  return null;
}

// Counts requests that send data, so an update is never applied mid-send. Once, at load.
installNetworkWriteTracking();

function RootLayout() {
  useEffect(observeAuditedExportCleanup, []);
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <HeroUINativeProvider>
        <SafeAreaProvider>
          <RootInsetRecorder />
          <StartupTimingProbe />
          {/*
            Shows notices published by infrastructure that has no provider of its own —
            currently "you have been signed out". Renders nothing; must stay INSIDE
            HeroUINativeProvider (which supplies the toast) and OUTSIDE ErrorBoundary, so
            a screen-level crash cannot stop the sign-out message being delivered.
          */}
          <SessionNoticeHost />
          {/*
            Offers a restart when a downloaded update is waiting. Renders nothing, needs
            the toast provider above it, and is deliberately NON-blocking — the opposite of
            UpdateRequiredGate below, which refuses to let a too-old build continue.
          */}
          <UpdateReadyHost />
          {/*
            Restarts onto a downloaded update when the member comes back after 10 minutes
            or more away, unless something unsaved or unsent is in the way. Renders nothing.
          */}
          <ResumeUpdateHost />
          {/*
            The gentle "new version available" prompt: a newer STORE build is live.
            Skippable, at most once a day per check and once a week per version, and it
            stays silent while UpdateRequiredGate is blocking or a restart is waiting.
          */}
          <StoreUpdateHost />
          <UpdateRequiredGate>
            <ErrorBoundary>
              <TenantProvider>
                <AuthProvider>
                  <UgcTranslationPreferencesProvider>
                  {/*
                    Holds the app back when start-up could NOT reach the server to check a
                    stored session — offering a retry rather than a login form the member
                    has no connection to use. Inside AuthProvider because that is where the
                    state lives, and above everything else because a half-rendered
                    signed-out app is the fault being fixed. Audit 2026-09-06, F09.
                  */}
                  <SessionRestoreGate>
                    {/*
                      Replaces everything below while the community is paused for
                      non-payment. Above RealtimeProvider so nothing keeps polling a
                      community that refuses every member request; inside AuthProvider and
                      TenantProvider because it names the community and offers sign-out.
                    */}
                    <CommunityPausedGate>
                    <RealtimeProvider>
                    {/*
                      Inside AuthProvider, because it only has anything to protect once a
                      stored session exists — and above the screens, because a locked app
                      must not render one. Journey 1.6.
                    */}
                    <BiometricLockGate>
                      <ThemedShell />
                    </BiometricLockGate>
                    </RealtimeProvider>
                    </CommunityPausedGate>
                  </SessionRestoreGate>
                </UgcTranslationPreferencesProvider>
                </AuthProvider>
              </TenantProvider>
            </ErrorBoundary>
          </UpdateRequiredGate>
        </SafeAreaProvider>
      </HeroUINativeProvider>
    </GestureHandlerRootView>
  );
}

export default Sentry.wrap(RootLayout);

/**
 * Themed shell: keeps the status bar and React Navigation scene theme in sync
 * with the resolved light/dark scheme. Lives inside the providers so it can
 * react to runtime theme changes from Settings.
 */
function ThemedShell() {
  const { navTheme, scheme } = useNavigationTheme();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [offlineBannerHeight, setOfflineBannerHeight] = useState(0);

  // Native SafeAreaView does not consume JavaScript inset overrides. Reserve
  // the measured banner height in layout; screens retain their usual safe area.

  return (
    <>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <ThemeProvider value={navTheme}>
        <View style={{ flex: 1, paddingTop: offlineBannerHeight }}>
          <RootNavigator />
        </View>
      </ThemeProvider>

      <View
        style={{ position: 'absolute', top: insets.top, left: 0, right: 0 }}
        onLayout={(event) => setOfflineBannerHeight(event.nativeEvent.layout.height)}
      >
        <OfflineBanner />
      </View>
      {/*
        🔴 The strip behind the status bar. Without it, scrolled content passes
        BEHIND the clock and battery icons with nothing between them, so a member's
        own typing collides with the system text and both become unreadable — worst
        on the registration form, where the surname field and the clock overlapped.

        Why it is needed at all: the app draws edge-to-edge (the default on Expo SDK
        54, and required by Android 15), so the status bar is transparent and the
        window extends underneath it. `<StatusBar style>` above only chooses whether
        the system icons are drawn light or dark; it paints no background. Screens do
        set `paddingTop: insets.top`, which positions content correctly AT REST but
        cannot stop it scrolling up underneath.

        It sits AFTER <RootNavigator> so it paints on top, and is
        `pointerEvents="none"` so it never intercepts a tap meant for the screen
        beneath. Height is the real inset, so it is 0 on a device with no status-bar
        inset rather than an assumed constant.
      */}
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: insets.top,
          backgroundColor: theme.bg,
        }}
      />
    </>
  );
}

/**
 * Handles the redirect logic after auth state resolves.
 * Separated from RootLayout so it can consume AuthContext.
 */
function RootNavigator() {
  const { t } = useTranslation([
    'blog',
    'chat',
    'clubs',
    'common',
    'endorsements',
    'events',
    'event_templates',
    'event_tickets',
    'event_communications',
    'event_federation',
    'event_recurrence_blueprints',
    'exchanges',
    'federation',
    'gamification',
    'goals',
    'groups',
    'home',
    'ideation',
    'jobs',
    'legal',
    'marketplace',
    'members',
    'messages',
    'notifications',
    'onboarding',
    'organisations',
    'profile',
    'resources',
    'search',
    'settings',
    'volunteering',
    'venues',
    'wallet',
  ]);
  const { isLoading, isAuthenticated, user } = useAuthContext();
  const {
    tenant,
    isLoading: isTenantLoading,
    hasSelectedTenant,
  } = useTenantContext();
  const theme = useTheme();
  const pathname = usePathname();
  // Path classification and the redirect decision both live in
  // lib/navigation/authRedirect.ts — see there for why the ordering matters. Nothing
  // here needs to classify the path itself: `pathname` is the only input, and
  // decideAuthRedirect derives the rest.


  // Queue deep link from push notification taps — only navigate once auth resolves.
  const [pendingDeepLink, setPendingDeepLink] = useState<string | null>(null);
  const legalScreenOpenRef = useRef(false);

  useEffect(() => {
    const receiveLink = (url: string) => {
      if (isSignedOutOnlyLink(url)) {
        pendingRecoveryLinkStore.remember(url);
      } else {
        // One incoming destination supersedes the previous one. Without this, a normal
        // link received while the picker is open could later replay an older recovery link.
        pendingRecoveryLinkStore.clear();
      }
      setPendingDeepLink(url);
    };
    const unsubscribeFromNotifications = observeNotificationResponses(
      receiveLink,
      Linking.getInitialURL(),
    );
    const linkSubscription = Linking.addEventListener('url', ({ url }) => {
      receiveLink(url);
    });
    return () => {
      unsubscribeFromNotifications();
      linkSubscription.remove();
    };
  }, []);

  // The acceptance gate refused a request somewhere in the app. Open the screen
  // once, centrally.
  //
  // 🔴 Registered the same way as the 401 handler rather than asking each of the
  // app's 562 call sites to handle it. A refusal only some screens knew about
  // would show as a generic error on all the others, which is exactly the
  // confusion this screen exists to remove.
  //
  // Guarded against re-opening: the acceptance screen loads its own status, and
  // that call can itself be refused on a slow network, which would otherwise
  // stack a second copy on top of the first.
  useEffect(() => {
    registerLegalAcceptanceRequiredCallback(() => {
      if (legalScreenOpenRef.current) return;
      legalScreenOpenRef.current = true;
      router.push('/(modals)/legal-acceptance');
    });
  }, []);

  // Cleared when the member leaves the screen, so a later refusal can open it
  // again.
  useEffect(() => {
    if (pathname !== '/legal-acceptance') {
      legalScreenOpenRef.current = false;
    }
  }, [pathname]);

  /*
    The API refuses EVERY tenant-scoped request when the token belongs to one community and
    the app is asking about another. `createTenantMismatchHandler` holds the whole decision,
    including the once-only guard, so it can be tested — this layout has no behavioural test
    of its own, and a guard that fires "once" is exactly what quietly stops working. The
    comment on that module explains the state and why the picker is the answer.

    It is the FALLBACK now: `AuthContext` repairs this by itself at sign-in and once per
    launch, and `communityRepairStore` is how this handler knows to keep quiet while that is
    happening rather than telling the member to choose a community the app is already
    choosing for them.
  */
  const tenantMismatch = useMemo(
    () => createTenantMismatchHandler({
      publish: (notice) => sessionNoticeStore.publish(notice),
      navigate: (href) => router.replace(href as Parameters<typeof router.replace>[0]),
      t,
      isRepairInProgress: () => communityRepairStore.isRepairing(),
    }),
    [t],
  );

  useEffect(() => {
    registerTenantMismatchCallback(() => tenantMismatch.onMismatch());
  }, [tenantMismatch]);

  useEffect(() => {
    tenantMismatch.onPathChange(pathname);
  }, [pathname, tenantMismatch]);

  // Once a recovery destination is on screen, its first-run handoff has done its job.
  // Clearing here also covers an already-configured installation, which never mounts
  // the community picker that normally consumes the value.
  useEffect(() => {
    if (isSignedOutOnlyLink(pathname)) {
      pendingRecoveryLinkStore.clear();
    }
  }, [pathname]);

  // Auth redirect — check for a pending deep link BEFORE defaulting to home.
  // This prevents the race condition where router.replace('/(tabs)/home')
  // fires before the deep link effect has a chance to navigate.
  /*
    🔴 Let the splash go only once there is a real screen behind it — not merely once the
    loading flags clear. `app/index.tsx` is a bare spinner, and the redirect away from it
    happens in the effect below, one render later. Releasing on the flags alone would put
    that spinner on screen for a frame, which is the flash this whole change removes.
    `pathname !== '/'` is the signal that the redirect has landed. If it somehow never
    does, the five-second backstop in lib/ui/splash.ts dismisses the splash anyway.
  */
  useEffect(() => {
    if (!isLoading && !isTenantLoading && pathname !== '/') {
      void releaseSplash();
    }
  }, [isLoading, isTenantLoading, pathname]);

  /*
    🔴 The effect itself lives in lib/navigation/useAuthRedirectEffect.ts, where a sequence
    of renders can be tested. On 2026-10-18 the owner reported that tapping a "new message"
    push on Android opened Home: the render after the deep-link push still saw
    `pathname === '/'` and the Home rule replaced the conversation. The hook remembers the
    pathname it last navigated from until the pathname actually changes.
  */
  useAuthRedirectEffect({
    isLoading: isLoading || isTenantLoading,
    isAuthenticated,
    onboardingCompleted: user?.onboarding_completed,
    // The community decides whether the welcome steps are compulsory, optional or off.
    welcomeStepsCompulsory: welcomeStepsMustBeFinished(tenant?.settings),
    hasSelectedTenant,
    pathname,
    pendingDeepLink,
    setPendingDeepLink,
    navigate: navigateToLink,
    replace: (href) => router.replace(href as Parameters<typeof router.replace>[0]),
    // Paid-campaign tap analytics require auth. The response observer queues the
    // campaign id, and this runs only after the auth gate has resolved.
    onDeepLinkFollowed: () => { void flushPendingPaidCampaignOpen(); },
  });

  // Shared options for regular modal screens: slide up from bottom, swipe-to-dismiss
  const modalOptions = {
    presentation: 'modal' as const,
    headerShown: true,
    animation: 'slide_from_bottom' as const,
    gestureEnabled: true,
    gestureDirection: 'vertical' as const,
    contentStyle: { backgroundColor: theme.bg },
  };

  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="index" />
      <Stack.Screen name="(auth)" />
      <Stack.Screen name="(tabs)" />
      <Stack.Screen
        name="(modals)/new-exchange"
        options={{ ...modalOptions, headerShown: false, title: t('exchanges:newTitle') }}
      />
      <Stack.Screen
        name="(modals)/quick-create"
        options={{ ...modalOptions, headerShown: false, title: t('common:quickCreate.title') }}
      />
      <Stack.Screen
        name="(modals)/edit-exchange"
        options={{ ...modalOptions, headerShown: false, title: t('exchanges:editTitle') }}
      />
      <Stack.Screen
        name="(modals)/my-listings"
        options={{ ...modalOptions, headerShown: false, title: t('exchanges:mine.title') }}
      />
      <Stack.Screen
        name="(modals)/new-event"
        options={{ ...modalOptions, headerShown: false, title: t('events:create.title') }}
      />
      <Stack.Screen
        name="(modals)/edit-event"
        options={{ ...modalOptions, headerShown: false, title: t('events:create.editTitle') }}
      />
      <Stack.Screen
        name="(modals)/new-group"
        options={{ ...modalOptions, headerShown: false, title: t('groups:create.title') }}
      />
      <Stack.Screen
        name="(modals)/edit-group"
        options={{ ...modalOptions, headerShown: false, title: t('groups:create.editTitle') }}
      />
      <Stack.Screen
        name="(modals)/new-volunteering"
        options={{ ...modalOptions, headerShown: false, title: t('volunteering:create.title') }}
      />
      <Stack.Screen
        name="(modals)/edit-volunteering"
        options={{ ...modalOptions, headerShown: false, title: t('volunteering:create.editTitle') }}
      />
      <Stack.Screen
        name="(modals)/new-job"
        options={{ ...modalOptions, headerShown: false, title: t('jobs:create.title') }}
      />
      <Stack.Screen
        name="(modals)/edit-job"
        options={{ ...modalOptions, headerShown: false, title: t('jobs:create.editTitle') }}
      />
      <Stack.Screen
        name="(modals)/exchange-detail"
        options={{ ...modalOptions, headerShown: false, title: t('exchanges:detailTitle') }}
      />
      <Stack.Screen
        name="(modals)/thread"
        options={{ ...modalOptions, headerShown: false, title: t('messages:threadTitle') }}
      />
      <Stack.Screen
        name="(modals)/new-message"
        options={{ ...modalOptions, headerShown: false, title: t('messages:newMessage') }}
      />
      <Stack.Screen
        name="(modals)/new-post"
        options={{ ...modalOptions, headerShown: false, title: t('home:newPost.title') }}
      />
      <Stack.Screen
        name="(modals)/member-profile"
        options={{ ...modalOptions, headerShown: false, title: t('members:profileTitle') }}
      />
      <Stack.Screen
        name="(modals)/appreciations"
        options={{ ...modalOptions, headerShown: false, title: t('members:appreciations.wallTitle') }}
      />
      <Stack.Screen
        name="(modals)/profile-collections"
        options={{ ...modalOptions, headerShown: false, title: t('members:collections.myTitle') }}
      />
      <Stack.Screen
        name="(modals)/notifications"
        options={{ ...modalOptions, headerShown: false, title: t('notifications:title') }}
      />
      <Stack.Screen
        name="(modals)/wallet"
        options={{ ...modalOptions, headerShown: false, title: t('wallet:title') }}
      />
      <Stack.Screen
        name="(modals)/wallet-transaction"
        options={{ ...modalOptions, headerShown: false, title: t('wallet:transactionDetail.title') }}
      />
      <Stack.Screen
        name="(modals)/settings"
        options={{ ...modalOptions, headerShown: false, title: t('settings:title') }}
      />
      <Stack.Screen
        name="(modals)/edit-profile"
        options={{ ...modalOptions, headerShown: false, title: t('profile:editTitle') }}
      />
      <Stack.Screen
        name="(modals)/event-detail"
        options={{ ...modalOptions, headerShown: false, title: t('events:detailTitle') }}
      />
      <Stack.Screen
        name="(modals)/event-manage"
        options={{ ...modalOptions, headerShown: false, title: t('events:manage.title') }}
      />
      <Stack.Screen
        name="(modals)/event-people"
        options={{ ...modalOptions, headerShown: false, title: t('events:manage.people.title') }}
      />
      <Stack.Screen
        name="(modals)/event-agenda"
        options={{ ...modalOptions, headerShown: false, title: t('events:manage.agenda.title') }}
      />
      <Stack.Screen
        name="(modals)/event-team"
        options={{ presentation: 'card', headerShown: false }}
      />
      <Stack.Screen
        name="(modals)/event-safety"
        options={{ presentation: 'card', headerShown: false }}
      />
      <Stack.Screen
        name="(modals)/event-federation"
        options={{ ...modalOptions, headerShown: false, title: t('event_federation:manage.federation.title') }}
      />
      <Stack.Screen
        name="(modals)/event-analytics"
        options={{ ...modalOptions, headerShown: false, title: t('events:analytics.title') }}
      />
      <Stack.Screen
        name="(modals)/event-attendance"
        options={{ ...modalOptions, headerShown: false, title: t('events:attendance.title') }}
      />
      <Stack.Screen
        name="(modals)/event-registration-settings"
        options={{ ...modalOptions, headerShown: false, title: t('events:registrationSettings.title') }}
      />
      <Stack.Screen
        name="(modals)/event-registration-forms"
        options={{ ...modalOptions, headerShown: false, title: t('eventRegistration:forms.title') }}
      />
      <Stack.Screen
        name="(modals)/event-registration-submissions"
        options={{ ...modalOptions, headerShown: false, title: t('eventRegistration:submissions.title') }}
      />
      <Stack.Screen
        name="(modals)/event-registration-guests"
        options={{ ...modalOptions, headerShown: false, title: t('eventRegistration:guests.title') }}
      />
      <Stack.Screen
        name="(modals)/event-registration-invitations"
        options={{ ...modalOptions, headerShown: false, title: t('eventRegistration:invitations.builder_title') }}
      />
      <Stack.Screen
        name="(modals)/event-registration-retention"
        options={{ ...modalOptions, headerShown: false, title: t('eventRegistration:retention.title') }}
      />
      <Stack.Screen
        name="(modals)/event-invitation-recipients"
        options={{ ...modalOptions, headerShown: false, title: t('eventRegistration:revocation.title') }}
      />
      <Stack.Screen
        name="(modals)/event-templates"
        options={{ ...modalOptions, headerShown: false, title: t('event_templates:templates.mobile.title') }}
      />
      <Stack.Screen
        name="(modals)/event-lifecycle-history"
        options={{ ...modalOptions, headerShown: false, title: t('events:lifecycleHistory.title') }}
      />
      <Stack.Screen
        name="(modals)/event-recurrence-blueprints"
        options={{ ...modalOptions, headerShown: false, title: t('event_recurrence_blueprints:title') }}
      />
      <Stack.Screen
        name="(modals)/event-tickets"
        options={{ ...modalOptions, headerShown: false, title: t('event_tickets:tickets.mobile.title') }}
      />
      <Stack.Screen
        name="(modals)/event-communications"
        options={{ ...modalOptions, headerShown: false, title: t('event_communications:title') }}
      />
      <Stack.Screen
        name="(modals)/members"
        options={{ ...modalOptions, headerShown: false, title: t('members:title') }}
      />
      <Stack.Screen
        name="(modals)/connections"
        options={{ ...modalOptions, headerShown: false, title: t('members:connections.title') }}
      />
      {/* 🔴 fullScreenModal, and no back gesture. This screen is shown because
          the platform REFUSED an action, so swiping it away lands the member back
          on something that will refuse them again — which reads as the app being
          broken. The way out is the sign-out link on the screen itself. */}
      <Stack.Screen
        name="(modals)/legal-acceptance"
        options={{
          presentation: 'fullScreenModal',
          headerShown: false,
          gestureEnabled: false,
          contentStyle: { backgroundColor: theme.bg },
          title: t('legal:acceptance.title'),
        }}
      />
      <Stack.Screen
        name="(modals)/onboarding"
        options={{
          presentation: 'fullScreenModal',
          headerShown: false,
          gestureEnabled: false,
          contentStyle: { backgroundColor: theme.bg },
          title: t('onboarding:page_title'),
        }}
      />
      <Stack.Screen
        name="(modals)/legal-document"
        options={{ ...modalOptions, headerShown: false, title: t('legal:document.back') }}
      />
      <Stack.Screen
        name="(modals)/change-password"
        options={{ ...modalOptions, headerShown: false, title: t('settings:changePasswordTitle') }}
      />
      <Stack.Screen
        name="(modals)/verify-identity"
        options={{ ...modalOptions, headerShown: false, title: t('settings:identity.page_title') }}
      />
      <Stack.Screen
        name="(modals)/settings-linked-accounts"
        options={{ ...modalOptions, headerShown: false, title: t('settings:linkedAccounts.title') }}
      />
      <Stack.Screen
        name="(modals)/group-detail"
        options={{ ...modalOptions, headerShown: false, title: t('groups:detailTitle') }}
      />
      <Stack.Screen
        name="(modals)/group-discussion"
        options={{ ...modalOptions, headerShown: false, title: t('groups:detail.discussionReplies.title') }}
      />
      <Stack.Screen
        name="(modals)/group-exchanges"
        options={{ ...modalOptions, headerShown: false, title: t('exchanges:groupExchanges.title') }}
      />
      {/*
        The one-to-one exchange workflow. Separate screens from `exchange-detail`, which
        despite its name is the LISTING detail screen — the two use different id spaces, and
        conflating them is what sent an exchange notification to "Listing not found".
      */}
      <Stack.Screen
        name="(modals)/exchange-requests"
        options={{ ...modalOptions, headerShown: false, title: t('exchanges:requests.title') }}
      />
      <Stack.Screen
        name="(modals)/exchange-request-detail"
        options={{ ...modalOptions, headerShown: false, title: t('exchanges:requests.detailTitle') }}
      />
      <Stack.Screen
        name="(modals)/new-group-exchange"
        options={{ ...modalOptions, headerShown: false, title: t('exchanges:groupExchanges.create.title') }}
      />
      <Stack.Screen
        name="(modals)/group-exchange-detail"
        options={{ ...modalOptions, headerShown: false, title: t('exchanges:groupExchanges.detail.title') }}
      />
      <Stack.Screen
        name="(modals)/blog"
        options={{ ...modalOptions, headerShown: false, title: t('blog:title') }}
      />
      <Stack.Screen
        name="(modals)/blog-post"
        options={{ ...modalOptions, headerShown: false, title: t('blog:postTitle') }}
      />
      <Stack.Screen
        name="(modals)/resources"
        options={{ ...modalOptions, headerShown: false, title: t('resources:title') }}
      />
      <Stack.Screen
        name="(modals)/kb-article"
        options={{ ...modalOptions, headerShown: false, title: t('resources:articleTitle') }}
      />
      <Stack.Screen
        name="(modals)/ideation"
        options={{ ...modalOptions, headerShown: false, title: t('ideation:title') }}
      />
      <Stack.Screen
        name="(modals)/new-challenge"
        options={{ ...modalOptions, headerShown: false, title: t('ideation:create.title') }}
      />
        <Stack.Screen
          name="(modals)/ideation-detail"
          options={{ ...modalOptions, headerShown: false, title: t('ideation:challengeTitle') }}
        />
        <Stack.Screen name="(modals)/ideation-idea" options={{ ...modalOptions, headerShown: false, title: t('ideation:idea_detail.page_title') }} />
        <Stack.Screen name="(modals)/ideation-campaigns" options={{ ...modalOptions, headerShown: false, title: t('ideation:campaigns.title') }} />
        <Stack.Screen name="(modals)/ideation-campaign-detail" options={{ ...modalOptions, headerShown: false, title: t('ideation:campaigns.fallback_title') }} />
        <Stack.Screen name="(modals)/ideation-outcomes" options={{ ...modalOptions, headerShown: false, title: t('ideation:outcomes.dashboard') }} />
        <Stack.Screen name="(modals)/group-invite" options={{ ...modalOptions, headerShown: false, title: t('groups:invite_accept.title') }} />
        <Stack.Screen name="(modals)/group-invitations" options={{ ...modalOptions, headerShown: false, title: t('groups:invite_manage.title') }} />
        <Stack.Screen name="(modals)/venue-checkin" options={{ ...modalOptions, headerShown: false, title: t('venues:verify.title') }} />
        <Stack.Screen name="(modals)/volunteer-checkin" options={{ ...modalOptions, headerShown: false, title: t('volunteering:check_in.verify_title') }} />
      <Stack.Screen name="(modals)/clubs" options={{ ...modalOptions, headerShown: false, title: t('clubs:title') }} />
      <Stack.Screen name="(modals)/venues" options={{ ...modalOptions, headerShown: false, title: t('venues:directory.title') }} />
      <Stack.Screen name="(modals)/venue-pass" options={{ ...modalOptions, headerShown: false, title: t('venues:pass.title') }} />
      <Stack.Screen name="(modals)/donation-receipt" options={{ ...modalOptions, headerShown: false, title: t('volunteering:donations.receipt_title') }} />
      <Stack.Screen
        name="(modals)/courses"
        options={{ ...modalOptions, headerShown: false, title: t('courses:title') }}
      />
      <Stack.Screen
        name="(modals)/course-detail"
        options={{ ...modalOptions, headerShown: false, title: t('courses:title') }}
      />
      <Stack.Screen
        name="(modals)/course-player"
        options={{ ...modalOptions, headerShown: false, title: t('courses:player.course_progress') }}
      />
      <Stack.Screen
        name="(modals)/course-instructor"
        options={{ ...modalOptions, headerShown: false, title: t('courses:instructor.dashboard') }}
      />
      <Stack.Screen
        name="(modals)/new-course"
        options={{ ...modalOptions, headerShown: false, title: t('courses:instructor.new_course') }}
      />
      <Stack.Screen
        name="(modals)/help-faqs"
        options={{ ...modalOptions, headerShown: false, title: t('profile:support.faqs.title') }}
      />
      <Stack.Screen
        name="(modals)/help-guide"
        options={{ ...modalOptions, headerShown: false, title: t('profile:support.guides.title') }}
      />
      <Stack.Screen
        name="(modals)/static-page"
        options={{ ...modalOptions, headerShown: false, title: t('profile:support.page.fallbackTitle') }}
      />
      <Stack.Screen
        name="(modals)/course-grading"
        options={{ ...modalOptions, headerShown: false, title: t('courses:grading.title') }}
      />
      <Stack.Screen
        name="(modals)/course-analytics"
        options={{ ...modalOptions, headerShown: false, title: t('courses:analytics.title') }}
      />
      <Stack.Screen
        name="(modals)/podcasts"
        options={{ ...modalOptions, headerShown: false, title: t('podcasts:title') }}
      />
      <Stack.Screen
        name="(modals)/podcast-show"
        options={{ ...modalOptions, headerShown: false, title: t('podcasts:title') }}
      />
      <Stack.Screen
        name="(modals)/podcast-episode"
        options={{ ...modalOptions, headerShown: false, title: t('podcasts:episode.title') }}
      />
      <Stack.Screen
        name="(modals)/podcast-studio"
        options={{ ...modalOptions, headerShown: false, title: t('podcasts:studio.title') }}
      />
      <Stack.Screen
        name="(modals)/activity"
        options={{ ...modalOptions, headerShown: false, title: t('home:activity.title') }}
      />
      <Stack.Screen
        name="(modals)/matches"
        options={{ ...modalOptions, headerShown: false, title: t('profile:matches.title') }}
      />
      <Stack.Screen
        name="(modals)/match-preferences"
        options={{ ...modalOptions, headerShown: false, title: t('profile:matchPreferences.heading') }}
      />
      <Stack.Screen
        name="(modals)/reviews"
        options={{ ...modalOptions, headerShown: false, title: t('profile:reviews.title') }}
      />
      <Stack.Screen
        name="(modals)/gamification"
        options={{ ...modalOptions, headerShown: false, title: t('gamification:title') }}
      />
      <Stack.Screen
        name="(modals)/goals"
        options={{ ...modalOptions, headerShown: false, title: t('goals:title') }}
      />
      <Stack.Screen
        name="(modals)/goal-detail"
        options={{ ...modalOptions, headerShown: false, title: t('goals:detail.title') }}
      />
      <Stack.Screen
        name="(modals)/chat"
        options={{ ...modalOptions, headerShown: false, title: t('chat:title') }}
      />
      <Stack.Screen
        name="(modals)/volunteering"
        options={{ ...modalOptions, headerShown: false, title: t('volunteering:title') }}
      />
      <Stack.Screen
        name="(modals)/volunteering-org-dashboard"
        options={{ ...modalOptions, headerShown: false, title: t('volunteering:org.title') }}
      />
      <Stack.Screen name="(modals)/volunteering-shift-list" options={{ ...modalOptions, headerShown: false, title: t('volunteeringOrganiser:shifts.title') }} />
      <Stack.Screen name="(modals)/volunteering-shift-form" options={{ ...modalOptions, headerShown: false, title: t('volunteeringOrganiser:shiftForm.newTitle') }} />
      <Stack.Screen name="(modals)/volunteering-shift-pattern-form" options={{ ...modalOptions, headerShown: false, title: t('volunteeringOrganiser:patternForm.newTitle') }} />
      <Stack.Screen name="(modals)/volunteering-shift-roster" options={{ ...modalOptions, headerShown: false, title: t('volunteeringOrganiser:roster.title') }} />
      <Stack.Screen name="(modals)/volunteering-org-expenses" options={{ ...modalOptions, headerShown: false, title: t('volunteeringOrganiser:expenses.title') }} />
      <Stack.Screen name="(modals)/volunteering-org-fundraising" options={{ ...modalOptions, headerShown: false, title: t('volunteeringOrganiser:fundraising.title') }} />
      <Stack.Screen name="(modals)/volunteering-org-campaign-form" options={{ ...modalOptions, headerShown: false, title: t('volunteeringOrganiser:campaignForm.newTitle') }} />
      <Stack.Screen name="(modals)/volunteering-my-waitlists" options={{ ...modalOptions, headerShown: false, title: t('volunteeringVolunteer:waitlist.title') }} />
      <Stack.Screen name="(modals)/volunteering-my-wellbeing" options={{ ...modalOptions, headerShown: false, title: t('volunteeringVolunteer:wellbeing.title') }} />
      <Stack.Screen name="(modals)/volunteering-wellbeing-staff-alert" options={{ ...modalOptions, headerShown: false, title: t('volunteeringVolunteer:staffAlert.title') }} />
      <Stack.Screen name="(modals)/volunteering-my-alerts" options={{ ...modalOptions, headerShown: false, title: t('volunteeringVolunteer:alerts.title') }} />
      <Stack.Screen name="(modals)/volunteering-my-qualifications" options={{ ...modalOptions, headerShown: false, title: t('volunteeringVolunteer:qualifications.title') }} />
      <Stack.Screen name="(modals)/volunteering-my-accessibility" options={{ ...modalOptions, headerShown: false, title: t('volunteeringVolunteer:accessibility.title') }} />
      <Stack.Screen name="(modals)/volunteering-my-group-signups" options={{ ...modalOptions, headerShown: false, title: t('volunteeringVolunteer:group.title') }} />
      <Stack.Screen name="(modals)/volunteer-shift-code" options={{ ...modalOptions, headerShown: false, title: t('volunteeringVolunteer:code.title') }} />
      <Stack.Screen name="(modals)/volunteer-incident-report" options={{ ...modalOptions, headerShown: false, title: t('volunteeringVolunteer:incident.title') }} />
      <Stack.Screen
        name="(modals)/volunteering-detail"
        options={{ ...modalOptions, headerShown: false, title: t('volunteering:detailTitle') }}
      />
      <Stack.Screen
        name="(modals)/jobs"
        options={{ ...modalOptions, headerShown: false, title: t('jobs:title') }}
      />
      <Stack.Screen
        name="(modals)/marketplace"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:title') }}
      />
      <Stack.Screen
        name="(modals)/marketplace-free"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:free.title') }}
      />
      <Stack.Screen
        name="(modals)/marketplace-borrow"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:borrow.title') }}
      />
      <Stack.Screen
        name="(modals)/marketplace-category"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:category.title') }}
      />
      <Stack.Screen
        name="(modals)/marketplace-detail"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:detail.title') }}
      />
      <Stack.Screen
        name="(modals)/new-marketplace-listing"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:forms.createTitle') }}
      />
      <Stack.Screen
        name="(modals)/edit-marketplace-listing"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:forms.editTitle') }}
      />
      <Stack.Screen
        name="(modals)/marketplace-my-listings"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:myListings.title') }}
      />
      <Stack.Screen
        name="(modals)/marketplace-offers"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:offers.title') }}
      />
      <Stack.Screen
        name="(modals)/marketplace-orders"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:orders.title') }}
      />
      <Stack.Screen
        name="(modals)/marketplace-deliveries"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:communityDelivery.title') }}
      />
      <Stack.Screen
        name="(modals)/marketplace-order"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:orders.title') }}
      />
      <Stack.Screen
        name="(modals)/marketplace-pickups"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:pickup.myTitle') }}
      />
      <Stack.Screen
        name="(modals)/marketplace-coupons"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:publicCoupons.title') }}
      />
      <Stack.Screen
        name="(modals)/marketplace-coupon-detail"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:publicCoupons.details') }}
      />
      <Stack.Screen
        name="(modals)/marketplace-coupon-edit"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:tools.coupons.edit') }}
      />
      <Stack.Screen
        name="(modals)/marketplace-coupon-redemptions"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:tools.coupons.redemptionsTitle') }}
      />
      <Stack.Screen
        name="(modals)/marketplace-saved-searches"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:collections.savedTab') }}
      />
      <Stack.Screen
        name="(modals)/marketplace-promotions"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:tools.tabs.promotions') }}
      />
      <Stack.Screen
        name="(modals)/marketplace-pickup-slots"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:tools.pickups.title') }}
      />
      <Stack.Screen
        name="(modals)/marketplace-pickup-scan"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:tools.pickups.scan') }}
      />
      <Stack.Screen
        name="(modals)/marketplace-tools"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:tools.title') }}
      />
      <Stack.Screen
        name="(modals)/marketplace-map"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:map.title') }}
      />
      <Stack.Screen
        name="(modals)/marketplace-search"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:advancedSearch.title') }}
      />
      <Stack.Screen
        name="(modals)/marketplace-saved"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:saved.title') }}
      />
      <Stack.Screen
        name="(modals)/marketplace-reports"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:actions.reports') }}
      />
      <Stack.Screen
        name="(modals)/marketplace-shipping-options"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:shipping.title') }}
      />
      <Stack.Screen
        name="(modals)/marketplace-collections"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:collections.title') }}
      />
      <Stack.Screen
        name="(modals)/marketplace-seller"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:seller.title') }}
      />
      <Stack.Screen
        name="(modals)/marketplace-merchant-onboarding"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:merchantOnboarding.title') }}
      />
      <Stack.Screen
        name="(modals)/marketplace-seller-onboarding"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:merchantOnboarding.title') }}
      />
      <Stack.Screen
        name="(modals)/marketplace-become-partner"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:merchantOnboarding.title') }}
      />
      <Stack.Screen
        name="(modals)/marketplace-stripe-onboarding"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:stripeOnboarding.title') }}
      />
      <Stack.Screen
        name="(modals)/marketplace-sales-orders"
        options={{ ...modalOptions, headerShown: false, title: t('marketplace:orders.sales') }}
      />
      <Stack.Screen
        name="(modals)/job-detail"
        options={{ ...modalOptions, headerShown: false, title: t('jobs:detailTitle') }}
      />
      <Stack.Screen
        name="(modals)/job-analytics"
        options={{ ...modalOptions, headerShown: false, title: t('jobs:analytics.title') }}
      />
      <Stack.Screen
        name="(modals)/job-pipeline"
        options={{ ...modalOptions, headerShown: false, title: t('jobs:applicants.title') }}
      />
      <Stack.Screen
        name="(modals)/organisations"
        options={{ ...modalOptions, headerShown: false, title: t('organisations:title') }}
      />
      <Stack.Screen
        name="(modals)/new-organisation"
        options={{ ...modalOptions, headerShown: false, title: t('organisations:register.title') }}
      />
      <Stack.Screen
        name="(modals)/organisation-detail"
        options={{ ...modalOptions, headerShown: false, title: t('organisations:detailTitle') }}
      />
      <Stack.Screen
        name="(modals)/endorsements"
        options={{ ...modalOptions, headerShown: false, title: t('endorsements:title') }}
      />
      <Stack.Screen
        name="(modals)/skills"
        options={{ ...modalOptions, headerShown: false, title: t('endorsements:title') }}
      />
      <Stack.Screen
        name="(modals)/federation"
        options={{ ...modalOptions, headerShown: false, title: t('federation:title') }}
      />
      <Stack.Screen
        name="(modals)/federation-partner"
        options={{ ...modalOptions, headerShown: false, title: t('federation:partnerTitle') }}
      />
      <Stack.Screen
        name="(modals)/federation-partners"
        options={{ ...modalOptions, headerShown: false, title: t('federation:directory.partners.title') }}
      />
        <Stack.Screen
          name="(modals)/federation-members"
          options={{ ...modalOptions, headerShown: false, title: t('federation:directory.members.title') }}
        />
        <Stack.Screen
          name="(modals)/federation-member"
          options={{ ...modalOptions, headerShown: false, title: t('federation:directory.members.title') }}
        />
        <Stack.Screen
          name="(modals)/federation-connections"
          options={{ ...modalOptions, headerShown: false, title: t('federation:directory.connections.title') }}
        />
        <Stack.Screen
          name="(modals)/federation-messages"
          options={{ ...modalOptions, headerShown: false, title: t('federation:directory.messages.title') }}
        />
        <Stack.Screen
          name="(modals)/federation-listings"
          options={{ ...modalOptions, headerShown: false, title: t('federation:directory.listings.title') }}
        />
        <Stack.Screen
          name="(modals)/federation-groups"
          options={{ ...modalOptions, headerShown: false, title: t('federation:directory.groups.title') }}
        />
        <Stack.Screen
          name="(modals)/federation-events"
          options={{ ...modalOptions, headerShown: false, title: t('federation:directory.events.title') }}
        />
        <Stack.Screen
          name="(modals)/federation-onboarding"
          options={{ ...modalOptions, headerShown: false, title: t('federation:directory.onboarding.title') }}
        />
        <Stack.Screen
          name="(modals)/federation-settings"
          options={{ ...modalOptions, headerShown: false, title: t('federation:directory.settings.title') }}
        />
      <Stack.Screen
        name="(modals)/groups"
        options={{ ...modalOptions, headerShown: false, title: t('groups:title') }}
      />
      <Stack.Screen
        name="(modals)/support"
        options={{ ...modalOptions, headerShown: false, title: t('profile:support.title') }}
      />
      <Stack.Screen
        name="(modals)/help-support"
        options={{ ...modalOptions, headerShown: false, title: t('profile:support.request.title') }}
      />
      <Stack.Screen
        name="(modals)/polls"
        options={{ ...modalOptions, headerShown: false, title: t('home:pollsScreen.title') }}
      />
      <Stack.Screen
        name="(modals)/poll-detail"
        options={{ ...modalOptions, headerShown: false, title: t('home:feedTypes.poll') }}
      />

      {/* 🔴 These nine were reachable but UNDECLARED — they inherited default stack
          options instead of the modal presentation every sibling declares, so they slid in
          from the side and had no modal dismissal. It mattered more once deep linking was
          extended: `app/+native-intent.ts` now routes external links into six of them, so a
          member tapping a link landed on a screen presented the wrong way. Guarded by
          `app/modalDeclarations.test.ts`.

          achievements / leaderboard / nexus-score are aliases of `./gamification` and take
          its options deliberately — same screen, three entry points. */}
      <Stack.Screen
        name="(modals)/achievements"
        options={{ ...modalOptions, headerShown: false, title: t('gamification:title') }}
      />
      <Stack.Screen
        name="(modals)/leaderboard"
        options={{ ...modalOptions, headerShown: false, title: t('gamification:title') }}
      />
      <Stack.Screen
        name="(modals)/nexus-score"
        options={{ ...modalOptions, headerShown: false, title: t('gamification:title') }}
      />
      <Stack.Screen
        name="(modals)/feed-hashtag"
        options={{ ...modalOptions, headerShown: false, title: t('home:hashtags.title') }}
      />
      <Stack.Screen
        name="(modals)/feed-hashtags"
        options={{ ...modalOptions, headerShown: false, title: t('home:hashtags.title') }}
      />
      <Stack.Screen
        name="(modals)/feed-item-detail"
        options={{ ...modalOptions, headerShown: false, title: t('home:feedTypes.post') }}
      />
      <Stack.Screen
        name="(modals)/settings-notifications"
        options={{ ...modalOptions, headerShown: false, title: t('settings:notificationSettings.title') }}
      />
      <Stack.Screen
        name="(modals)/settings-blocked-users"
        options={{ ...modalOptions, headerShown: false, title: t('settings:blockedUsers.title') }}
      />
      <Stack.Screen
        name="(modals)/settings-safeguarding"
        options={{ ...modalOptions, headerShown: false, title: t('settings:safeguarding.title') }}
      />
      <Stack.Screen
        name="(modals)/settings-data-export"
        options={{ ...modalOptions, headerShown: false, title: t('settings:dataExport.title') }}
      />
      <Stack.Screen
        name="(modals)/settings-two-factor"
        options={{ ...modalOptions, headerShown: false, title: t('settings:twoFactor.title') }}
      />
      <Stack.Screen
        name="(modals)/settings-delete-account"
        options={{ ...modalOptions, headerShown: false, title: t('settings:deleteAccount.title') }}
      />
      <Stack.Screen
        name="(modals)/settings-translation"
        options={{ ...modalOptions, headerShown: false, title: t('settings:translation.title') }}
      />
      <Stack.Screen
        name="(modals)/search"
        options={{ ...modalOptions, headerShown: false, title: t('search:title') }}
      />
      <Stack.Screen
        name="(modals)/image-viewer"
        options={{
          presentation: 'fullScreenModal',
          headerShown: false,
          gestureEnabled: true,
          gestureDirection: 'vertical',
          contentStyle: { backgroundColor: IMAGE_VIEWER_BACKGROUND },
        }}
      />
    </Stack>
  );
}
