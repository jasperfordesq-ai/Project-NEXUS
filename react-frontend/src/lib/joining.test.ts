// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { describe, it, expect } from 'vitest';
import { joiningOf, leadsToSignUp } from './joining';

describe('joiningOf', () => {
  it('reads who can join from the community', () => {
    expect(joiningOf({ joining: 'invite_only' })).toBe('invite_only');
    expect(joiningOf({ joining: 'closed' })).toBe('closed');
    expect(joiningOf({ joining: 'open' })).toBe('open');
  });

  it('is open when the community has not loaded or the answer is one it does not know', () => {
    // A site cached from before the answer existed must keep its sign-up buttons.
    expect(joiningOf(null)).toBe('open');
    expect(joiningOf(undefined)).toBe('open');
    expect(joiningOf({})).toBe('open');
    expect(joiningOf({ joining: 'something_new' as never })).toBe('open');
  });
});

describe('leadsToSignUp', () => {
  it.each(['/register', 'register', '/register/', ' /register ', '/register?from=hero', '/Register', '/register#top'])(
    'recognises %j, however an administrator typed it',
    (link) => expect(leadsToSignUp(link)).toBe(true),
  );

  it.each(['/about', '/registered', '/organisations/register', '/register/thanks', 'https://example.org/register', ''])(
    'leaves %j alone',
    (link) => expect(leadsToSignUp(link)).toBe(false),
  );
});
