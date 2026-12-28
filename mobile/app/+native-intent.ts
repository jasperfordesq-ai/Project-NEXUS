// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { isSignedOutOnlyLink } from '@/lib/navigation/authRedirect';
import { runningLinkOwner } from '@/lib/navigation/runningLinkOwner';
import { isCommunitySlug } from '@/lib/tenancy/communitySlug';
import { isNativeWebHost } from '@/lib/utils/safeExternalLink';

type RedirectEvent = {
  path: string | null;
  initial: boolean;
};

export const KNOWN_SECTIONS = new Set([
  'exchanges',
  'listings',
  'events',
  'members',
  'profile',
  'users',
  'me',
  'messages',
  'groups',
  'polls',
  'ideation',
  'challenges',
  'explore',
  'discover',
  'search',
  'resources',
  'support',
  'help',
  'legal',
  'about',
  'contact',
  'terms',
  'privacy',
  'cookies',
  'accessibility',
  // Added 2026-09-06 with their native screens. `+native-intent.coverage.test.ts`
  // fails when a route has a native screen no deep link can reach, which is how
  // these three were found rather than shipped broken.
  'acceptable-use',
  'community-guidelines',
  'faq',
  'trust-and-safety',
  'platform',
  // Added 2026-08-19. Everything below had a working native screen that no deep
  // link could reach: app.json claims EVERY https://app.project-nexus.ie/* URL
  // (autoVerify, no pathPrefix), so Android hands us the URL, this mapper returned
  // null, and Expo Router showed its "Unmatched Route" screen. 169 of 254 member
  // routes behaved that way. `password` is first in this list on purpose — a
  // password-reset email opened on a device with the app installed dropped the
  // token and dumped the member on the login screen.
  'password',
  'reset-password',
  'forgot-password',
  'login',
  'register',
  'verify-email',
  'verify-identity',
  'verify-identity-optional',
  'marketplace',
  'coupons',
  'jobs',
  'federation',
  'volunteering',
  'organisations',
  'group-exchanges',
  'goals',
  'blog',
  'blog-post',
  'kb',
  'feed',
  'dashboard',
  'notifications',
  'settings',
  'activity',
  'chat',
  'connections',
  'network',
  'matches',
  'reviews',
  'saved',
  'skills',
  'endorsements',
  'wallet',
  'achievements',
  'leaderboard',
  'nexus-score',
  'linked-accounts',
  'courses',
  'podcasts',
  'onboarding',
  'clubs',
  'venues',
  'donations',
  'job',
  'organisation',
  'organization',
  'gamification',
  'trust',
]);

/**
 * Sections that MUST stay in the browser even though app.json hands us the URL.
 *
 * 🔴 These are not "unmapped" — they are deliberately declined. The staff consoles
 * have no native equivalent, and the two callbacks are mid-handshake redirects whose
 * flow lives in the browser that started it: swallowing them into the app strands
 * the member with a token the app cannot complete. `redirectSystemPath` returns them
 * unchanged so Android continues on to the browser.
 */
const BROWSER_ONLY_SECTIONS = new Set([
  'admin',
  'admin-legacy',
  'broker',
  'super-admin',
  'auth',
]);

/** Full paths that must stay in the browser, checked before section routing. */
const BROWSER_ONLY_PATHS = new Set([
  'verify-identity/callback',
  'auth/oauth/callback',
]);

export function isBrowserOnlyPath(rawPath: string | null): boolean {
  if (shouldRejectNativeLinkInput(rawPath)) return false;
  const trimmed = rawPath?.trim();
  if (!trimmed) return false;
  let pathname: string;
  try {
    const normalized = trimmed.includes('://') || trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
    pathname = new URL(normalized, 'https://app.project-nexus.ie').pathname;
  } catch {
    return false;
  }
  const segments = pathname.split('/').filter(Boolean).map(decodeURIComponent);
  if (segments.length === 0) return false;
  if (BROWSER_ONLY_PATHS.has(segments.join('/'))) return true;
  // `join/:code` is the Care in Community invite redemption route, which is
  // deliberately absent from both adults-only native apps. Support-action tokens
  // are public, side-effecting linked-account confirmations and must finish on web.
  if (segments[0] === 'join' && segments.length === 2) return true;
  if (segments[0] === 'support-actions' && segments[1] === 'confirm' && segments.length === 3) return true;
  return BROWSER_ONLY_SECTIONS.has(segments[0]!);
}

/**
 * The longest incoming link this app will look at.
 *
 * 🔴 A bound, not a preference. Whatever this function returns is handed on to React
 * Navigation's `getStateFromPath`, which parses the query string with `query-string` →
 * `decode-uri-component`. The installed `decode-uri-component@0.2.2` carries
 * GHSA-vcc3-ghjq-m6fr: malformed percent-encoded input decodes in exponential time. It is
 * the one advisory in this app's PRODUCTION tree that actually ships — the eight
 * high-severity ones are Metro/Expo build tooling — and it cannot be patched from here:
 * the fixed release (0.5.0) is ESM-only, and its consumer `query-string@7` is CommonJS, so
 * an npm override would break every deep link rather than harden one. The real fix is an
 * Expo/expo-router major, tracked separately.
 *
 * Android hands us every `https://app.project-nexus.ie/*` URL (autoVerify, no pathPrefix),
 * so this is genuinely attacker-reachable: any web page can send a member here. 2,048
 * characters is far above every real link the app produces — the longest of them, a
 * password-reset URL with a token, is under 200 — and far below the length at which the
 * decoder's cost becomes noticeable.
 */
const MAX_DEEP_LINK_LENGTH = 2048;

/**
 * Screens the app opens only itself, with values it chose (router.push), and that an
 * outside link must never reach.
 *
 * 🔴 F-300. An unmapped path is handed to Expo Router unchanged (the fall-through at the
 * end of redirectSystemPath), so without this every screen file is deep-link reachable.
 * `image-viewer` loads and displays whatever `uri` it is given inside the app's own
 * chrome: any web page could make the member's phone fetch a chosen host and show a
 * chosen picture with a chosen caption. Expo Router ignores `(group)` segments, so the
 * check does too.
 */
