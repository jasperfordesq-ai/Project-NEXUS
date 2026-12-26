// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { act, render, waitFor } from '@testing-library/react-native';

let mockFocus: (() => void) | undefined;
jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  useFocusEffect: (effect: () => void) => { mockFocus = effect; require('react').useEffect(effect, [effect]); },
}));
jest.mock('@/lib/hooks/useTenant', () => ({ usePrimaryColor: () => '#006FEE', useTenant: () => ({ tenant: { id: 2 } }) }));
jest.mock('@/lib/api/events', () => ({ getEventAttendees: jest.fn() }));

import EventPeople from './EventPeople';
import { getEventAttendees } from '@/lib/api/events';

const person = (id: number, name: string) => ({ member: { id, display_name: name, avatar_url: null } });

it('asks again on coming back, so somebody just blocked is gone (F-750)', async () => {
  const load = getEventAttendees as jest.Mock;
  load.mockResolvedValueOnce({ data: [person(10, 'Ann'), person(11, 'Bo')] }).mockResolvedValueOnce({ data: [person(10, 'Ann')] });
  const view = render(<EventPeople eventId={7} goingCount={2} waitlistCount={0} refreshSignal={0} />);
  expect(await view.findByTestId('event-person-11')).toBeTruthy();
  expect(load).toHaveBeenCalledTimes(1);

  // Awaited, so the reload is on screen before the first look: a look that fails prints the whole
  // element, which takes longer than `waitFor` allows.
  await act(async () => { mockFocus?.(); });

  await waitFor(() => expect(view.queryByTestId('event-person-11')).toBeNull());
  expect(view.getByTestId('event-person-10')).toBeTruthy();
});
