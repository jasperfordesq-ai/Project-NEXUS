// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { act, fireEvent, render } from '@testing-library/react-native';

const mockToast = jest.fn();
const mockConfirm = jest.fn();
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string, values?: Record<string, unknown>) => [key, ...Object.values(values ?? {})].join(' ') }) }));
jest.mock('@/lib/hooks/useTenant', () => ({ usePrimaryColor: () => '#006fee', useTenant: () => ({ tenant: { id: 2 } }) }));
jest.mock('@/components/ui/AppToast', () => ({ useAppToast: () => ({ show: mockToast }) }));
jest.mock('@/components/ui/useConfirm', () => ({ useConfirm: () => ({ confirm: mockConfirm, confirmDialog: null }) }));
jest.mock('@/lib/haptics', () => ({ notificationAsync: jest.fn(), impactAsync: jest.fn(), NotificationFeedbackType: {}, ImpactFeedbackStyle: {} }));
jest.mock('@/lib/api/groups', () => ({ getGroupAnalytics: jest.fn(), getGroupAnalyticsRetention: jest.fn(), getGroupAnalyticsComparative: jest.fn() }));

import { getGroupAnalytics, getGroupAnalyticsComparative, getGroupAnalyticsRetention } from '@/lib/api/groups';

import { GroupAnalyticsPanel } from './GroupAnalyticsPanel';

const figures = (members: number) => ({ data: {
  overview: { total_members: members }, member_growth: [], engagement: { summary: { active_members: 3, participation_rate: 50, avg_posts_per_day: 1 }, timeline: [] },
  top_contributors: [], content_performance: [], activity_breakdown: {},
} }) as never;

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getGroupAnalyticsRetention).mockResolvedValue({ data: [] } as never);
  jest.mocked(getGroupAnalyticsComparative).mockResolvedValue({ data: { rank: 1, total_groups: 4, group_members: 12, avg_members: 8, percentile: 90 } } as never);
});

it('still shows the main figures when the comparison cannot be read', async () => {
  jest.mocked(getGroupAnalytics).mockResolvedValue(figures(12));
  jest.mocked(getGroupAnalyticsComparative).mockRejectedValue(new Error('Down'));
  const screen = render(<GroupAnalyticsPanel groupId={7} canView />);
  expect(await screen.findByText('12')).toBeTruthy();
  expect(screen.queryByText('detail.analytics.comparative')).toBeNull();
});

it('says the figures could not be loaded, and tries again', async () => {
  jest.mocked(getGroupAnalytics).mockRejectedValueOnce(new Error('Down')).mockResolvedValue(figures(12));
  const screen = render(<GroupAnalyticsPanel groupId={7} canView />);
  expect(await screen.findByTestId('group-analytics-load-error')).toBeTruthy();
  expect(screen.queryByText('detail.analytics.empty')).toBeNull();
  await act(async () => { fireEvent.press(screen.getByText('common:buttons.retry')); });
  expect(screen.getByText('12')).toBeTruthy();
});

it('shows the period last chosen, even when an earlier answer arrives after it', async () => {
  let finishFirst!: (value: never) => void;
  jest.mocked(getGroupAnalytics).mockReturnValueOnce(new Promise((resolve) => { finishFirst = resolve; })).mockResolvedValueOnce(figures(90));
  const screen = render(<GroupAnalyticsPanel groupId={7} canView />);
  await act(async () => { fireEvent.press(screen.getByText('detail.analytics.days.90')); });
  await act(async () => { finishFirst(figures(30)); });
  expect(screen.getByText('90')).toBeTruthy();
  expect(screen.queryByText('30')).toBeNull();
});
