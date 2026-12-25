// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { render, fireEvent, waitFor, act } from '@testing-library/react-native';
import * as ReactNative from 'react-native';

jest.mock('@/lib/observability/report', () => ({ reportException: jest.fn() }));

// --- Mocks ---
let mockOpportunityId = '10';
let mockDeclineNoteRequired = false;
let mockUserId = 7;
let mockTenantId = 2;

jest.mock('expo-router', () => ({
  useFocusEffect: jest.fn(),
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn() },
  useLocalSearchParams: () => ({ id: mockOpportunityId }),
  useNavigation: () => ({ setOptions: jest.fn() }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      const map: Record<string, string> = {
        'detail.title': 'Opportunity Details',
        'detail.organisation': 'Organisation',
        'detail.about': 'About this opportunity',
        'detail.invalidId': 'Invalid opportunity ID.',
        'detail.notFound': 'Opportunity not found.',
        'myShifts.cancelConfirmTitle': 'Cancel this shift?',
        'myShifts.cancelConfirmMessage': 'Your place will be released for someone else.',
        'common:errors.loadFailedTitle': "Couldn't load this",
        'common:buttons.retry': 'Retry',
        'detail.goBack': 'Go Back',
        'expressInterest': 'Express Interest',
        'interestSent': 'Interest Sent',
        'interestSentTitle': 'Interest sent',
        'interestSentMessage': 'The organisation will be in touch.',
        'interestError': 'Failed to send interest.',
        'interestNoAnswer': 'We could not confirm the result. Your application may already have been sent.',
        'share': 'Share',
        'opportunityEyebrow': 'Volunteer opportunity',
        'yourOpportunity': 'Your opportunity',
        'ownerOpportunityTitle': 'Owner view',
        'ownerOpportunityHint': 'Applications are handled from organiser tools.',
        'applyToVolunteer': 'Apply to volunteer',
        'applications.heading': 'Applications',
        'applications.approve': 'Approve',
        'applications.decline': 'Decline',
        'applications.approvedTitle': 'Application approved',
        'applications.approvedMessage': 'The volunteer has been approved.',
        'coverMessageHint': 'Add a note.',
        'coverMessagePlaceholder': 'Tell the organiser…',
        'applicationSubmitted': 'Application submitted',
        'applicationSubmittedHint': 'The organiser can review it.',
        'noDescription': 'No description.',
        'signInRequiredTitle': 'Sign in required',
        'signInRequiredMessage': 'Sign in to apply.',
        'shifts': 'Shifts',
        'shiftDateUnavailable': 'Shift',
        'shiftSpots': opts ? `${String(opts.count ?? 0)} spots available` : '0 spots available',
        'shiftCapacity': opts ? `${String(opts.count ?? 0)} signed up` : '0 signed up',
        'signUpForShift': 'Sign up for shift',
        'shiftSignupTitle': 'Shift joined',
        'shiftSignupMessage': 'You joined the shift.',
        'shiftSignupError': 'Could not sign up.',
        'shiftCancelledTitle': 'Shift cancelled',
        'shiftCancelledMessage': 'You are no longer signed up for this shift.',
        'myShifts.confirmed': 'Confirmed',
        'myShifts.cancel': 'Cancel shift',
        'myShifts.cancelError': 'Could not cancel this shift.',
        'myShifts.dateUnknown': 'Date unavailable',
        'shiftMove.title': 'Move to this shift?',
        'shiftMove.message': opts
          ? `You are signed up for ${String(opts.date ?? '')}. Signing up for this shift takes you off that one.`
          : 'Move?',
        'shiftMove.confirm': 'Move me',
        'common:buttons.cancel': 'Cancel',
        'meta.location': 'Location',
        'meta.commitment': 'Commitment',
        'meta.starts': 'Starts',
        'meta.ends': 'Ends',
        'meta.spots': 'Spots',
        'meta.posted': 'Posted',
        'remote': 'Remote',
        'skills': 'Skills Needed',
        'status.open': 'Open',
        'status.filled': 'Filled',
        'status.closed': 'Closed',
        'deadline': opts ? `Deadline: ${String(opts.date ?? '')}` : 'Deadline',
        'hoursPerWeek': opts ? `${String(opts.hours ?? 0)} hrs/week` : '0 hrs/week',
        'spots': opts ? `${String(opts.count ?? 0)} spots available` : '0 spots available',
        'common:errors.alertTitle': 'Error',
        'common:back': 'Back',
        'volunteeringVolunteer:waitlist.join': 'Join waiting list',
        'volunteeringVolunteer:waitlist.joinLabel': 'Join the waiting list',
        'volunteeringVolunteer:waitlist.onList': opts ? `You are number ${String(opts.position ?? '')} on the waiting list` : 'On the waiting list',
        'volunteeringVolunteer:waitlist.viewAll': 'Waiting lists',
        'volunteeringVolunteer:waitlist.leave': 'Leave waiting list',
        'volunteeringVolunteer:waitlist.leaveLabel': 'Leave the waiting list',
        'volunteeringVolunteer:waitlist.leaveConfirmTitle': 'Leave this waiting list?',
        'volunteeringVolunteer:waitlist.leaveConfirmMessage': 'You will lose your place in the queue.',
        'volunteeringVolunteer:waitlist.joinedTitle': 'You are on the waiting list',
        'volunteeringVolunteer:waitlist.joinedBody': 'We will tell you if a place comes free.',
        'volunteeringVolunteer:waitlist.joinError': 'Could not add you to the waiting list.',
        'volunteeringVolunteer:waitlist.leftTitle': 'You have left the waiting list',
      };
      return map[key] ?? key;
    },
    i18n: { language: 'en' },
  }),
}));

