// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { fireEvent, render } from '@testing-library/react-native';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ router: { push: (...args: unknown[]) => mockPush(...args) } }));
jest.mock('@/lib/theme/useItemColours', () => ({
  useCategoryListColours: () => () => undefined,
  useColourScheme: () => 'light',
  useItemPalette: () => jest.requireActual('@/lib/theme/itemColours').paletteFor(null),
}));

import EventCard from './EventCard';
import type { CanonicalEvent } from '@/lib/api/events';

const shared = require('../../../contracts/events/v2/event-list-response.json').data[0] as CanonicalEvent;
const base = {
  ...shared,
  id: 10,
  title: 'Community Bake Sale',
  description: '<p>Trays of scones &amp; jam.</p><p>All welcome.</p>',
  category: { id: 4, name: 'Social', slug: 'social', colour: 'blue' },
  primary_image: null,
  schedule: { ...shared.schedule, publication_state: 'published', operational_state: 'scheduled', state: 'upcoming', start_at: '2099-06-15T14:00:00Z', end_at: '2099-06-15T17:00:00Z', timezone: 'UTC', all_day: false },
  location: { ...shared.location, label: 'Town Hall' },
  online_access: { ...shared.online_access, mode: 'in_person' },
  metrics: { confirmed_count: 8, interested_count: 0, waitlist_count: 0 },
  series: { ...shared.series, named: null, recurrence: null },
  relationship: {
    ...shared.relationship,
    registration: { ...shared.relationship.registration, state: null },
    engagement: { ...shared.relationship.engagement, state: null },
    capacity: { ...shared.relationship.capacity, limit: 10, remaining: 2, is_full: false },
  },
} as unknown as CanonicalEvent;
const card = (over: object = {}) => render(<EventCard event={{ ...base, ...over } as CanonicalEvent} />);

beforeEach(() => mockPush.mockReset());

describe('EventCard', () => {
  it('shows when, where, what it is about and whether there is room, and opens the event', () => {
    const screen = card();
    expect(screen.getByText('Town Hall')).toBeTruthy();
    expect(screen.getByText('8 going · 2 places left')).toBeTruthy();
    expect(screen.getByText('Trays of scones & jam. All welcome.')).toBeTruthy();
    fireEvent.press(screen.getByTestId('event-card-10'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/(modals)/event-detail', params: { id: '10' } });
  });

  it('reads the whole card in one go, with the photo described and the title said once', () => {
    const plain = card({ primary_image: { url: '/uploads/a.jpg', alt_text: 'Community Bake Sale', description: null } });
    const label = plain.getByTestId('event-card-10').props.accessibilityLabel as string;
    expect(label.match(/Community Bake Sale/g)).toHaveLength(1);
    expect(label).toContain('Town Hall');
    expect(label).toContain('8 going · 2 places left');
    const described = card({ primary_image: { url: '/uploads/a.jpg', alt_text: 'x', description: 'Trays of fresh scones' } });
    expect(described.getByTestId('event-card-10').props.accessibilityLabel).toContain('Community Bake Sale. Trays of fresh scones');
  });

  it('says Full to somebody with no place, and not to somebody who has one', () => {
    const relationship = { ...base.relationship, capacity: { ...base.relationship.capacity, remaining: 0, is_full: true } };
    expect(card({ relationship }).getByText('Full')).toBeTruthy();
    const going = card({ relationship: { ...relationship, registration: { ...relationship.registration, state: 'confirmed' } } });
    expect(going.getByText('Going')).toBeTruthy();
    expect(going.queryByText('Full')).toBeNull();
  });

  it('does not count places on an event that is off', () => {
    const screen = card({ schedule: { ...base.schedule, operational_state: 'cancelled', state: 'cancelled' } });
    expect(screen.getByText('Cancelled')).toBeTruthy();
    expect(screen.queryByText(/places left/)).toBeNull();
  });

  it('says that an event can also be joined online, how often it repeats and how far it is', () => {
    const screen = card({
      online_access: { ...base.online_access, mode: 'hybrid' },
      distance_km: 0.4,
      series: { ...base.series, recurrence: { frequency: 'weekly', occurrence_count: 6 } },
    });
    expect(screen.getByText(/Town Hall · .*online.* · /i)).toBeTruthy();
    expect(screen.getByText(/· 6 /)).toBeTruthy();
  });
});
