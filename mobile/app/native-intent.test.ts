// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import {
  isBrowserOnlyPath,
  isInAppOnlyRoute,
  mapSystemPathToNativeRoute,
  redirectSystemPath,
} from './+native-intent';
import { runningLinkOwner } from '@/lib/navigation/runningLinkOwner';

describe('native intent route rewriting', () => {
  // A wallet notice about one transaction opens that transaction. Anything that is not a
  // real id opens the wallet itself.
  it.each([
    ['/wallet?transaction=57', '/(modals)/wallet-transaction?id=57'],
    ['https://app.project-nexus.net/hour-timebank/wallet?transaction=57', '/(modals)/wallet-transaction?id=57'],
    // Credits from an external partner are addressed by a negative number.
    ['/wallet?transaction=-12', '/(modals)/wallet-transaction?id=-12'],
    ['/wallet/transactions/57', '/(modals)/wallet-transaction?id=57'],
    // The path names the transaction, so nothing else in the link is carried.
    ['/wallet/transactions/57?name=Mallory&to=9', '/(modals)/wallet-transaction?id=57'],
    ['/wallet?transaction=0', '/(modals)/wallet'],
    ['/wallet?transaction=-0', '/(modals)/wallet'],
    ['/wallet?transaction=abc', '/(modals)/wallet'],
    ['/wallet?transaction=1.5', '/(modals)/wallet'],
    ['/wallet?transaction=57%20OR%201', '/(modals)/wallet'],
    ['/wallet?transaction=99999999999999999999', '/(modals)/wallet'],
    ['/wallet?transaction=', '/(modals)/wallet'],
    ['/wallet?transaction=abc&to=9', '/(modals)/wallet?to=9'],
    ['/wallet/transactions', '/(modals)/wallet'],
    ['/wallet/transactions/abc', '/(modals)/wallet'],
    ['/wallet', '/(modals)/wallet'],
  ])('opens %s at %s', (link, screen) => {
    expect(mapSystemPathToNativeRoute(link)).toBe(screen);
  });

  it('maps Android listing and group app links to implemented modal routes', () => {
    expect(mapSystemPathToNativeRoute('nexus:///listings/90877')).toBe('/(modals)/exchange-detail?id=90877');
    expect(mapSystemPathToNativeRoute('https://app.project-nexus.ie/groups/90106')).toBe('/(modals)/group-detail?id=90106');
  });

  // E-145 webuk-mobile-03: app.json now claims app.project-nexus.net too, so a
  // link on the new address must be mapped the same way, not refused.
  it('maps links on the new app.project-nexus.net address like the old one', () => {
    expect(mapSystemPathToNativeRoute('https://app.project-nexus.net/groups/90106')).toBe('/(modals)/group-detail?id=90106');
    expect(mapSystemPathToNativeRoute('https://app.project-nexus.net/hour-timebank/help/members/wallet/send_hours'))
      .toBe('/(modals)/help-guide?section=wallet&article=send_hours');
    expect(redirectSystemPath({ path: 'https://app.project-nexus.net/groups/90106', initial: false }))
      .toBe('/(modals)/group-detail?id=90106');
    // A look-alike host is still not ours.
    expect(mapSystemPathToNativeRoute('https://app.project-nexus.net.evil.example/groups/90106')).toBeNull();
  });

  it('maps profile parity links to native member, appreciations, and collections routes', () => {
    expect(mapSystemPathToNativeRoute('/users/25717')).toBe('/(modals)/member-profile?id=25717');
    expect(mapSystemPathToNativeRoute('/users/25717/appreciations')).toBe('/(modals)/appreciations?userId=25717');
    expect(mapSystemPathToNativeRoute('/users/25717/collections')).toBe('/(modals)/profile-collections?userId=25717&scope=public');
    // F-198: the link's `name` is the author's claim; both screens name the member from the server.
    expect(mapSystemPathToNativeRoute('/users/25717/appreciations?name=Community%20Coordinator')).toBe('/(modals)/appreciations?userId=25717');
    expect(mapSystemPathToNativeRoute('/users/25717/collections?name=Community%20Coordinator')).toBe('/(modals)/profile-collections?userId=25717&scope=public');
  });

  it('opens the members Help Centre guide links in the app, and other help links on the help screen', () => {
    expect(mapSystemPathToNativeRoute('https://app.project-nexus.ie/hour-timebank/help/members/wallet/send_hours'))
      .toBe('/(modals)/help-guide?section=wallet&article=send_hours');
    expect(mapSystemPathToNativeRoute('/help/members/wallet')).toBe('/(modals)/help-guide?section=wallet');
    expect(mapSystemPathToNativeRoute('/help/brokers/broker_basics')).toBe('/(modals)/help-faqs');
    expect(mapSystemPathToNativeRoute('/help')).toBe('/(modals)/help-faqs');
  });

  it("opens the website's My Listings, My Groups and My Events views on their native equivalents", () => {
    expect(mapSystemPathToNativeRoute('/listings/mine')).toBe('/(modals)/my-listings');
    expect(mapSystemPathToNativeRoute('https://app.project-nexus.ie/hour-timebank/listings/mine?tab=expired&type=offer'))
      .toBe('/(modals)/my-listings?tab=expired');
    expect(mapSystemPathToNativeRoute('/groups?scope=joined')).toBe('/(modals)/groups?scope=joined');
    expect(mapSystemPathToNativeRoute('/groups')).toBe('/(modals)/groups');
    expect(mapSystemPathToNativeRoute('/groups?type=3&visibility=private&q=garden'))
      .toBe('/(modals)/groups?visibility=private&type=3&q=garden');
    expect(mapSystemPathToNativeRoute('/events?scope=mine')).toBe('/(tabs)/events?scope=mine');
    expect(mapSystemPathToNativeRoute('/events')).toBe('/(tabs)/events');
    // Only the one known value is carried; anything else opens the plain list.
    expect(mapSystemPathToNativeRoute('/events?scope=everyone')).toBe('/(tabs)/events');
    expect(mapSystemPathToNativeRoute('/listings/42')).toBe('/(modals)/exchange-detail?id=42');
  });

  it('keeps the current-member profile link on the Profile tab', () => {
    expect(mapSystemPathToNativeRoute('/profile')).toBe('/(tabs)/profile');
    expect(mapSystemPathToNativeRoute('/profile/25717')).toBe('/(modals)/member-profile?id=25717');
  });

  it('maps the signed-out custom-scheme auth aliases with their tokens intact', () => {
    expect(mapSystemPathToNativeRoute('nexus://reset-password?token=reset-token'))
      .toBe('/(auth)/reset-password?token=reset-token');
    expect(mapSystemPathToNativeRoute('nexus://forgot-password'))
      .toBe('/(auth)/forgot-password');
  });

  it('maps push-producer seller and job workflow links to actionable native screens', () => {
    expect(mapSystemPathToNativeRoute('/marketplace/seller/dashboard')).toBe('/(modals)/marketplace-tools');
    expect(mapSystemPathToNativeRoute('/jobs/44#applications')).toBe('/(modals)/job-pipeline?id=44');
    expect(mapSystemPathToNativeRoute('/jobs/44/applications')).toBe('/(modals)/job-pipeline?id=44');
    expect(mapSystemPathToNativeRoute('/volunteering/7')).toBe('/(modals)/volunteering-detail?id=7');
    expect(mapSystemPathToNativeRoute('/endorsements')).toBe('/(modals)/endorsements');
    expect(mapSystemPathToNativeRoute('/skills?skill=Bread%20baking')).toMatch(/^\/\(modals\)\/skills\?skill=Bread(%20|\+)baking$/);
    expect(mapSystemPathToNativeRoute('/settings?tab=skills')).toBe('/(modals)/skills');
    expect(mapSystemPathToNativeRoute('/marketplace/offers')).toBe('/(modals)/marketplace-offers');
    expect(mapSystemPathToNativeRoute('/marketplace/tools')).toBe('/(modals)/marketplace-tools');
  });

  it.each([
    ['/marketplace/offers?mode=received', '/(modals)/marketplace-offers?mode=received'],
    ['/marketplace/offers?tab=sent', '/(modals)/marketplace-offers?tab=sent'],
    ['/marketplace?view=deliveries', '/(modals)/marketplace-deliveries'],
    ['/marketplace?view=free', '/(modals)/marketplace?view=free'],
    ['/marketplace/seller/onboard?refresh=1', '/(modals)/marketplace-stripe-onboarding?refresh=1'],
    ['/marketplace/seller/onboarding', '/(modals)/marketplace-merchant-onboarding'],
    ['/marketplace/become-partner', '/(modals)/marketplace-merchant-onboarding'],
    ['/marketplace/seller/coupons', '/(modals)/marketplace-tools?tab=coupons'],
    ['/marketplace/reports/7', '/(modals)/marketplace-reports?id=7'],
    ['/marketplace/saved', '/(modals)/marketplace-saved'],
    ['/marketplace/saved-searches', '/(modals)/marketplace-collections?tab=saved'],
    ['/marketplace/a-page-made-later', '/(modals)/marketplace'],
    ['/marketplace/a-page-made-later/edit', '/(modals)/marketplace'],
    ['/marketplace/42', '/(modals)/marketplace-detail?id=42'],
  ])('opens a marketplace notice on the page it is about: %s', (path, route) => {
    expect(mapSystemPathToNativeRoute(path)).toBe(route);
  });

  it('opens the exact comment surface for supported content notification links', () => {
    expect(mapSystemPathToNativeRoute('/feed/posts/12#comment-91'))
      .toBe('/(modals)/feed-item-detail?openComments=1&commentId=91&type=post&id=12');
    expect(mapSystemPathToNativeRoute('/listings/44#comment-92'))
      .toBe('/(modals)/feed-item-detail?openComments=1&commentId=92&type=listing&id=44');
    expect(mapSystemPathToNativeRoute('/blog/a-good-news-story#comment-93'))
      .toBe('/(modals)/blog-post?openComments=1&commentId=93&id=a-good-news-story');
    expect(mapSystemPathToNativeRoute('/events/45#comment-94'))
      .toBe('/(modals)/feed-item-detail?openComments=1&commentId=94&type=event&id=45');
    expect(mapSystemPathToNativeRoute('/resources/46#comment-95'))
      .toBe('/(modals)/feed-item-detail?openComments=1&commentId=95&type=resource&id=46');
    expect(mapSystemPathToNativeRoute('/volunteering/opportunities/47#comment-96'))
      .toBe('/(modals)/feed-item-detail?openComments=1&commentId=96&type=volunteer&id=47');
    expect(mapSystemPathToNativeRoute('/groups/8?discussion_id=48#comment-97'))
      .toBe('/(modals)/feed-item-detail?discussion_id=48&openComments=1&commentId=97&type=discussion&id=48');
    expect(mapSystemPathToNativeRoute('/events/45#comments'))
      .toBe('/(modals)/feed-item-detail?openComments=1&type=event&id=45');
    expect(mapSystemPathToNativeRoute('/groups/8#discussion-48'))
      .toBe('/(modals)/feed-item-detail?type=discussion&id=48');
    // The discussion notification names the discussion in the query, not the fragment
    // (SocialNotificationService). It used to open the group's discussion TAB and drop
    // the discussion itself (push audit, 2026-10-18).
    expect(mapSystemPathToNativeRoute('/groups/8?tab=discussion&discussion_id=48'))
      .toBe('/(modals)/feed-item-detail?type=discussion&id=48');
    // The accessible site's own address for a discussion opened the group and dropped the discussion.
    expect(mapSystemPathToNativeRoute('/groups/8/discussions/48'))
      .toBe('/(modals)/group-discussion?id=8&discussionId=48');
    expect(mapSystemPathToNativeRoute('/groups/8/discussions')).toBe('/(modals)/group-detail?id=8');
  });

  it('maps create aliases to native create surfaces', () => {
    expect(mapSystemPathToNativeRoute('/listings/new')).toBe('/(modals)/new-exchange');
    expect(mapSystemPathToNativeRoute('/events/create')).toBe('/(modals)/new-event');
    expect(mapSystemPathToNativeRoute('/groups/new')).toBe('/(modals)/new-group');
    expect(mapSystemPathToNativeRoute('/groups/edit/8')).toBe('/(modals)/edit-group?id=8');
    expect(mapSystemPathToNativeRoute('/groups/8/edit')).toBe('/(modals)/edit-group?id=8');
    expect(mapSystemPathToNativeRoute('/polls/12')).toBe('/(modals)/poll-detail?id=12');
    expect(mapSystemPathToNativeRoute('/polls/new')).toBe('/(modals)/polls?create=1');
    expect(mapSystemPathToNativeRoute('/challenges/new')).toBe('/(modals)/new-challenge');
  });

  it('maps messages and ideation links without going through unmatched routes', () => {
    expect(mapSystemPathToNativeRoute('nexus:///messages/new')).toBe('/(modals)/new-message');
    expect(mapSystemPathToNativeRoute('/messages/new/260?listing=90877')).toBe('/(modals)/thread?listing=90877&recipientId=260');
    // F-118: a link's `name` is the author's claim and is not carried to the thread.
    expect(mapSystemPathToNativeRoute('/messages?user=25717&context=event&context_id=12&name=E2E%20Admin')).toBe(
      '/(modals)/thread?context_id=12&context_type=event&recipientId=25717',
    );
    expect(mapSystemPathToNativeRoute('/ideation/23')).toBe('/(modals)/ideation-detail?id=23');
  });

  it('maps discover and support/legal web aliases to implemented native routes', () => {
    expect(mapSystemPathToNativeRoute('/explore')).toBe('/(tabs)/explore');
    expect(mapSystemPathToNativeRoute('/discover')).toBe('/(tabs)/explore');
    expect(mapSystemPathToNativeRoute('nexus:///support')).toBe('/(modals)/support');
    expect(mapSystemPathToNativeRoute('/legal')).toBe('/(modals)/support');
    expect(mapSystemPathToNativeRoute('/privacy')).toBe('/(modals)/support?doc=privacy');
    expect(mapSystemPathToNativeRoute('/terms')).toBe('/(modals)/support?doc=terms');
    expect(mapSystemPathToNativeRoute('/trust-and-safety')).toBe('/(modals)/support?doc=trust');
    expect(mapSystemPathToNativeRoute('/platform/privacy')).toBe('/(modals)/support?doc=privacy');
  });

  /*
    🔴 CHANGED 2026-10-01 for F-496, deliberately. This test used to be named "preserves
    unknown paths so Expo Router can handle native routes normally" and asserted that
    `redirectSystemPath` returned `/(modals)/exchange-detail?id=90877` unchanged. That
    fail-open IS the finding: the same `null` means "I could not map this" and "my host
    allow-list refused this", so the refusal was being handed to the router. An internal
    `(modals)` spelling only ever arrives from outside the app, because expo-router calls
    `redirectSystemPath` for system URLs only — `router.push` never goes through it.
  */
  it('refuses an internal route spelling that arrived from outside the app', () => {
    expect(mapSystemPathToNativeRoute('/(modals)/exchange-detail?id=90877')).toBeNull();
    expect(redirectSystemPath({ path: '/(modals)/exchange-detail?id=90877', initial: false })).toBe('/');
    // The control: the member-facing link for the same screen still works.
    expect(redirectSystemPath({ path: '/listings/90877', initial: false })).toBe('/(modals)/exchange-detail?id=90877');
  });

  // F-300: the image viewer shows whatever `uri` it is given inside the app's
  // own chrome, so no outside link may open it — any web page or app could
  // otherwise make the member's phone fetch a chosen host and display a chosen
  // picture with a chosen caption. The app opens it itself with router.push.
  it.each([
    'nexus:///(modals)/image-viewer?uri=https://attacker.example/x.png&title=Sign%20in',
    '/(modals)/image-viewer?uri=https://attacker.example/x.png',
    'nexus:///image-viewer?uri=https://attacker.example/x.png',
    '/image-viewer?uri=https://attacker.example/x.png',
    'https://app.project-nexus.ie/image-viewer?uri=https://attacker.example/x.png',
  ])('never opens the image viewer from an outside link: %s', (path) => {
    expect(redirectSystemPath({ path, initial: false })).toBe('/');
  });

  it('rejects untrusted web origins and non-https links', () => {
    expect(mapSystemPathToNativeRoute('https://evil.example/messages/123')).toBeNull();
    expect(mapSystemPathToNativeRoute('http://app.project-nexus.ie/messages/123')).toBeNull();
    expect(mapSystemPathToNativeRoute('javascript:alert(1)')).toBeNull();
  });

  /*
    🔴 Before the native builders existed (2026-09-06), every one of these links was
    swallowed by the `/courses/:id` and `/podcasts/:slug` arms below them: `instructor`
    was read as a course id and `studio` as a show slug, so a shared link to a builder
    opened a detail screen reporting that no such course or show existed. Ordering is
    the whole fix, so these assertions guard the order, not just the mapping.
  */
  /*
    🔴 An input BOUND, from the 2026-09-06 audit's dependency triage. Whatever this
    returns is handed to React Navigation's `getStateFromPath`, which parses the query
    string through `query-string` -> `decode-uri-component@0.2.2`, which carries
    GHSA-vcc3-ghjq-m6fr: malformed percent-encoded input decodes in exponential time. It is
    the one advisory in the production tree that actually ships, and it cannot be patched
    from here - the fixed release is ESM-only and its consumer is CommonJS, so an npm
    override would break every deep link rather than harden one.

    Reachable: app.json claims every https://app.project-nexus.ie/* URL with autoVerify and
    no pathPrefix, so any web page can hand a member an arbitrary link into this function.
  */
  it('refuses an absurdly long link before it can reach the router query parser', () => {
    const hostile = `/listings?q=${'%E0%A4%A'.repeat(600)}`;
    expect(hostile.length).toBeGreaterThan(2048);
    expect(redirectSystemPath({ path: hostile, initial: false })).toBe('/');
  });

  it('refuses a short malformed link before Expo Router can parse it', () => {
    const malformed = '/listings?q=%E0%A4%A';
    expect(malformed.length).toBeLessThan(2048);
    expect(redirectSystemPath({ path: malformed, initial: false })).toBe('/');
  });

  it('keeps the exported link classifiers total for malformed path encoding', () => {
    const malformed = '/%E0%A4%A';
    expect(isBrowserOnlyPath(malformed)).toBe(false);
    expect(mapSystemPathToNativeRoute(malformed)).toBeNull();
  });

  it('leaves a long-but-plausible link alone, so the bound cannot break a real one', () => {
    // The app's longest real link is a password-reset URL with a token, under 200 chars.
    const realistic = `/password/reset/${'a'.repeat(120)}?email=someone%40example.org`;
    expect(realistic.length).toBeLessThan(2048);
    expect(redirectSystemPath({ path: realistic, initial: false })).not.toBe('/');
  });

  it('maps course authoring links to the native builder rather than a course detail', () => {
    expect(mapSystemPathToNativeRoute('/courses/instructor')).toBe('/(modals)/course-instructor');
    expect(mapSystemPathToNativeRoute('/courses/instructor/new')).toBe('/(modals)/new-course');
    expect(mapSystemPathToNativeRoute('/courses/instructor/12/edit')).toBe('/(modals)/new-course?id=12');
    expect(mapSystemPathToNativeRoute('/courses/instructor/12/analytics')).toBe('/(modals)/course-analytics?id=12');
    expect(mapSystemPathToNativeRoute('/courses/instructor/12/grading')).toBe('/(modals)/course-grading?id=12');
  });

  it('still maps ordinary course links, so the instructor arm did not swallow them', () => {
    expect(mapSystemPathToNativeRoute('/courses/basics')).toBe('/(modals)/course-detail?id=basics');
    expect(mapSystemPathToNativeRoute('/courses/12/learn')).toBe('/(modals)/course-player?id=12');
    expect(mapSystemPathToNativeRoute('/courses/my-learning')).toBe('/(modals)/courses?tab=learning');
  });

  it('maps the podcast studio link to the native studio rather than a show slug', () => {
    expect(mapSystemPathToNativeRoute('/podcasts/studio')).toBe('/(modals)/podcast-studio');
    expect(mapSystemPathToNativeRoute('/podcasts/time-stories')).toBe('/(modals)/podcast-show?slug=time-stories');
    expect(mapSystemPathToNativeRoute('/podcasts/time-stories/first-hour'))
      .toBe('/(modals)/podcast-episode?showSlug=time-stories&episodeSlug=first-hour');
  });
});