const IN_APP_ONLY_ROUTES = new Set(['image-viewer']);

export function isInAppOnlyRoute(rawPath: string | null): boolean {
  const trimmed = rawPath?.trim();
  if (!trimmed) return false;
  try {
    const normalized = trimmed.includes('://') || trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
    const url = new URL(normalized, 'https://app.project-nexus.ie');
    const segments = [url.host, ...url.pathname.split('/')]
      .filter(Boolean)
      /*
        🔴 F-497. This was a single `decodeURIComponent` compared with a case-sensitive
        `Set.has`, so `IMAGE-VIEWER` and `image-viewer%2F` both read as "not one of ours"
        and walked past the F-300 refusal. Decoding can also reveal a slash
        (`%2F` -> `/`), which is a segment boundary the first split never saw, so split
        again afterwards and fold case before comparing.
      */
      .flatMap((segment) => decodeURIComponent(segment).split('/'))
      .map((segment) => segment.trim().toLowerCase())
      .filter((segment) => segment && !/^\(.*\)$/.test(segment) && !isNativeWebHost(segment));
    return segments.some((segment) => IN_APP_ONLY_ROUTES.has(segment));
  } catch {
    // Unparseable is not one of ours either; refuse rather than let the router guess.
    return true;
  }
}

/**
 * Raw paths the app hands to another system and gets handed back, which therefore cannot
 * go through the section mapper.
 *
 * 🔴 Both are produced by `ExpoLinking.createURL(...)` in
 * `lib/payments/marketplacePayment.native.ts` and `lib/payments/identityPayment.native.ts`
 * as the return URL Stripe sends the member back to after a 3-D Secure or bank-app
 * redirect. Refusing one strands a member in the middle of a payment, which is worse than
 * anything the refusal below prevents.
 */
const APP_RETURN_PATHS = new Set(['marketplace-payment-return', 'stripe-redirect']);

/**
 * Whether a link the mapper did not recognise may still be handed to Expo Router.
 *
 * 🔴 F-496. `redirectSystemPath` used to end `?? path ?? '/'`. `parseSystemPath` returns
 * `null` BOTH when it cannot map a link and when its host allow-list REFUSES one, so the
 * refusal was thrown away and the attacker's own string went to the router — defeating the
 * `name` scrub (F-118/F-198), the BROWSER_ONLY refusals and the marketplace id checks in
 * one step. `app.json` registers the `nexus` scheme with no host and no path prefix, so
 * any web page, email or other app can send one.
 *
 * The two other callers of the mapper already fail closed on the same `null`:
 * `lib/notifications.ts` sends the member to `/notifications`, and
 * `lib/utils/navigateToLink.ts` does not navigate at all. This is the one that did not.
 *
 * 🔴 What is deliberately still allowed through, and why — refusing any of these would
 * break something a member relies on:
 *   - the two Stripe return paths above;
 *   - a real web URL on the one origin this app answers for, so a page with no native
 *     screen still reaches `+not-found`, which offers to open it in the browser
 *     (the contract `+native-intent.coverage.test.ts` enforces);
 *   - `exp:`/`exps:` development links. Only Expo Go registers those schemes, so a
 *     production build never receives one.
 *
 * 🔴 Residual, stated rather than hidden: an UNMAPPED path on the trusted web origin is
 * still passed on, so a screen whose Expo Router name happens to match an unmapped web
 * path stays deep-link reachable. Closing that needs either a maintained inventory of the
 * app's own screen names or a way to reach `+not-found` without handing it the raw path.
 */
function mayFallThroughToRouter(rawPath: string | null): boolean {
  const trimmed = rawPath?.trim();
  if (!trimmed) return false;
  let url: URL;
  try {
    const normalized = trimmed.includes('://') || trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
    url = new URL(normalized, 'https://app.project-nexus.ie');
  } catch {
    return false;
  }
  if (url.protocol === 'exp:' || url.protocol === 'exps:') return true;

  const segments = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  // `(modals)`, `(tabs)`, `(auth)` are the app's own internal route spellings. Expo Router
  // ignores them when matching, so an outside link has no reason to carry one.
  if (segments.some((segment) => /^\(.*\)$/.test(segment))) return false;

  if (url.protocol === 'nexus:') {
    const entry = url.host ? [url.host, ...segments] : segments;
    return entry.length === 1 && APP_RETURN_PATHS.has(entry[0]!);
  }
  return url.protocol === 'https:' && isNativeWebHost(url.hostname);
}

export function redirectSystemPath({ path, initial }: RedirectEvent): string | null {
  // Refused before it reaches the router's query parser. Returning the app's root is the
  // safe answer: an oversized or malformed link is not one of ours.
  if (shouldRejectNativeLinkInput(path)) return '/';
  try {
    if (isInAppOnlyRoute(path)) return '/';
    // Declined on purpose — see BROWSER_ONLY_SECTIONS. Returning the path unchanged
    // lets Android carry on to the browser instead of stranding the member here.
    if (isBrowserOnlyPath(path)) return path ?? '/';
    // A staff wellbeing alert reached as an App Link (an email's `/{slug}/admin/…` form)
    // keeps its old behaviour too: staff pages are not opened inside the app from outside.
    // Only push and in-app notification taps use the hand-off screen.
    if (isWellbeingStaffAlertLink(path)) return mayFallThroughToRouter(path) ? path ?? '/' : '/';
    const mapped = mapSystemPathToNativeRoute(path);
    if (mapped) {
      // The root navigator opens these too (runningLinkOwner.ts), so the router must not.
      if (path && !isSignedOutOnlyLink(path)) {
        // `null` tells the router to leave a link alone while the app is running.
        if (!initial && runningLinkOwner.isTaken()) return null;
        // One that starts the app: begin at the front door, as a tapped notification does.
        // Sign-in and registration pages are for people the root navigator does not serve.
        if (initial && !mapped.startsWith('/(auth)/')) return '/';
      }
      return mapped;
    }
    // 🔴 F-496 — the mapper's `null` is a refusal as often as it is a miss. See
    // `mayFallThroughToRouter` for what is still allowed through and why.
    return mayFallThroughToRouter(path) ? path ?? '/' : '/';
  } catch {
    return '/';
  }
}

