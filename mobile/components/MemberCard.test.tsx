// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { render } from '@testing-library/react-native';
import i18next from 'i18next';

import deMembers from '@/locales/de/members.json';
import enMembers from '@/locales/en/members.json';
import type { Member } from '@/lib/api/members';

let mockLanguage = 'en';

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'View' }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      mockI18n().t(key, { lng: mockLanguage, ns: 'members', ...opts }),
  }),
}));
jest.mock('@/lib/utils/dateLocale', () => ({ dateLocale: () => mockLanguage }));
jest.mock('@/lib/hooks/useTenant', () => ({ usePrimaryColor: () => '#006FEE' }));
jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({ text: '#111827', textSecondary: '#4b5563', textMuted: '#6b7280', borderSubtle: '#e5e7eb', warning: '#f59e0b' }),
}));
jest.mock('@/components/ui/Avatar', () => () => null);
jest.mock('@/components/verification/VerificationBadgeRow', () => () => null);

import MemberCard from './MemberCard';

const i18n = i18next.createInstance();
function mockI18n() {
  return i18n;
}

const member = {
  id: 7, name: 'Arthur', tagline: null, location: null, latitude: null, longitude: null,
  created_at: '2026-01-01T00:00:00Z', rating: null, total_hours_given: 14, total_hours_received: 16.5,
} as Member;

describe('MemberCard hours', () => {
  beforeAll(() => i18n.init({
    lng: 'en',
    resources: { en: { members: enMembers }, de: { members: deMembers } },
    interpolation: { escapeValue: false },
  }));
  beforeEach(() => { mockLanguage = 'en'; });

  it('shows half hours', () => {
    const { getByText } = render(<MemberCard member={{ ...member, total_hours_given: 17.5, total_hours_received: 2 }} />);
    expect(getByText('17.5 given')).toBeTruthy();
    expect(getByText('19.5 total')).toBeTruthy();
  });

  it('writes whole hours without a fraction', () => {
    const { getByText } = render(<MemberCard member={member} />);
    expect(getByText('14 given')).toBeTruthy();
    expect(getByText('30.5 total')).toBeTruthy();
  });

  it("uses the member's own decimal mark", () => {
    mockLanguage = 'de';
    const { getByText } = render(<MemberCard member={{ ...member, total_hours_given: 17.5 }} />);
    expect(getByText('17,5 gegeben')).toBeTruthy();
  });
});
