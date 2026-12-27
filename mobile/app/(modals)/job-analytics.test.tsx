// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import i18n from 'i18next';
import { fireEvent, render } from '@testing-library/react-native';

import enJobs from '@/locales/en/jobs.json';
import type { JobAnalyticsData, JobPredictionsData } from '@/lib/api/jobs';

jest.mock('@/lib/observability/report', () => ({ reportException: jest.fn() }));
let mockId = '1';
jest.mock('expo-router', () => ({
  useFocusEffect: jest.fn(),
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => false) },
  useLocalSearchParams: () => ({ id: mockId }),
  useNavigation: () => ({ setOptions: jest.fn() }),
}));
jest.mock('@/lib/hooks/useTenant', () => ({
  useTenant: () => ({ tenant: { id: 2, slug: 'hour-timebank', currency: 'GBP' }, hasFeature: () => true, hasModule: () => true }),
  usePrimaryColor: () => '#6366f1',
}));
jest.mock('@/lib/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 7 } }) }));
jest.mock('@/lib/haptics', () => ({
  impactAsync: jest.fn().mockResolvedValue(undefined),
  ImpactFeedbackStyle: { Light: 'light' },
}));

type Call = { data: unknown; isLoading: boolean; error: string | null; errorStatus: number | null; refresh: jest.Mock };
const mockCalls: { figures: Call; similar: Call; job: Call } = {} as never;
jest.mock('@/lib/hooks/useApi', () => ({
  useApi: (load: () => unknown) => (String(load).includes('getJobAnalytics') ? mockCalls.figures
    : String(load).includes('getJobPredictions') ? mockCalls.similar : mockCalls.job),
}));
jest.mock('@/lib/api/jobs', () => ({ getJobAnalytics: jest.fn(), getJobPredictions: jest.fn(), getJobDetail: jest.fn() }));

import JobAnalyticsScreen from './job-analytics';
import { router } from 'expo-router';

/** Copied from the server's answers (JobVacancyService::getAnalytics, JobVacanciesController::predictions). */
const figures: JobAnalyticsData = {
  job_id: 1, total_views: 1240, unique_viewers: 120, total_applications: 12, conversion_rate: 10, avg_time_to_apply_hours: 8.4, time_to_fill_days: null,
  // 21 December 2026 is a Monday.
  views_by_day: [{ date: '2026-12-20', count: 4 }, { date: '2026-12-21', count: 5 }, { date: '2026-12-27', count: 10 }],
  applications_by_stage: [{ stage: 'shortlisted', count: 7 }, { stage: 'interview', count: 5 }],
  weekly_trend: [{ week: 202652, count: 9 }, { week: 202653, count: 3 }],
  referral_stats: { total_shares: 0, referral_applications: 0, referral_conversion_pct: 0 },
  scorecard_avg: null, created_at: '2026-12-01T00:00:00.000000Z', status: 'open',
};
const similar: JobPredictionsData = {
  expected_applications: { value: 20, current: 12, label: 'Below average' },
  estimated_time_to_fill: { value: 18, days_posted: 1, label: '18 days based on 42 similar jobs' },
  conversion_rate: { yours: 10, average: 8, label: 'Above average' },
  salary_comparison: { your_salary: 30000, market_avg: 34000, diff_percent: -12, currency: 'USD', salary_type: 'annual', label: 'below average' },
  similar_jobs_analyzed: 42,
};

const call = (data: unknown): Call => ({ data, isLoading: false, error: null, errorStatus: null, refresh: jest.fn() });
const show = (over: Partial<JobAnalyticsData> = {}, comparison: JobPredictionsData = similar) => {
  mockCalls.figures = call({ data: { ...figures, ...over } });
  mockCalls.similar = call({ data: comparison });
  mockCalls.job = call({ data: { id: 1, title: 'Garden helper' } });
  return render(<JobAnalyticsScreen />);
};

/** Everything on the page: its words and its classes. */
function onPage(ui: ReturnType<typeof render>): string {
  type Node = { props: Record<string, unknown>; children: Node[] | null } | string | null;
  const read = (node: Node): string => (node === null || typeof node === 'string' ? node ?? ''
    : [node.props.className, node.props.accessibilityLabel, ...(node.children ?? []).map(read)].join(' '));
  return ([ui.toJSON()].flat() as Node[]).map(read).join(' ');
}

beforeAll(() => { i18n.addResourceBundle('en', 'jobs', enJobs, true, true); });
beforeEach(() => { jest.clearAllMocks(); mockId = '1'; });

describe('the figures of a job', () => {
  it('names the job and shows its views, viewers and applications', () => {
    const ui = show();
    expect(ui.getByText('Garden helper')).toBeTruthy();
    expect(ui.getByLabelText('Views: 1,240')).toBeTruthy();
    expect(ui.getByLabelText('People who looked: 120')).toBeTruthy();
    expect(ui.getByLabelText('Applications: 12')).toBeTruthy();
  });

  it('leaves out rates, shares and scores nobody can use', () => {
    const page = onPage(show());
    expect(page).toContain('Views');
    expect(page).not.toMatch(/conversion|referral|scorecard|signals|: 0\b/i);
  });

  it('says how long it took once the job is filled', () => {
    expect(show().queryByText('Time until it was filled')).toBeNull();
    expect(show({ time_to_fill_days: 1 }).getByLabelText('Time until it was filled: 1 day')).toBeTruthy();
  });

  it('counts by week, and names a week by its first day', () => {
    const ui = show();
    expect(ui.getByLabelText('Week of 14 Dec 2026: 4')).toBeTruthy();
    expect(ui.getByLabelText('Week of 21 Dec 2026: 15')).toBeTruthy();
    expect(ui.getByLabelText('Week of 21 Dec 2026: 9')).toBeTruthy();
    // Week 53 of 2026 starts on 28 December.
    expect(ui.getByLabelText('Week of 28 Dec 2026: 3')).toBeTruthy();
    expect(ui.queryByText(/2026(52|53)/)).toBeNull();
  });

  it.each([[202601, '29 Dec 2025'], ['202501', '30 Dec 2024'], [202710, '8 Mar 2027']])('reads week %s as the one from %s', (week, day) => {
    expect(show({ weekly_trend: [{ week, count: 2 }] }).getByLabelText(`Week of ${day}: 2`)).toBeTruthy();
  });

  it('calls each stage by its name, shortlisted too', () => {
    const ui = show();
    expect(ui.getByLabelText('Shortlisted: 7')).toBeTruthy();
    expect(ui.getByLabelText('Interview: 5')).toBeTruthy();
  });

  it('shows no empty blocks for a new job', () => {
    const ui = show(
      { total_views: 0, unique_viewers: 0, total_applications: 0, views_by_day: [], applications_by_stage: [], weekly_trend: [] },
      { ...similar, expected_applications: { value: 1, current: 0, label: '' }, estimated_time_to_fill: { value: null, days_posted: 0, label: '' }, salary_comparison: null, similar_jobs_analyzed: 0 },
    );
    expect(ui.getByLabelText('Views: 0')).toBeTruthy();
    for (const title of ['Views in the last 30 days', 'Applications in the last 8 weeks', 'Where the applications stand', 'Similar jobs that were filled', 'Pay, compared with other jobs here']) {
      expect(ui.queryByText(title)).toBeNull();
    }
  });

  it('writes nothing in letters too small to read', () => {
    expect(onPage(show())).not.toMatch(/text-\[\d+px\]/);
  });
});

describe('compared with other jobs', () => {
  it('says what similar jobs that were filled had', () => {
    const ui = show();
    expect(ui.getByText('Similar jobs that were filled')).toBeTruthy();
    expect(ui.getByLabelText('Applications each, on average: 20')).toBeTruthy();
    expect(ui.getByLabelText('Time until filled, on average: 18 days')).toBeTruthy();
  });

  it.each([
    [-12, '12% below average'],
    [8, '8% above average'],
    [0, 'About average'],
  ])('puts a difference in pay of %s into words', (diff_percent, words) => {
    const ui = show({}, { ...similar, salary_comparison: { ...similar.salary_comparison!, diff_percent } });
    expect(ui.getByText(words)).toBeTruthy();
  });

  it('writes the pay as money, by the period it is paid for', () => {
    expect(show().getByText('This job: US$30,000 a year. Average: US$34,000 a year.')).toBeTruthy();
  });

  it('shows the suggestions of a community that uses AI', () => {
    const ui = show({}, { ...similar, ai_insights: ['Say what the garden looks like.'] });
    expect(ui.getByText('Suggestions written by AI')).toBeTruthy();
    expect(ui.getByText('Say what the garden looks like.')).toBeTruthy();
  });

  it('offers to try again when only the comparison failed', () => {
    show();
    mockCalls.similar = { ...call(null), error: 'Server error', errorStatus: 500 };
    const ui = render(<JobAnalyticsScreen />);
    expect(ui.getByLabelText('Views: 1,240')).toBeTruthy();
    fireEvent.press(ui.getByText('Retry'));
    expect(mockCalls.similar.refresh).toHaveBeenCalled();
  });
});

describe('loading, refreshing and refusals', () => {
  it('keeps the figures while they are loaded again, and when that fails', () => {
    show();
    mockCalls.figures = { ...mockCalls.figures, isLoading: true };
    expect(render(<JobAnalyticsScreen />).getByLabelText('Views: 1,240')).toBeTruthy();
    mockCalls.figures = { ...mockCalls.figures, isLoading: false, error: 'Server error', errorStatus: 500 };
    const ui = render(<JobAnalyticsScreen />);
    expect(ui.getByLabelText('Views: 1,240')).toBeTruthy();
    expect(ui.getByTestId('refresh-failed-notice')).toBeTruthy();
  });

  it('claims nothing while the first answer is awaited', () => {
    show();
    mockCalls.figures = { ...call(null), isLoading: true };
    const ui = render(<JobAnalyticsScreen />);
    // The outline itself is left out of every test (jest-setup.ts).
    expect(ui.queryByTestId('job-analytics-error')).toBeNull();
    expect(ui.queryByTestId('job-analytics-refused')).toBeNull();
    expect(ui.queryByLabelText(/Views/)).toBeNull();
  });

  it('offers to try again when nothing loaded', () => {
    show();
    mockCalls.figures = { ...call(null), error: 'Server error', errorStatus: 500 };
    const ui = render(<JobAnalyticsScreen />);
    fireEvent.press(ui.getByText('Retry'));
    expect(mockCalls.figures.refresh).toHaveBeenCalled();
  });

  it.each([[403], [404]])('offers no retry for an answer of %s', (errorStatus) => {
    show();
    mockCalls.figures = { ...call(null), error: 'Refused', errorStatus };
    const ui = render(<JobAnalyticsScreen />);
    expect(ui.getByTestId('job-analytics-refused')).toBeTruthy();
    expect(ui.queryByText('Retry')).toBeNull();
    fireEvent.press(ui.getByText(enJobs.detail.browseJobs));
    expect(router.replace).toHaveBeenCalledWith('/(modals)/jobs');
  });

  it('knows an address without a job', () => {
    mockId = 'nonsense';
    expect(show().getByTestId('job-analytics-refused')).toBeTruthy();
  });
});