/**
 * The two staff pages a wellbeing alert links to (deep audit 21 Oct 2026, finding 4).
 *
 * 🔴 The member app is not a staff tool, and that does not change here. But a
 * `volunteer_wellbeing` push sends staff exactly these links, and both fell through to the
 * notification list (push) or did nothing (an in-app notification tap) — the member was
 * never told where the alert actually is. `wellbeingStaffAlertRoute` sends them to a small
 * screen that says so and offers ONE button that opens the page on the community's
 * website.
 *
 * Deliberately NOT applied in `redirectSystemPath`: an App Link for these paths stays
 * browser-only like every other staff page (`BROWSER_ONLY_SECTIONS`). Only the mapper —
 * which push taps and in-app notification taps go through — knows about them.
 */
const WELLBEING_STAFF_ALERT_PATHS: Record<string, 'admin' | 'broker'> = {
  'admin/volunteering/wellbeing': 'admin',
  'broker/safeguarding/volunteering': 'broker',
};

/** A real alert id: digits only, so nothing the link author wrote can reach the web URL. */
const ALERT_ID = /^[1-9][0-9]{0,18}$/;

function wellbeingStaffAlertRoute(rawPath: string | null): string | null {
  const trimmed = rawPath?.trim();
  if (!trimmed) return null;
  let url: URL;
  try {
    const normalized = trimmed.includes('://') || trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
    url = new URL(normalized, 'https://app.project-nexus.ie');
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || !isNativeWebHost(url.hostname)) return null;
  let segments = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  // An email's absolute link carries the community slug first (`/hour-timebank/admin/…`).
  if (segments.length === 4 && segments[0] !== 'admin' && segments[0] !== 'broker') {
    segments = segments.slice(1);
  }
  const area = WELLBEING_STAFF_ALERT_PATHS[segments.join('/')];
  if (!area) return null;
  const alert = url.searchParams.get('alert');
  return appendParams('/(modals)/volunteering-wellbeing-staff-alert', {
    area,
    alert: alert && ALERT_ID.test(alert) ? alert : undefined,
  });
}

/** Whether a notification link is one of the two staff wellbeing alert pages. */
export function isWellbeingStaffAlertLink(rawPath: string | null): boolean {
  if (shouldRejectNativeLinkInput(rawPath)) return false;
  try {
    return wellbeingStaffAlertRoute(rawPath) !== null;
  } catch {
    return false;
  }
}