/*
  🔴 F-496. `redirectSystemPath` used to end `?? path ?? '/'`. `parseSystemPath` returns
  null BOTH when it cannot map a link and when its host allow-list REFUSES one, so the
  refusal was thrown away and the original string was handed to Expo Router. `app.json`
  registers the `nexus` scheme with no host and no path prefix, so any web page, email or
  other app can send one. Measured against the bundled expo-router 55.0.18 matcher,
  `https://evil.example/(modals)/exchange-detail?id=1` resolved to the exchange-detail
  screen, so this is a real door, not a theoretical one.

  🔴 F-497. `IN_APP_ONLY_ROUTES` was compared with a case-sensitive exact `Set.has`, so
  `IMAGE-VIEWER` and `image-viewer%2F` walked past the F-300 refusal into that same door.

  These assert the CORRECT behaviour: a link the mapper does not recognise is refused,
  while every link the app is meant to answer — including Stripe's own payment returns and
  a web page that has no native screen — still goes where it went before.
*/
describe('unmapped deep links are refused rather than handed to the router (F-496/F-497)', () => {
  it.each([
    // The host allow-list refuses these inside parseSystemPath; the refusal must be acted on.
    'https://evil.example/(modals)/exchange-detail?id=1',
    'http://app.project-nexus.ie/(modals)/exchange-detail?id=1',
    // The custom scheme is reachable from any web page and must not be a free pass.
    'nexus://x/(modals)/volunteer-checkin?token=AAAA',
    'nexus:///volunteer-checkin?token=AAAA',
    'nexus:///marketplace-pickup-scan',
    // The app's own internal route spellings. No link from outside the app uses these.
    '/(modals)/marketplace-pickup-scan',
  ])('refuses %s', (path) => {
    expect(redirectSystemPath({ path, initial: false })).toBe('/');
  });

  // F-497, at the gate itself: the spellings must be caught, not just stopped later.
  it.each([
    'nexus:///IMAGE-VIEWER?uri=https://attacker.example/x.png',
    'nexus:///image-viewer%2F?uri=https://attacker.example/x.png',
    'https://app.project-nexus.ie/Image-Viewer?uri=https://attacker.example/x.png',
  ])('treats %s as the in-app-only image viewer', (path) => {
    expect(isInAppOnlyRoute(path)).toBe(true);
    expect(redirectSystemPath({ path, initial: false })).toBe('/');
  });

  // Legitimate-access controls. Each differs from the refused cases only in being a link
  // the app is meant to answer.
  // E-145 r3b-webuk-04: a reset or verification code belongs to the community named
  // in the link. The app dropped that name and asked the community stored on the phone,
  // which answered "invalid link".
  it.each([
    ['https://app.project-nexus.net/stratford/password/reset?token=abc', '/(auth)/reset-password?token=abc&community=stratford'],
    ['https://app.project-nexus.ie/stratford/reset-password?token=abc', '/(auth)/reset-password?token=abc&community=stratford'],
    ['https://app.project-nexus.net/stratford/verify-email?token=abc', '/(auth)/verify-email?token=abc&community=stratford'],
    ['https://app.project-nexus.net/verify-email?token=abc', '/(auth)/verify-email?token=abc'],
    ['https://app.project-nexus.net/stratford/members/42', '/(modals)/member-profile?id=42'],
  ])('keeps the community of a reset or verification link: %s', (path, route) => {
    expect(redirectSystemPath({ path, initial: false })).toBe(route);
  });

  it('still maps the links members actually follow', () => {
    expect(redirectSystemPath({ path: 'https://app.project-nexus.ie/members/42', initial: false }))
      .toBe('/(modals)/member-profile?id=42');
    expect(redirectSystemPath({ path: 'nexus://reset-password?token=abc123', initial: false }))
      .toBe('/(auth)/reset-password?token=abc123');
    expect(redirectSystemPath({ path: '/listings/90877', initial: false }))
      .toBe('/(modals)/exchange-detail?id=90877');
    /*
      Not a fall-through: `parseSystemPath` treats an unrecognised first segment as a
      community slug and looks at the second, so this is MAPPED to the real reset screen
      with its token — the same place `nexus://reset-password?token=…` goes. Asserted so a
      later reader does not mistake it for the refusal above.
    */
    expect(redirectSystemPath({ path: '/(auth)/reset-password?token=AAAA', initial: false }))
      .toBe('/(auth)/reset-password?token=AAAA');
  });

  it("still carries Stripe's own payment return URLs through untouched", () => {
    // lib/payments/marketplacePayment.native.ts and identityPayment.native.ts hand these
    // to Stripe as the 3-D Secure return URL. Refusing one strands a member mid-payment.
    expect(redirectSystemPath({ path: 'nexus:///marketplace-payment-return', initial: false }))
      .toBe('nexus:///marketplace-payment-return');
    expect(redirectSystemPath({ path: 'nexus://marketplace-payment-return', initial: false }))
      .toBe('nexus://marketplace-payment-return');
    expect(redirectSystemPath({ path: 'nexus:///stripe-redirect', initial: false }))
      .toBe('nexus:///stripe-redirect');
  });

  it('still lets a web page with no native screen reach the not-found screen', () => {
    // +not-found offers to open the real page in the browser, and it can only do that
    // because the web path reaches it. +native-intent.coverage.test.ts contracts for this.
    const webOnly = 'https://app.project-nexus.ie/hour-timebank/some-web-only-page';
    expect(redirectSystemPath({ path: webOnly, initial: false })).toBe(webOnly);
  });

  it('still declines browser-only sections unchanged', () => {
    const console_ = 'https://app.project-nexus.ie/admin/dashboard';
    expect(redirectSystemPath({ path: console_, initial: false })).toBe(console_);
  });

  it('still lets an Expo Go development link through', () => {
    // Only Expo Go registers `exp:`; a production build never receives it, because
    // app.json registers https://app.project-nexus.ie and `nexus:` and nothing else.
    const devLink = 'exp://192.168.1.5:8081/--/listings/90877';
    expect(redirectSystemPath({ path: devLink, initial: false })).toBe(devLink);
  });
});

