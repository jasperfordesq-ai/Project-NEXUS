// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import i18n from 'i18next';
import { StyleSheet } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

import enJobs from '@/locales/en/jobs.json';

let mockJobId = '1';
let mockCurrentUserId = 3;
let mockJobConfig: Record<string, boolean> = {};
let mockMessagingOn = true;
const mockShowToast = jest.fn();
const mockPickCvFile = jest.fn();
const mockUseApi = jest.fn();
const mockOpenExternal = jest.fn();
let mockReturnToPage: (() => void) | undefined;

jest.mock('@/lib/observability/report', () => ({ reportException: jest.fn() }));
jest.mock('expo-router', () => ({
  useFocusEffect: jest.fn(),
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => false) },
  useLocalSearchParams: () => ({ id: mockJobId }),
}));
jest.mock('@/lib/marketplace/useRefreshOnReturn', () => ({
  useRefreshOnReturn: (refresh: () => void) => { mockReturnToPage = refresh; },
}));
jest.mock('@/lib/hooks/useTenant', () => ({
  usePrimaryColor: () => '#6366f1',
  useTenant: () => ({
    tenant: { slug: 'hour-timebank', currency: 'GBP', job_config: mockJobConfig },
    hasFeature: () => mockMessagingOn, hasModule: () => true,
  }),
}));
jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: mockCurrentUserId, name: 'Current User' } }),
}));
jest.mock('@/lib/hooks/useApi', () => ({ useApi: (...args: unknown[]) => mockUseApi(...args) }));
jest.mock('@/lib/api/jobs', () => ({
  getJobDetail: jest.fn(),
  applyToJob: jest.fn().mockResolvedValue(undefined),
  updateJobStatus: jest.fn().mockResolvedValue({ data: { id: 1 } }),
  renewJob: jest.fn().mockResolvedValue({ data: { id: 1 } }),
  deleteJob: jest.fn().mockResolvedValue(undefined),
  saveJob: jest.fn().mockResolvedValue(undefined),
  unsaveJob: jest.fn().mockResolvedValue(undefined),
  getSavedCoverMessage: jest.fn().mockResolvedValue(null),
  saveCoverMessage: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/lib/haptics', () => ({
  impactAsync: jest.fn().mockResolvedValue(undefined),
  notificationAsync: jest.fn().mockResolvedValue(undefined),
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success', Error: 'error' },
}));
jest.mock('@/components/ui/Avatar', () => 'View');
jest.mock('@/components/ui/LoadingSpinner', () => {
  const { View } = require('react-native');
  return () => <View testID="loading" />;
});
jest.mock('@/components/ContentTranslation', () => () => null);
jest.mock('@/components/ui/BottomSheet', () => ({
  __esModule: true,
  // The send button lives in the sheet's sticky `footer`, so the mock must render it too.
  default: ({ visible, title, children, footer, onClose }: { visible: boolean; title?: string; children: React.ReactNode; footer?: React.ReactNode; onClose: () => void }) => {
    const { Text, View, Pressable } = require('react-native');
    return visible ? <View><Pressable testID="job-sheet-close" onPress={onClose} />{title ? <Text>{title}</Text> : null}{children}{footer}</View> : null;
  },
}));
jest.mock('@/components/ui/ConfirmDialog', () => {
  const { Pressable, Text, View } = require('react-native');
  return ({ visible, title, message, confirmLabel, confirmTestID, onConfirm, onClose }: Record<string, never>) => (visible ? (
    <View testID="question">
      <Text>{title}</Text>
      <Text>{message}</Text>
      <Pressable testID={confirmTestID} onPress={onConfirm}><Text>{`Yes: ${String(confirmLabel)}`}</Text></Pressable>
      <Pressable testID="question-no" onPress={onClose}><Text>No</Text></Pressable>
    </View>
  ) : null);
});
jest.mock('@/lib/media/pickCvFile', () => ({
  CV_MAX_MB: 5,
  pickCvFile: (...args: unknown[]) => mockPickCvFile(...args),
}));
jest.mock('@/components/ui/AppToast', () => {
  // Stable references so screens that put `show` in a useCallback/useEffect
  // dependency array don't re-run their effects on every render.
  const hide = jest.fn();
  return { useAppToast: () => ({ show: mockShowToast, hide, isToastVisible: false }) };
});
jest.mock('@/components/ui/useOpenExternalUrl', () => ({ useOpenExternalUrl: () => mockOpenExternal }));
// A 3-button Android nav bar: the raw safe-area hook reports 0 inside modal routes,
// so the root-recorded value is what the screen must honour.
jest.mock('@/lib/ui/rootInsets', () => ({
  useBottomInset: () => 48,
  getRootBottomInset: () => 48,
  setRootBottomInset: jest.fn(),
}));

import JobDetailScreen from './job-detail';
import { ApiResponseError } from '@/lib/api/client';
import { router } from 'expo-router';
import { applyToJob, deleteJob, getJobDetail, getSavedCoverMessage, renewJob, saveCoverMessage, saveJob, updateJobStatus, type JobVacancy } from '@/lib/api/jobs';