export function mapSystemPathToNativeRoute(rawPath: string | null): string | null {
  // This helper is also called directly for notification payloads, so it must
  // enforce the same boundary as Expo Router's redirect hook.
  if (shouldRejectNativeLinkInput(rawPath)) return null;
  const staffAlert = wellbeingStaffAlertRoute(rawPath);
  if (staffAlert) return staffAlert;
  const parsed = parseSystemPath(rawPath);
  if (!parsed) return null;

  const { section, segments, params, fragment, community } = parsed;
  const [id, detail] = segments;

  const commentId = fragment?.match(/^comment-(\d+)$/)?.[1];
  // A discussion is named either in the fragment (`#discussion-48`) or, by the discussion
  // notification itself, in the query (`?tab=discussion&discussion_id=48`). Both open the
  // discussion; a comment fragment is handled below so the comment sheet opens too.
  const discussionId = fragment?.match(/^discussion-(\d+)$/)?.[1]
    ?? (section === 'groups' && !commentId && fragment !== 'comments' ? params.discussion_id : undefined);
  if (section === 'groups' && discussionId) {
    return appendParams('/(modals)/feed-item-detail', {
      type: 'discussion',
      id: discussionId,
    });
  }

  if (commentId || fragment === 'comments') {
    const commentParams = {
      ...params,
      openComments: '1',
      ...(commentId ? { commentId } : {}),
    };
    const simpleFeedType: Record<string, string> = {
      listings: 'listing', events: 'event', goals: 'goal', polls: 'poll',
      resources: 'resource', jobs: 'job', job: 'job', ideation: 'challenge', challenges: 'challenge',
    };
    if (section === 'feed' && segments[0] === 'posts' && segments[1]) {
      return appendParams('/(modals)/feed-item-detail', { ...commentParams, type: 'post', id: segments[1] });
    }
    if (simpleFeedType[section] && id) {
      return appendParams('/(modals)/feed-item-detail', { ...commentParams, type: simpleFeedType[section], id });
    }
    if (section === 'volunteering') {
      const volunteerId = id === 'opportunities' ? detail : id;
      if (volunteerId) {
        return appendParams('/(modals)/feed-item-detail', { ...commentParams, type: 'volunteer', id: volunteerId });
      }
    }
    if ((section === 'blog' || section === 'blog-post') && id) {
      return appendParams('/(modals)/blog-post', { ...commentParams, id });
    }
    if (section === 'groups' && params.discussion_id) {
      return appendParams('/(modals)/feed-item-detail', {
        ...commentParams,
        type: 'discussion',
        id: params.discussion_id,
      });
    }
  }

  switch (section) {
    // 🔴 `exchanges` and `listings` are DIFFERENT id spaces and used to share this case.
    // On the website `/exchanges/:id` is an exchange REQUEST between two members and
    // `/listings/:id` is a listing; the mobile app calls listings "exchanges" internally,
    // which is how they came to be treated as one. The consequence was measured on
    // 2026-08-21: the provider's "Exchange request received" notification (link
    // `/exchanges/61`) opened the listing screen, asked the API for listing 61, got a 404
    // and showed "Listing not found" — the provider's only route into the request.
    case 'exchanges':
      if (isCreateAlias(id)) return appendParams('/(modals)/new-exchange', params);
      return id
        ? appendParams('/(modals)/exchange-request-detail', { ...params, id })
        : appendParams('/(modals)/exchange-requests', params);

    case 'listings':
      if (isCreateAlias(id)) return appendParams('/(modals)/new-exchange', params);
      // The member's own listings in every state; `tab` is the website's own group parameter.
      if (id === 'mine') return appendParams('/(modals)/my-listings', { tab: params.tab });
      return id ? appendParams('/(modals)/exchange-detail', { ...params, id }) : '/(tabs)/exchanges';

    case 'events':
      if (isCreateAlias(id)) return appendParams('/(modals)/new-event', params);
      if (id && detail === 'manage') {
        return appendParams('/(modals)/event-manage', {
          ...params,
          id,
          ...(segments[2] ? { section: segments[2] } : {}),
        });
      }
      if (id) return appendParams('/(modals)/event-detail', { ...params, id });
      // /events?scope=mine is the website's My Events view (and the own-profile Events card).
      return appendParams('/(tabs)/events', { scope: params.scope === 'mine' ? 'mine' : undefined });

    case 'groups':
      if (id === 'invite' && detail) return appendParams('/(modals)/group-invite', { ...params, token: detail });
      if (isCreateAlias(id)) return appendParams('/(modals)/new-group', params);
      if (id === 'edit' && detail) return appendParams('/(modals)/edit-group', { ...params, id: detail });
      if (id && detail === 'edit') return appendParams('/(modals)/edit-group', { ...params, id });
      if (id && detail === 'chat') return appendParams('/(modals)/group-detail', { id, tab: 'chatrooms', ...params });
      if (id && detail === 'discussions' && /^\d+$/.test(segments[2] ?? '')) {
        return appendParams('/(modals)/group-discussion', { id, discussionId: segments[2] });
      }
      if (id) return appendParams('/(modals)/group-detail', { ...params, id });
      // The website's own filters. scope=joined is My Groups (and the own-profile Groups card).
      return appendParams('/(modals)/groups', {
        scope: params.scope === 'joined' ? 'joined' : undefined,
        visibility: params.visibility,
        type: params.type,
        q: params.q,
      });

    case 'members':
      return id ? appendParams('/(modals)/member-profile', { ...params, id }) : '/(modals)/members';

    case 'profile':
      if (id && detail === 'reviews') return appendParams('/(modals)/reviews', params);
      return id
        ? appendParams('/(modals)/member-profile', { ...params, id })
        : appendParams('/(tabs)/profile', params);

    case 'users':
      // F-198: a display name in the link is the link author's claim. Both screens
      // name the member from the server, so the link's `name` is not carried.
      if (id && detail === 'appreciations') return appendParams('/(modals)/appreciations', { ...withoutLinkName(params), userId: id });
      if (id && detail === 'collections') return appendParams('/(modals)/profile-collections', { ...withoutLinkName(params), userId: id, scope: 'public' });
      return id ? appendParams('/(modals)/member-profile', { ...params, id }) : '/(modals)/members';

    case 'me':
      if (id === 'collections') {
        return appendParams('/(modals)/profile-collections', segments[1] ? { ...params, collectionId: segments[1] } : params);
      }
      return null;

    case 'messages':
      return mapMessagePath(segments, params);

    case 'polls':
      if (isCreateAlias(id)) return appendParams('/(modals)/polls', { ...params, create: '1' });
      return id
        ? appendParams('/(modals)/poll-detail', { ...params, id })
        : appendParams('/(modals)/polls', params);

    case 'ideation':
    case 'challenges':
      if (section === 'ideation' && id === 'campaigns') {
        return detail
          ? appendParams('/(modals)/ideation-campaign-detail', { ...params, id: detail })
          : appendParams('/(modals)/ideation-campaigns', params);
      }
      if (section === 'ideation' && id === 'outcomes') return appendParams('/(modals)/ideation-outcomes', params);
      if (isCreateAlias(id)) return appendParams('/(modals)/new-challenge', params);
      if (section === 'ideation' && id && detail === 'edit') {
        return appendParams('/(modals)/new-challenge', { ...params, id, mode: 'edit' });
      }
      if (section === 'ideation' && id && detail === 'ideas' && segments[2]) {
        return appendParams('/(modals)/ideation-idea', { ...params, challengeId: id, id: segments[2] });
      }
      return id ? appendParams('/(modals)/ideation-detail', { ...params, id }) : '/(modals)/ideation';

    case 'explore':
    case 'discover':
      return appendParams('/(tabs)/explore', params);

    case 'search':
      return appendParams('/(modals)/search', params);

    case 'resources':
      return id
        ? appendParams('/(modals)/feed-item-detail', { ...params, type: 'resource', id })
        : appendParams('/(modals)/resources', params);

    case 'support':
    case 'legal':
      return appendParams('/(modals)/support', params);

    // The FAQ list and the two remaining legal documents have their own native
    // screens; sending them through the support menu would make a member tap twice
    // to reach a page the link already named.
    case 'help':
    case 'faq':
      // `/help/members/<section>[/<article>]` is a members' guide the app shows
      // natively. Broker and admin guides describe website-only panels, so they
      // land on the help screen like a bare `/help`.
      if (section === 'help' && id === 'members' && detail) {
        return appendParams('/(modals)/help-guide', {
          ...params,
          section: detail,
          ...(segments[2] ? { article: segments[2] } : {}),
        });
      }
      return appendParams('/(modals)/help-faqs', params);

    case 'acceptable-use':
      return appendParams('/(modals)/legal-document', { ...params, type: 'acceptable_use' });

    case 'community-guidelines':
      return appendParams('/(modals)/legal-document', { ...params, type: 'community_guidelines' });

    case 'about':
    case 'contact':
    case 'terms':
    case 'privacy':
    case 'cookies':
    case 'accessibility':
    case 'trust-and-safety':
    case 'trust':
      return appendParams('/(modals)/support', { ...params, doc: supportDocumentForSection(section) });

    case 'platform':
      if (id === 'terms' || id === 'privacy') {
        return appendParams('/(modals)/support', { ...params, doc: id });
      }
      return appendParams('/(modals)/support', params);

    // -- Auth ----------------------------------------------------------------
    // The reason this whole block exists. A reset email opened on a device with the
    // app installed used to drop its token and land on login, because `password`
    // was not a known section. The token rides in `params`, so appendParams carries
    // it through untouched.
    case 'password':
      if (id === 'reset') return appendParams('/(auth)/reset-password', withCommunity(params, community));
      return appendParams('/(auth)/forgot-password', params);

    case 'reset-password':
      return appendParams('/(auth)/reset-password', withCommunity(params, community));

    case 'forgot-password':
      return appendParams('/(auth)/forgot-password', params);

    case 'login':
      return appendParams('/(auth)/login', params);

    case 'register':
      return appendParams('/(auth)/register', params);

    case 'verify-email':
      return appendParams('/(auth)/verify-email', withCommunity(params, community));

    case 'verify-identity':
      // `verify-identity/callback` never reaches here - isBrowserOnlyPath declines it
      // first, because the Stripe handshake must finish in the browser that began it.
      return appendParams('/(modals)/verify-identity', params);

    case 'verify-identity-optional':
      // The optional web prompt is the same status journey. The native screen keeps
      // paid verification actions disabled under the Play policy gate.
      return appendParams('/(modals)/verify-identity', params);

    // -- Marketplace ---------------------------------------------------------
    case 'marketplace':
      return mapMarketplacePath(segments, params);

    case 'coupons':
      return id
        ? appendParams('/(modals)/marketplace-coupon-detail', { ...params, id })
        : appendParams('/(modals)/marketplace-coupons', params);

    // -- Jobs ----------------------------------------------------------------
    case 'jobs':
    case 'job':
      if (id === 'employers' && detail) return appendParams('/(modals)/member-profile', { ...params, id: detail });
      if (isCreateAlias(id)) return appendParams('/(modals)/new-job', params);
      if (id === 'alerts') return appendParams('/(modals)/jobs', { ...params, view: 'alerts' });
      if (id === 'my-applications') {
        return appendParams('/(modals)/jobs', { ...params, view: 'my-applications' });
      }
      // The website has job pages the phone does not (talent search, bias audit): the list, not a job of that name.
      if (id && !/^\d+$/.test(id)) return appendParams('/(modals)/jobs', params);
      if (id && detail === 'analytics') return appendParams('/(modals)/job-analytics', { ...params, id });
      if (id && detail === 'edit') return appendParams('/(modals)/edit-job', { ...params, id });
      if (id && detail === 'kanban') return appendParams('/(modals)/job-pipeline', { ...params, id });
      if (id && (detail === 'applications' || fragment === 'applications')) {
        return appendParams('/(modals)/job-pipeline', { ...params, id });
      }
      return id ? appendParams('/(modals)/job-detail', { ...params, id }) : appendParams('/(modals)/jobs', params);

    // -- Federation ----------------------------------------------------------
    case 'federation':
      return mapFederationPath(segments, params);

    // -- Volunteering --------------------------------------------------------
    case 'volunteering':
      if (id === 'checkin' && detail) return appendParams('/(modals)/volunteer-checkin', { ...params, token: detail });
      if (isCreateAlias(id)) return appendParams('/(modals)/new-volunteering', params);
      if (id === 'my-applications') {
        return appendParams('/(modals)/volunteering', { ...params, tab: 'applications' });
      }
      if (id === 'my-organisations') {
        return appendParams('/(modals)/volunteering', { ...params, tab: 'organisations' });
      }
      if (id === 'opportunities' && detail) {
        return appendParams('/(modals)/volunteering-detail', { ...params, id: detail });
      }
      if (id === 'org' && detail) {
        // 🔴 `id`, NOT `orgId`. volunteering-org-dashboard.tsx reads
        // `useLocalSearchParams<{ id?: string }>()`, so an `orgId` param routed to the
        // right screen and then rendered "Organisation not found." — verified on a device
        // on 2026-08-20 against an organisation the signed-in member owned. In-app
        // navigation (volunteering.tsx) has always passed `id`; only the deep link was
        // wrong, which is why nobody hit it by tapping around.
        return appendParams('/(modals)/volunteering-org-dashboard', { ...params, id: detail });
      }
      // Group sign-up notifications link to the website's tab. The phone has no such
      // tab — group sign-ups is its own screen — so without this the tap fell back to
      // the hub's first tab. The screen gates itself on the community switch.
      if (!id && params.tab === 'group-signups') {
        const { tab: _tab, ...rest } = params;
        return appendParams('/(modals)/volunteering-my-group-signups', rest);
      }
      return id
        ? appendParams('/(modals)/volunteering-detail', { ...params, id })
        : appendParams('/(modals)/volunteering', params);

    // -- Organisations -------------------------------------------------------
    case 'organisations':
    case 'organisation':
    case 'organization':
      if (id === 'register') return appendParams('/(modals)/new-organisation', params);
      return id
        ? appendParams('/(modals)/organisation-detail', { ...params, id })
        : appendParams('/(modals)/organisations', params);

    case 'group-exchanges':
      if (isCreateAlias(id)) return appendParams('/(modals)/new-group-exchange', params);
      return id
        ? appendParams('/(modals)/group-exchange-detail', { ...params, id })
        : appendParams('/(modals)/group-exchanges', params);

    case 'goals':
      return id
        ? appendParams('/(modals)/goal-detail', { ...params, id })
        : appendParams('/(modals)/goals', params);

    // -- Content -------------------------------------------------------------
    case 'blog':
    case 'blog-post':
      // 🔴 The web route is /blog/:slug, so this segment is a slug — but the parameter
      // must still be called `id`, because blog-post.tsx reads
      // `useLocalSearchParams<{ id: string }>()` and then does `const slug = id`. Passing
      // a correctly-named `slug` left the screen with no identifier at all and it rendered
      // empty. The name is confusing and the screen is where it should be fixed; the value
      // being a slug is correct and deliberate.
      return id
        ? appendParams('/(modals)/blog-post', { ...params, id })
        : appendParams('/(modals)/blog', params);

    case 'kb':
      return id
        ? appendParams('/(modals)/kb-article', { ...params, id })
        : appendParams('/(modals)/resources', params);

    // -- Feed ----------------------------------------------------------------
    case 'feed':
    case 'dashboard':
      return mapFeedPath(segments, params);

    // -- Settings ------------------------------------------------------------
    case 'settings':
      if (id === 'blocked') return appendParams('/(modals)/settings-blocked-users', params);
      if (id === 'data-export') return appendParams('/(modals)/settings-data-export', params);
      if (id === 'verification') return appendParams('/(modals)/verify-identity', params);
      if (id === 'safeguarding' || params.tab === 'safeguarding') return appendParams('/(modals)/settings-safeguarding', params);
      if (params.tab === 'notifications') return appendParams('/(modals)/settings-notifications', params);
      if (params.tab === 'skills') return '/(modals)/skills';
      if (params.tab === 'linked-accounts') return appendParams('/(modals)/settings-linked-accounts', params);
      return appendParams('/(modals)/settings', params);

    case 'linked-accounts':
      // Deliberately lands on the linked-accounts screen rather than a conversation:
      // per-relationship message viewing is NOT enforced server-side yet, so the
      // native app must not present it as available. See docs/SAFEGUARDING-AND-CONSENT.md.
      return appendParams('/(modals)/settings-linked-accounts', id ? { ...params, childId: id } : params);

    // -- Single-screen sections ----------------------------------------------
    case 'notifications':
      return appendParams('/(modals)/notifications', params);

    case 'activity':
      return appendParams('/(modals)/activity', params);

    case 'chat':
      return appendParams('/(modals)/chat', params);

    case 'connections':
    case 'network':
      return appendParams('/(modals)/connections', params);

    case 'matches':
      if (id === 'preferences') {
        return appendParams('/(modals)/match-preferences', params);
      }
      return appendParams('/(modals)/matches', params);

    case 'reviews':
      if (id === 'create') {
        return appendParams('/(modals)/reviews', { ...params, tab: 'pending' });
      }
      return appendParams('/(modals)/reviews', params);

    case 'courses':
      if (id === 'my-learning') {
        return appendParams('/(modals)/courses', { ...params, tab: 'learning' });
      }
      /*
        🔴 The instructor routes must be matched BEFORE the `/courses/:id` arm
        below, or `instructor` is read as a course id. Until the native builders
        existed (2026-09-06) that is exactly what happened: every one of these
        links opened the course-detail screen asking the API for a course called
        "instructor", so a shared link to a builder showed "not found".
        `segments` here is everything after `/courses/`, so for
        `/courses/instructor/12/edit` it is ['instructor', '12', 'edit'].
      */
      if (id === 'instructor') {
        if (detail === undefined) return appendParams('/(modals)/course-instructor', params);
        if (detail === 'new') return appendParams('/(modals)/new-course', params);
        // /courses/instructor/:id/edit | /analytics | /grading
        if (/^\d+$/.test(detail)) {
          const action = segments[2];
          if (action === 'analytics') return appendParams('/(modals)/course-analytics', { ...params, id: detail });
          if (action === 'grading') return appendParams('/(modals)/course-grading', { ...params, id: detail });
          return appendParams('/(modals)/new-course', { ...params, id: detail });
        }
        return appendParams('/(modals)/course-instructor', params);
      }
      if (id && detail === 'learn') {
        return appendParams('/(modals)/course-player', { ...params, id });
      }
      return id
        ? appendParams('/(modals)/course-detail', { ...params, id })
        : appendParams('/(modals)/courses', params);

    case 'podcasts':
      // 🔴 Same trap: before the native studio existed, `/podcasts/studio` was
      // read as a show SLUG and opened podcast-show, which reported no such show.
      if (id === 'studio') {
        return appendParams('/(modals)/podcast-studio', params);
      }
      if (id && detail) {
        return appendParams('/(modals)/podcast-episode', { ...params, showSlug: id, episodeSlug: detail });
      }
      return id
        ? appendParams('/(modals)/podcast-show', { ...params, slug: id })
        : appendParams('/(modals)/podcasts', params);

    case 'onboarding':
      return appendParams('/(modals)/onboarding', params);

    case 'clubs':
      return appendParams('/(modals)/clubs', params);

    case 'venues':
      if (id === 'checkin' && detail) return appendParams('/(modals)/venue-checkin', { ...params, token: detail });
      return id === 'pass'
        ? appendParams('/(modals)/venue-pass', params)
        : appendParams('/(modals)/venues', params);

    case 'donations':
      return id && detail === 'receipt'
        ? appendParams('/(modals)/donation-receipt', { ...params, id })
        : null;

    case 'saved':
      return appendParams('/(modals)/profile-collections', { ...params, scope: 'saved' });

    case 'skills':
      return appendParams('/(modals)/skills', params);

    case 'endorsements':
      return appendParams('/(modals)/endorsements', params);

    case 'wallet': {
      // A wallet notice about one transaction: `/wallet?transaction=57`. The websites have
      // no page for one transaction and ignore the parameter, so they show the wallet.
      const { transaction, ...walletParams } = params;
      const transactionId = id === 'transactions' ? detail : transaction;
      return transactionId && isWalletTransactionId(transactionId)
        ? appendParams('/(modals)/wallet-transaction', { id: transactionId })
        : appendParams('/(modals)/wallet', walletParams);
    }

    case 'achievements':
      return appendParams('/(modals)/achievements', params);

    case 'leaderboard':
      return appendParams('/(modals)/leaderboard', params);

    case 'nexus-score':
      return appendParams('/(modals)/nexus-score', params);

    case 'gamification':
      return appendParams('/(modals)/gamification', params);

    default:
      return null;
  }
}

