// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import i18n from 'i18next';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { RefreshControl } from 'react-native';

import enJobs from '@/locales/en/jobs.json';

/* The real hooks, API functions and wording. Only the network and the sheet's native frame are stand-ins. */

const mockPush = jest.fn();
let mockParams: Record<string, string> = {};
const mockFocus = new Set<() => void>();
jest.mock('expo-router', () => {
  const { useEffect } = require('react');
  return {
    router: { push: (...args: unknown[]) => mockPush(...args), canGoBack: () => true, back: jest.fn(), replace: jest.fn() },
    useLocalSearchParams: () => mockParams,
    useFocusEffect: (cb: () => void) => {
      useEffect(() => { cb(); mockFocus.add(cb); return () => { mockFocus.delete(cb); }; }, [cb]);
    },
  };
});
let mockTenant: Record<string, unknown> = {};
let mockUser = { id: 7 };
jest.mock('@/lib/hooks/useTenant', () => ({
  useTenant: () => ({ tenant: mockTenant, hasFeature: () => true, hasModule: () => true }),
  usePrimaryColor: () => '#006FEE',
}));
jest.mock('@/lib/hooks/useAuth', () => ({ useAuth: () => ({ user: mockUser }) }));
const mockToast = jest.fn();
jest.mock('@/components/ui/AppToast', () => ({ useAppToast: () => ({ show: mockToast }) }));
const mockOpenUrl = jest.fn();
jest.mock('@/components/ui/useOpenExternalUrl', () => ({ useOpenExternalUrl: () => mockOpenUrl }));
const mockDownload = jest.fn();
jest.mock('@/lib/volunteering/authenticatedFileDownload', () => ({ downloadAuthenticatedFile: (...args: unknown[]) => mockDownload(...args) }));
jest.mock('@/components/ui/BottomSheet', () => {
  const { View } = require('react-native');
  return ({ children, visible, footer, testID }: { children: React.ReactNode; visible: boolean; footer: React.ReactNode; testID?: string }) => (
    visible ? <View testID={testID}>{children}{footer}</View> : null
  );
});
jest.mock('@/components/ui/ConfirmDialog', () => {
  const { Pressable, Text } = require('react-native');
  return ({ visible, message, confirmLabel, confirmTestID, onConfirm }: Record<string, never>) => (visible ? (
    <><Text>{message}</Text><Pressable testID={confirmTestID} onPress={onConfirm}><Text>{confirmLabel}</Text></Pressable></>
  ) : null);
});
const mockApi = { get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn() };
jest.mock('@/lib/api/client', () => {
  class ApiResponseError extends Error {
    status: number;
    constructor(status: number, message: string) { super(message); this.status = status; }
  }
  return {
    ApiResponseError,
    api: {
      get: (...args: unknown[]) => mockApi.get(...args), post: (...args: unknown[]) => mockApi.post(...args),
      put: (...args: unknown[]) => mockApi.put(...args), delete: (...args: unknown[]) => mockApi.delete(...args),
    },
  };
});

import { ApiResponseError } from '@/lib/api/client';
import JobsRoute from './jobs';

const NOW = new Date('2027-07-01T09:00:00Z');
const lost = () => new ApiResponseError(0, 'No connection.');
const refused = (message: string) => new ApiResponseError(422, message);

const job = (id: number, extra = {}) => ({
  id, user_id: 9, title: `Job ${id}`, description: 'Help', type: 'paid', commitment: 'flexible', location: 'Mill Lane', is_remote: false,
  category: null, skills_required: null, skills: [], hours_per_week: null, time_credits: null,
  salary_min: 12.5, salary_max: 15, salary_type: 'hourly', salary_currency: 'GBP', salary_negotiable: false,
  deadline: '2027-08-01T21:59:59.000000Z', status: 'open', moderation_status: null, views_count: 1, applications_count: 0,
  is_featured: false, created_at: '2027-06-01T09:00:00.000000Z', creator: { id: 9, name: 'Petra', avatar_url: null }, organization: null,
  is_saved: false, has_applied: false, application_status: null, ...extra,
});
const page = (ids: number[], meta = {}) => ({ data: ids.map((id) => job(id)), meta: { per_page: 20, has_more: false, total: ids.length, ...meta } });