/*
  Deep audit 21 Oct 2026, finding 4. A wellbeing push for staff carries the website's
  staff link. The member app is not a staff tool, so these used to fail closed to the
  notification list (push) or do nothing (an in-app notification tap). They now open a
  small screen that says the alert is on the website and offers to open it there. An App
  Link for the same path is unchanged: it stays browser-only.
*/
describe('wellbeing staff alert links', () => {
  it('maps the admin and broker wellbeing alert links to the staff hand-off screen', () => {
    expect(mapSystemPathToNativeRoute('/admin/volunteering/wellbeing?alert=3'))
      .toBe('/(modals)/volunteering-wellbeing-staff-alert?area=admin&alert=3');
    expect(mapSystemPathToNativeRoute('/broker/safeguarding/volunteering?alert=12'))
      .toBe('/(modals)/volunteering-wellbeing-staff-alert?area=broker&alert=12');
    expect(mapSystemPathToNativeRoute('https://app.project-nexus.ie/hour-timebank/admin/volunteering/wellbeing?alert=3'))
      .toBe('/(modals)/volunteering-wellbeing-staff-alert?area=admin&alert=3');
  });

  it('opens the list when there is no usable alert id, and never carries a forged one', () => {
    expect(mapSystemPathToNativeRoute('/admin/volunteering/wellbeing'))
      .toBe('/(modals)/volunteering-wellbeing-staff-alert?area=admin');
    expect(mapSystemPathToNativeRoute('/admin/volunteering/wellbeing?alert=3%2F..%2Fusers'))
      .toBe('/(modals)/volunteering-wellbeing-staff-alert?area=admin');
  });

  it('leaves every other staff page alone, and keeps App Links for them in the browser', () => {
    // (The mapper's older habit of reading `/admin/volunteering/…` as a volunteering link is
    // untouched here — push taps refuse browser-only paths before the mapper runs.)
    expect(mapSystemPathToNativeRoute('/admin/volunteering/wellbeing/settings') ?? '').not.toContain('wellbeing-staff-alert');
    expect(mapSystemPathToNativeRoute('/admin/gdpr')).toBeNull();
    expect(mapSystemPathToNativeRoute('https://evil.example.com/admin/volunteering/wellbeing?alert=3')).toBeNull();
    const appLink = 'https://app.project-nexus.ie/admin/volunteering/wellbeing?alert=3';
    expect(isBrowserOnlyPath(appLink)).toBe(true);
    expect(redirectSystemPath({ path: appLink, initial: false })).toBe(appLink);
    // The email's slug-prefixed form reaches the not-found escape exactly as before.
    const emailLink = 'https://app.project-nexus.ie/hour-timebank/admin/volunteering/wellbeing?alert=3';
    expect(redirectSystemPath({ path: emailLink, initial: false })).toBe(emailLink);
  });

  it('still opens the organisation dashboard on its wellbeing tab', () => {
    expect(mapSystemPathToNativeRoute('/volunteering/org/5/dashboard?tab=wellbeing'))
      .toBe('/(modals)/volunteering-org-dashboard?tab=wellbeing&id=5');
  });
});