jest.mock('@/lib/hooks/useTenant', () => ({
  usePrimaryColor: () => '#6366f1',
  useTenant: () => ({ hasFeature: () => true, tenant: { id: mockTenantId, slug: 'hour-timebank', volunteering_config: { 'volunteering.require_org_note_on_decline': mockDeclineNoteRequired } } }),
}));

jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({
    bg: '#ffffff',
    surface: '#f8f9fa',
    text: '#000000',
    textSecondary: '#666666',
    textMuted: '#999999',
    border: '#dddddd',
    borderSubtle: '#eeeeee',
    error: '#e53e3e',
    success: '#22c55e',
    warning: '#f59e0b',
  }),
}));

jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => ({ isAuthenticated: true, user: { id: mockUserId } }),
}));

const mockUseApi = jest.fn();
const mockHandleVolunteerApplication = jest.fn();
jest.mock('@/lib/hooks/useApi', () => ({
  useApi: (...args: unknown[]) => mockUseApi(...args),
}));

jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn().mockResolvedValue(undefined),
  ImpactFeedbackStyle: { Light: 'light' },
}));

jest.mock('@/lib/haptics', () => ({
  impactAsync: jest.fn().mockResolvedValue(undefined),
  notificationAsync: jest.fn().mockResolvedValue(undefined),
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success', Error: 'error' },
}));

jest.mock('@expo/vector-icons', () => ({
  Ionicons: 'View',
}));

jest.mock('@/lib/api/volunteering', () => ({
  getOpportunity: jest.fn(),
  expressInterest: jest.fn().mockResolvedValue(undefined),
  getOpportunityApplications: jest.fn(),
  handleVolunteerApplication: (...args: unknown[]) => mockHandleVolunteerApplication(...args),
  signUpForShift: jest.fn().mockResolvedValue({ data: {} }),
  cancelShiftSignup: jest.fn().mockResolvedValue(undefined),
  getMyShifts: jest.fn(() => {
    factoryCalls.push('myShifts');
    return Promise.resolve({ data: { items: [], cursor: null, has_more: false } });
  }),
}));

const mockJoinWaitlist = jest.fn();
const mockLeaveWaitlist = jest.fn();
jest.mock('@/lib/api/volunteeringVolunteer', () => ({
  ...jest.requireActual('@/lib/api/volunteeringVolunteer'),
  getMyWaitlists: jest.fn(() => {
    factoryCalls.push('myWaitlists');
    return Promise.resolve({ data: [] });
  }),
  joinWaitlist: (...args: unknown[]) => mockJoinWaitlist(...args),
  leaveWaitlist: (...args: unknown[]) => mockLeaveWaitlist(...args),
}));

/**
 * Which API the screen's `useApi` factory reached for. `useApi` is mocked, so it
 * never runs the factory itself — the tests below run it once to tell the four
 * `useApi` call sites apart, which is what lets one of them return the member's
 * own shifts while the others return the opportunity.
 */
const factoryCalls: string[] = [];

/**
 * Records the confirmation instead of auto-running it. The load-bearing
 * assertion in these tests is that pressing "Sign up for shift" on a SECOND
 * shift does not call the API until the member has agreed to being moved.
 */
const mockConfirm = jest.fn();
jest.mock('@/components/ui/useConfirm', () => ({
  useConfirm: () => ({
    confirm: (opts: unknown) => mockConfirm(opts),
    confirmDialog: null,
  }),
}));

jest.mock('@/components/ui/Avatar', () => 'View');
jest.mock('@/components/ui/LoadingSpinner', () => () => null);
jest.mock('@/components/ui/BottomSheet', () => {
  const React = require('react');
  const { View } = require('react-native');
  return ({ children, visible }: { children: React.ReactNode; visible: boolean }) =>
    visible ? <View testID="volunteer-apply-sheet">{children}</View> : null;
});

const mockShowToast = jest.fn();
jest.mock('@/components/ui/AppToast', () => ({
  // Stable references so screens that put `show` in a useCallback/useEffect
  // dependency array don't re-run their effects on every render.
  useAppToast: () => ({ show: mockShowToast, hide: jest.fn(), isToastVisible: false }),
}));

// --- Tests ---

import VolunteeringDetailScreen from './volunteering-detail';
import { cancelShiftSignup, expressInterest, getMyShifts, getOpportunity, signUpForShift } from '@/lib/api/volunteering';
import { ApiResponseError } from '@/lib/api/client';

const defaultApiState = { data: null, isLoading: false, error: null, refresh: jest.fn() };

beforeEach(() => {
  // The shifts below are in August 2026. Fixed, or the tests change as the days pass.
  jest.spyOn(Date, 'now').mockReturnValue(new Date('2026-07-15T12:00:00Z').getTime());
  mockOpportunityId = '10';
  mockDeclineNoteRequired = false;
  mockUserId = 7;
  mockTenantId = 2;
  mockUseApi.mockReturnValue(defaultApiState);
  mockHandleVolunteerApplication.mockResolvedValue({ data: {} });
  jest.clearAllMocks();
  jest.mocked(getMyShifts).mockImplementation(() => {
    factoryCalls.push('myShifts');
    return Promise.resolve({ data: { items: [], cursor: null, has_more: false } });
  });
});