// Copied from the server's answer (JobVacancyService::getMyApplications).
const interview = (extra = {}) => ({
  id: 107, application_id: 259, scheduled_at: '2027-07-15T08:00:00.000000Z', interview_type: 'video', status: 'proposed',
  duration_mins: 30, location_notes: 'Join at https://meet.example.org/abc', ...extra,
});
const offer = (extra = {}) => ({
  id: 99, application_id: 259, salary_offered: 14.5, salary_currency: 'GBP', salary_type: 'hourly', start_date: '2027-09-01',
  message: 'We would love to have you.', status: 'pending', expires_at: '2027-07-20T12:00:00.000000Z', responded_at: null, ...extra,
});
const application = (extra = {}, vacancy = {}) => ({
  id: 259, vacancy_id: 383, user_id: 7, message: 'I like gardens.', status: 'pending', stage: 'pending', cv_filename: null, cv_size: null,
  has_cv: false, created_at: '2027-06-10T09:00:00.000000Z', updated_at: '2027-06-10T09:00:00.000000Z',
  vacancy: {
    id: 383, title: 'Garden helper', type: 'paid', commitment: 'flexible', status: 'open', location: 'Mill Lane', is_remote: false,
    deadline: '2027-08-01T21:59:59.000000Z', salary_min: 12.5, salary_max: 15, salary_type: 'hourly', salary_currency: 'GBP',
    salary_negotiable: true, time_credits: null, creator: { id: 9, name: 'Petra' }, organization: null, ...vacancy,
  },
  interview: null, offer: null, ...extra,
});
const alert = (extra = {}) => ({
  id: 5, user_id: 7, tenant_id: 2, keywords: 'gardening', categories: null, type: 'paid', commitment: null, location: 'Mill Lane',
  is_remote_only: false, is_active: true, last_notified_at: null, created_at: '2027-06-01T09:00:00.000000Z', ...extra,
});

/** What the server has now, by address. A test changes it as somebody else would. */
let server: Record<string, unknown>;
const asked = (end: string) => mockApi.get.mock.calls.filter(([url]) => String(url).endsWith(end));
type Ui = ReturnType<typeof render>;
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const open = async (view?: string) => {
  mockParams = view ? { view } : {};
  const ui = render(<JobsRoute />);
  await settle();
  return ui;
};
const press = async (ui: Ui, id: string) => { await act(async () => { fireEvent.press(ui.getByTestId(id)); }); await settle(); };
const wait = async (ms: number) => { await act(async () => { jest.advanceTimersByTime(ms); }); await settle(); };
const comeBack = async () => { await act(async () => { mockFocus.forEach((cb) => cb()); }); await settle(); };
const isChosen = (ui: Ui, id: string) => ui.getByTestId(id).props.accessibilityState.selected;
const reach = async (ui: Ui, list: string) => { await act(async () => { ui.getByTestId(list).props.onEndReached(); }); await settle(); };
const applied = async (...items: ReturnType<typeof application>[]) => {
  server['/my-applications'] = { data: { items, cursor: null, has_more: false } };
  return open('my-applications');
};

beforeAll(() => { i18n.addResourceBundle('en', 'jobs', enJobs, true, true); });
beforeEach(() => {
  jest.useFakeTimers({ now: NOW });
  jest.clearAllMocks();
  mockFocus.clear();
  mockTenant = { id: 2, slug: 'hour-timebank', currency: 'GBP' };
  mockUser = { id: 7 };
  server = {
    '/jobs': page([1, 2]),
    '/my-applications': { data: { items: [application()], cursor: null, has_more: false } },
    '/my-postings': page([3]),
    '/saved': page([4]),
    '/alerts': { data: [alert()] },
  };
  mockApi.get.mockImplementation(async (url: string, query: Record<string, string>) => {
    const end = Object.keys(server).filter((key) => url.endsWith(key)).sort((a, b) => b.length - a.length)[0];
    const answer = end ? server[end] : undefined;
    const value = typeof answer === 'function' ? answer(query) : answer;
    if (value === undefined) throw new ApiResponseError(404, `No answer for ${url}`);
    if (value instanceof Error) throw value;
    return value;
  });
  for (const method of ['post', 'put', 'delete'] as const) mockApi[method].mockResolvedValue({ data: { message: 'ok' } });
});
afterEach(() => { jest.useRealTimers(); });

