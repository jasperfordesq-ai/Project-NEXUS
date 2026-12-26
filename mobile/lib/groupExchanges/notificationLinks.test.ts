// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { mapSystemPathToNativeRoute } from '@/app/+native-intent';
import { getNotificationLink } from '@/lib/notifications';
import { staffWebUrl } from '@/lib/utils/staffWebLink';

const push = (link: string) => getNotificationLink({ schema_version: '1', type: 'group_exchange', link });

describe('where a group exchange notification leads', () => {
  it('opens the exchange for a member, from the bell and from a push', () => {
    expect(push('/group-exchanges/12')).toBe('/group-exchanges/12');
    expect(staffWebUrl('/group-exchanges/12', 'hour-timebank')).toBeNull();
    expect(mapSystemPathToNativeRoute('/group-exchanges/12')).toBe('/(modals)/group-exchange-detail?id=12');
  });

  // A coordinator who is not in the exchange would be refused on the member page.
  it.each(['/broker/group-exchanges/12', '/broker/exchanges/12'])('treats %s as a staff page, like the rest of the broker panel', (link) => {
    expect(push(link)).toBe('/notifications');
    expect(staffWebUrl(link, 'hour-timebank')).toBe(`https://app.project-nexus.net/hour-timebank${link}`);
  });
});