/** Copied from the server's answer to GET /v2/jobs/{id}. */
const mockJob: JobVacancy = {
  id: 1, user_id: 2, title: 'Community coordinator', description: 'Lead and coordinate community activities across the region.',
  tagline: 'A friendly team', video_url: 'https://example.org/video', company_size: '11-50', benefits: ['Bike to work', 'Free lunch'],
  location: 'Cork', is_remote: false, type: 'paid', commitment: 'full_time', category: 'Community',
  skills_required: 'Communication, Leadership', skills: ['Communication', 'Leadership'], hours_per_week: 37.5, time_credits: null,
  salary_min: 30000, salary_max: 40000, salary_currency: null, salary_type: 'annual', salary_negotiable: true,
  contact_email: 'jobs@example.org', contact_phone: '+1 555 123 4567', blind_hiring: false,
  deadline: '2999-01-15T00:00:00.000000Z', accepting_applications: true, applications_close_at: '2999-01-16T00:00:00+00:00',
  application_availability_checked_at: '2026-12-27T18:02:11+00:00', status: 'open', moderation_status: null, moderation_notes: null,
  views_count: 50, applications_count: 3, is_featured: false, created_at: '2026-12-20T18:02:11.000000Z', renewal_count: 0,
  creator: { id: 2, name: 'Ann', avatar_url: null }, organization: null, is_saved: false, has_applied: false,
  application_id: null, application_status: null, can_manage: false,
};

const refresh = jest.fn();
const answer = (extra: Partial<JobVacancy> = {}, state: object = {}) => {
  mockUseApi.mockReturnValue({ data: { data: { ...mockJob, ...extra } }, isLoading: false, error: null, errorStatus: null, refresh, ...state });
};
const show = (extra: Partial<JobVacancy> = {}, state: object = {}) => {
  answer(extra, state);
  return render(<JobDetailScreen />);
};
/** The person who posted it, or somebody else who may manage it. */
const showOwn = (extra: Partial<JobVacancy> = {}) => {
  mockCurrentUserId = 2;
  return show({ can_manage: true, ...extra });
};
const APPLICATIONS = { pathname: '/(modals)/jobs', params: { view: 'my-applications' } };

beforeAll(() => { i18n.addResourceBundle('en', 'jobs', enJobs, true, true); });
beforeEach(() => {
  jest.clearAllMocks();
  mockJobId = '1';
  mockCurrentUserId = 3;
  mockJobConfig = {};
  mockMessagingOn = true;
  mockReturnToPage = undefined;
});