const mockOpportunity = {
  id: 10,
  title: 'Community Garden Volunteer',
  description: 'Help tend the community garden every Saturday morning.',
  status: 'open' as const,
  is_active: true,
  is_remote: false,
  location: 'Dublin, Ireland',
  hours_per_week: 3,
  commitment: 'Weekly',
  deadline: '2026-08-01T00:00:00Z',
  spots_available: 5,
  skills_needed: ['Gardening', 'Teamwork'],
  organisation: { id: 4, name: 'Green Spaces Dublin', avatar: null },
  organization: { id: 4, name: 'Green Spaces Dublin', logo_url: null },
  created_at: '2026-05-01T00:00:00Z',
  shifts: [
    {
      id: 1,
      start_time: '2026-08-02T09:00:00Z',
      end_time: '2026-08-02T11:00:00Z',
      capacity: 5,
      signup_count: 0,
      spots_available: 5,
    },
  ],
};

describe('VolunteeringDetailScreen', () => {
  it('renders without crashing when data is loaded', () => {
    mockUseApi.mockReturnValueOnce({ data: { data: mockOpportunity }, isLoading: false, error: null, refresh: jest.fn() });

    const { toJSON } = render(<VolunteeringDetailScreen />);
    expect(toJSON()).toBeTruthy();
  });

  it('renders a loading spinner when the API is loading', () => {
    mockUseApi.mockReturnValueOnce({ data: null, isLoading: true, error: null, refresh: jest.fn() });

    const { toJSON } = render(<VolunteeringDetailScreen />);
    expect(toJSON()).toBeTruthy();
  });

  it('renders the opportunity title when loaded', () => {
    mockUseApi.mockReturnValueOnce({ data: { data: mockOpportunity }, isLoading: false, error: null, refresh: jest.fn() });

    const { getByText } = render(<VolunteeringDetailScreen />);
    expect(getByText('Community Garden Volunteer')).toBeTruthy();
  });

  it('renders the Open status badge', () => {
    mockUseApi.mockReturnValueOnce({ data: { data: mockOpportunity }, isLoading: false, error: null, refresh: jest.fn() });

    const { getByText } = render(<VolunteeringDetailScreen />);
    expect(getByText('Open')).toBeTruthy();
  });

  it('renders the organisation name', () => {
    mockUseApi.mockReturnValueOnce({ data: { data: mockOpportunity }, isLoading: false, error: null, refresh: jest.fn() });

    const { getByText } = render(<VolunteeringDetailScreen />);
    expect(getByText('Green Spaces Dublin')).toBeTruthy();
  });

  it('renders the description text', () => {
    mockUseApi.mockReturnValueOnce({ data: { data: mockOpportunity }, isLoading: false, error: null, refresh: jest.fn() });

    const { getByText } = render(<VolunteeringDetailScreen />);
    expect(getByText('Help tend the community garden every Saturday morning.')).toBeTruthy();
  });

  it('renders the Express Interest button', () => {
    mockUseApi.mockReturnValueOnce({ data: { data: mockOpportunity }, isLoading: false, error: null, refresh: jest.fn() });

    const { getByText } = render(<VolunteeringDetailScreen />);
    expect(getByText('Express Interest')).toBeTruthy();
  });

  it('opens the express interest form in a bottom sheet', () => {
    mockUseApi.mockReturnValue({ data: { data: mockOpportunity }, isLoading: false, error: null, refresh: jest.fn() });

    const { getByPlaceholderText, getByTestId, getByText } = render(<VolunteeringDetailScreen />);

    fireEvent.press(getByText('Express Interest'));

    expect(getByTestId('volunteer-apply-sheet')).toBeTruthy();
    expect(getByPlaceholderText(/Tell the organiser/)).toBeTruthy();
  });

  it('stacks identity, shift and application actions at large text', () => {
    const dimensions = jest.spyOn(ReactNative, 'useWindowDimensions').mockReturnValue({ width: 360, height: 800, scale: 1, fontScale: 2 });
    mockUseApi.mockReturnValue({ data: { data: mockOpportunity }, isLoading: false, error: null, refresh: jest.fn() });
    const screen = render(<VolunteeringDetailScreen />);

    expect(screen.getByTestId('volunteer-hero-identity').props.className).not.toContain('flex-row');
    expect(screen.getByTestId('volunteer-shift-1-header').props.className).not.toContain('flex-row');
    fireEvent.press(screen.getByText('Express Interest'));
    expect(screen.getByTestId('volunteer-apply-actions').props.className).not.toContain('flex-row');
    dimensions.mockRestore();
  });

  it('does not show the apply action for owner-managed opportunities', () => {
    mockUseApi.mockReturnValueOnce({
      data: { data: { ...mockOpportunity, is_owner: true } },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { getByText, queryByText } = render(<VolunteeringDetailScreen />);

    expect(getByText('Your opportunity')).toBeTruthy();
    expect(queryByText('Express Interest')).toBeNull();
  });

  it('does not send conflicting owner decisions before the first decision completes', async () => {
    mockUseApi.mockReturnValue({ data: { data: {
      ...mockOpportunity, is_owner: true,
      items: [{ id: 55, status: 'pending', user: { id: 12, name: 'Maya Patel' }, shift: null }],
    } }, isLoading: false, error: null, refresh: jest.fn() });
    let resolve!: () => void;
    mockHandleVolunteerApplication.mockImplementationOnce(() => new Promise<void>((done) => { resolve = done; }));
    const screen = render(<VolunteeringDetailScreen />);
    const approve = screen.getByText('Approve');
    const decline = screen.getByText('Decline');
    act(() => {
      fireEvent.press(approve);
      fireEvent.press(decline);
    });
    expect(mockHandleVolunteerApplication).toHaveBeenCalledTimes(1);
    expect(mockHandleVolunteerApplication).toHaveBeenCalledWith(55, 'approve');
    await act(async () => { resolve(); });
  });

  it('sends the decision note and retains it when declining fails', async () => {
    mockDeclineNoteRequired = true;
    mockUseApi.mockReturnValue({ data: { data: {
      ...mockOpportunity, is_owner: true,
      items: [{ id: 55, status: 'pending', user: { id: 12, name: 'Maya Patel' }, shift: null }],
    } }, isLoading: false, error: null, refresh: jest.fn() });
    mockHandleVolunteerApplication.mockRejectedValueOnce(new Error('Offline'));
    const screen = render(<VolunteeringDetailScreen />);
    expect(screen.getByText('applications.decisionNoteRequired')).toBeTruthy();
    fireEvent.press(screen.getByText('Decline'));
    expect(mockHandleVolunteerApplication).not.toHaveBeenCalled();
    fireEvent.changeText(screen.getByLabelText('applications.decisionNoteLabel'), 'Please apply for the next session.');
    await act(async () => { fireEvent.press(screen.getByText('Decline')); });
    expect(mockHandleVolunteerApplication).toHaveBeenCalledWith(55, 'decline', 'Please apply for the next session.');
    expect(screen.getByLabelText('applications.decisionNoteLabel').props.value).toBe('Please apply for the next session.');
    await act(async () => { fireEvent.press(screen.getByText('Decline')); });
    expect(mockHandleVolunteerApplication).toHaveBeenCalledTimes(2);
  });

  it('allows owners to approve pending applications', async () => {
    const ownerOpportunity = { ...mockOpportunity, is_owner: true };
    const applicationsApiRefresh = jest.fn();
    mockUseApi
      .mockReturnValueOnce({ data: { data: ownerOpportunity }, isLoading: false, error: null, refresh: jest.fn() })
      .mockReturnValueOnce({
        data: {
          data: {
            items: [
              {
                id: 55,
                status: 'pending',
                message: 'I can help every Saturday.',
                user: { id: 12, name: 'Maya Patel', email: 'maya@example.test', avatar_url: null },
                shift: null,
                created_at: '2026-06-01T10:00:00Z',
              },
            ],
            cursor: null,
            has_more: false,
          },
        },
        isLoading: false,
        error: null,
        refresh: applicationsApiRefresh,
      });

    const { getByText } = render(<VolunteeringDetailScreen />);

    expect(getByText('Applications')).toBeTruthy();
    expect(getByText('Maya Patel')).toBeTruthy();
    fireEvent.press(getByText('Approve'));

    await waitFor(() => {
      expect(mockHandleVolunteerApplication).toHaveBeenCalledWith(55, 'approve');
      expect(applicationsApiRefresh).toHaveBeenCalled();
      expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({
        title: 'Application approved',
        description: 'The volunteer has been approved.',
        variant: 'success',
      }));
    });
  });

  it('does not show shift sign-up before the application is approved', () => {
    mockUseApi.mockReturnValueOnce({ data: { data: mockOpportunity }, isLoading: false, error: null, refresh: jest.fn() });

    const { queryByText } = render(<VolunteeringDetailScreen />);

    expect(queryByText('Sign up for shift')).toBeNull();
  });

  /** 🔴 S4-06 / S4-28. A failed request used to fetch the WHOLE list as a fallback and then say "not found". */
  it('shows a load error with a retry instead of "not found" when the request fails', () => {
    const refresh = jest.fn();
    mockUseApi.mockReturnValue({ data: null, isLoading: false, error: 'Network down', refresh });

    const { getByTestId, getByText, queryByText } = render(<VolunteeringDetailScreen />);
    expect(getByTestId('volunteering-detail-error')).toBeTruthy();
    expect(getByText('Network down')).toBeTruthy();
    expect(queryByText('Opportunity not found.')).toBeNull();
    fireEvent.press(getByText('Retry'));
    expect(refresh).toHaveBeenCalled();
  });

  /** S4-07. A refresh with data already on screen must not replace it with a spinner. */
  it('keeps the loaded opportunity on screen while refreshing', () => {
    mockUseApi.mockReturnValue({ data: { data: mockOpportunity }, isLoading: true, error: null, refresh: jest.fn() });

    const { getByText } = render(<VolunteeringDetailScreen />);
    expect(getByText('Community Garden Volunteer')).toBeTruthy();
  });

  /** S4-10. Share links carry the community slug. */
  it('shares a slug-prefixed web link', async () => {
    const { Share } = require('react-native');
    const shareSpy = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
    mockUseApi.mockReturnValue({ data: { data: mockOpportunity }, isLoading: false, error: null, refresh: jest.fn() });

    const { getByLabelText } = render(<VolunteeringDetailScreen />);
    fireEvent.press(getByLabelText('Share'));

    await waitFor(() => expect(shareSpy).toHaveBeenCalledWith({
      message: expect.stringContaining('/hour-timebank/volunteering/opportunities/10'),
    }));
    shareSpy.mockRestore();
  });

  it('renders the not found state when data is null after loading', () => {
    mockUseApi.mockReturnValueOnce({ data: null, isLoading: false, error: null, refresh: jest.fn() });

    const { getAllByText } = render(<VolunteeringDetailScreen />);
    expect(getAllByText('Opportunity not found.').length).toBeGreaterThan(0);
    expect(getAllByText('Go Back').length).toBeGreaterThan(0);
  });

  it('sends only one application when submit is pressed twice before rendering', async () => {
    mockUseApi.mockReturnValue({ data: { data: mockOpportunity }, isLoading: false, error: null, refresh: jest.fn() });
    let resolve!: () => void;
    jest.mocked(expressInterest).mockImplementationOnce(() => new Promise<{ message: string }>((done) => { resolve = () => done({ message: 'Accepted' }); }));
    const screen = render(<VolunteeringDetailScreen />);
    fireEvent.press(screen.getByText('Express Interest'));
    fireEvent.changeText(screen.getByPlaceholderText(/Tell the organiser/), 'Available Saturday.');
    const buttons = screen.getAllByText('Express Interest');
    act(() => {
      fireEvent.press(buttons[buttons.length - 1]);
      fireEvent.press(buttons[buttons.length - 1]);
    });
    expect(expressInterest).toHaveBeenCalledTimes(1);
    await act(async () => { resolve(); });
    expect(screen.queryByTestId('volunteer-apply-sheet')).toBeNull();
  });

  it('preserves the submitted note after a pending application is rejected', async () => {
    mockUseApi.mockReturnValue({ data: { data: mockOpportunity }, isLoading: false, error: null, refresh: jest.fn() });
    let reject!: (error: Error) => void;
    jest.mocked(expressInterest).mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
    const screen = render(<VolunteeringDetailScreen />);
    fireEvent.press(screen.getByText('Express Interest'));
    fireEvent.changeText(screen.getByPlaceholderText(/Tell the organiser/), 'Available Saturday.');
    const buttons = screen.getAllByText('Express Interest');
    fireEvent.press(buttons[buttons.length - 1]);
    expect(screen.queryByText('Application submitted')).toBeNull();
    expect(screen.getByPlaceholderText(/Tell the organiser/).props.editable).toBe(false);
    await act(async () => { reject(new Error('Offline')); });
    expect(screen.getByPlaceholderText(/Tell the organiser/).props.value).toBe('Available Saturday.');
    expect(screen.getByPlaceholderText(/Tell the organiser/).props.editable).toBe(true);
    const retry = screen.getAllByText('Express Interest');
    await act(async () => { fireEvent.press(retry[retry.length - 1]); });
    await waitFor(() => expect(screen.queryByTestId('volunteer-apply-sheet')).toBeNull());
    expect(expressInterest).toHaveBeenLastCalledWith(10, 'Available Saturday.');
  });

  it.each([0, 409])('confirms an existing application after apply returns status %s', async (status) => {
    mockUseApi.mockReturnValue({ data: { data: mockOpportunity }, isLoading: false, error: null, refresh: jest.fn() });
    jest.mocked(expressInterest).mockRejectedValueOnce(new ApiResponseError(status, status === 0 ? 'timeout' : 'already applied'));
    jest.mocked(getOpportunity).mockResolvedValueOnce({
      data: { ...mockOpportunity, has_applied: true, application: { id: 81, status: 'pending' } },
    });
    const screen = render(<VolunteeringDetailScreen />);
    fireEvent.press(screen.getByText('Express Interest'));
    fireEvent.changeText(screen.getByPlaceholderText(/Tell the organiser/), 'Available after work.');
    const buttons = screen.getAllByText('Express Interest');
    fireEvent.press(buttons[buttons.length - 1]);

    await waitFor(() => expect(getOpportunity).toHaveBeenCalledWith(10));
    expect(screen.queryByTestId('volunteer-apply-sheet')).toBeNull();
    expect(screen.getByText('Application submitted')).toBeTruthy();
    expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'success' }));
  });

  it('keeps the application draft when submit and verification are both unavailable', async () => {
    mockUseApi.mockReturnValue({ data: { data: mockOpportunity }, isLoading: false, error: null, refresh: jest.fn() });
    jest.mocked(expressInterest).mockRejectedValueOnce(new ApiResponseError(0, 'timeout'));
    jest.mocked(getOpportunity).mockRejectedValueOnce(new ApiResponseError(0, 'offline'));
    const screen = render(<VolunteeringDetailScreen />);
    fireEvent.press(screen.getByText('Express Interest'));
    fireEvent.changeText(screen.getByPlaceholderText(/Tell the organiser/), 'Please retain this note.');
    const buttons = screen.getAllByText('Express Interest');
    fireEvent.press(buttons[buttons.length - 1]);

    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({
      description: expect.stringContaining('may already have been sent'),
      variant: 'danger',
    })));
    expect(screen.getByPlaceholderText(/Tell the organiser/).props.value).toBe('Please retain this note.');
    expect(screen.getByPlaceholderText(/Tell the organiser/).props.editable).toBe(true);
  });

  it('does not apply an old account submission result to a replacement session', async () => {
    mockUseApi.mockReturnValue({ data: { data: mockOpportunity }, isLoading: false, error: null, refresh: jest.fn() });
    let resolve!: () => void;
    jest.mocked(expressInterest).mockImplementationOnce(() => new Promise<{ message: string }>((done) => { resolve = () => done({ message: 'Accepted' }); }));
    const screen = render(<VolunteeringDetailScreen />);
    fireEvent.press(screen.getByText('Express Interest'));
    const buttons = screen.getAllByText('Express Interest');
    fireEvent.press(buttons[buttons.length - 1]);
    await waitFor(() => expect(expressInterest).toHaveBeenCalledTimes(1));

    mockUserId = 99;
    screen.rerender(<VolunteeringDetailScreen />);
    await act(async () => { resolve(); });

    expect(screen.queryByText('Application submitted')).toBeNull();
    expect(screen.getByText('Express Interest')).toBeTruthy();
    expect(mockShowToast).not.toHaveBeenCalledWith(expect.objectContaining({ variant: 'success' }));
  });

  it.each(['declined', 'withdrawn'])('allows a fresh application after the previous one was %s', async (status) => {
    mockUseApi.mockReturnValue({ data: { data: { ...mockOpportunity, has_applied: false, application: { id: 44, status } } }, isLoading: false, error: null, refresh: jest.fn() });
    const screen = render(<VolunteeringDetailScreen />);
    expect(screen.queryByText('Application submitted')).toBeNull();
    fireEvent.press(screen.getByText('Express Interest'));
    fireEvent.changeText(screen.getByPlaceholderText(/Tell the organiser/), 'My availability has changed.');
    const buttons = screen.getAllByText('Express Interest');
    fireEvent.press(buttons[buttons.length - 1]);
    await waitFor(() => expect(expressInterest).toHaveBeenCalledWith(10, 'My availability has changed.'));
  });

  it('does not carry a submitted application into another opportunity', async () => {
    mockUseApi.mockReturnValue({ data: { data: mockOpportunity }, isLoading: false, error: null, refresh: jest.fn() });
    const screen = render(<VolunteeringDetailScreen />);
    fireEvent.press(screen.getByText('Express Interest'));
    const buttons = screen.getAllByText('Express Interest');
    await act(async () => { fireEvent.press(buttons[buttons.length - 1]); });
    expect(screen.getByText('Application submitted')).toBeTruthy();
    mockOpportunityId = '11';
    mockUseApi.mockReturnValue({ data: { data: { ...mockOpportunity, id: 11 } }, isLoading: false, error: null, refresh: jest.fn() });
    screen.rerender(<VolunteeringDetailScreen />);
    expect(screen.queryByText('Application submitted')).toBeNull();
    expect(screen.getByText('Express Interest')).toBeTruthy();
  });

  it('submits an interest note for an open opportunity', async () => {
    mockUseApi.mockReturnValue({ data: { data: mockOpportunity }, isLoading: false, error: null, refresh: jest.fn() });

    const { getAllByText, getByPlaceholderText, getByText } = render(<VolunteeringDetailScreen />);

    fireEvent.press(getByText('Express Interest'));
    fireEvent.changeText(getByPlaceholderText(/Tell the organiser/), 'Happy to help on Saturday mornings.');
    const expressButtons = getAllByText('Express Interest');
    fireEvent.press(expressButtons[expressButtons.length - 1]);

    await waitFor(() => {
      expect(expressInterest).toHaveBeenCalledWith(10, 'Happy to help on Saturday mornings.');
      expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({
        title: 'Interest sent',
        description: 'The organisation will be in touch.',
        variant: 'success',
      }));
    });
  });

  it('signs up for a shift from the detail page', async () => {
    mockUseApi.mockReturnValue({
      data: {
        data: {
          ...mockOpportunity,
          has_applied: true,
          application: { id: 44, status: 'approved' },
        },
      },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { getByText } = render(<VolunteeringDetailScreen />);

    fireEvent.press(getByText('Sign up for shift'));

    await waitFor(() => {
      expect(signUpForShift).toHaveBeenCalledWith(1, null);
      expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({
        title: 'Shift joined',
        description: 'You joined the shift.',
        variant: 'success',
      }));
    });
  });

  it('confirms a shift signup from the schedule after its response is lost', async () => {
    approvedOpportunityWithMyShift(null);
    jest.mocked(signUpForShift).mockRejectedValueOnce(new ApiResponseError(0, 'Network unavailable'));
    jest.mocked(getOpportunity).mockResolvedValue({
      data: { ...mockOpportunity, application: { id: 44, status: 'approved', shift_id: 1 } },
    });
    const screen = render(<VolunteeringDetailScreen />);

    fireEvent.press(screen.getAllByText('Sign up for shift')[0]);

    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Shift joined',
      variant: 'success',
    })));
  });
  /**
   * 🔴 Walked on a device on 2026-08-23 and it was wrong.
   *
   * A volunteer can hold exactly ONE shift per opportunity — the server stores the
   * sign-up as `vol_applications.shift_id`, a single column — but every shift card
   * looked identical, including the one the member had just joined, and signing up
   * for a second shift silently dropped them from the first while the toast said
   * "Shift joined — You have signed up for this shift". Measured: `shift_id` went
   * 65 → 66 and Monday's card went back to "4 spots available".
   *
   * These three tests pin the three halves of the repair: the held shift is marked
   * and offers a cancel; a second sign-up asks first; and it does nothing until the
   * member agrees.
   */
  function approvedOpportunityWithMyShift(myShiftId: number | null, shiftError: string | null = null) {
    const opportunity = {
      ...mockOpportunity,
      has_applied: true,
      application: { id: 44, status: 'approved' },
      shifts: [
        { id: 1, start_time: '2026-08-24T09:00:00Z', end_time: '2026-08-24T11:00:00Z', capacity: 4, signup_count: 0, spots_available: 4 },
        { id: 2, start_time: '2026-08-26T09:00:00Z', end_time: '2026-08-26T11:00:00Z', capacity: 4, signup_count: 0, spots_available: 4 },
      ],
    };

    const myShifts = myShiftId === null
      ? { data: { items: [], cursor: null, has_more: false } }
      : {
          data: {
            items: [{
              id: myShiftId,
              opportunity_id: 10,
              opportunity_title: 'Community Garden Volunteer',
              location: null,
              application_id: 44,
              start_time: '2026-08-24T09:00:00Z',
              end_time: '2026-08-24T11:00:00Z',
              capacity: 4,
              signup_count: 1,
              spots_available: 3,
            }],
            cursor: null,
            has_more: false,
          },
        };

    mockUseApi.mockImplementation((factory: unknown) => {
      factoryCalls.length = 0;
      try {
        void (factory as () => unknown)();
      } catch {
        // A mocked API can throw; only which one was reached matters here.
      }
      const isMyShifts = factoryCalls[0] === 'myShifts';
      return {
        data: isMyShifts ? myShifts : { data: opportunity },
        isLoading: false,
        error: isMyShifts ? shiftError : null,
        refresh: jest.fn(),
      };
    });
  }

  it('does not submit two different shifts while the first signup is pending', async () => {
    approvedOpportunityWithMyShift(null);
    let resolve!: () => void;
    jest.mocked(signUpForShift).mockImplementationOnce(() => new Promise((done) => {
      resolve = () => done({ data: { shift_id: 1, message: 'Joined' } });
    }));
    const screen = render(<VolunteeringDetailScreen />);
    const buttons = screen.getAllByText('Sign up for shift');
    act(() => {
      fireEvent.press(buttons[0]);
      fireEvent.press(buttons[1]);
    });
    expect(signUpForShift).toHaveBeenCalledTimes(1);
    await act(async () => { resolve(); });
  });

  it('does not offer shift changes when the current registration lookup failed', () => {
    approvedOpportunityWithMyShift(null, 'Offline');
    const screen = render(<VolunteeringDetailScreen />);
    expect(screen.queryByText('Sign up for shift')).toBeNull();
    expect(screen.getByText('Retry')).toBeTruthy();
    expect(signUpForShift).not.toHaveBeenCalled();
    approvedOpportunityWithMyShift(1);
    screen.rerender(<VolunteeringDetailScreen />);
    fireEvent.press(screen.getByText('Sign up for shift'));
    expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Move to this shift?' }));
    expect(signUpForShift).not.toHaveBeenCalled();
  });

  it('marks the shift the member is on and offers to cancel it, not to join it again', () => {
    approvedOpportunityWithMyShift(1);

    const { getByTestId, getAllByText } = render(<VolunteeringDetailScreen />);

    // Shift 1 is theirs: confirmed chip plus a cancel action.
    expect(getByTestId('shift-mine-1')).toBeTruthy();
    expect(getByTestId('shift-cancel-1')).toBeTruthy();
    // Shift 2 is not, so it keeps the join action — and there is only one of those.
    expect(getAllByText('Sign up for shift')).toHaveLength(1);
  });

  it('cancels the held shift and says so', async () => {
    approvedOpportunityWithMyShift(1);

    const { getByTestId } = render(<VolunteeringDetailScreen />);

    fireEvent.press(getByTestId('shift-cancel-1'));
    // S4-16: releasing a place is destructive, so nothing happens until the member agrees.
    expect(cancelShiftSignup).not.toHaveBeenCalled();
    expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Cancel this shift?', variant: 'danger' }));
    const options = mockConfirm.mock.calls[0][0] as { onConfirm: () => Promise<void> };
    await act(async () => {
      await options.onConfirm();
    });

    await waitFor(() => {
      expect(cancelShiftSignup).toHaveBeenCalledWith(1);
      expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({
        title: 'Shift cancelled',
        variant: 'success',
      }));
    });
  });

  it('confirms a cancelled shift from the schedule after its response is lost', async () => {
    approvedOpportunityWithMyShift(1);
    jest.mocked(cancelShiftSignup).mockRejectedValueOnce(new ApiResponseError(0, 'Network unavailable'));
    jest.mocked(getOpportunity).mockResolvedValue({
      data: { ...mockOpportunity, application: { id: 44, status: 'approved', shift_id: null } },
    });
    const screen = render(<VolunteeringDetailScreen />);

    fireEvent.press(screen.getByTestId('shift-cancel-1'));
    const options = mockConfirm.mock.calls[0][0] as { onConfirm: () => Promise<void> };
    await act(async () => { await options.onConfirm(); });

    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Shift cancelled',
      variant: 'success',
    })));
  });

  it('will not move a member off their shift without asking first', async () => {
    approvedOpportunityWithMyShift(1);

    const { getByText } = render(<VolunteeringDetailScreen />);

    fireEvent.press(getByText('Sign up for shift'));

    // The whole point: nothing has happened yet.
    expect(signUpForShift).not.toHaveBeenCalled();
    expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Move to this shift?',
      message: expect.stringContaining('Signing up for this shift takes you off that one'),
    }));

    // …and the message names the shift they would lose, not the one they are joining.
    const options = mockConfirm.mock.calls[0][0] as { message: string; onConfirm: () => Promise<void> };
    // Day-first: this asserted 'Aug 24' back when dateLocale() could return a
    // bare 'en', which Intl renders as US English.
    expect(options.message).toContain('24 Aug');

    await act(async () => {
      await options.onConfirm();
    });

    expect(signUpForShift).toHaveBeenCalledWith(2, 1);
  });

  // Gap M3: a full shift was a dead end on the phone — the sign-up button was offered,
  // the server refused it, and there was no way to wait for a place.
  function approvedOpportunityWithFullShift(onList: boolean) {
    const opportunity = {
      ...mockOpportunity,
      has_applied: true,
      application: { id: 44, status: 'approved' },
      shifts: [
        { id: 9, start_time: '2026-08-24T09:00:00Z', end_time: '2026-08-24T11:00:00Z', capacity: 4, signup_count: 4, spots_available: 0 },
      ],
    };
    const waitlists = {
      data: onList
        ? [{
            id: 3,
            position: 2,
            status: 'waiting',
            notified_at: null,
            shift: { id: 9, start_time: '2026-08-24T09:00:00Z', end_time: '2026-08-24T11:00:00Z', capacity: 4 },
            opportunity: { id: 10, title: 'Community Garden Volunteer' },
            organization: { id: 4, name: 'Green Spaces Dublin' },
            joined_at: '2026-08-01T00:00:00Z',
          }]
        : [],
    };
    mockUseApi.mockImplementation((factory: unknown) => {
      factoryCalls.length = 0;
      try {
        void (factory as () => unknown)();
      } catch {
        // only which API was reached matters
      }
      const which = factoryCalls[0];
      return {
        data: which === 'myWaitlists' ? waitlists : which === 'myShifts' ? { data: { items: [], cursor: null, has_more: false } } : { data: opportunity },
        isLoading: false,
        error: null,
        refresh: jest.fn(),
      };
    });
  }

  it('offers the waiting list on a full shift instead of a sign-up the server would refuse', async () => {
    approvedOpportunityWithFullShift(false);
    mockJoinWaitlist.mockResolvedValue({ data: { id: 3, position: 1 } });

    const { getByTestId, queryByText } = render(<VolunteeringDetailScreen />);

    expect(queryByText('Sign up for shift')).toBeNull();
    fireEvent.press(getByTestId('shift-waitlist-join-9'));

    await waitFor(() => {
      expect(mockJoinWaitlist).toHaveBeenCalledWith(9);
      expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({
        title: 'You are on the waiting list',
        variant: 'success',
      }));
    });
  });

  it('shows the member their place on the waiting list and asks before they leave it', async () => {
    approvedOpportunityWithFullShift(true);
    mockLeaveWaitlist.mockResolvedValue(undefined);

    const { getByTestId, getByText, queryByTestId } = render(<VolunteeringDetailScreen />);

    expect(getByText('You are number 2 on the waiting list')).toBeTruthy();
    expect(queryByTestId('shift-waitlist-join-9')).toBeNull();

    fireEvent.press(getByTestId('shift-waitlist-leave-9'));
    expect(mockLeaveWaitlist).not.toHaveBeenCalled();
    expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Leave this waiting list?' }));

    const opts = mockConfirm.mock.calls[0][0] as { onConfirm: () => void };
    await act(async () => { opts.onConfirm(); });
    expect(mockLeaveWaitlist).toHaveBeenCalledWith(9);
  });

  it('🔴 offers nothing on a shift that has already begun', () => {
    jest.spyOn(Date, 'now').mockReturnValue(new Date('2026-08-02T09:30:00Z').getTime());
    mockUseApi.mockReturnValue({
      data: { data: { ...mockOpportunity, has_applied: true, application: { id: 21, status: 'approved', shift_id: null } } },
      isLoading: false, error: null, refresh: jest.fn(),
    });
    const { getByText, queryByText } = render(<VolunteeringDetailScreen />);
    expect(getByText('shiftPast')).toBeTruthy();
    expect(queryByText('Sign up for shift')).toBeNull();
  });

  it('🔴 tells an accepted volunteer they are accepted, not that the organiser has yet to look', () => {
    mockUseApi.mockReturnValue({
      data: { data: { ...mockOpportunity, has_applied: true, application: { id: 21, status: 'approved', shift_id: null } } },
      isLoading: false, error: null, refresh: jest.fn(),
    });
    const { getByText, queryByText, queryByTestId } = render(<VolunteeringDetailScreen />);
    expect(getByText('applicationApprovedTitle')).toBeTruthy();
    expect(queryByText('The organiser can review it.')).toBeNull();
    expect(queryByTestId('volunteer-apply-footer')).toBeNull();
  });

  it('closes a role the day after its last day', () => {
    mockUseApi.mockReturnValue({
      data: { data: { ...mockOpportunity, shifts: [], end_date: '2026-07-14T00:00:00Z' } }, isLoading: false, error: null, refresh: jest.fn(),
    });
    const { getAllByText, queryByText } = render(<VolunteeringDetailScreen />);
    // The tag, and the button in place of "Express Interest".
    expect(getAllByText('Closed')).toHaveLength(2);
    expect(queryByText('Express Interest')).toBeNull();
  });

  it('keeps a role open past its last day while a shift is still to come', () => {
    mockUseApi.mockReturnValue({
      data: { data: { ...mockOpportunity, end_date: '2026-07-14T00:00:00Z' } }, isLoading: false, error: null, refresh: jest.fn(),
    });
    expect(render(<VolunteeringDetailScreen />).getByText('Express Interest')).toBeTruthy();
  });
});
