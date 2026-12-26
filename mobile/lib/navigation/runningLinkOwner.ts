// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Who opens a link that arrives while the app is already running. (One that starts the app is
 * always the root navigator's: see `redirectSystemPath`.)
 *
 * 🔴 Two listeners hear it: Expo Router's own, and the root navigator's, which also has to
 * hold a link back until sign-in is settled. Both opened the page, so every link followed
 * from an email or a browser stacked it twice and Back had to be pressed twice (26 Dec 2026).
 * While a member is signed in the root navigator takes the link, and `redirectSystemPath`
 * tells the router to leave it alone.
 */
let taken = false;

export const runningLinkOwner = {
  set(value: boolean): void { taken = value; },
  isTaken(): boolean { return taken; },
};
