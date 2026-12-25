// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import i18next from 'i18next';

import enGroups from '@/locales/en/groups.json';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ router: { push: (...args: unknown[]) => mockPush(...args) } }));

const mockI18n = i18next.createInstance();
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, opts?: Record<string, unknown>) => mockI18n.t(key, opts), i18n: { language: 'en' } }),
}));
jest.mock('@/lib/hooks/useTenant', () => ({
  usePrimaryColor: () => '#6366f1', useTenant: () => ({ tenant: { id: 2, slug: 'hour-timebank' } }),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'View' }));

import type { Group } from '@/lib/api/groups';
import GroupCard from './GroupCard';

const group = (extra: Partial<Group> = {}): Group => ({
  id: 9, name: 'Garden Club', description: 'We love gardening.', visibility: 'public', is_featured: false,
  member_count: 12, is_member: false, created_at: '2026-01-01T00:00:00Z', ...extra,
});
const label = (extra: Partial<Group> = {}) => {
  const screen = render(<GroupCard group={group(extra)} />);
  const spoken = screen.getByLabelText(/^Garden Club/).props.accessibilityLabel as string;
  screen.unmount();
  return spoken;
};

beforeAll(() => mockI18n.init({
  lng: 'en', defaultNS: 'groups', resources: { en: { groups: enGroups } }, interpolation: { escapeValue: false },
}));

it('opens the group when any part of the card is pressed', () => {
  fireEvent.press(render(<GroupCard group={group()} />).getByText('We love gardening.'));
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/(modals)/group-detail', params: { id: '9' } });
});

it('says everything the card shows in one label that starts with the name', () => {
  expect(label()).toBe('Garden Club. Public. 12 members. We love gardening.');
  expect(label({
    image_url: '/uploads/garden.jpg', image_alt: 'Volunteers planting seedlings', is_featured: true, visibility: 'private',
    member_count: 1, type: { id: 3, name: 'Local hubs', color: '#22c55e' }, viewer_membership: { status: 'active' },
  })).toBe('Garden Club. Volunteers planting seedlings. Featured. Joined. Private. 1 member. Local hubs. We love gardening.');
});

it('never calls a secret group public', () => {
  const screen = render(<GroupCard group={group({ visibility: 'secret' })} />);
  expect(screen.getByText('Secret · 12 members')).toBeTruthy();
  expect(screen.queryByText(/Public/)).toBeNull();
});

it('marks a request that is waiting for an answer', () => {
  const screen = render(<GroupCard group={group({ viewer_membership: { status: 'pending' } })} />);
  expect(screen.getByText('Requested')).toBeTruthy();
  expect(screen.queryByText('Joined')).toBeNull();
});

it('does not count posts, which the server never sends', () => {
  expect(render(<GroupCard group={group()} />).queryByText(/post/i)).toBeNull();
});

// Sentry NEXUS-MOBILE-9 (1 Nov 2026): the type arrives as an object, and drawing it crashed the page.
it('names the group type, sent as an object or as a word', () => {
  expect(render(<GroupCard group={group({ type: { id: 3, name: 'Local hubs', color: null } })} />)
    .getByText('Public · 12 members · Local hubs')).toBeTruthy();
  expect(render(<GroupCard group={group({ type: 'Interests' })} />).getByText('Public · 12 members · Interests')).toBeTruthy();
});

it('shows a description written on the website as plain text', () => {
  expect(render(<GroupCard group={group({ description: '<p>Seeds &amp; <strong>tools</strong></p><p>Weekly</p>' })} />)
    .getByText('Seeds & tools Weekly')).toBeTruthy();
});

describe('the picture', () => {
  const uri = (extra: Partial<Group>) => {
    const source = render(<GroupCard group={group(extra)} />).getByTestId('group-card-picture').props.source;
    return (Array.isArray(source) ? source[0] : source).uri as string;
  };

  it("is the group's own, or its cover when it has only that, each with its own description", () => {
    const both = { image_url: '/own.jpg', image_alt: 'A spade', cover_image_url: '/cover.jpg', cover_image_alt: 'A field' };
    expect(uri(both)).toMatch(/\/own\.jpg$/);
    expect(label(both)).toContain('A spade');
    const coverOnly = { ...both, image_url: null, image_alt: null };
    expect(uri(coverOnly)).toMatch(/\/cover\.jpg$/);
    expect(label(coverOnly)).toContain('A field');
  });

  it("is the group's own colour when there is none, and no description is spoken", () => {
    const screen = render(<GroupCard group={group({ image_alt: 'Left over' })} />);
    expect(screen.getByTestId('group-card-cover', { includeHiddenElements: true })).toBeTruthy();
    expect(label({ image_alt: 'Left over' })).not.toContain('Left over');
  });
});