describe('the tabs', () => {
  it.each([
    [undefined, 'browse', 'job-card-1'], ['alerts', 'alerts', 'job-alert-5'], ['job-alerts', 'alerts', 'job-alert-5'],
    ['my-applications', 'myApplications', 'application-259'], ['my-postings', 'myPostings', 'job-card-3'],
    ['saved', 'saved', 'job-card-4'], ['nonsense', 'browse', 'job-card-1'],
  ])('a link with view=%s opens %s', async (view, tab, row) => {
    const ui = await open(view);
    expect(isChosen(ui, `jobs-tab-${tab}`)).toBe(true);
    expect(ui.getByTestId(row)).toBeTruthy();
  });

  it('leaves out what the community switched off, also from a link', async () => {
    mockTenant = { ...mockTenant, job_config: { 'jobs.tab_saved': false, 'jobs.tab_my_postings': false, 'jobs.page_alerts': false } };
    const ui = await open('alerts');
    expect(isChosen(ui, 'jobs-tab-browse')).toBe(true);
    expect(ui.getByTestId('jobs-tab-myApplications')).toBeTruthy();
    for (const tab of ['saved', 'myPostings', 'alerts']) expect(ui.queryByTestId(`jobs-tab-${tab}`)).toBeNull();
    expect(asked('/alerts')).toHaveLength(0);
  });

  it('keeps the search and the rows of a tab the member leaves and comes back to', async () => {
    const ui = await open();
    fireEvent.changeText(ui.getByTestId('jobs-search'), 'garden');
    await wait(500);
    await press(ui, 'jobs-tab-alerts');
    expect(ui.queryByTestId('job-card-1')).toBeNull();
    await act(async () => { fireEvent.press(ui.getByTestId('jobs-tab-browse')); });
    expect(ui.getByTestId('job-card-1')).toBeTruthy();
    expect(ui.getByTestId('jobs-search').props.value).toBe('garden');
    await settle();
  });

  it('opens the form for a new job from the top bar', async () => {
    const ui = await open();
    fireEvent.press(ui.getByLabelText('Create job'));
    expect(mockPush).toHaveBeenCalledWith('/(modals)/new-job');
  });
});

