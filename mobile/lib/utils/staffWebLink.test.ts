// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { staffWebUrl } from './staffWebLink';

const SITE = 'https://app.project-nexus.net';

/**
 * REGRESSION (Sentry NEXUS-MOBILE-7, 20 Oct 2026): tapping an in-app notification that
 * leads to a staff page did nothing, and some opened the wrong member screen.
 */
describe('staffWebUrl', () => {
  it.each([
    ['/admin/users', `${SITE}/hour-timebank/admin/users`],
    ['/admin', `${SITE}/hour-timebank/admin`],
    ['/admin/events?publication_state=pending_review', `${SITE}/hour-timebank/admin/events?publication_state=pending_review`],
    // These two opened the member's own messages and a volunteering screen.
    ['/broker/messages', `${SITE}/hour-timebank/broker/messages`],
    ['/admin/volunteering/donations', `${SITE}/hour-timebank/admin/volunteering/donations`],
    ['/super-admin/branch-payments', `${SITE}/hour-timebank/super-admin/branch-payments`],
    ['/platform-team/billing', `${SITE}/hour-timebank/platform-team/billing`],
    // A link that already names its community keeps it.
    ['/ryde/admin/users', `${SITE}/ryde/admin/users`],
    ['https://app.project-nexus.ie/ryde/broker/risk-tags', `${SITE}/ryde/broker/risk-tags`],
  ])('%s opens on the website', (link, expected) => {
    expect(staffWebUrl(link, 'hour-timebank')).toBe(expected);
  });

  it.each([
    [null],
    [''],
    ['/messages/7'],
    ['/groups/admin/3'],
    ['/help/admin/basics'],
    ['nexus://admin/users'],
    ['https://evil.example.com/admin/users'],
    ['https://user:pass@app.project-nexus.net/admin/users'],
    ['//evil.example.com/admin/users'],
    // Staff alerts with their own screen in the app keep using it.
    ['/admin/volunteering/wellbeing?alert=3'],
    ['/broker/safeguarding/volunteering?alert=3'],
  ])('%s is not a staff website link', (link) => {
    expect(staffWebUrl(link, 'hour-timebank')).toBeNull();
  });
});