function shouldRejectNativeLinkInput(rawPath: string | null): boolean {
  if (typeof rawPath !== 'string') return false;
  if (rawPath.length > MAX_DEEP_LINK_LENGTH) return true;

  // The bound above keeps this native decoder linear and cheap. Decoding only
  // validates the input; route parsing still uses the original string so valid
  // reserved characters retain their meaning.
  try {
    decodeURIComponent(rawPath);
    return false;
  } catch {
    return true;
  }
}

/**
 * `/marketplace/*` is the largest cluster (24 routes) and the reason seven redirect
 * shims under app/(modals)/ were dead code: they exist purely for deep-link parity
 * and nothing could reach them.
 *
 * Ordering matters. `seller` and the fixed sub-pages are checked BEFORE the
 * `/marketplace/:id` catch-all, or `/marketplace/collections` would be read as a
 * listing whose id is "collections".
 */
function mapMarketplacePath(segments: string[], params: Record<string, string>): string | null {
  const [first, second, third, fourth] = segments;

  if (!first) {
    const { view, ...rest } = params;
    return view === 'deliveries'
      ? appendParams('/(modals)/marketplace-deliveries', rest)
      : appendParams('/(modals)/marketplace', params);
  }

  if (first === 'seller') {
    if (second === 'dashboard') return appendParams('/(modals)/marketplace-tools', params);
    if (second === 'coupons') {
      if (third === 'new') return appendParams('/(modals)/marketplace-coupon-edit', params);
      if (third && fourth === 'edit') {
        return appendParams('/(modals)/marketplace-coupon-edit', { ...params, id: third });
      }
      // The seller's own coupons. The list of everybody's is /coupons.
      return appendParams('/(modals)/marketplace-tools', { ...params, tab: 'coupons' });
    }
    // `onboard` is the payment set-up, where Stripe returns with `complete` or `refresh`;
    // `onboarding` is the shop's own details.
    if (second === 'onboard') return appendParams('/(modals)/marketplace-stripe-onboarding', params);
    if (second === 'onboarding') return appendParams('/(modals)/marketplace-merchant-onboarding', params);
    if (second === 'pickup-scan') return appendParams('/(modals)/marketplace-pickup-scan', params);
    if (second === 'pickup-slots') return appendParams('/(modals)/marketplace-pickup-slots', params);
    if (second === 'shipping-options') return appendParams('/(modals)/marketplace-shipping-options', params);
    // /marketplace/seller/:id - a public seller storefront.
    return second
      ? appendParams('/(modals)/marketplace-seller', { ...params, id: second })
      : appendParams('/(modals)/marketplace', params);
  }

  if (first === 'orders') {
    if (second === 'sales') {
      return appendParams('/(modals)/marketplace-orders', { mode: 'sales', ...params });
    }
    // A single-order link is shared by buyer and seller notifications. Resolve
    // the member's role from the protected order endpoint before selecting the
    // purchases or sales list; defaulting here sent every seller to Purchases.
    return second && /^\d+$/.test(second)
      ? appendParams('/(modals)/marketplace-order', { ...params, id: second })
      : appendParams('/(modals)/marketplace-orders', params);
  }

  // Legacy notifications used the API-style `/marketplace/listings/:id` path.
  // Keep already-queued payloads useful while all new producers emit `/marketplace/:id`.
  if (first === 'listings' && second && /^\d+$/.test(second)) {
    return appendParams('/(modals)/marketplace-detail', { ...params, id: second });
  }
  // Kept to the browser until 26 December 2026, when the app had no such page.
  if (first === 'reports') return appendParams('/(modals)/marketplace-reports', second ? { ...params, id: second } : params);

  if (first === 'me' && second === 'pickups') return appendParams('/(modals)/marketplace-pickups', params);
  if (first === 'category' && second) {
    return appendParams('/(modals)/marketplace-category', { ...params, slug: second });
  }

  switch (first) {
    case 'become-partner': return appendParams('/(modals)/marketplace-merchant-onboarding', params);
    case 'collections': return appendParams('/(modals)/marketplace-collections', params);
    case 'free': return appendParams('/(modals)/marketplace-free', params);
    case 'borrow': return appendParams('/(modals)/marketplace-borrow', params);
    case 'map': return appendParams('/(modals)/marketplace-map', params);
    case 'my-listings': return appendParams('/(modals)/marketplace-my-listings', params);
    case 'my-offers': return appendParams('/(modals)/marketplace-offers', params);
    case 'offers': return appendParams('/(modals)/marketplace-offers', params);
    case 'tools': return appendParams('/(modals)/marketplace-tools', params);
    case 'search': return appendParams('/(modals)/marketplace-search', params);
    case 'saved': return appendParams('/(modals)/marketplace-saved', params);
    case 'saved-searches': return appendParams('/(modals)/marketplace-collections', { ...params, tab: 'saved' });
    case 'sell': return appendParams('/(modals)/new-marketplace-listing', params);
    default: break;
  }

  if (isCreateAlias(first)) return appendParams('/(modals)/new-marketplace-listing', params);

  // A word the app does not know is a page of the website, never an item.
  if (!/^\d+$/.test(first)) return '/(modals)/marketplace';

  // /marketplace/:id and /marketplace/:id/edit
  if (second === 'edit') {
    return appendParams('/(modals)/edit-marketplace-listing', { ...params, id: first });
  }
  return appendParams('/(modals)/marketplace-detail', { ...params, id: first });
}