describe('browse', () => {
  it('shows how many there are, and opens a job', async () => {
    const ui = await open();
    expect(ui.getByText('2 jobs')).toBeTruthy();
    fireEvent.press(ui.getByTestId('job-card-1'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/(modals)/job-detail', params: { id: '1' } });
  });

  it('asks for words and choices together, and says how many choices are on', async () => {
    const ui = await open();
    fireEvent.changeText(ui.getByTestId('jobs-search'), 'garden');
    await wait(500);
    await press(ui, 'jobs-filters');
    await press(ui, 'job-type-volunteer');
    await press(ui, 'job-place-remote');
    expect(asked('/jobs').at(-1)?.[1]).toEqual({ search: 'garden', type: 'volunteer', is_remote: '1' });
    expect(ui.getByText('Filters (2)')).toBeTruthy();
  });

  it('tells a search without a match from a community without jobs', async () => {
    server['/jobs'] = page([]);
    const ui = await open();
    expect(ui.getByText('No jobs yet')).toBeTruthy();
    await press(ui, 'jobs-create-first');
    expect(mockPush).toHaveBeenCalledWith('/(modals)/new-job');

    fireEvent.changeText(ui.getByTestId('jobs-search'), 'zebra');
    await wait(500);
    expect(ui.getByText('No jobs match')).toBeTruthy();
    // The keyboard is still up: the first touch has to reach the button.
    expect(ui.getByTestId('jobs-browse').props.keyboardShouldPersistTaps).toBe('handled');
    await press(ui, 'jobs-clear');
    await wait(500);
    expect(asked('/jobs').at(-1)?.[1]).toEqual({});
  });

  it('is up to date again when the member comes back, without going blank', async () => {
    const ui = await open();
    let answer: (value: unknown) => void = () => undefined;
    server['/jobs'] = () => new Promise((resolve) => { answer = resolve; });
    await comeBack();
    expect(ui.getByTestId('job-card-1')).toBeTruthy();
    expect(ui.UNSAFE_getByType(RefreshControl).props.refreshing).toBe(false);
    await act(async () => { answer(page([2, 8])); });
    await settle();
    expect(ui.queryByTestId('job-card-1')).toBeNull();
    expect(ui.getByTestId('job-card-8')).toBeTruthy();
  });

  it('keeps the pages the member had loaded when they come back', async () => {
    server['/jobs'] = ({ cursor }: { cursor?: string }) => (cursor ? page([3, 4], { total: 4 }) : page([1, 2], { total: 4, has_more: true, cursor: 'c2' }));
    const ui = await open();
    await reach(ui, 'jobs-browse');
    expect(ui.getByTestId('job-card-4')).toBeTruthy();
    await comeBack();
    expect(ui.getByTestId('job-card-1')).toBeTruthy();
    expect(ui.getByTestId('job-card-4')).toBeTruthy();
  });

  it('asks for a page that failed only when the member says so', async () => {
    let next: unknown = refused('The next page failed.');
    server['/jobs'] = ({ cursor }: { cursor?: string }) => (cursor ? next : page([1, 2], { total: 3, has_more: true, cursor: 'c2' }));
    const ui = await open();
    await reach(ui, 'jobs-browse');
    expect(ui.getByText('The next page failed.')).toBeTruthy();
    const before = asked('/jobs').length;
    await reach(ui, 'jobs-browse');
    expect(asked('/jobs')).toHaveLength(before);
    next = page([3], { total: 3 });
    await act(async () => { fireEvent.press(ui.getByText('Retry')); });
    await settle();
    expect(ui.getByTestId('job-card-3')).toBeTruthy();
  });

  it('says when a refresh failed, above the older rows, and offers Retry with nothing to show', async () => {
    server['/jobs'] = refused('Jobs are not available.');
    const ui = await open();
    expect(ui.getByText('Jobs are not available.')).toBeTruthy();
    server['/jobs'] = page([1]);
    await press(ui, 'jobs-browse-retry');
    expect(ui.getByTestId('job-card-1')).toBeTruthy();
    server['/jobs'] = refused('No.');
    await comeBack();
    expect(ui.getByTestId('refresh-failed-notice')).toBeTruthy();
    expect(ui.getByTestId('job-card-1')).toBeTruthy();
  });
});

describe('my jobs and saved jobs', () => {
  it('says where each job stands and how many applied', async () => {
    server['/my-postings'] = {
      data: [job(31, { status: 'draft', moderation_status: 'pending_review' }), job(32, { status: 'filled', applications_count: 2 })],
      meta: { has_more: false },
    };
    const ui = await open('my-postings');
    expect(ui.getByText('Waiting for approval')).toBeTruthy();
    expect(ui.getByText('Filled')).toBeTruthy();
    expect(ui.getByText('2 applicants')).toBeTruthy();
  });

  it('lists saved jobs, closed ones too, and drops one that was unsaved meanwhile', async () => {
    server['/saved'] = { data: [job(4, { is_saved: true, status: 'closed' })], meta: { has_more: false } };
    const ui = await open('saved');
    expect(ui.getByText('Closed')).toBeTruthy();
    server['/saved'] = page([]);
    await comeBack();
    expect(ui.getByText('No saved jobs yet')).toBeTruthy();
    await press(ui, 'jobs-saved-browse');
    expect(isChosen(ui, 'jobs-tab-browse')).toBe(true);
  });
});

describe('my applications', () => {
  it("reads the server's answer, names the employer and opens the job", async () => {
    const ui = await applied(application({ status: 'shortlisted' }, { organization: { id: 3, name: 'Green Hands' }, status: 'closed' }));
    expect(ui.getByText('Shortlisted')).toBeTruthy();
    expect(ui.getByText('Green Hands')).toBeTruthy();
    expect(ui.getByText('Applications have closed')).toBeTruthy();
    expect(ui.getByLabelText('Garden helper. Shortlisted. Green Hands. Applied 10 Jun 2027. Applications have closed')).toBeTruthy();
    fireEvent.press(ui.getByTestId('application-open-259'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/(modals)/job-detail', params: { id: '383' } });
  });

  it('shows the cover message kept for next time, also without any application, and deletes it after asking', async () => {
    server['/saved-profile'] = { data: { profile: { cover_text: 'My usual letter.' } } };
    const ui = await applied();
    expect(within(ui.getByTestId('jobs-saved-message')).getByText('My usual letter.')).toBeTruthy();
    await act(async () => { fireEvent.press(ui.getByText('Delete my saved message')); });
    expect(ui.getByText('Applications you have already sent keep their message.')).toBeTruthy();
    expect(mockApi.put).not.toHaveBeenCalled();
    await act(async () => { fireEvent.press(ui.getByText('Delete')); });
    await settle();
    expect(mockApi.put).toHaveBeenCalledWith('/api/v2/jobs/saved-profile', { headline: '', cover_text: '' });
    expect(ui.queryByTestId('jobs-saved-message')).toBeNull();
  });

  it('with none, says so and leads to the jobs', async () => {
    const ui = await applied();
    expect(ui.queryByTestId('jobs-saved-message')).toBeNull();
    expect(ui.getByText('No applications yet')).toBeTruthy();
    await press(ui, 'jobs-applications-browse');
    expect(isChosen(ui, 'jobs-tab-browse')).toBe(true);
  });

  it.each(['applied', 'shortlisted'])('lets an %s applicant withdraw, and warns that it is final', async (status) => {
    const ui = await applied(application({ status, interview: interview({ status: 'accepted' }), offer: offer() }));
    expect(ui.getByLabelText('Withdraw: Garden helper')).toBeTruthy();
    await press(ui, 'application-withdraw-259');
    expect(mockApi.put).not.toHaveBeenCalled();
    expect(ui.getByText(/You cannot apply for this job again/)).toBeTruthy();
    await press(ui, 'application-confirm-withdraw-259');
    expect(mockApi.put).toHaveBeenCalledWith('/api/v2/jobs/applications/259', { status: 'withdrawn' });
    expect(ui.getByText('You withdrew your application')).toBeTruthy();
    expect(within(ui.getByTestId('application-interview-259')).getByText('Cancelled')).toBeTruthy();
    expect(within(ui.getByTestId('application-offer-259')).getByText('Withdrawn')).toBeTruthy();
    expect(ui.queryByTestId('application-withdraw-259')).toBeNull();
    expect(ui.queryByText(/^Applied/)).toBeNull();
  });

  it('shows when, how long and how before an interview is answered, and asks before declining', async () => {
    const ui = await applied(application({ status: 'interview', interview: interview() }));
    const part = within(ui.getByTestId('application-interview-259'));
    expect(part.getByText('Waiting for your answer')).toBeTruthy();
    expect(part.getByText(/15 Jul 2027.*30 minutes · Video call/)).toBeTruthy();
    fireEvent.press(part.getByText('https://meet.example.org/abc'));
    expect(mockOpenUrl).toHaveBeenCalledWith('https://meet.example.org/abc');

    await press(ui, 'application-interview-259-decline');
    expect(mockApi.put).not.toHaveBeenCalled();
    await press(ui, 'application-confirm-decline-interview-259');
    expect(mockApi.put).toHaveBeenCalledWith('/api/v2/jobs/interviews/107/decline');
    expect(within(ui.getByTestId('application-interview-259')).getByText('Declined')).toBeTruthy();
    expect(ui.queryByTestId('application-interview-259-accept')).toBeNull();
  });

  it('sends one answer for two quick taps, then offers the calendar', async () => {
    const ui = await applied(application({ status: 'interview', interview: interview() }));
    expect(ui.queryByTestId('application-calendar-259')).toBeNull();
    let answer: (value: unknown) => void = () => undefined;
    mockApi.put.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const accept = ui.getByTestId('application-interview-259-accept');
    await act(async () => { fireEvent.press(accept); fireEvent.press(accept); });
    expect(mockApi.put).toHaveBeenCalledTimes(1);
    await act(async () => { answer({}); });
    await settle();
    expect(within(ui.getByTestId('application-interview-259')).getByText('Accepted')).toBeTruthy();
    expect(ui.getByText(/30 minutes · Video call/)).toBeTruthy();

    server['/calendar-links'] = { data: { google: 'https://calendar.google.com/x', outlook: 'https://outlook.live.com/x', ics: '/api/v2/jobs/interviews/107/calendar' } };
    await press(ui, 'application-calendar-259');
    fireEvent.press(ui.getByText('Google Calendar'));
    await wait(300);
    expect(mockOpenUrl).toHaveBeenCalledWith('https://calendar.google.com/x');
    await press(ui, 'application-calendar-259');
    fireEvent.press(ui.getByText('Another calendar'));
    await wait(300);
    expect(mockDownload).toHaveBeenCalledWith('/api/v2/jobs/interviews/107/calendar', 'interview-107.ics');
  });

  it('shows what is offered, and asks before accepting it', async () => {
    const ui = await applied(application({ status: 'offer', offer: offer(), interview: interview({ status: 'accepted' }) }));
    const part = within(ui.getByTestId('application-offer-259'));
    for (const text of ['£14.50 an hour', /^Starts 1 Sept? 2027$/, 'Answer needed by 20 Jul 2027', 'We would love to have you.']) {
      expect(part.getByText(text)).toBeTruthy();
    }
    await press(ui, 'application-offer-259-accept');
    expect(mockApi.put).not.toHaveBeenCalled();
    await press(ui, 'application-confirm-accept-offer-259');
    expect(mockApi.put).toHaveBeenCalledWith('/api/v2/jobs/offers/99/accept');
    // The job is theirs: that its interview fell away, and that it is filled, is not news.
    expect(ui.queryByTestId('application-interview-259')).toBeNull();
    expect(ui.queryByText('This job has been filled')).toBeNull();
    expect(ui.queryByTestId('application-withdraw-259')).toBeNull();
  });

  it('names the time credits that will move, before and in the question', async () => {
    const ui = await applied(application(
      { status: 'offer', offer: offer({ salary_offered: null, salary_currency: null, salary_type: null }) },
      { type: 'timebank', time_credits: 3 },
    ));
    expect(ui.getByText('If you accept, you receive 3 time credits.')).toBeTruthy();
    await press(ui, 'application-offer-259-accept');
    expect(ui.getByText(/3 time credits move from the employer’s balance to yours/)).toBeTruthy();
  });

  it('asks before declining an offer', async () => {
    const ui = await applied(application({ status: 'offer', offer: offer() }));
    await press(ui, 'application-offer-259-decline');
    expect(mockApi.put).not.toHaveBeenCalled();
    await press(ui, 'application-confirm-decline-offer-259');
    expect(mockApi.put).toHaveBeenCalledWith('/api/v2/jobs/offers/99/reject');
    expect(within(ui.getByTestId('application-offer-259')).getByText('Declined')).toBeTruthy();
  });

  it.each([
    ['interview', interview({ status: 'declined' }), 'Declined'], ['interview', interview({ status: 'cancelled' }), 'Cancelled'],
    ['interview', interview({ scheduled_at: '2027-06-20T08:00:00.000000Z' }), 'The time of this interview has passed.'],
    ['offer', offer({ status: 'withdrawn' }), 'Withdrawn'], ['offer', offer({ status: 'expired' }), 'Expired'],
    // Its day has gone by, but the server has not marked it yet.
    ['offer', offer({ expires_at: '2027-06-30T12:00:00.000000Z' }), 'Expired'],
  ])('says what became of an %s that cannot be answered any more', async (part, value, words) => {
    const ui = await applied(application({ status: 'interview', [part]: value }));
    expect(within(ui.getByTestId(`application-${part}-259`)).getByText(words)).toBeTruthy();
    expect(ui.queryByTestId(`application-${part}-259-accept`)).toBeNull();
    expect(ui.queryByTestId(`application-calendar-259`)).toBeNull();
  });

  it('says where to go only for an interview that is still on', async () => {
    const notes = { location_notes: 'https://meet.example.test/room' };
    const on = await applied(application({ status: 'interview', interview: interview({ status: 'accepted', ...notes }) }));
    expect(on.getByText(notes.location_notes)).toBeTruthy();
    on.unmount();
    const off = await applied(application({ status: 'interview', interview: interview({ status: 'cancelled', ...notes }) }));
    expect(within(off.getByTestId('application-interview-259')).getByText('Cancelled')).toBeTruthy();
    expect(off.queryByText(notes.location_notes)).toBeNull();
  });

  it('says that the member did not answer an interview, not that a reply is awaited', async () => {
    const ui = await applied(application({ status: 'interview', interview: interview({ scheduled_at: '2027-06-20T08:00:00.000000Z' }) }));
    expect(within(ui.getByTestId('application-interview-259')).getByText('Not answered')).toBeTruthy();
    expect(ui.queryByText('Awaiting reply')).toBeNull();
  });

  it('lets an offer for a job somebody else got only be declined', async () => {
    const ui = await applied(application({ status: 'offer', offer: offer() }, { status: 'filled' }));
    expect(ui.queryByTestId('application-offer-259-accept')).toBeNull();
    expect(ui.getByTestId('application-offer-259-decline')).toBeTruthy();
  });

  it('believes the server when the connection was lost after an answer arrived', async () => {
    const ui = await applied(application({ status: 'offer', offer: offer() }));
    mockApi.put.mockRejectedValue(lost());
    server['/my-offers'] = { data: [{ ...offer({ status: 'accepted' }), vacancy: { id: 383, title: 'Garden helper', user_id: 9 } }] };
    await press(ui, 'application-offer-259-accept');
    await press(ui, 'application-confirm-accept-offer-259');
    expect(within(ui.getByTestId('application-offer-259')).getByText('Accepted')).toBeTruthy();
    expect(ui.queryByText('No connection.')).toBeNull();
  });

  it('believes the server about a withdrawal whose answer was lost', async () => {
    const ui = await applied(application());
    mockApi.put.mockRejectedValue(lost());
    server['/my-applications'] = ({ status }: { status?: string }) => ({
      data: { items: status === 'withdrawn' ? [application({ status: 'withdrawn' })] : [], cursor: null, has_more: false },
    });
    await press(ui, 'application-withdraw-259');
    await press(ui, 'application-confirm-withdraw-259');
    expect(ui.getByText('You withdrew your application')).toBeTruthy();
    expect(ui.queryByText('No connection.')).toBeNull();
  });

  it('gives the reason of a refusal and brings the card up to date', async () => {
    const ui = await applied(application({ status: 'offer', offer: offer() }));
    mockApi.put.mockRejectedValue(refused('The employer withdrew this offer.'));
    server['/my-applications'] = { data: { items: [application({ status: 'offer', offer: offer({ status: 'withdrawn' }) })], cursor: null, has_more: false } };
    await press(ui, 'application-offer-259-accept');
    await press(ui, 'application-confirm-accept-offer-259');
    expect(ui.getByText('The employer withdrew this offer.')).toBeTruthy();
    expect(within(ui.getByTestId('application-offer-259')).getByText('Withdrawn')).toBeTruthy();
    expect(ui.queryByTestId('application-offer-259-accept')).toBeNull();
  });

  it('keeps the buttons when the connection was lost and the answer did not arrive', async () => {
    const ui = await applied(application({ status: 'offer', offer: offer() }));
    mockApi.put.mockRejectedValue(lost());
    server['/my-offers'] = { data: [offer()] };
    await press(ui, 'application-offer-259-accept');
    await press(ui, 'application-confirm-accept-offer-259');
    expect(ui.getByText('No connection.')).toBeTruthy();
    expect(ui.getByTestId('application-offer-259-accept')).toBeTruthy();
  });

  it('opens the message and the history, says that they are open, and retries a history that failed', async () => {
    const ui = await applied(application());
    const expanded = (id: string) => ui.getByTestId(id).props.accessibilityState.expanded;
    expect(expanded('application-message-259')).toBe(false);
    await press(ui, 'application-message-259');
    expect(expanded('application-message-259')).toBe(true);
    expect(ui.getByText('I like gardens.')).toBeTruthy();

    server['/applications/259/history'] = refused('The history is not available.');
    await press(ui, 'application-history-259');
    expect(expanded('application-history-259')).toBe(true);
    expect(ui.getByText('The history is not available.')).toBeTruthy();
    expect(ui.queryByText('No status history yet.')).toBeNull();

    server['/applications/259/history'] = { data: [{
      id: 1, application_id: 259, from_status: null, to_status: 'screening', notes: null, changed_by: null, changed_by_name: null, changed_at: '2027-06-12T09:00:00.000000Z',
    }] };
    await act(async () => { fireEvent.press(ui.getByText('Retry')); });
    await settle();
    expect(ui.getByText('Screening')).toBeTruthy();
    expect(ui.getByText('12 Jun 2027')).toBeTruthy();
  });
});

describe('alerts', () => {
  it('shows the alerts first, with the form behind one button', async () => {
    const ui = await open('alerts');
    expect(ui.getByText('gardening')).toBeTruthy();
    expect(ui.getByText('Mill Lane · Paid')).toBeTruthy();
    expect(ui.getByText('No matches sent yet')).toBeTruthy();
    expect(ui.queryByTestId('job-alert-keywords')).toBeNull();
    await press(ui, 'job-alert-new');
    expect(ui.getByTestId('job-alert-keywords')).toBeTruthy();
  });

  it('makes an alert once: locked while saving, and the same key after a lost answer', async () => {
    server['/alerts'] = { data: [] };
    const ui = await open('alerts');
    await press(ui, 'job-alert-new');
    fireEvent.changeText(ui.getByTestId('job-alert-keywords'), ' cooking ');
    await press(ui, 'job-alert-commitment-part_time');
    let fail: (error: unknown) => void = () => undefined;
    mockApi.post.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    const create = ui.getByTestId('job-alert-create');
    await act(async () => { fireEvent.press(create); fireEvent.press(create); });
    expect(mockApi.post).toHaveBeenCalledTimes(1);
    expect(ui.getByTestId('job-alert-keywords').props.editable).toBe(false);
    await act(async () => { fail(lost()); });
    await settle();
    expect(ui.getByText('No connection.')).toBeTruthy();
    expect(ui.getByTestId('job-alert-keywords').props.value).toBe(' cooking ');

    server['/alerts'] = { data: [alert({ id: 6, keywords: 'cooking' })] };
    await press(ui, 'job-alert-create');
    const [first, second] = mockApi.post.mock.calls;
    expect(second[1]).toEqual(first[1]);
    expect(first[1]).toMatchObject({ keywords: 'cooking', commitment: 'part_time', idempotency_key: expect.any(String) });
    expect(ui.queryByTestId('job-alert-sheet')).toBeNull();
    expect(ui.getByTestId('job-alert-6')).toBeTruthy();
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Job alert created.' }));
  });

  it('uses a new key for a different alert', async () => {
    const ui = await open('alerts');
    await press(ui, 'job-alert-new');
    mockApi.post.mockRejectedValueOnce(lost());
    fireEvent.changeText(ui.getByTestId('job-alert-keywords'), 'cooking');
    await press(ui, 'job-alert-create');
    fireEvent.changeText(ui.getByTestId('job-alert-keywords'), 'driving');
    await press(ui, 'job-alert-create');
    const [first, second] = mockApi.post.mock.calls;
    expect(second[1].idempotency_key).not.toBe(first[1].idempotency_key);
  });

  it("shows the server's words when nothing was filled in", async () => {
    const ui = await open('alerts');
    await press(ui, 'job-alert-new');
    mockApi.post.mockRejectedValueOnce(refused('Fill in at least one thing to look for.'));
    await press(ui, 'job-alert-create');
    expect(ui.getByText('Fill in at least one thing to look for.')).toBeTruthy();
  });

  it('offers only the types this community has', async () => {
    mockTenant = { ...mockTenant, job_config: { 'jobs.allow_paid': false } };
    const ui = await open('alerts');
    await press(ui, 'job-alert-new');
    expect(ui.queryByTestId('job-alert-type-paid')).toBeNull();
    expect(ui.getByTestId('job-alert-type-volunteer')).toBeTruthy();
  });

  it('pauses, and asks before deleting, naming the alert to a screen reader', async () => {
    const ui = await open('alerts');
    await act(async () => { fireEvent.press(ui.getByLabelText('Pause: gardening')); });
    await settle();
    expect(mockApi.put).toHaveBeenCalledWith('/api/v2/jobs/alerts/5/unsubscribe');
    expect(ui.getByLabelText('Resume: gardening')).toBeTruthy();

    await act(async () => { fireEvent.press(ui.getByLabelText('Delete: gardening')); });
    expect(mockApi.delete).not.toHaveBeenCalled();
    await press(ui, 'job-alert-delete-confirm-5');
    expect(mockApi.delete).toHaveBeenCalledWith('/api/v2/jobs/alerts/5');
    expect(ui.getByText('No job alerts yet')).toBeTruthy();
  });

  it('says why an alert could not be paused', async () => {
    const ui = await open('alerts');
    mockApi.put.mockRejectedValue(refused('Too many changes.'));
    await press(ui, 'job-alert-toggle-5');
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ description: 'Too many changes.', variant: 'danger' }));
    expect(ui.getByText('Active')).toBeTruthy();
  });

  it('starts afresh for another member, and ignores what the first one had sent', async () => {
    const ui = await open('alerts');
    await press(ui, 'job-alert-new');
    fireEvent.changeText(ui.getByTestId('job-alert-keywords'), 'private words');
    let answer: (value: unknown) => void = () => undefined;
    mockApi.post.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    await press(ui, 'job-alert-create');
    mockUser = { id: 8 };
    ui.rerender(<JobsRoute />);
    await settle();
    await act(async () => { answer({ data: { id: 6 } }); });
    await settle();
    expect(mockToast).not.toHaveBeenCalled();
    await press(ui, 'job-alert-new');
    expect(ui.getByTestId('job-alert-keywords').props.value).toBe('');
  });
});
