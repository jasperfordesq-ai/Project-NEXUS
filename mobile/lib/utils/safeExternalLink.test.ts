// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import appConfig from '../../app.json';
import { isSafeExternalBrowserLink } from './safeExternalLink';

/**
 * E-145 webuk-mobile-03: the web app moved to app.project-nexus.net on
 * 11 Nov 2026 (app.project-nexus.ie now redirects there). The phone app still
 * claimed only the .ie address, so a .net link opened the browser instead of
 * the app, and a notification carrying one was treated as an outside website.
 */
const APP_HOSTS = ['app.project-nexus.ie', 'app.project-nexus.net'];

describe('the app\u2019s own web addresses', () => {
  it.each(APP_HOSTS)('treats %s as the app, never as an outside website', (host) => {
    expect(isSafeExternalBrowserLink(`https://${host}/listings/5`)).toBe(false);
  });

  it('still lets a real outside website leave the app', () => {
    expect(isSafeExternalBrowserLink('https://example.org/offer')).toBe(true);
    expect(isSafeExternalBrowserLink('https://app.project-nexus.net.example.org/offer')).toBe(true);
  });

  it.each(APP_HOSTS)('claims %s for iPhone universal links', (host) => {
    expect(appConfig.expo.ios.associatedDomains).toContain(`applinks:${host}`);
  });

  it.each(APP_HOSTS)('claims %s for Android app links', (host) => {
    const hosts = appConfig.expo.android.intentFilters
      .flatMap((filter) => filter.data)
      .filter((entry): entry is { scheme: string; host: string } => 'host' in entry && entry.scheme === 'https')
      .map((entry) => entry.host);
    expect(hosts).toContain(host);
  });
});