/** `/federation/*` - one screen per branch, plus two id-bearing detail routes. */
function mapFederationPath(segments: string[], params: Record<string, string>): string {
  const [branch, id] = segments;

  if (branch === 'members') {
    return id
      ? appendParams('/(modals)/federation-member', { ...params, id })
      : appendParams('/(modals)/federation-members', params);
  }
  if (branch === 'partners') {
    return id
      ? appendParams('/(modals)/federation-partner', { ...params, id })
      : appendParams('/(modals)/federation-partners', params);
  }

  switch (branch) {
    case 'connections': return appendParams('/(modals)/federation-connections', params);
    case 'events': return appendParams('/(modals)/federation-events', params);
    case 'groups': return appendParams('/(modals)/federation-groups', params);
    case 'listings': return appendParams('/(modals)/federation-listings', params);
    case 'messages': return appendParams('/(modals)/federation-messages', params);
    case 'onboarding': return appendParams('/(modals)/federation-onboarding', params);
    case 'settings': return appendParams('/(modals)/federation-settings', params);
    default: return appendParams('/(modals)/federation', params);
  }
}

/**
 * `/feed/*` and `/dashboard` both land on the Home tab; the hashtag and item routes
 * have their own screens. `/feed/item/:type/:id` and `/feed/posts/:id` are two
 * spellings of the same destination.
 */