describe('a link that arrives while the app is running', () => {
  afterEach(() => { runningLinkOwner.set(false); });

  it('is left to the root navigator once a member is signed in, so the page opens once', () => {
    runningLinkOwner.set(true);
    expect(redirectSystemPath({ path: 'https://app.project-nexus.net/hour-timebank/wallet', initial: false })).toBeNull();
    expect(redirectSystemPath({ path: 'nexus://goals/5', initial: false })).toBeNull();
  });

  it('is opened by the router as before when nobody is signed in', () => {
    expect(redirectSystemPath({ path: 'nexus://wallet', initial: false })).toBe('/(modals)/wallet');
  });

  it('starts the app at the front door, where the root navigator opens the link once', () => {
    expect(redirectSystemPath({ path: 'nexus://wallet', initial: true })).toBe('/');
    expect(redirectSystemPath({ path: 'https://app.project-nexus.net/hour-timebank/messages', initial: true })).toBe('/');
    // Pages for people who are not signed in: nothing else would open these.
    expect(redirectSystemPath({ path: 'nexus://register', initial: true })).toContain('register');
    expect(redirectSystemPath({ path: 'nexus://reset-password?token=abc', initial: true })).toContain('reset-password');
  });

  it('keeps the links the root navigator does not follow for a signed-in member', () => {
    runningLinkOwner.set(true);
    // The root navigator drops these when signed in, so the router must still open them.
    const verify = 'https://app.project-nexus.net/hour-timebank/verify-email?token=abc';
    expect(redirectSystemPath({ path: verify, initial: false })).toContain('verify-email');
    expect(redirectSystemPath({ path: 'https://evil.example/wallet', initial: false })).toBe('/');
  });
});
