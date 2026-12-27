// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import * as ReactNative from 'react-native';
import i18n from 'i18next';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

import enJobs from '@/locales/en/jobs.json';
import type { JobVacancy } from '@/lib/api/jobs';

jest.mock('@/lib/observability/report', () => ({ reportException: jest.fn() }));

let mockSearchParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn(), setOptions: jest.fn() }),
  useFocusEffect: jest.fn(),
  router: { replace: jest.fn(), push: jest.fn(), back: jest.fn(), canGoBack: jest.fn(() => true) },
  useLocalSearchParams: () => mockSearchParams,
}));

let mockUserId = 21;
let mockTenant: Record<string, unknown> = {};
jest.mock('@/lib/hooks/useTenant', () => ({
  useTenant: () => ({ tenant: mockTenant, hasFeature: () => true, hasModule: () => true }),
  usePrimaryColor: () => '#6366f1',
}));
jest.mock('@/lib/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: mockUserId } }) }));

jest.mock('@/lib/api/jobs', () => ({
  createJob: jest.fn(),
  generateJobDescription: jest.fn(),
  getJobDetail: jest.fn(),
  updateJob: jest.fn(),
}));

const mockGuard = jest.fn();
jest.mock('@/lib/hooks/useUnsavedChangesGuard', () => ({ useUnsavedChangesGuard: (options: unknown) => mockGuard(options) }));
jest.mock('@/lib/haptics', () => ({
  notificationAsync: jest.fn().mockResolvedValue(undefined),
  impactAsync: jest.fn().mockResolvedValue(undefined),
  ImpactFeedbackStyle: { Light: 'light' },
  selectionAsync: jest.fn().mockResolvedValue(undefined),
  NotificationFeedbackType: { Success: 'success' },
}));
jest.mock('@/components/events/EventDateTimeField', () => require('@/lib/test/eventDateTimeFieldMock'));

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

import NewJobRoute from './new-job';
import { createJob, generateJobDescription, getJobDetail, updateJob } from '@/lib/api/jobs';
import { ApiResponseError } from '@/lib/api/client';
import { router } from 'expo-router';

/** Copied from the server's answer to GET /v2/jobs/{id} (CONTRACT.md, SERVER-POSTINGS). */
const job = {
  id: 301, title: 'Garden helper', description: 'Help in the garden.', type: 'timebank', commitment: 'part_time', location: 'Riverside', is_remote: false,
  category: 'Community', skills_required: 'Planning, Support', skills: ['Planning', 'Support'], hours_per_week: 8, time_credits: 4,
  contact_email: 'jobs@example.org', contact_phone: '+1 555 123 4567', salary_min: null, salary_max: null, salary_currency: 'EUR', salary_type: null, salary_negotiable: false,
  blind_hiring: false, tagline: 'Helpful team', video_url: null, company_size: '51-200', benefits: ['Mentoring'], deadline: '2099-07-01T00:00:00.000000Z',
  status: 'open', moderation_status: 'approved', can_manage: true, views_count: 3, applications_count: 0, is_featured: false, created_at: '2026-12-01T09:00:00.000000Z',
  creator: { id: 21, name: 'Ava', avatar_url: null }, organization: null,
} as JobVacancy;
const paidJob = { ...job, type: 'paid', time_credits: null, salary_min: 30000, salary_max: 36000, salary_currency: 'USD', salary_type: 'annual' } as JobVacancy;

type Ui = ReturnType<typeof render>;
const typeIn = (ui: Ui, label: string, text: string) => fireEvent.changeText(ui.getByLabelText(label), text);
const press = async (ui: Ui, label: string) => { await act(async () => { fireEvent.press(ui.getByRole('button', { name: label })); }); };
const valueOf = (ui: Ui, label: string) => ui.getByLabelText(label).props.value;
const isDirty = () => mockGuard.mock.calls.at(-1)?.[0].isDirty;
const sent = (call = 0) => (createJob as jest.Mock).mock.calls[call][0];

/** Title and description: all a voluntary job needs. */
function filled(): Ui {
  const ui = render(<NewJobRoute />);
  typeIn(ui, 'Title', 'Community coordinator');
  typeIn(ui, 'Description', 'Run the weekly sessions.');
  return ui;
}
async function editing(saved: JobVacancy = job): Promise<Ui> {
  mockSearchParams = { id: '301' };
  (getJobDetail as jest.Mock).mockResolvedValue({ data: saved });
  const ui = render(<NewJobRoute />);
  await waitFor(() => expect(ui.getByDisplayValue(saved.title)).toBeTruthy());
  return ui;
}

beforeAll(() => { i18n.addResourceBundle('en', 'jobs', enJobs, true, true); });
beforeEach(() => {
  jest.clearAllMocks();
  mockSearchParams = {};
  mockUserId = 21;
  mockTenant = { id: 2, slug: 'hour-timebank', currency: 'GBP', ai_descriptions: { jobs: true }, job_config: {} };
  (router.canGoBack as jest.Mock).mockReturnValue(true);
  (createJob as jest.Mock).mockReset().mockResolvedValue({ data: { ...job, type: 'volunteer' } });
  (updateJob as jest.Mock).mockReset().mockResolvedValue({ data: job });
  (getJobDetail as jest.Mock).mockReset();
  (generateJobDescription as jest.Mock).mockReset().mockResolvedValue({ data: { description: 'A generated text.' } });
});

describe('posting a job', () => {
  it('posts a voluntary job and opens its page', async () => {
    const ui = filled();
    await press(ui, 'Create job');
    expect(sent()).toMatchObject({
      title: 'Community coordinator', description: 'Run the weekly sessions.', type: 'volunteer', commitment: 'flexible', status: 'open',
      deadline: null, time_credits: null, salary_min: null, salary_max: null,
    });
    expect(router.replace).toHaveBeenCalledWith({ pathname: '/(modals)/job-detail', params: { id: '301' } });
    expect(mockShow).not.toHaveBeenCalled();
  });

  it('says beside the fields what is missing, and sends nothing', async () => {
    const ui = render(<NewJobRoute />);
    expect(ui.queryByText('Add a title.')).toBeNull();
    await press(ui, 'Create job');
    expect(ui.getByText('Add a title.')).toBeTruthy();
    expect(ui.getByText('Add a description.')).toBeTruthy();
    expect(createJob).not.toHaveBeenCalled();
    typeIn(ui, 'Title', 'Community coordinator');
    expect(ui.queryByText('Add a title.')).toBeNull();
  });

  it('shows the notice of a community that approves jobs first', async () => {
    (createJob as jest.Mock).mockResolvedValue({
      data: { ...job, status: 'draft', moderation_status: 'pending_review' }, meta: { notice: 'Your job is waiting for approval.' },
    });
    const ui = filled();
    await press(ui, 'Create job');
    expect(mockShow).toHaveBeenCalledWith(expect.objectContaining({ description: 'Your job is waiting for approval.' }));
  });

  it('keeps a draft, and says that nobody sees it yet', async () => {
    const ui = filled();
    await press(ui, 'Save as draft');
    expect(sent()).toMatchObject({ status: 'draft' });
    expect(mockShow).toHaveBeenCalledWith(expect.objectContaining({ title: 'Draft saved' }));
  });

  it('keeps what was typed after a refusal, and sends the same again', async () => {
    (createJob as jest.Mock).mockRejectedValueOnce(new ApiResponseError(422, 'Please review the job.'));
    const ui = filled();
    typeIn(ui, 'Location', 'Riverside');
    await press(ui, 'Create job');
    expect(router.replace).not.toHaveBeenCalled();
    expect(valueOf(ui, 'Location')).toBe('Riverside');
    expect(isDirty()).toBe(true);
    await press(ui, 'Create job');
    expect(sent(1)).toEqual(sent(0));
    expect(router.replace).toHaveBeenCalled();
  });

  it('puts the server’s complaint beside the field it names', async () => {
    (createJob as jest.Mock).mockRejectedValueOnce(new ApiResponseError(422, 'At most 100 credits.', undefined, 'VALIDATION_INVALID_VALUE', 'time_credits'));
    const ui = filled();
    fireEvent.press(ui.getByLabelText('Timebank'));
    typeIn(ui, 'Time credits', '500');
    await press(ui, 'Create job');
    expect(ui.getByText('At most 100 credits.')).toBeTruthy();
    typeIn(ui, 'Time credits', '50');
    expect(ui.queryByText('At most 100 credits.')).toBeNull();
  });

  it('uses the same key when the answer was lost, and a new one after a change', async () => {
    (createJob as jest.Mock)
      .mockRejectedValueOnce(new ApiResponseError(0, 'The request result is unknown.'))
      .mockRejectedValueOnce(new ApiResponseError(422, 'Please review the job.'));
    const ui = filled();
    await press(ui, 'Create job');
    await press(ui, 'Create job');
    typeIn(ui, 'Title', 'Corrected title');
    await press(ui, 'Create job');
    expect(sent(0).idempotency_key.length).toBeGreaterThanOrEqual(8);
    expect(sent(1).idempotency_key).toBe(sent(0).idempotency_key);
    expect(sent(2).idempotency_key).not.toBe(sent(0).idempotency_key);
  });

  it('posts once for a double press', async () => {
    const ui = filled();
    await act(async () => {
      fireEvent.press(ui.getByRole('button', { name: 'Create job' }));
      fireEvent.press(ui.getByRole('button', { name: 'Create job' }));
    });
    expect(createJob).toHaveBeenCalledTimes(1);
  });

  it('locks the form while it is being sent', async () => {
    let reject!: (reason: unknown) => void;
    (createJob as jest.Mock).mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
    const ui = filled();
    await press(ui, 'Create job');
    expect(ui.getByLabelText('Paid').props.accessibilityState.disabled).toBe(true);
    expect(ui.getByLabelText('Title').props.isDisabled ?? ui.getByLabelText('Title').props.editable === false).toBe(true);
    await act(async () => { reject(new ApiResponseError(422, 'Please review the job.')); });
    expect(ui.getByLabelText('Paid').props.accessibilityState.disabled).toBe(false);
  });

  it('leaves the next person alone when somebody else has signed in meanwhile', async () => {
    let resolve!: (value: unknown) => void;
    (createJob as jest.Mock).mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    const ui = filled();
    await press(ui, 'Create job');
    mockUserId = 99;
    ui.rerender(<NewJobRoute />);
    await act(async () => { resolve({ data: { id: 654 } }); });
    expect(router.replace).not.toHaveBeenCalled();
    expect(valueOf(ui, 'Title')).toBe('');
  });

  it('asks before leaving only when something was typed', () => {
    const ui = render(<NewJobRoute />);
    expect(isDirty()).toBe(false);
    expect(mockGuard.mock.calls.at(-1)?.[0].title).toBe('Discard this job posting?');
    typeIn(ui, 'Location', 'Riverside');
    expect(isDirty()).toBe(true);
    typeIn(ui, 'Location', '');
    expect(isDirty()).toBe(false);
  });

  it('puts paired fields under each other at large text', () => {
    const dimensions = jest.spyOn(ReactNative, 'useWindowDimensions').mockReturnValue({ width: 360, height: 800, scale: 1, fontScale: 2 });
    const ui = render(<NewJobRoute />);
    fireEvent.press(ui.getByLabelText('Paid'));
    expect(ui.getByTestId('job-pay-range').props.className).not.toContain('flex-row');
    dimensions.mockRestore();
  });
});

describe('pay', () => {
  it('is asked only for paid jobs, in the community’s currency', () => {
    const ui = render(<NewJobRoute />);
    expect(ui.queryByLabelText('Lowest pay')).toBeNull();
    expect(ui.queryByLabelText('Time credits')).toBeNull();
    fireEvent.press(ui.getByLabelText('Paid'));
    expect(valueOf(ui, 'Currency')).toBe('GBP');
    expect(ui.queryByLabelText('Time credits')).toBeNull();
  });

  it('needs both amounts, or pay that is negotiable', async () => {
    const ui = filled();
    fireEvent.press(ui.getByLabelText('Paid'));
    typeIn(ui, 'Lowest pay', '30000');
    await press(ui, 'Create job');
    expect(ui.getByText('Fill in both amounts, or turn on “Pay is negotiable”.')).toBeTruthy();
    expect(createJob).not.toHaveBeenCalled();
    fireEvent.press(ui.getByLabelText('Pay is negotiable'));
    await press(ui, 'Create job');
    expect(sent()).toMatchObject({ type: 'paid', salary_min: 30000, salary_max: null, salary_negotiable: true });
  });

  it('refuses a lowest amount above the highest', async () => {
    const ui = filled();
    fireEvent.press(ui.getByLabelText('Paid'));
    typeIn(ui, 'Lowest pay', '55000');
    typeIn(ui, 'Highest pay', '42000');
    await press(ui, 'Create job');
    expect(ui.getByText('The lowest pay cannot be more than the highest.')).toBeTruthy();
    expect(createJob).not.toHaveBeenCalled();
  });

  it('refuses a currency that is not a three-letter code', async () => {
    const ui = filled();
    fireEvent.press(ui.getByLabelText('Paid'));
    typeIn(ui, 'Lowest pay', '10');
    typeIn(ui, 'Highest pay', '12');
    typeIn(ui, 'Currency', '£');
    await press(ui, 'Create job');
    expect(ui.getByText('Use a three-letter currency code, such as EUR or USD.')).toBeTruthy();
    typeIn(ui, 'Currency', 'usd');
    await press(ui, 'Create job');
    expect(sent()).toMatchObject({ salary_currency: 'USD' });
  });

  /** An employer offering 1,5 credits once posted a job offering 15. */
  it('reads a comma as a decimal mark', async () => {
    const ui = filled();
    typeIn(ui, 'Hours per week', '7,5');
    fireEvent.press(ui.getByLabelText('Paid'));
    typeIn(ui, 'Lowest pay', '1.500,50');
    typeIn(ui, 'Highest pay', '2000');
    fireEvent.press(ui.getByLabelText('Monthly'));
    await press(ui, 'Create job');
    expect(sent()).toMatchObject({ hours_per_week: 7.5, salary_min: 1500.5, salary_max: 2000, salary_type: 'monthly', time_credits: null });
  });

  it('asks for time credits on a timebank job, and says where they come from', async () => {
    const ui = filled();
    fireEvent.press(ui.getByLabelText('Timebank'));
    expect(ui.getByText('When somebody accepts your offer, these credits move from your balance to theirs.')).toBeTruthy();
    await press(ui, 'Create job');
    expect(ui.getByText('Enter how many time credits this job gives.')).toBeTruthy();
    typeIn(ui, 'Time credits', '0');
    await press(ui, 'Create job');
    expect(createJob).not.toHaveBeenCalled();
    typeIn(ui, 'Time credits', '1,5');
    await press(ui, 'Create job');
    expect(sent()).toMatchObject({ type: 'timebank', time_credits: 1.5 });
  });

  it('forgets the pay of a kind that was not chosen in the end', async () => {
    const ui = filled();
    fireEvent.press(ui.getByLabelText('Timebank'));
    typeIn(ui, 'Time credits', '3');
    fireEvent.press(ui.getByLabelText('Volunteer'));
    await press(ui, 'Create job');
    expect(sent()).toMatchObject({ type: 'volunteer', time_credits: null });
  });
});

describe('the closing date', () => {
  it('goes out as a plain day, and can be taken away again', async () => {
    const ui = filled();
    fireEvent.changeText(ui.getByTestId('job-closing'), '2099-01-15');
    await press(ui, 'Create job');
    expect(sent()).toMatchObject({ deadline: '2099-01-15' });
    await press(ui, 'Remove closing date');
    expect(ui.getByTestId('job-closing').props.value).toBe('');
  });

  it('cannot be in the past', async () => {
    const ui = filled();
    fireEvent.changeText(ui.getByTestId('job-closing'), '2000-01-01');
    await press(ui, 'Create job');
    expect(ui.getByText('Choose today or a later day.')).toBeTruthy();
    expect(createJob).not.toHaveBeenCalled();
  });

  it.each([
    [undefined, 'If you leave this empty, applications close after 30 days.'],
    [14, 'If you leave this empty, applications close after 14 days.'],
    [0, 'If you leave this empty, the job stays open until you close it.'],
  ])('says what an empty one means (community setting: %s)', (days, words) => {
    mockTenant.job_config = { 'jobs.default_deadline_days': days };
    const ui = render(<NewJobRoute />);
    expect(ui.getByText(words)).toBeTruthy();
    fireEvent.changeText(ui.getByTestId('job-closing'), '2099-01-15');
    expect(ui.queryByText(words)).toBeNull();
  });

  /** On an edit an empty date is not filled in by the server. */
  it('promises no closing date on an edit', async () => {
    const ui = await editing({ ...job, deadline: null });
    expect(ui.queryByText(/after 30 days/)).toBeNull();
    expect(ui.getByText('If you leave this empty, the job stays open until you close it.')).toBeTruthy();
  });
});

describe('what the community has switched off', () => {
  it('offers only its own kinds of job, and starts on one of them', async () => {
    mockTenant.job_config = { 'jobs.allow_volunteer': false, 'jobs.allow_paid': false };
    const ui = filled();
    expect(ui.queryByLabelText('Paid')).toBeNull();
    expect(ui.queryByLabelText('Volunteer')).toBeNull();
    expect(ui.getByLabelText('Timebank').props.accessibilityState.selected).toBe(true);
    typeIn(ui, 'Time credits', '2');
    await press(ui, 'Create job');
    expect(sent()).toMatchObject({ type: 'timebank' });
  });

  it('keeps the kind an existing job already has', async () => {
    mockTenant.job_config = { 'jobs.allow_timebank': false };
    const ui = await editing();
    expect(ui.getByLabelText('Timebank').props.accessibilityState.selected).toBe(true);
  });

  it('asks about hidden names only where the community allows it', async () => {
    const ui = filled();
    expect(ui.queryByLabelText('Hide applicants’ names')).toBeNull();
    await press(ui, 'Create job');
    expect(sent()).not.toHaveProperty('blind_hiring');
    ui.unmount();

    mockTenant.job_config = { 'jobs.enable_blind_hiring': true };
    const allowed = filled();
    fireEvent.press(allowed.getByLabelText('Hide applicants’ names'));
    await press(allowed, 'Create job');
    expect(sent(1)).toMatchObject({ blind_hiring: true });
  });

  it('asks about the company only for paid jobs, and only where it is used', async () => {
    const ui = filled();
    expect(ui.queryByLabelText('Company tagline')).toBeNull();
    fireEvent.press(ui.getByLabelText('Paid'));
    fireEvent.press(ui.getByLabelText('Pay is negotiable'));
    typeIn(ui, 'Company tagline', 'People first');
    typeIn(ui, 'Benefits and perks', 'Mentoring, Flexible hours');
    fireEvent.press(ui.getByLabelText('11-50'));
    await press(ui, 'Create job');
    expect(sent()).toMatchObject({ tagline: 'People first', company_size: '11-50', benefits: ['Mentoring', 'Flexible hours'] });
    ui.unmount();

    mockTenant.job_config = { 'jobs.enable_employer_branding': false };
    const without = filled();
    fireEvent.press(without.getByLabelText('Paid'));
    expect(without.queryByLabelText('Company tagline')).toBeNull();
  });
});

describe('the generated description', () => {
  it('is written from the title, the skills and the kind of job', async () => {
    const ui = render(<NewJobRoute />);
    expect(ui.getByRole('button', { name: 'Generate with AI' }).props.accessibilityState.disabled).toBe(true);
    typeIn(ui, 'Title', 'Community coordinator');
    typeIn(ui, 'Skills', 'Planning, Support');
    fireEvent.press(ui.getByLabelText(enJobs.filters.commitment.part_time));
    await press(ui, 'Generate with AI');
    expect(generateJobDescription).toHaveBeenCalledWith({ title: 'Community coordinator', skills: ['Planning', 'Support'], type: 'volunteer', commitment: 'part_time' });
    expect(valueOf(ui, 'Description')).toBe('A generated text.');
  });

  it('asks before it replaces the member’s own words', async () => {
    const ui = filled();
    await press(ui, 'Generate with AI');
    expect(generateJobDescription).not.toHaveBeenCalled();
    expect(ui.getByText('Replace your description?')).toBeTruthy();
    await act(async () => { fireEvent.press(ui.getByTestId('confirm')); });
    expect(valueOf(ui, 'Description')).toBe('A generated text.');
  });

  it('loses to words typed while it was being written', async () => {
    let resolve!: (value: unknown) => void;
    (generateJobDescription as jest.Mock).mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    const ui = render(<NewJobRoute />);
    typeIn(ui, 'Title', 'Community coordinator');
    await press(ui, 'Generate with AI');
    typeIn(ui, 'Description', 'My own words');
    await act(async () => { resolve({ data: { description: 'Too late' } }); });
    expect(valueOf(ui, 'Description')).toBe('My own words');
  });

  it.each([[undefined], [{}], [{ jobs: false }]])('is not offered when the server says %j', (flags) => {
    mockTenant.ai_descriptions = flags;
    expect(render(<NewJobRoute />).queryByText('Generate with AI')).toBeNull();
  });
});

describe('editing a job', () => {
  it('sends only what changed, and goes back to the job', async () => {
    const ui = await editing();
    expect(ui.getAllByText('Edit job').length).toBeGreaterThan(0);
    expect(ui.queryByRole('button', { name: 'Save as draft' })).toBeNull();
    expect(isDirty()).toBe(false);
    typeIn(ui, 'Title', 'Garden lead');
    expect(isDirty()).toBe(true);
    await press(ui, 'Update job');
    expect(updateJob).toHaveBeenCalledWith(301, { title: 'Garden lead' });
    expect(router.back).toHaveBeenCalled();
    expect(mockShow).toHaveBeenCalledWith(expect.objectContaining({ title: 'Saved' }));
  });

  it('opens the job when there is nothing to go back to', async () => {
    (router.canGoBack as jest.Mock).mockReturnValue(false);
    const ui = await editing();
    typeIn(ui, 'Title', 'Garden lead');
    await press(ui, 'Update job');
    expect(router.replace).toHaveBeenCalledWith({ pathname: '/(modals)/job-detail', params: { id: '301' } });
  });

  it('sends nothing when nothing changed', async () => {
    const ui = await editing();
    await press(ui, 'Update job');
    expect(updateJob).not.toHaveBeenCalled();
    expect(router.back).toHaveBeenCalled();
  });

  it('can still correct a job whose closing date has passed', async () => {
    const ui = await editing({ ...job, deadline: '2020-01-01T00:00:00.000000Z' });
    typeIn(ui, 'Title', 'Garden lead');
    await press(ui, 'Update job');
    expect(updateJob).toHaveBeenCalledWith(301, { title: 'Garden lead' });
  });

  it('can still correct an older paid job that has only one amount, but not leave it so after touching the pay', async () => {
    const ui = await editing({ ...paidJob, salary_max: null, salary_negotiable: false });
    typeIn(ui, 'Title', 'Garden lead');
    await press(ui, 'Update job');
    expect(updateJob).toHaveBeenCalledWith(301, { title: 'Garden lead' });
    (updateJob as jest.Mock).mockClear();
    ui.unmount();
    const again = await editing({ ...paidJob, salary_max: null, salary_negotiable: false });
    typeIn(again, 'Lowest pay', '31000');
    await press(again, 'Update job');
    expect(updateJob).not.toHaveBeenCalled();
  });

  it('sends a corrected job that was refused for approval again', async () => {
    const ui = await editing({ ...job, status: 'closed', moderation_status: 'rejected' });
    typeIn(ui, 'Title', 'Garden lead');
    await press(ui, 'Update job');
    expect(updateJob).toHaveBeenCalledWith(301, { title: 'Garden lead', status: 'open' });
  });

  it('keeps the job’s own currency', async () => {
    const ui = await editing(paidJob);
    expect(valueOf(ui, 'Currency')).toBe('USD');
    expect(valueOf(ui, 'Lowest pay')).toBe('30000');
  });

  it('clears the pay of a job that is no longer paid', async () => {
    const ui = await editing(paidJob);
    fireEvent.press(ui.getByLabelText('Volunteer'));
    await press(ui, 'Update job');
    expect(updateJob).toHaveBeenCalledWith(301, expect.objectContaining({ type: 'volunteer', salary_min: null, salary_max: null, salary_type: null }));
  });

  it('warns that a live job may need approval again, and shows what the server says about it', async () => {
    mockTenant.job_config = { 'jobs.moderation_enabled': true };
    (updateJob as jest.Mock).mockResolvedValue({ data: { ...job, status: 'draft', moderation_status: 'pending_review' }, meta: { notice: 'Your changes are waiting for approval.' } });
    const ui = await editing();
    typeIn(ui, 'Title', 'Garden lead');
    await press(ui, 'Update job');
    expect(ui.getByText('This may need approval again')).toBeTruthy();
    expect(updateJob).not.toHaveBeenCalled();
    await act(async () => { fireEvent.press(ui.getByTestId('confirm')); });
    expect(updateJob).toHaveBeenCalledTimes(1);
    expect(mockShow).toHaveBeenCalledWith(expect.objectContaining({ description: 'Your changes are waiting for approval.' }));
  });

  it('does not warn about a draft', async () => {
    mockTenant.job_config = { 'jobs.moderation_enabled': true };
    const ui = await editing({ ...job, status: 'draft', moderation_status: null });
    typeIn(ui, 'Title', 'Garden lead');
    await press(ui, 'Update job');
    expect(updateJob).toHaveBeenCalledTimes(1);
  });

  it('has its own words for leaving without saving', async () => {
    await editing();
    expect(mockGuard.mock.calls.at(-1)?.[0]).toMatchObject({ title: 'Leave without saving?' });
  });

  /** An empty form under a live "Update job" button would wipe the job with one press. */
  it('shows no form at all when the job did not load', async () => {
    mockSearchParams = { id: '301' };
    (getJobDetail as jest.Mock).mockRejectedValueOnce(new ApiResponseError(500, 'Server error')).mockResolvedValue({ data: job });
    const ui = render(<NewJobRoute />);
    expect(await ui.findByTestId('new-job-load-failed')).toBeTruthy();
    expect(ui.queryByText('Update job')).toBeNull();
    await act(async () => { fireEvent.press(ui.getByText('Retry')); });
    expect(ui.getByDisplayValue('Garden helper')).toBeTruthy();
  });

  it('offers no retry for a job that is not this member’s', async () => {
    mockSearchParams = { id: '301' };
    (getJobDetail as jest.Mock).mockRejectedValue(new ApiResponseError(403, 'Forbidden'));
    const ui = render(<NewJobRoute />);
    expect(await ui.findByText('Not available to you')).toBeTruthy();
    expect(ui.queryByText('Retry')).toBeNull();
  });

  it('shows no form for a job somebody else posted', async () => {
    mockSearchParams = { id: '301' };
    (getJobDetail as jest.Mock).mockResolvedValue({ data: { ...job, can_manage: false } });
    const ui = render(<NewJobRoute />);
    expect(await ui.findByText('Not available to you')).toBeTruthy();
    expect(ui.queryByText('Update job')).toBeNull();
  });

  it('starts again for another job', async () => {
    const ui = await editing();
    typeIn(ui, 'Title', 'Unsaved title');
    (getJobDetail as jest.Mock).mockResolvedValue({ data: { ...job, id: 302, title: 'Second job' } });
    mockSearchParams = { id: '302' };
    ui.rerender(<NewJobRoute />);
    await waitFor(() => expect(ui.getByDisplayValue('Second job')).toBeTruthy());
    expect(ui.queryByDisplayValue('Unsaved title')).toBeNull();
    expect(isDirty()).toBe(false);
  });
});