function mapFeedPath(segments: string[], params: Record<string, string>): string {
  const [branch, second, third] = segments;

  if (branch === 'hashtags') return appendParams('/(modals)/feed-hashtags', params);
  if (branch === 'hashtag' && second) {
    return appendParams('/(modals)/feed-hashtag', { ...params, tag: second });
  }
  if (branch === 'item' && second && third) {
    return appendParams('/(modals)/feed-item-detail', { ...params, type: second, id: third });
  }
  if (branch === 'posts' && second) {
    return appendParams('/(modals)/feed-item-detail', { ...params, type: 'post', id: second });
  }
  return appendParams('/(tabs)/home', params);
}

function parseSystemPath(rawPath: string | null): {
  section: string;
  segments: string[];
  params: Record<string, string>;
  fragment: string | null;
  /** The community slug in front of the section (`/{slug}/verify-email`), if any. */
  community: string | null;
} | null {
  const trimmed = rawPath?.trim();
  if (!trimmed) return null;
  const normalized = trimmed.includes('://') || trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  const url = new URL(normalized, 'https://app.project-nexus.ie');
  // Either of the app's web addresses (.net since 11 Nov 2026, .ie still in old links).
  const isTrustedWebLink = url.protocol === 'https:' && isNativeWebHost(url.hostname);
  const isTrustedAppLink = url.protocol === 'nexus:';
  if (!isTrustedWebLink && !isTrustedAppLink) return null;

  let pathSegments = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  if (url.protocol === 'nexus:' && url.host && KNOWN_SECTIONS.has(url.host)) {
    pathSegments = [url.host, ...pathSegments];
  }
  if (pathSegments.length === 0) return null;

  let community: string | null = null;
  let [section, ...segments] = pathSegments;
  if (!KNOWN_SECTIONS.has(section) && pathSegments[1] && KNOWN_SECTIONS.has(pathSegments[1])) {
    // Not every leading segment is a community: `/(auth)/reset-password` is a route group.
    if (isCommunitySlug(section)) community = section;
    section = pathSegments[1];
    segments = pathSegments.slice(2);
  }
  if (!KNOWN_SECTIONS.has(section)) return null;

  return {
    section,
    segments,
    params: Object.fromEntries(url.searchParams.entries()),
    fragment: url.hash ? decodeURIComponent(url.hash.slice(1)) : null,
    community,
  };
}

