// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Who can join this community without anybody's help.
 *
 *  - `open`         anyone can fill in the sign-up form (they may still have to
 *                   wait for approval, a check of who they are, or a place)
 *  - `invite_only`  the form asks for an invite code
 *  - `closed`       nobody new can sign up
 *
 * The server works it out for every page load (`joining` on the community, see
 * TenantBootstrapController::whoCanJoin()). Pages use it to stop sending people
 * to a sign-up form they cannot finish: in November 2026 invited members of an
 * invite only community pressed "Sign Up" on its home page, were asked for a
 * code nobody had given them, and gave up.
 */
export type Joining = 'open' | 'invite_only' | 'closed';

/** Anything we do not recognise is `open`: never hide sign-up by mistake. */
export function joiningOf(tenant: { joining?: Joining } | null | undefined): Joining {
  const joining = tenant?.joining;
  return joining === 'invite_only' || joining === 'closed' ? joining : 'open';
}

/**
 * Step one of "How it works" on the home page, as a wording key. "Sign Up Free"
 * is only true where anyone can sign up. A closed community may simply be full,
 * so it does not claim to invite people either.
 */
export const FIRST_STEP = {
  open: 'steps.0',
  invite_only: 'by_invitation',
  closed: 'members_only',
} as const satisfies Record<Joining, string>;

/**
 * Does this button go to the sign-up form? Communities type their own button
 * links in the home page editor, so allow for how people type an address.
 */
export function leadsToSignUp(link: string): boolean {
  return /^\/?register\/?(?:[?#].*)?$/i.test(link.trim());
}
