// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import * as ReactNative from 'react-native';
import i18n from 'i18next';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

import enJobs from '@/locales/en/jobs.json';
import type { JobOwnerApplication, JobVacancy } from '@/lib/api/jobs';

jest.mock('@/lib/observability/report', () => ({ reportException: jest.fn() }));

jest.mock('@/components/ui/BottomSheet', () => {
  const { Text, View } = require('react-native');
  return {
    __esModule: true,
    default: ({ visible, title, children, footer, testID }: { visible: boolean; title?: string; children: React.ReactNode; footer?: React.ReactNode; testID?: string }) =>
      visible ? <View testID={testID}><Text>{title}</Text>{children}{footer}</View> : null,
  };
});

jest.mock('expo-router', () => ({
  useFocusEffect: jest.fn(),
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => false) },
  useLocalSearchParams: () => ({ id: '1' }),
  useNavigation: () => ({ setOptions: jest.fn() }),
}));

let mockCurrentUserId = 2;
let mockJobConfig: Record<string, unknown> = {};
let mockMessaging = true;
jest.mock('@/lib/hooks/useTenant', () => ({
  useTenant: () => ({ tenant: { slug: 'hour-timebank', currency: 'GBP', job_config: mockJobConfig }, hasFeature: () => mockMessaging, hasModule: () => true }),
  usePrimaryColor: () => '#6366f1',
}));
jest.mock('@/lib/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: mockCurrentUserId } }) }));

type Call = { data: unknown; isLoading: boolean; error: string | null; errorStatus: number | null; refresh: jest.Mock };
const mockCalls: { applications: Call; job: Call } = {} as never;
jest.mock('@/lib/hooks/useApi', () => ({
  useApi: (load: () => unknown) => (String(load).includes('getJobApplications') ? mockCalls.applications : mockCalls.job),
}));

jest.mock('@/lib/api/jobs', () => ({
  getJobApplications: jest.fn(),
  getJobDetail: jest.fn(),
  updateJobApplication: jest.fn(),
  proposeJobInterview: jest.fn(),
  createJobOffer: jest.fn(),
  cancelJobInterview: jest.fn(),
  withdrawJobOffer: jest.fn(),
}));
jest.mock('@/lib/jobs/openApplicationCv', () => ({ openApplicationCv: jest.fn() }));

jest.mock('@/lib/jobHiringActionOperation', () => ({
  reserveJobHiringActionOperation: jest.fn(),
  completeJobHiringActionOperation: jest.fn(),
}));

jest.mock('@/lib/haptics', () => ({
  notificationAsync: jest.fn().mockResolvedValue(undefined),
  impactAsync: jest.fn().mockResolvedValue(undefined),
  selectionAsync: jest.fn().mockResolvedValue(undefined),
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success' },
}));

const mockShow = jest.fn();
jest.mock('@/components/ui/AppToast', () => ({ useAppToast: () => ({ show: mockShow, hide: jest.fn(), isToastVisible: false }) }));

jest.mock('@/components/ui/ConfirmDialog', () => {
  const { Pressable, Text, View } = require('react-native');
  return {
    __esModule: true,
    default: ({ visible, title, message, confirmLabel, onConfirm }: { visible: boolean; title: string; message?: string; confirmLabel: string; onConfirm: () => void }) =>
      visible ? (
        <View>
          <Text>{title}</Text>
          <Text>{message}</Text>
          <Pressable testID="confirm" onPress={onConfirm}><Text>{confirmLabel}</Text></Pressable>
        </View>
      ) : null,
  };
});

import JobPipelineScreen from './job-pipeline';
import {
  cancelJobInterview,
  createJobOffer,
  getJobApplications,
  proposeJobInterview,
  updateJobApplication,
  withdrawJobOffer,
} from '@/lib/api/jobs';
import { openApplicationCv } from '@/lib/jobs/openApplicationCv';
import { completeJobHiringActionOperation, reserveJobHiringActionOperation } from '@/lib/jobHiringActionOperation';
import { ApiResponseError } from '@/lib/api/client';
import * as Haptics from '@/lib/haptics';
import { router } from 'expo-router';

/** Copied from the server's answers (CONTRACT.md, SERVER-HIRING). */
const ava: JobOwnerApplication = {
  id: 44, vacancy_id: 1, user_id: 9, message: 'I would love to help.', status: 'pending', stage: 'pending',
  cv_filename: 'ava.pdf', has_cv: true, created_at: '2026-03-11T00:00:00.000000Z', updated_at: '2026-03-11T00:00:00.000000Z',
  applicant: { id: 9, name: 'Ava', avatar_url: null, email: 'ava@example.org' }, interview: null, offer: null,
};
const mika: JobOwnerApplication = {
  ...ava, id: 45, user_id: 10, message: 'Available next week.', status: 'shortlisted', stage: 'shortlisted', cv_filename: null, has_cv: false,
  applicant: { id: 10, name: 'Mika', avatar_url: null, email: 'mika@example.org' },
};
const interview: NonNullable<JobOwnerApplication['interview']> = {
  id: 107, scheduled_at: '2999-07-15T08:00:00.000000Z', interview_type: 'phone', status: 'proposed', duration_mins: 30, location_notes: 'Call me',
};
const offer: NonNullable<JobOwnerApplication['offer']> = {
  id: 99, salary_offered: 14.5, salary_currency: 'GBP', salary_type: 'hourly', start_date: '2999-09-01', message: 'Hello', status: 'pending', expires_at: '2999-07-20T12:00:00.000000Z', responded_at: null,
};

const call = (data: unknown): Call => ({ data, isLoading: false, error: null, errorStatus: null, refresh: jest.fn() });
const show = (applications: JobOwnerApplication[], job: Partial<JobVacancy> = {}) => {
  mockCalls.applications = call({ data: applications });
  mockCalls.job = call({ data: { id: 1, user_id: 2, title: 'Garden helper', type: 'paid', salary_currency: null, salary_type: 'hourly', time_credits: null, ...job } });
  return render(<JobPipelineScreen />);
};
type Ui = ReturnType<typeof render>;
/** Opens "More" and presses one of its rows, which acts a moment later, once the sheet has closed. */
async function more(ui: Ui, id: number, label: string) {
  fireEvent.press(ui.getByTestId(`applicant-more-${id}`));
  fireEvent.press(ui.getByLabelText(label));
  await act(async () => { await new Promise((done) => { setTimeout(done, 250); }); });
}

beforeAll(() => { i18n.addResourceBundle('en', 'jobs', enJobs, true, true); });
beforeEach(() => {
  mockCurrentUserId = 2;
  mockJobConfig = {};
  mockMessaging = true;
  jest.clearAllMocks();
  (updateJobApplication as jest.Mock).mockResolvedValue({ data: { message: 'Updated' } });
  (proposeJobInterview as jest.Mock).mockResolvedValue({ data: { id: 81 } });
  (createJobOffer as jest.Mock).mockResolvedValue({ data: { id: 91 } });
  (cancelJobInterview as jest.Mock).mockResolvedValue(undefined);
  (withdrawJobOffer as jest.Mock).mockResolvedValue(undefined);
  (openApplicationCv as jest.Mock).mockResolvedValue(undefined);
  (reserveJobHiringActionOperation as jest.Mock).mockResolvedValue({ storageKey: 'job-op', key: 'job-key-123', createdAt: 1 });
  (completeJobHiringActionOperation as jest.Mock).mockResolvedValue(undefined);
});

describe('the list', () => {
  it('names the job, opens on everybody, and offers only the stages that have people', () => {
    const ui = show([ava, mika]);
    expect(ui.getByText('Garden helper')).toBeTruthy();
    expect(ui.getByText('Ava')).toBeTruthy();
    expect(ui.getByText('Mika')).toBeTruthy();
    expect(ui.getByText('All (2)')).toBeTruthy();
    expect(ui.getByText('Pending (1)')).toBeTruthy();
    expect(ui.queryByTestId('applicants-stage-interview')).toBeNull();

    fireEvent.press(ui.getByTestId('applicants-stage-shortlisted'));
    expect(ui.queryByText('Ava')).toBeNull();
    expect(ui.getByText('Mika')).toBeTruthy();
  });

  it('goes back to everybody when the chosen stage has emptied', () => {
    const ui = show([ava, mika]);
    fireEvent.press(ui.getByTestId('applicants-stage-pending'));
    mockCalls.applications = call({ data: [{ ...ava, status: 'screening', stage: 'screening' }, mika] });
    ui.rerender(<JobPipelineScreen />);
    expect(ui.getByText('Ava')).toBeTruthy();
    expect(ui.getByText('Mika')).toBeTruthy();
  });

  it('says when nobody has applied, without a strip', () => {
    const ui = show([]);
    expect(ui.getByText('No applicants yet')).toBeTruthy();
    expect(ui.queryByTestId('applicants-stage-all')).toBeNull();
  });

  it('🔴 keeps the list on screen while it refreshes and when a refresh fails', () => {
    const ui = show([ava]);
    mockCalls.applications = { ...mockCalls.applications, isLoading: true };
    ui.rerender(<JobPipelineScreen />);
    expect(ui.getByText('Ava')).toBeTruthy();

    mockCalls.applications = { ...mockCalls.applications, isLoading: false, error: 'Server error', errorStatus: 500 };
    ui.rerender(<JobPipelineScreen />);
    expect(ui.getByText('Ava')).toBeTruthy();
    expect(ui.getByTestId('refresh-failed-notice')).toBeTruthy();
  });

  it('says the job is not yours rather than offering a Retry that cannot work', () => {
    mockCalls.job = call(null);
    mockCalls.applications = { ...call(null), error: 'Forbidden', errorStatus: 403 };
    const ui = render(<JobPipelineScreen />);
    expect(ui.getByTestId('job-pipeline-refused')).toBeTruthy();
    expect(ui.queryByText('Retry')).toBeNull();
  });

  it('offers a Retry when the failure is transient', () => {
    mockCalls.job = call({ data: { id: 1 } });
    mockCalls.applications = { ...call(null), error: 'Server error', errorStatus: 500 };
    const ui = render(<JobPipelineScreen />);
    fireEvent.press(ui.getByText('Retry'));
    expect(mockCalls.applications.refresh).toHaveBeenCalledTimes(1);
  });

  it('forgets the chosen stage when another account signs in', () => {
    const ui = show([ava, mika]);
    fireEvent.press(ui.getByTestId('applicants-stage-shortlisted'));
    mockCurrentUserId = 77;
    ui.rerender(<JobPipelineScreen />);
    expect(ui.getByText('Ava')).toBeTruthy();
  });
});

describe('one applicant', () => {
  it('🔴 opens the applicant’s profile, and a message about this job', () => {
    const ui = show([ava]);
    fireEvent.press(ui.getByTestId('applicant-44'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/(modals)/member-profile', params: { id: '9' } });
    fireEvent.press(ui.getByTestId('applicant-message-44'));
    expect(router.push).toHaveBeenLastCalledWith({
      pathname: '/(modals)/thread', params: { recipientId: '9', name: 'Ava', context_type: 'job', context_id: '1' },
    });
  });

  it('has no Message where the community has switched messages off', () => {
    mockMessaging = false;
    expect(show([ava]).queryByTestId('applicant-message-44')).toBeNull();
  });

  it('keeps a hidden applicant hidden: no profile, no message, and not "Candidate"', () => {
    const ui = show([{ ...ava, user_id: undefined, has_cv: false, applicant: { id: 0, name: 'Candidate #3', avatar_url: null, email: null } }]);
    expect(ui.getByText('Applicant 3')).toBeTruthy();
    expect(ui.queryByTestId('applicant-44')).toBeNull();
    expect(ui.queryByTestId('applicant-message-44')).toBeNull();
    expect(ui.queryByTestId('applicant-cv-44')).toBeNull();
  });

  it('🔴 lets the employer read the whole message', () => {
    const long = `${'I have kept gardens for years. '.repeat(20)}The end.`;
    const ui = show([{ ...ava, message: long }]);
    expect(ui.getByText(long).props.numberOfLines).toBe(4);
    fireEvent.press(ui.getByText('Read more'));
    expect(ui.getByText(long).props.numberOfLines).toBeUndefined();
  });

  it('🔴 opens a CV that was sent, and says so when it cannot', async () => {
    const ui = show([ava, mika]);
    expect(ui.queryByTestId('applicant-cv-45')).toBeNull();
    await act(async () => { fireEvent.press(ui.getByTestId('applicant-cv-44')); });
    expect(openApplicationCv).toHaveBeenCalledWith(44, 'ava.pdf', expect.any(Function));

    (openApplicationCv as jest.Mock).mockRejectedValueOnce(new Error('disk'));
    await act(async () => { fireEvent.press(ui.getByTestId('applicant-cv-44')); });
    expect(mockShow).toHaveBeenCalledWith(expect.objectContaining({ description: enJobs.applicants.cvError, variant: 'danger' }));
  });

  it('says nothing when the employer cancels the CV', async () => {
    (openApplicationCv as jest.Mock).mockRejectedValueOnce(new Error('download_cancelled'));
    const ui = show([ava]);
    await act(async () => { fireEvent.press(ui.getByTestId('applicant-cv-44')); });
    expect(mockShow).not.toHaveBeenCalled();
  });

  it.each([['proposed', 'Awaiting reply'], ['declined', 'Declined'], ['completed', 'Completed']] as const)(
    '🔴 says when, how long and what kind of interview it is, also when %s', (status, words) => {
      const ui = show([{ ...ava, status: 'interview', stage: 'interview', interview: { ...interview, status } }]);
      expect(ui.getByText(/2999.*30 minutes · Phone call/)).toBeTruthy();
      expect(ui.getByText('Call me')).toBeTruthy();
      expect(ui.getByText(words)).toBeTruthy();
    },
  );

  it('says what was offered, from when, and by when an answer is needed', () => {
    const ui = show([{ ...ava, status: 'offer', stage: 'offer', offer }]);
    expect(ui.getByText('£14.50 an hour · Starts 1 Sept 2999')).toBeTruthy();
    expect(ui.getByText('Answer needed by 20 Jul 2999')).toBeTruthy();
  });
});

describe('the next step', () => {
  it('moves one stage on, telling the server where the applicant stood', async () => {
    const ui = show([ava]);
    await act(async () => { fireEvent.press(ui.getByTestId('applicant-next-44')); });
    expect(updateJobApplication).toHaveBeenCalledWith(44, { status: 'screening', expected_status: 'pending' });
    expect(mockCalls.applications.refresh).toHaveBeenCalledTimes(1);
  });

  it('moves to any other early stage from More', async () => {
    const ui = show([ava]);
    await more(ui, 44, 'Add to shortlist');
    expect(updateJobApplication).toHaveBeenCalledWith(44, { status: 'shortlisted', expected_status: 'pending' });
  });

  it('sends only one move for a double tap', async () => {
    const ui = show([ava]);
    await act(async () => {
      fireEvent.press(ui.getByTestId('applicant-next-44'));
      fireEvent.press(ui.getByTestId('applicant-next-44'));
    });
    expect(updateJobApplication).toHaveBeenCalledTimes(1);
  });

  it('🔴 never moves to Interview, Offer or Accepted without the real thing', () => {
    const ui = show([{ ...mika, status: 'interview', stage: 'interview', interview: { ...interview, status: 'completed' } }]);
    expect(ui.getByText('Send offer')).toBeTruthy();
    fireEvent.press(ui.getByTestId('applicant-more-45'));
    expect(ui.queryByLabelText('Accept applicant')).toBeNull();
    expect(ui.queryByLabelText('Interview')).toBeNull();
    expect(ui.queryByLabelText('Offer')).toBeNull();
    expect(ui.getByLabelText('Schedule interview')).toBeTruthy();
    expect(ui.getByLabelText('Reject')).toBeTruthy();
  });

  it('🔴 where offers are off, accepting by hand asks first and says what it does not do', async () => {
    mockJobConfig = { 'jobs.enable_offers': false, 'jobs.enable_interview_scheduling': false };
    const ui = show([mika]);
    expect(ui.queryByText('Send offer')).toBeNull();
    fireEvent.press(ui.getByTestId('applicant-next-45'));
    expect(updateJobApplication).not.toHaveBeenCalled();
    expect(ui.getByText(/stays open until you mark it as filled, and no time credits are sent/)).toBeTruthy();
    await act(async () => { fireEvent.press(ui.getByTestId('confirm')); });
    expect(updateJobApplication).toHaveBeenCalledWith(45, { status: 'accepted', expected_status: 'shortlisted' });
  });

  it('asks before rejecting', async () => {
    const ui = show([ava]);
    await more(ui, 44, 'Reject');
    expect(updateJobApplication).not.toHaveBeenCalled();
    await act(async () => { fireEvent.press(ui.getByTestId('confirm')); });
    expect(updateJobApplication).toHaveBeenCalledWith(44, { status: 'rejected', expected_status: 'pending' });
  });

  it.each(['accepted', 'rejected', 'withdrawn'] as const)('offers no decision once %s', (status) => {
    const ui = show([{ ...ava, status, stage: status }]);
    expect(ui.getByText('Ava')).toBeTruthy();
    expect(ui.queryByTestId('applicant-next-44')).toBeNull();
    expect(ui.queryByTestId('applicant-more-44')).toBeNull();
  });

  it('leaves interviews and offers to the person who posted the job: the server refuses anybody else', () => {
    mockCurrentUserId = 50;
    const ui = show([mika]);
    expect(ui.queryByText('Schedule interview')).toBeNull();
    fireEvent.press(ui.getByTestId('applicant-more-45'));
    expect(ui.queryByLabelText('Send offer')).toBeNull();
    expect(ui.getByLabelText('Reject')).toBeTruthy();
  });

  it('does not offer them an interview or an offer to take back either', () => {
    mockCurrentUserId = 50;
    const ui = show([{ ...mika, status: 'offer', stage: 'offer', interview, offer }]);
    fireEvent.press(ui.getByTestId('applicant-more-45'));
    expect(ui.queryByLabelText('Cancel interview')).toBeNull();
    expect(ui.queryByLabelText('Withdraw offer')).toBeNull();
    expect(ui.getByLabelText('Reject')).toBeTruthy();
  });

  it('starts no interview and no offer for a job that is filled', () => {
    const ui = show([mika], { status: 'filled' });
    expect(ui.queryByText('Schedule interview')).toBeNull();
    fireEvent.press(ui.getByTestId('applicant-more-45'));
    expect(ui.queryByLabelText('Send offer')).toBeNull();
  });

  it('cancels an interview and withdraws an offer, asking first', async () => {
    const ui = show([{ ...mika, status: 'offer', stage: 'offer', interview, offer }]);
    expect(ui.queryByTestId('applicant-next-45')).toBeNull();
    await more(ui, 45, 'Cancel interview');
    expect(cancelJobInterview).not.toHaveBeenCalled();
    await act(async () => { fireEvent.press(ui.getByTestId('confirm')); });
    expect(cancelJobInterview).toHaveBeenCalledWith(107);
    await more(ui, 45, 'Withdraw offer');
    await act(async () => { fireEvent.press(ui.getByTestId('confirm')); });
    expect(withdrawJobOffer).toHaveBeenCalledWith(99);
    expect(mockCalls.applications.refresh).toHaveBeenCalledTimes(2);
  });

  it.each(['rejected', 'withdrawn', 'expired'] as const)('🔴 offers a new offer after one that was %s', (status) => {
    const ui = show([{ ...mika, status: 'offer', stage: 'offer', offer: { ...offer, status } }]);
    fireEvent.press(ui.getByText('Send a new offer'));
    expect(ui.getByTestId('hiring-action-sheet')).toBeTruthy();
  });

  it('does not deliver an old decision after the account changed', async () => {
    let resolve!: (value: unknown) => void;
    (updateJobApplication as jest.Mock).mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    const ui = show([ava]);
    fireEvent.press(ui.getByTestId('applicant-next-44'));
    mockCurrentUserId = 77;
    ui.rerender(<JobPipelineScreen />);
    await act(async () => { resolve({ data: { message: 'Updated' } }); });
    expect(Haptics.notificationAsync).not.toHaveBeenCalled();
  });

  it('believes a move whose answer was lost only when the server shows it', async () => {
    (updateJobApplication as jest.Mock).mockRejectedValue(new ApiResponseError(0, 'Response lost'));
    (getJobApplications as jest.Mock).mockResolvedValueOnce({ data: [{ ...ava, status: 'screening', stage: 'screening' }] });
    const ui = show([ava]);
    await act(async () => { fireEvent.press(ui.getByTestId('applicant-next-44')); });
    expect(Haptics.notificationAsync).toHaveBeenCalledTimes(1);
    expect(mockShow).not.toHaveBeenCalled();

    (getJobApplications as jest.Mock).mockResolvedValueOnce({ data: [ava] });
    await act(async () => { fireEvent.press(ui.getByTestId('applicant-next-44')); });
    expect(Haptics.notificationAsync).toHaveBeenCalledTimes(1);
    expect(mockShow).toHaveBeenCalledWith(expect.objectContaining({ variant: 'danger' }));
  });

  it('fetches the list again when somebody else decided first', async () => {
    (updateJobApplication as jest.Mock).mockRejectedValueOnce(new ApiResponseError(409, 'This application changed.', undefined, 'DECISION_CONFLICT'));
    const ui = show([ava]);
    await act(async () => { fireEvent.press(ui.getByTestId('applicant-next-44')); });
    expect(mockCalls.applications.refresh).toHaveBeenCalledTimes(1);
    expect(Haptics.notificationAsync).not.toHaveBeenCalled();
  });
});

describe('the interview and offer sheet', () => {
  it('sends an interview with a time zone and a key that survives a retry', async () => {
    const ui = show([mika]);
    fireEvent.press(ui.getByText('Schedule interview'));
    expect(ui.getByText('Date')).toBeTruthy();
    expect(ui.getByText('Time')).toBeTruthy();
    fireEvent.press(ui.getByTestId('hiring-action-submit'));
    await waitFor(() => expect(proposeJobInterview).toHaveBeenCalledWith(45, expect.objectContaining({
      scheduled_at: expect.stringMatching(/T\d\d:\d\d:00\.000Z$/), interview_type: 'video', duration_mins: 60, idempotency_key: 'job-key-123',
    })));
    await waitFor(() => expect(mockShow).toHaveBeenCalledWith({ title: 'Interview invitation sent', variant: 'success' }));
    expect(ui.queryByTestId('hiring-action-sheet')).toBeNull();
  });

  it('shows the server’s own reason, keeps what was typed, and fetches the list again', async () => {
    (createJobOffer as jest.Mock).mockRejectedValueOnce(new ApiResponseError(422, 'This job is already filled.', undefined, 'JOB_FILLED'));
    const ui = show([{ ...mika, interview }]);
    fireEvent.press(ui.getByText('Send offer'));
    fireEvent.changeText(ui.getByLabelText('Offer message'), 'Please join us.');
    await act(async () => { fireEvent.press(ui.getByTestId('hiring-action-submit')); });
    expect(mockShow).toHaveBeenCalledWith(expect.objectContaining({ description: 'This job is already filled.' }));
    expect(ui.getByDisplayValue('Please join us.')).toBeTruthy();
    expect(mockCalls.applications.refresh).toHaveBeenCalledTimes(1);
  });

  it('needs a message, and says so beside the field', async () => {
    const ui = show([{ ...mika, interview }]);
    fireEvent.press(ui.getByText('Send offer'));
    fireEvent.press(ui.getByTestId('hiring-action-submit'));
    expect(createJobOffer).not.toHaveBeenCalled();
    expect(ui.getByText('Add a message explaining the offer.')).toBeTruthy();
  });

  it('🔴 offers pay in the job’s currency, else the community’s, by the job’s period', async () => {
    const ui = show([{ ...mika, interview }]);
    fireEvent.press(ui.getByText('Send offer'));
    fireEvent.changeText(ui.getByLabelText('Offer message'), 'Please join us.');
    fireEvent.changeText(ui.getByLabelText('Pay (optional)'), '14,50');
    await act(async () => { fireEvent.press(ui.getByTestId('hiring-action-submit')); });
    expect(createJobOffer).toHaveBeenCalledWith(45, {
      message: 'Please join us.', salary_offered: 14.5, salary_currency: 'GBP', salary_type: 'hourly', start_date: null, idempotency_key: 'job-key-123',
    });
  });

  it('🔴 for a timebank job says which credits leave the balance, and asks for no pay', () => {
    const ui = show([{ ...mika, interview }], { type: 'timebank', time_credits: 3 });
    fireEvent.press(ui.getByText('Send offer'));
    expect(ui.getByText('When Mika accepts, this leaves your balance: 3 time credits.')).toBeTruthy();
    expect(ui.queryByLabelText('Pay (optional)')).toBeNull();
  });

  it('asks for no pay for a voluntary job', () => {
    const ui = show([{ ...mika, interview }], { type: 'volunteer' });
    fireEvent.press(ui.getByText('Send offer'));
    expect(ui.queryByLabelText('Pay (optional)')).toBeNull();
    expect(ui.queryByText(/leaves your balance/)).toBeNull();
  });

  it('stacks its buttons at large text', () => {
    const dimensions = jest.spyOn(ReactNative, 'useWindowDimensions').mockReturnValue({ width: 360, height: 800, scale: 1, fontScale: 2 });
    try {
      const ui = show([mika]);
      fireEvent.press(ui.getByText('Schedule interview'));
      expect(ui.getByTestId('hiring-action-cancel')).toHaveStyle({ flexBasis: '100%' });
      expect(ui.getByTestId('hiring-action-submit')).toHaveStyle({ flexBasis: '100%' });
    } finally {
      dimensions.mockRestore();
    }
  });
});