/**
 * A reset or verification code only works in the community that sent it, which the link
 * names. The screen uses it for its own request; the community on the phone is not changed.
 */
function withCommunity(params: Record<string, string>, community: string | null): Record<string, string> {
  return community ? { ...params, community } : params;
}

function mapMessagePath(segments: string[], queryParams: Record<string, string>): string {
  const [branch, detailId] = segments;
  const params = { ...queryParams };
  if (params.context && !params.context_type) {
    params.context_type = params.context;
  }
  delete params.context;
  // F-118: a display name in the link is the link author's claim, not the member's
  // identity. The thread shows only the server-resolved name, so do not carry it.
  delete params.name;

  const queryRecipientId = params.user ?? params.to ?? params.to_user;
  delete params.user;
  delete params.to;
  delete params.to_user;

  if (branch === 'new' && detailId) {
    return appendParams('/(modals)/thread', { ...params, recipientId: detailId });
  }
  if (queryRecipientId) {
    return appendParams('/(modals)/thread', { ...params, recipientId: queryRecipientId });
  }
  if (branch && branch !== 'new') {
    return appendParams('/(modals)/thread', { ...params, id: branch });
  }
  return branch === 'new' ? appendParams('/(modals)/new-message', params) : appendParams('/(tabs)/messages', params);
}

/** A copy of the link's query without its `name` (the link author's claim, F-118/F-198). */
function withoutLinkName(params: Record<string, string>): Record<string, string> {
  const copy = { ...params };
  delete copy.name;
  return copy;
}

function appendParams(pathname: string, params: Record<string, string | undefined>): string {
  const searchParams = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value) searchParams.set(key, value);
  });
  const query = searchParams.toString();
  return query ? `${pathname}?${query}` : pathname;
}

/** Credits from an external partner are addressed by a negative number (WalletController::showTransaction). */
function isWalletTransactionId(value: string): boolean {
  return /^-?[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value));
}

function isCreateAlias(value: string | undefined): boolean {
  return value === 'new' || value === 'create';
}

function supportDocumentForSection(section: string): string {
  return section === 'trust-and-safety' ? 'trust' : section;
}