describe('what the page says', () => {
  it('says everything the server sends about the job, each thing once', () => {
    const screen = show();
    for (const text of [
      'Community coordinator', 'A friendly team', '£30,000 to £40,000 a year, negotiable', 'Paid · Full time', 'Cork', '37.5 hours a week',
      'Closes 15 Jan 2999', 'Lead and coordinate community activities across the region.', 'Communication', 'Bike to work', 'Free lunch',
      'Community', '11-50 people work there', 'Posted 20 Dec 2026', 'jobs@example.org', '+1 555 123 4567', 'Watch the video', 'Ann',
    ]) expect(screen.getAllByText(text)).toHaveLength(1);
  });

  it('leaves out what was not given', () => {
    const screen = show({
      tagline: null, video_url: null, company_size: null, benefits: [], location: null, hours_per_week: null, salary_min: null, salary_max: null,
      salary_negotiable: false, contact_email: null, contact_phone: null, deadline: null, applications_close_at: null, category: null, skills: [], skills_required: null,
    });
    for (const text of [/hours a week/, /Closes/, /£/, /people work there/, 'Benefits', 'Skills needed', 'Contact', 'Watch the video']) {
      expect(screen.queryByText(text)).toBeNull();
    }
  });

  it('says Remote instead of a place, and pays a timebank job in time credits', () => {
    const screen = show({ is_remote: true, type: 'timebank', time_credits: 3 });
    expect(screen.getByText('Remote')).toBeTruthy();
    expect(screen.queryByText('Cork')).toBeNull();
    expect(screen.getByText('3 time credits')).toBeTruthy();
    expect(screen.queryByText(/£/)).toBeNull();
  });

  it('opens the phone, the email and the video', () => {
    const screen = show();
    fireEvent.press(screen.getByLabelText('Email jobs@example.org'));
    expect(mockOpenExternal).toHaveBeenLastCalledWith('mailto:jobs@example.org', { allowSchemes: ['mailto:'] });
    fireEvent.press(screen.getByLabelText('Call +1 555 123 4567'));
    expect(mockOpenExternal).toHaveBeenLastCalledWith('tel:+15551234567', { allowSchemes: ['tel:'] });
    fireEvent.press(screen.getByText('Watch the video'));
    expect(mockOpenExternal).toHaveBeenLastCalledWith('https://example.org/video');
  });

  it('does not tell a member how often the job was looked at or how many applied', () => {
    const screen = show();
    expect(screen.queryByText(/50 views/)).toBeNull();
    expect(screen.queryByText(/applicant/i)).toBeNull();
  });

  it('opens the profile of whoever posted it, and names the organisation beside them', () => {
    const screen = show({ organization: { id: 8, name: 'Green Fingers', logo_url: null } });
    expect(screen.getByText('Green Fingers')).toBeTruthy();
    fireEvent.press(screen.getByTestId('job-posted-by'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/(modals)/member-profile', params: { id: '2' } });
  });

  it('writes to whoever posted it, with the job attached', () => {
    const screen = show();
    fireEvent.press(screen.getByLabelText('Message Ann about this job'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/(modals)/thread', params: { recipientId: '2', context_type: 'job', context_id: '1' } });
  });

  it('offers no message where messaging is off', () => {
    mockMessagingOn = false;
    expect(show().queryByTestId('job-message')).toBeNull();
  });

  it('saves the job from the top of the page', async () => {
    const screen = show();
    await act(async () => { fireEvent.press(screen.getByLabelText('Save')); });
    expect(saveJob).toHaveBeenCalledWith(1);
    expect(screen.getByLabelText('Saved').props.accessibilityState).toEqual(expect.objectContaining({ selected: true }));
  });

  it('offers no Save where the community has no list of saved jobs', () => {
    mockJobConfig = { 'jobs.tab_saved': false };
    expect(show().queryByTestId('job-save')).toBeNull();
  });

  // An absolutely positioned bar gets none of the SafeAreaView's padding, and inside a
  // modal route that padding is 0 on Android anyway.
  it('keeps the action bar clear of the Android navigation bar', () => {
    const footer = StyleSheet.flatten(show().getByTestId('job-detail-footer').props.style);
    expect(footer.paddingBottom).toBe(48 + 12);
    expect(footer.position).not.toBe('absolute');
  });
});

describe('loading and refusals', () => {
  it('keeps the job on the page while it is asked for again', () => {
    const screen = show({}, { isLoading: true });
    expect(screen.getByText('Community coordinator')).toBeTruthy();
    expect(screen.queryByTestId('loading')).toBeNull();
  });

  it('waits the first time', () => {
    mockUseApi.mockReturnValue({ data: null, isLoading: true, error: null, errorStatus: null, refresh });
    expect(render(<JobDetailScreen />).getByTestId('loading')).toBeTruthy();
  });

  it.each([403, 404])('says why a job may be gone, with two ways on (%s)', (errorStatus) => {
    mockUseApi.mockReturnValue({ data: null, isLoading: false, error: 'Not found', errorStatus, refresh });
    const screen = render(<JobDetailScreen />);
    expect(screen.getByTestId('job-detail-refused')).toBeTruthy();
    expect(screen.getByText('It may have closed, been filled or been taken down.')).toBeTruthy();
    expect(screen.queryByText('Retry')).toBeNull();
    fireEvent.press(screen.getByText('Browse jobs'));
    expect(router.replace).toHaveBeenLastCalledWith('/(modals)/jobs');
    fireEvent.press(screen.getByText('My applications'));
    expect(router.replace).toHaveBeenLastCalledWith(APPLICATIONS);
  });

  it('says the same for a link that names no job, and asks the server nothing', () => {
    mockJobId = 'talent-search';
    mockUseApi.mockReturnValue({ data: null, isLoading: false, error: null, errorStatus: null, refresh });
    expect(render(<JobDetailScreen />).getByTestId('job-detail-refused')).toBeTruthy();
    expect(mockUseApi.mock.calls[0]?.[2]).toEqual(expect.objectContaining({ enabled: false }));
  });

  it('offers another try when it could not be loaded', () => {
    mockUseApi.mockReturnValue({ data: null, isLoading: false, error: 'Offline', errorStatus: 0, refresh });
    const screen = render(<JobDetailScreen />);
    expect(screen.getByTestId('job-detail-error')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: /try again|retry/i }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

describe('the member\'s own application', () => {
  it('says they applied and how it stands, and leads to it', () => {
    const screen = show({ has_applied: true, application_id: 91, application_status: 'shortlisted' });
    expect(screen.getByText('Applied')).toBeTruthy();
    expect(screen.getByText('Shortlisted')).toBeTruthy();
    expect(screen.queryByText('Apply')).toBeNull();
    fireEvent.press(screen.getByText('See your application'));
    expect(router.push).toHaveBeenCalledWith(APPLICATIONS);
    mockReturnToPage?.();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('does not say Applied after they withdrew, and does not let them apply again', () => {
    const screen = show({ has_applied: true, application_id: 91, application_status: 'withdrawn' });
    expect(screen.getByText('You withdrew your application')).toBeTruthy();
    expect(screen.queryByText('Applied')).toBeNull();
    expect(screen.queryByText('Apply')).toBeNull();
    expect(screen.getByText('See your application')).toBeTruthy();
  });

  it('still shows it on a job that has been filled', () => {
    const screen = show({ status: 'filled', accepting_applications: false, has_applied: true, application_id: 91, application_status: 'accepted' });
    expect(screen.getByText('Accepted')).toBeTruthy();
    expect(screen.getByText('See your application')).toBeTruthy();
  });

  it('does not ask again after coming back from a page that changes nothing', () => {
    const screen = show();
    fireEvent.press(screen.getByTestId('job-posted-by'));
    mockReturnToPage?.();
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe('a job nobody can apply for', () => {
  it.each([
    [{ status: 'open', accepting_applications: false }, 'Applications have closed'],
    [{ status: 'closed', accepting_applications: false }, 'Applications have closed'],
    [{ status: 'filled', accepting_applications: false }, 'This job has been filled'],
  ] as const)('says so and offers other jobs instead of a dead button: %j', (extra, words) => {
    const screen = show(extra);
    expect(screen.getByText(words)).toBeTruthy();
    expect(screen.queryByText('Apply')).toBeNull();
    fireEvent.press(screen.getByText('Browse other jobs'));
    expect(router.push).toHaveBeenCalledWith('/(modals)/jobs');
  });

  it('closes an application window at the server-authoritative instant while the sheet is open', async () => {
    jest.useFakeTimers();
    try {
      jest.setSystemTime(new Date('2035-04-20T03:00:00-07:00'));
      const screen = show({
        application_availability_checked_at: '2026-09-15T11:59:55+00:00',
        applications_close_at: '2026-09-15T12:00:00+00:00',
      });
      fireEvent.press(screen.getByText('Apply'));
      fireEvent.changeText(screen.getByLabelText(COVER), 'Please consider my application.');
      await act(async () => { jest.advanceTimersByTime(5_001); });
      expect(screen.getAllByText('Applications have closed').length).toBeGreaterThan(0);
      fireEvent.press(screen.getByText('Send application'));
      expect(applyToJob).not.toHaveBeenCalled();
      expect(screen.getByDisplayValue('Please consider my application.')).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('the owner', () => {
  it('has the applicants and Edit in the bar, each once, and nothing to apply for or save', () => {
    const screen = showOwn();
    fireEvent.press(screen.getByText('Applicants (3)'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/(modals)/job-pipeline', params: { id: '1' } });
    fireEvent.press(screen.getByText('Edit'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/(modals)/edit-job', params: { id: '1' } });
    for (const text of ['Apply', 'Reject', 'Shortlist', 'Interview']) expect(screen.queryByText(text)).toBeNull();
    expect(screen.queryByTestId('job-save')).toBeNull();
    expect(screen.queryByTestId('job-message')).toBeNull();
    // Edited, or an applicant answered: the page asks again.
    mockReturnToPage?.();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('opens the figures, and says how often it was looked at', () => {
    const screen = showOwn();
    expect(screen.getByText('50 views')).toBeTruthy();
    fireEvent.press(screen.getByText('Figures'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/(modals)/job-analytics', params: { id: '1' } });
  });

  it('has no door to a page the community switched off', () => {
    mockJobConfig = { 'jobs.page_kanban': false, 'jobs.page_analytics': false };
    const screen = showOwn();
    expect(screen.queryByText(/Applicants/)).toBeNull();
    expect(screen.queryByText('Figures')).toBeNull();
    expect(screen.getByText('Edit')).toBeTruthy();
  });

  it.each([
    ['close', 'Close', () => expect(updateJobStatus).toHaveBeenCalledWith(1, 'closed')],
    ['fill', 'Mark as filled', () => expect(updateJobStatus).toHaveBeenCalledWith(1, 'filled')],
  ])('asks before %s, and does it once', async (key, label, wasSent) => {
    const screen = showOwn();
    fireEvent.press(screen.getByText(label));
    expect(updateJobStatus).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.press(screen.getByTestId(`job-confirm-${key}`));
      fireEvent.press(screen.getByTestId(`job-confirm-${key}`));
    });
    wasSent();
    expect(updateJobStatus).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('deletes only after a question, then leaves the page', async () => {
    const screen = showOwn();
    fireEvent.press(screen.getByText('Delete'));
    expect(screen.getByText('The job and every application to it are deleted. This cannot be undone.')).toBeTruthy();
    fireEvent.press(screen.getByTestId('question-no'));
    expect(deleteJob).not.toHaveBeenCalled();
    fireEvent.press(screen.getByText('Delete'));
    await act(async () => { fireEvent.press(screen.getByTestId('job-confirm-delete')); });
    expect(deleteJob).toHaveBeenCalledWith(1);
    expect(router.replace).toHaveBeenCalledWith({ pathname: '/(modals)/jobs', params: { view: 'my-postings' } });
  });

  it('renews an expired job for the days chosen, and passes on what the server says', async () => {
    (renewJob as jest.Mock).mockResolvedValueOnce({ data: { id: 1, moderation_status: 'pending_review' }, meta: { notice: 'Your job is waiting for approval.' } });
    const screen = showOwn({ deadline: '2026-01-15T00:00:00.000000Z', applications_close_at: '2026-01-16T00:00:00+00:00', accepting_applications: false });
    expect(screen.getByText('Expired')).toBeTruthy();
    expect(screen.queryByText('Reopen')).toBeNull();
    fireEvent.press(screen.getByText('Renew'));
    await act(async () => { fireEvent.press(screen.getByText('60 days')); });
    expect(renewJob).toHaveBeenCalledWith(1, 60);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Sent for approval', description: 'Your job is waiting for approval.' }));
  });

  it('says why a change was refused, and shows the job as it is now', async () => {
    (updateJobStatus as jest.Mock).mockRejectedValueOnce(new ApiResponseError(409, 'This job can no longer be reopened.'));
    const screen = showOwn({ status: 'closed', accepting_applications: false });
    await act(async () => { fireEvent.press(screen.getByText('Reopen')); });
    expect(updateJobStatus).toHaveBeenCalledWith(1, 'open');
    expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ description: 'This job can no longer be reopened.', variant: 'danger' }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('is told that a job waits for approval, not that it is closed', () => {
    const screen = showOwn({ status: 'draft', moderation_status: 'pending_review', accepting_applications: false });
    expect(screen.getByText('Waiting for approval')).toBeTruthy();
    expect(screen.getByText("The community's team looks at it first. Other members cannot see it yet.")).toBeTruthy();
    for (const text of ['Closed', 'Reopen', 'Publish', 'Renew']) expect(screen.queryByText(text)).toBeNull();
  });

  it('is told why a job was refused, with no Reopen', () => {
    const screen = showOwn({ status: 'closed', moderation_status: 'rejected', moderation_notes: 'No phone numbers, please.', accepting_applications: false });
    expect(screen.getByText('Not approved')).toBeTruthy();
    expect(screen.getByText('Reason: No phone numbers, please.')).toBeTruthy();
    expect(screen.queryByText('Reopen')).toBeNull();
    expect(screen.getByText('Edit')).toBeTruthy();
    expect(screen.getByText('Delete')).toBeTruthy();
  });

  it('asks before it reopens a filled job, and can publish a draft', async () => {
    const filled = showOwn({ status: 'filled', accepting_applications: false });
    fireEvent.press(filled.getByText('Reopen'));
    expect(filled.getByText(/Applicants are not told that it is open again/)).toBeTruthy();
    expect(updateJobStatus).not.toHaveBeenCalled();
    await act(async () => { fireEvent.press(filled.getByTestId('job-confirm-reopen')); });
    expect(updateJobStatus).toHaveBeenCalledWith(1, 'open');
    (updateJobStatus as jest.Mock).mockClear();
    filled.unmount();
    const draft = showOwn({ status: 'draft', accepting_applications: false });
    await act(async () => { fireEvent.press(draft.getByText('Publish')); });
    expect(updateJobStatus).toHaveBeenCalledWith(1, 'open');
  });

  it.each([null, 'pending_review', 'rejected'] as const)('is offered nothing that needs other people to have seen the job (draft, %s)', (moderation_status) => {
    const screen = showOwn({ status: 'draft', moderation_status, accepting_applications: false, views_count: 0, applications_count: 0 });
    for (const text of ['Applicants (0)', 'Figures', '0 views']) expect(screen.queryByText(text)).toBeNull();
    expect(screen.queryByLabelText('Share')).toBeNull();
    expect(screen.getByText('Edit')).toBeTruthy();
  });

  it('keeps the applicants of a draft that was open before', () => {
    const screen = showOwn({ status: 'draft', accepting_applications: false, views_count: 4, applications_count: 2 });
    expect(screen.getByText('Applicants (2)')).toBeTruthy();
    expect(screen.getByText('Figures')).toBeTruthy();
  });
});

describe('somebody else who may manage the job', () => {
  it('reaches the applicants and the figures, but not the owner\'s own buttons', () => {
    const screen = show({ can_manage: true });
    fireEvent.press(screen.getByText('Applicants (3)'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/(modals)/job-pipeline', params: { id: '1' } });
    expect(screen.getByText('Figures')).toBeTruthy();
    expect(screen.getByText('Apply')).toBeTruthy();
    for (const text of ['Edit', 'Close', 'Mark as filled', 'Delete', 'Renew']) expect(screen.queryByText(text)).toBeNull();
  });
});

const COVER = 'Cover message (optional)';

describe('applying', () => {
  it('sends an application without a message where the community does not ask for one', async () => {
    const screen = show();
    await act(async () => { fireEvent.press(screen.getByText('Apply')); });
    await act(async () => { fireEvent.press(screen.getByText('Send application')); });
    expect(applyToJob).toHaveBeenCalledWith(1, '', null);
    expect(refresh).toHaveBeenCalledTimes(1);
    fireEvent.press(screen.getAllByText('See your application')[0]!);
    expect(router.push).toHaveBeenCalledWith(APPLICATIONS);
  });

  it('asks for the message first where the community requires one', async () => {
    mockJobConfig = { 'jobs.require_cover_message': true };
    const screen = show();
    await act(async () => { fireEvent.press(screen.getByText('Apply')); });
    await act(async () => { fireEvent.press(screen.getByText('Send application')); });
    expect(applyToJob).not.toHaveBeenCalled();
    fireEvent.changeText(screen.getByLabelText('Cover message'), 'Hello');
    await act(async () => { fireEvent.press(screen.getByText('Send application')); });
    expect(applyToJob).toHaveBeenCalledWith(1, 'Hello', null);
  });

  it('asks for no CV where the community takes none, and does not look for a saved one it does not keep', async () => {
    mockJobConfig = { 'jobs.enable_cv_upload': false, 'jobs.enable_saved_profiles': false };
    const screen = show();
    await act(async () => { fireEvent.press(screen.getByText('Apply')); });
    expect(screen.queryByTestId('job-apply-attach-cv')).toBeNull();
    expect(screen.queryByText('CV or résumé')).toBeNull();
    expect(getSavedCoverMessage).not.toHaveBeenCalled();
    expect(screen.getByLabelText(COVER)).toBeTruthy();
  });

  /** 🔴 The phone never sent a CV and never said so: an application could arrive with nothing to read. */
  it('says plainly that no CV is attached', async () => {
    const screen = show();
    await act(async () => { fireEvent.press(screen.getByText('Apply')); });
    expect(screen.getByText('No CV attached. Applications sent from this app include only your message unless you add one.')).toBeTruthy();
  });

  it('says that the saved cover message could not be read, and lets the member retry', async () => {
    (getSavedCoverMessage as jest.Mock).mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce('My usual letter.');
    const screen = show();
    await act(async () => { fireEvent.press(screen.getByText('Apply')); });
    expect(screen.getByText(/We could not check your saved cover message/)).toBeTruthy();
    expect(screen.queryByText('Use my saved cover message')).toBeNull();

    await act(async () => { fireEvent.press(screen.getByText('Retry')); });
    expect(screen.getByText('Use my saved cover message')).toBeTruthy();
    expect(screen.queryByText(/We could not check your saved cover message/)).toBeNull();
  });

  describe('keeping the cover message for next time', () => {
    const KEEP = 'Keep this message for my next application';
    const open = async (saved: string | null = null) => {
      (getSavedCoverMessage as jest.Mock).mockResolvedValueOnce(saved);
      const screen = show();
      await act(async () => { fireEvent.press(screen.getByText('Apply')); });
      return screen;
    };
    const send = async (screen: Awaited<ReturnType<typeof open>>) => {
      await act(async () => { fireEvent.press(screen.getByText('Send application')); });
    };

    it('keeps nothing unless the member asks for it', async () => {
      const screen = await open();
      expect(screen.queryByText(KEEP)).toBeNull();
      fireEvent.changeText(screen.getByLabelText(COVER), 'Hello');
      expect(screen.getByText(KEEP)).toBeTruthy();
      await send(screen);
      expect(applyToJob).toHaveBeenCalled();
      expect(saveCoverMessage).not.toHaveBeenCalled();
      expect(screen.queryByText(/kept your message/)).toBeNull();
    });

    it('keeps the message once the application was sent, and says so', async () => {
      const screen = await open();
      fireEvent.changeText(screen.getByLabelText(COVER), '  Hello  ');
      fireEvent.press(screen.getByText(KEEP));
      await send(screen);
      expect(saveCoverMessage).toHaveBeenCalledWith('Hello');
      expect(screen.getByText('We kept your message for next time.')).toBeTruthy();
    });

    it('keeps nothing when the application was refused', async () => {
      (applyToJob as jest.Mock).mockRejectedValueOnce(new ApiResponseError(400, 'Closed.'));
      const screen = await open();
      fireEvent.changeText(screen.getByLabelText(COVER), 'Hello');
      fireEvent.press(screen.getByText(KEEP));
      await send(screen);
      expect(saveCoverMessage).not.toHaveBeenCalled();
    });

    it.each([
      [new Error('Offline'), 'We could not keep your message for next time.'],
      [new ApiResponseError(422, 'Your message is longer than 5000 characters.', undefined, 'VALIDATION_INVALID_VALUE'), 'Your message is longer than 5000 characters.'],
      // An older server words any failure as if it were about the application.
      [new ApiResponseError(422, 'We could not save your application details.', undefined, 'SERVER_INTERNAL_ERROR'), 'We could not keep your message for next time.'],
    ])('still says that the application was sent when the message cannot be kept: %s', async (error, notice) => {
      (saveCoverMessage as jest.Mock).mockRejectedValueOnce(error);
      const screen = await open();
      fireEvent.changeText(screen.getByLabelText(COVER), 'Hello');
      fireEvent.press(screen.getByText(KEEP));
      await send(screen);
      expect(screen.getByText('Application sent')).toBeTruthy();
      expect(screen.getByText(notice)).toBeTruthy();
    });

    it('says that a new message replaces the saved one, and does not offer to keep the same one', async () => {
      const screen = await open('My usual letter.');
      fireEvent.press(screen.getByText('Use my saved cover message'));
      expect(screen.queryByTestId('job-apply-keep')).toBeNull();
      fireEvent.changeText(screen.getByLabelText(COVER), 'A better letter.');
      expect(screen.getByText('Replace my saved message with this one')).toBeTruthy();
    });

    const reopen = async (screen: Awaited<ReturnType<typeof open>>) => {
      await act(async () => { fireEvent.press(screen.getByTestId('job-sheet-close')); });
      await act(async () => { fireEvent.press(screen.getByText('Apply')); });
    };

    it.each([
      ['is still being read', () => new Promise(() => {})],
      ['cannot be read', () => Promise.reject(new Error('Offline'))],
    ])('still keeps the message of a member who ticked the box before, while what is saved %s', async (_, answerLater) => {
      const screen = await open();
      fireEvent.changeText(screen.getByLabelText(COVER), 'Hello');
      fireEvent.press(screen.getByText(KEEP));
      (getSavedCoverMessage as jest.Mock).mockImplementationOnce(answerLater);
      await reopen(screen);
      expect(screen.getByText(KEEP)).toBeTruthy();
      await send(screen);
      expect(saveCoverMessage).toHaveBeenCalledWith('Hello');
    });

    it('does not take a tick to keep for a tick to replace', async () => {
      const screen = await open();
      fireEvent.changeText(screen.getByLabelText(COVER), 'Hello');
      fireEvent.press(screen.getByText(KEEP));
      (getSavedCoverMessage as jest.Mock).mockResolvedValueOnce('Written on another device.');
      await reopen(screen);
      expect(screen.getByText('Replace my saved message with this one')).toBeTruthy();
      await send(screen);
      expect(saveCoverMessage).not.toHaveBeenCalled();
    });

    it('does not offer to keep a message while it cannot say what that would replace', async () => {
      (getSavedCoverMessage as jest.Mock).mockRejectedValueOnce(new Error('Offline'));
      const screen = show();
      await act(async () => { fireEvent.press(screen.getByText('Apply')); });
      fireEvent.changeText(screen.getByLabelText(COVER), 'Hello');
      expect(screen.queryByTestId('job-apply-keep')).toBeNull();
    });

    it('deletes the saved message after asking, and leaves what is written alone', async () => {
      const screen = await open('My usual letter.');
      fireEvent.changeText(screen.getByLabelText(COVER), 'Something else.');
      fireEvent.press(screen.getByText('Delete my saved message'));
      expect(saveCoverMessage).not.toHaveBeenCalled();
      await act(async () => { fireEvent.press(screen.getByText('Yes: Delete')); });
      expect(saveCoverMessage).toHaveBeenCalledWith('');
      expect(screen.queryByText('Use my saved cover message')).toBeNull();
      expect(screen.getByLabelText(COVER).props.value).toBe('Something else.');
    });

    it('offers none of it where the community keeps no messages', async () => {
      mockJobConfig = { 'jobs.enable_saved_profiles': false };
      const screen = show();
      await act(async () => { fireEvent.press(screen.getByText('Apply')); });
      fireEvent.changeText(screen.getByLabelText(COVER), 'Hello');
      expect(screen.queryByTestId('job-apply-keep')).toBeNull();
    });
  });

  it('locks the submitted cover message until a rejected request restores editing', async () => {
    answer();
    let reject!: (error: Error) => void;
    (applyToJob as jest.Mock).mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
    const screen = render(<JobDetailScreen />);
    fireEvent.press(screen.getByText('Apply'));
    await waitFor(() => expect(getSavedCoverMessage).toHaveBeenCalled());
    fireEvent.changeText(screen.getByLabelText(COVER), 'I would like to help.');
    fireEvent.press(screen.getByText('Send application'));
    expect(screen.getByLabelText(COVER).props.editable).toBe(false);
    await act(async () => { reject(new Error('Offline')); });
    expect(screen.getByLabelText(COVER).props.editable).toBe(true);
    expect(screen.getByLabelText(COVER).props.value).toBe('I would like to help.');
  });

  it('preserves the draft when a vacancy closes after the application sheet opens', async () => {
    answer();
    (applyToJob as jest.Mock).mockRejectedValueOnce(new ApiResponseError(400, 'This vacancy is no longer accepting applications.'));
    const screen = render(<JobDetailScreen />);
    fireEvent.press(screen.getByText('Apply'));
    await waitFor(() => expect(getSavedCoverMessage).toHaveBeenCalled());
    fireEvent.changeText(screen.getByLabelText(COVER), 'My carefully written application.');
    fireEvent.press(screen.getByText('Send application'));
    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ description: 'This vacancy is no longer accepting applications.' })));
    expect(screen.getByLabelText(COVER).props.value).toBe('My carefully written application.');
    expect(screen.getByLabelText(COVER).props.editable).toBe(true);
    fireEvent.press(screen.getByTestId('job-sheet-close'));
    await act(async () => { fireEvent.press(screen.getByText('Apply')); });
    expect(screen.getByLabelText(COVER).props.value).toBe('My carefully written application.');
    expect(applyToJob).toHaveBeenCalledTimes(1);
  });

  it('waits for the CV picker before sending the application', async () => {
    answer();
    let resolve!: (result: unknown) => void;
    mockPickCvFile.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    const screen = render(<JobDetailScreen />);
    fireEvent.press(screen.getByText('Apply'));
    await waitFor(() => expect(getSavedCoverMessage).toHaveBeenCalled());
    fireEvent.changeText(screen.getByLabelText(COVER), 'Please see my CV.');
    fireEvent.press(screen.getByTestId('job-apply-attach-cv'));
    fireEvent.press(screen.getByText('Send application'));
    expect(applyToJob).not.toHaveBeenCalled();
    const file = { uri: 'file:///tmp/cv.pdf', name: 'cv.pdf', mimeType: 'application/pdf', size: 1024 };
    await act(async () => { resolve({ status: 'picked', file }); });
    await act(async () => { fireEvent.press(screen.getByText('Send application')); });
    expect(applyToJob).toHaveBeenCalledWith(1, 'Please see my CV.', file);
  });

  it('recovers from a rejected CV picker without losing the covering message', async () => {
    answer();
    mockPickCvFile.mockRejectedValueOnce(new Error('Picker unavailable'));
    const screen = render(<JobDetailScreen />);
    fireEvent.press(screen.getByText('Apply'));
    await waitFor(() => expect(getSavedCoverMessage).toHaveBeenCalled());
    fireEvent.changeText(screen.getByLabelText(COVER), 'Please see my CV.');
    await act(async () => { fireEvent.press(screen.getByTestId('job-apply-attach-cv')); });
    expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'danger' }));
    expect(screen.getByLabelText(COVER).props.value).toBe('Please see my CV.');
    const file = { uri: 'file:///tmp/retry.pdf', name: 'retry.pdf', mimeType: 'application/pdf', size: 1024 };
    mockPickCvFile.mockResolvedValueOnce({ status: 'picked', file });
    await act(async () => { fireEvent.press(screen.getByTestId('job-apply-attach-cv')); });
    expect(screen.getByText('retry.pdf')).toBeTruthy();
    await act(async () => { fireEvent.press(screen.getByText('Send application')); });
    expect(applyToJob).toHaveBeenCalledWith(1, 'Please see my CV.', file);
  });

  it('keeps the covering message when a failed application sheet is reopened', async () => {
    answer();
    (applyToJob as jest.Mock).mockRejectedValueOnce(new Error('Offline'));
    const screen = render(<JobDetailScreen />);
    fireEvent.press(screen.getByText('Apply'));
    await waitFor(() => expect(getSavedCoverMessage).toHaveBeenCalled());
    fireEvent.changeText(screen.getByLabelText(COVER), 'My application draft.');
    await act(async () => { fireEvent.press(screen.getByText('Send application')); });
    fireEvent.press(screen.getByTestId('job-sheet-close'));
    await act(async () => { fireEvent.press(screen.getByText('Apply')); });
    expect(screen.getByLabelText(COVER).props.value).toBe('My application draft.');
  });

  it('does not carry an application draft into another job', async () => {
    answer();
    const screen = render(<JobDetailScreen />);
    fireEvent.press(screen.getByText('Apply'));
    await waitFor(() => expect(getSavedCoverMessage).toHaveBeenCalled());
    fireEvent.changeText(screen.getByLabelText(COVER), 'Only for the first job.');
    fireEvent.press(screen.getByTestId('job-sheet-close'));
    mockJobId = '2';
    answer({ id: 2 });
    screen.rerender(<JobDetailScreen />);
    await act(async () => { fireEvent.press(screen.getByText('Apply')); });
    expect(screen.getByLabelText(COVER).props.value).toBe('');
  });

  it('does not apply an old submission response to the newly opened job', async () => {
    answer();
    let resolve!: () => void;
    (applyToJob as jest.Mock).mockImplementationOnce(() => new Promise<void>((done) => { resolve = done; }));
    const screen = render(<JobDetailScreen />);
    fireEvent.press(screen.getByText('Apply'));
    await waitFor(() => expect(getSavedCoverMessage).toHaveBeenCalled());
    fireEvent.changeText(screen.getByLabelText(COVER), 'First job application.');
    fireEvent.press(screen.getByText('Send application'));
    mockJobId = '2';
    answer({ id: 2 });
    screen.rerender(<JobDetailScreen />);
    await act(async () => { resolve(); });
    expect(screen.getByText('Apply')).toBeTruthy();
    expect(screen.queryByTestId('job-sheet-close')).toBeNull();
    expect(applyToJob).toHaveBeenCalledTimes(1);
    expect(applyToJob).toHaveBeenCalledWith(1, 'First job application.', null);
  });

  it('sends the CV the member attached, not just the message', async () => {
    mockPickCvFile.mockResolvedValueOnce({
      status: 'picked',
      file: { uri: 'file:///tmp/aoife-cv.pdf', name: 'aoife-cv.pdf', mimeType: 'application/pdf', size: 1024 },
    });
    answer();

    const { getByLabelText, getByText, getByTestId, findByTestId } = render(<JobDetailScreen />);
    fireEvent.press(getByText('Apply'));
    await waitFor(() => expect(getSavedCoverMessage).toHaveBeenCalled());

    fireEvent.press(getByTestId('job-apply-attach-cv'));
    expect(await findByTestId('job-apply-cv-attached')).toBeTruthy();

    fireEvent.changeText(getByLabelText(COVER), 'I would like to help.');
    fireEvent.press(getByText('Send application'));

    await waitFor(() => expect(applyToJob).toHaveBeenCalledWith(1, 'I would like to help.', expect.objectContaining({
      name: 'aoife-cv.pdf',
      mimeType: 'application/pdf',
    })));
  });

  it('refuses a file the API would refuse, before the member fills in a message', async () => {
    mockPickCvFile.mockResolvedValueOnce({ status: 'too_large', maxMb: 5 });
    answer();

    const { getByText, getByTestId, queryByTestId } = render(<JobDetailScreen />);
    fireEvent.press(getByText('Apply'));
    await waitFor(() => expect(getSavedCoverMessage).toHaveBeenCalled());

    fireEvent.press(getByTestId('job-apply-attach-cv'));

    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'warning' })));
    expect(queryByTestId('job-apply-cv-attached')).toBeNull();
  });

  it('uses the saved cover profile when submitting an application', async () => {
    (getSavedCoverMessage as jest.Mock).mockResolvedValueOnce('I can support this role with community coordination experience.');
    answer();

    const { getByText } = render(<JobDetailScreen />);

    fireEvent.press(getByText('Apply'));

    await waitFor(() => expect(getSavedCoverMessage).toHaveBeenCalled());

    fireEvent.press(getByText('Use my saved cover message'));
    fireEvent.press(getByText('Send application'));

    await waitFor(() => {
      expect(applyToJob).toHaveBeenCalledWith(1, 'I can support this role with community coordination experience.', null);
    });
  });
  /**
   * 🔴 A timeout here does NOT mean nothing happened.
   *
   * The endpoint writes the application row in its first second and then spends several
   * more sending two emails — measured at 9.5s against a 15s mutation timeout on
   * 2026-08-23. Saying "Application failed" sends the member back to try again, where the
   * server refuses them as a duplicate, so they conclude the platform is broken while the
   * employer already has their application.
   */
  it('confirms an accepted application after the submit response is lost', async () => {
    (applyToJob as jest.Mock).mockRejectedValueOnce(new ApiResponseError(0, 'timeout'));
    (getJobDetail as jest.Mock).mockResolvedValueOnce({
      data: { ...mockJob, has_applied: true, application_id: 91, application_status: 'pending' },
    });
    (getSavedCoverMessage as jest.Mock).mockResolvedValueOnce('Cover text.');
    answer();

    const screen = render(<JobDetailScreen />);
    fireEvent.press(screen.getByText('Apply'));
    await waitFor(() => expect(getSavedCoverMessage).toHaveBeenCalled());
    fireEvent.press(screen.getByText('Use my saved cover message'));
    fireEvent.press(screen.getByText('Send application'));

    await waitFor(() => expect(getJobDetail).toHaveBeenCalledWith(1));
    expect(screen.getByText('Application sent')).toBeTruthy();
    expect(mockShowToast).not.toHaveBeenCalledWith(expect.objectContaining({
      description: expect.stringContaining('may already have been sent'),
    }));

    fireEvent.press(screen.getByText('Close'));
    expect(screen.getByText('Applied')).toBeTruthy();
  });

  it('tells a member their application may already have been sent when the server does not answer', async () => {
    (applyToJob as jest.Mock).mockRejectedValueOnce(new ApiResponseError(0, 'timeout'));
    (getJobDetail as jest.Mock).mockRejectedValueOnce(new ApiResponseError(0, 'offline'));
    (getSavedCoverMessage as jest.Mock).mockResolvedValueOnce('Cover text.');
    answer();

    const { getByText } = render(<JobDetailScreen />);
    fireEvent.press(getByText('Apply'));
    await waitFor(() => expect(getSavedCoverMessage).toHaveBeenCalled());
    fireEvent.press(getByText('Use my saved cover message'));
    fireEvent.press(getByText('Send application'));

    await waitFor(() => {
      expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({
        description: expect.stringContaining('may already have been sent'),
        variant: 'danger',
      }));
    });
  });

  it('reconciles the server’s duplicate refusal to the existing applied state', async () => {
    (applyToJob as jest.Mock).mockRejectedValueOnce(
      new ApiResponseError(409, 'You have already applied to this vacancy'),
    );
    (getSavedCoverMessage as jest.Mock).mockResolvedValueOnce('Cover text.');
    answer();

    const screen = render(<JobDetailScreen />);
    fireEvent.press(screen.getByText('Apply'));
    await waitFor(() => expect(getSavedCoverMessage).toHaveBeenCalled());
    fireEvent.press(screen.getByText('Use my saved cover message'));
    fireEvent.press(screen.getByText('Send application'));

    await waitFor(() => expect(screen.getByText('Application sent')).toBeTruthy());
    expect(mockShowToast).not.toHaveBeenCalled();
    fireEvent.press(screen.getByText('Close'));
    expect(screen.getByText('Applied')).toBeTruthy();
  });
});
