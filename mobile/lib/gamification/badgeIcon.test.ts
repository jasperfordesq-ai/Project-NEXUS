// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { badgeEmoji, badgeIconName } from './badgeIcon';

describe('badge pictures', () => {
  it('draws an emoji from the server as itself', () => {
    expect(badgeEmoji(' 🌱 ')).toBe('🌱');
    expect(badgeEmoji('❤️')).toBe('❤️');
  });

  it.each([null, undefined, '', 'star', 'fa-heart'])('has no emoji for %p, and still names an icon', (icon) => {
    expect(badgeEmoji(icon)).toBeNull();
    expect(badgeIconName(icon)).toMatch(/^[a-z-]+$/);
  });
});
