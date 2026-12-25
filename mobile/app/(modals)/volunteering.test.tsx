// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import * as ReactNative from 'react-native';
import { act, fireEvent, render, screen as shown, waitFor } from '@testing-library/react-native';

// --- Mocks ---

jest.mock('@/lib/observability/report', () => ({ reportException: jest.fn() }));

let mockParams: Record<string, string> = {};
/** The last screen that asked to know when it is shown and left. */
const mockFocus: { enter?: () => void | (() => void); leave?: () => void } = {};
let mockTenant: Record<string, unknown> = {};
let mockFeaturesOff: string[] = [];
/*
  The real sheet renders through heroui's portal, which react-test-renderer does not mount.
  Same stand-in as chat/exchange-detail/group-detail use, so the sheet's CONTENTS are
  assertable and `visible` is still honoured.
*/
jest.mock('@/components/ui/BottomSheet', () => {
  const React = require('react');
  const { View } = require('react-native');
  return ({ visible, children }: { visible: boolean; children?: React.ReactNode }) =>
    visible ? <View>{children}</View> : null;
});

const mockGetOpportunityShifts = jest.fn();
const mockRequestShiftSwap = jest.fn();
const mockReserveShiftSwapRequestOperation = jest.fn();
const mockCompleteShiftSwapRequestOperation = jest.fn();

jest.mock('@/lib/shiftSwapRequestOperation', () => ({
  reserveShiftSwapRequestOperation: (...args: unknown[]) => mockReserveShiftSwapRequestOperation(...args),
  completeShiftSwapRequestOperation: (...args: unknown[]) => mockCompleteShiftSwapRequestOperation(...args),
}));

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn() },
  useLocalSearchParams: () => mockParams,
  useNavigation: () => ({ setOptions: jest.fn() }),
  // BottomSheet (used by the swap sheet) defers its own state on focus.
  useFocusEffect: (callback: () => void | (() => void)) => {
    const React = require('react');
    React.useEffect(() => {
      mockFocus.enter = callback;
      mockFocus.leave = callback() ?? undefined;
      return () => mockFocus.leave?.();
    }, [callback]);
  },
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      const map: Record<string, string> = {
        'title': 'Volunteering',
        'subtitle': 'Find opportunities and track your hours.',
        'heroEyebrow': 'Community action',
        'searchPlaceholder': 'Search opportunities…',
        'clearSearch': 'Clear search',
        'empty': 'No opportunities found.',
        'tabs.more': 'More',
        'applied': 'Applied',
        'certificates.revoked': 'Withdrawn',
        'certificates.revokedNote': 'Your community has withdrawn this certificate.',
        'myShifts.past': 'Past shifts',
        'findOpportunities': 'Find an opportunity',
        'expenses.amountLabel': opts ? `Amount (${String(opts.currency ?? '')})` : 'Amount',
        'organisations:opportunities': opts ? `${String((opts.replace as { count?: string } | undefined)?.count ?? opts.count)} opportunities` : '',
        'tabs.opportunities': 'Opportunities',
        'tabs.applications': 'My Applications',
        'tabs.shifts': 'My Shifts',
        'tabs.swaps': 'Swaps',
        'tabs.hours': 'My Hours',
        'tabs.certificates': 'Certificates',
        'tabs.expenses': 'Expenses',
        'tabs.donations': 'Donations',
        'tabs.organisations': 'Organisations',
        'org.emptyTitle': 'No managed organisations yet',
        'org.emptyDescription': 'Register or join an approved organisation before using organiser tools.',
        'org.register': 'Browse organisations',
        'org.pendingHeading': 'Pending approval',
        'org.declinedHeading': 'Not approved',
        'org.declinedDescription': 'This registration was not approved.',
        'org.status.declined': 'Declined',
        'org.pendingDescription': 'This organisation is waiting for approval.',
        'org.walletBalance': opts ? `${String(opts.count ?? 0)}h available` : '0h available',
        'org.managerTools': 'Manager tools',
        'org.openDashboardLabel': opts ? `Open dashboard for ${String(opts.name ?? '')}` : 'Open dashboard',
        'org.manage': 'Manage',
        'org.status.pending': 'Pending',
        'org.roles.owner': 'Owner',
        'org.roles.admin': 'Admin',
        'org.roles.member': 'Member',
        'myShifts.empty': 'No confirmed shifts yet.',
        'myShifts.date': opts ? String(opts.date ?? '') : 'Date',
        'myShifts.dateUnknown': 'Date unavailable',
        'myShifts.timeRange': opts ? `${String(opts.start ?? '')}-${String(opts.end ?? '')}` : 'Time',
        'myShifts.confirmed': 'Confirmed',
        'myShifts.cancel': 'Cancel shift',
        'myShifts.cancelConfirmTitle': 'Cancel this shift?',
        'myShifts.cancelConfirmMessage': 'Your place will be released.',
        'withdrawConfirmTitle': 'Withdraw this application?',
        'withdrawConfirmMessage': 'It cannot be put back.',
        'common:buttons.cancel': 'Cancel',
        'myShifts.cancelError': 'Could not cancel this shift.',
        'shiftResultUnknown': 'We could not confirm the change. Refresh your shifts before trying again.',
        'myShifts.openOpportunityLabel': opts ? `Open opportunity for ${String(opts.title ?? '')}` : 'Open opportunity',
        'myShifts.cancelLabel': opts ? `Cancel shift for ${String(opts.title ?? '')}` : 'Cancel shift',
        'swaps.heading': 'Shift swaps',
        'swaps.description': 'Review swap requests.',
        'swaps.all': opts ? `All (${String(opts.count ?? 0)})` : 'All (0)',
        'swaps.sent': opts ? `Sent (${String(opts.count ?? 0)})` : 'Sent (0)',
        'swaps.received': opts ? `Received (${String(opts.count ?? 0)})` : 'Received (0)',
        'swaps.emptyTitle': 'No shift swaps yet',
        'swaps.sentTo': opts ? `Sent to ${String(opts.name ?? '')}` : 'Sent to',
        'swaps.sentToUnnamed': 'Sent to the volunteer on that shift (named once they agree)',
        'swaps.receivedFrom': opts ? `From ${String(opts.name ?? '')}` : 'From',
        'swaps.requested': opts ? `Requested ${String(opts.date ?? '')}` : 'Requested',
        'swaps.yourShift': 'Your shift',
        'swaps.proposedShift': 'Proposed shift',
        'swaps.theirShift': 'Their shift',
        'swaps.shiftGaveUp': 'Shift you gave up',
        'swaps.shiftNowHave': 'Shift you now have',
        'swaps.accept': 'Accept',
        'swaps.reject': 'Reject',
        'swaps.cancel': 'Cancel request',
        'swaps.acceptError': 'Could not accept this swap.',
        'swaps.rejectError': 'Could not reject this swap.',
        'swaps.cancelError': 'Could not cancel this swap.',
        'swaps.status.pending': 'Pending',
        'swaps.status.accepted': 'Accepted',
        'certificates.title': 'Volunteer certificates',
        'certificates.description': 'Generate verified certificates.',
        'certificates.generate': 'Generate certificate',
        'certificates.generateError': 'Could not generate.',
        'certificates.emptyTitle': 'No certificates yet',
        'certificates.verifiedHours': opts ? `${String(opts.count ?? 0)} verified hours` : '0 verified hours',
        'certificates.dateRange': opts ? `${String(opts.start ?? '')} - ${String(opts.end ?? '')}` : 'Date range',
        'certificates.dateUnknown': 'Date unavailable',
        'certificates.organizationHours': opts ? `${String(opts.name ?? '')}: ${String(opts.hours ?? 0)}h` : 'Org hours',
        'certificates.open': 'Open certificate',
        'certificates.openLabel': opts ? `Open certificate ${String(opts.code ?? '')}` : 'Open certificate',
        'expenses.submit': 'Submit expense',
        'expenses.submitHint': 'Submit a reimbursement request.',
        'expenses.noOrganisations': 'No organisations.',
        'expenses.validation': 'Enter expense details.',
        'expenses.submitError': 'Could not submit this expense.',
        'expenses.emptyTitle': 'No expenses yet',
        'expenses.amountPlaceholder': 'Amount',
        'expenses.currencyPlaceholder': 'EUR',
        'expenses.descriptionPlaceholder': 'Description',
        'expenses.dateUnknown': 'Date unavailable',
        'expenses.stats.claimed': 'Claimed',
        'expenses.stats.approved': 'Approved',
        'expenses.types.travel': 'Travel',
        'expenses.types.meals': 'Meals',
        'expenses.types.supplies': 'Supplies',
        'expenses.types.equipment': 'Equipment',
        'expenses.types.parking': 'Parking',
        'expenses.types.other': 'Other',
        'expenses.status.pending': 'Pending',
        'expenses.status.approved': 'Approved',
        'expenses.status.rejected': 'Rejected',
        'expenses.status.paid': 'Paid',
        'donations.activeGivingDays': 'Active giving days',
        'donations.makeDonation': 'Make a donation',
        'donations.makeDonationHint': 'Record a pledge or offline donation.',
        'donations.amountPlaceholder': 'Amount',
        'donations.messagePlaceholder': 'Optional message',
        'donations.anonymousOn': 'Anonymous',
        'donations.anonymousOff': 'Show my name',
        'donations.confirm': 'Record pledge',
        'donations.anonymous_toggle': 'Donate anonymously',
        'donations.validation': 'Enter a valid donation amount.',
        'donations.submitError': 'Could not submit this donation.',
        'swaps.ask': 'Ask to swap',
        'swaps.askTitle': 'Ask to swap this shift',
        'swaps.askBody': 'Pick the shift you would rather do.',
        'swaps.askEmpty': 'There is nobody to swap with yet.',
        'swaps.askLabel': 'Ask to swap',
        'swaps.askOptionLabel': 'Ask to swap',
        'swaps.optionsError': 'Could not load the other shifts.',
        'swaps.requestSentTitle': 'Swap request sent',
        'swaps.requestSentBody': 'We have asked the other volunteer.',
        'swaps.requestError': 'Could not send that swap request.',
        'donations.submitSuccessTitle': 'Pledge recorded',
        'donations.submitSuccess': 'Your donation has been recorded and will count towards the campaign once it is confirmed.',
        'donations.emptyTitle': 'No donations yet',
        'donations.progress': opts ? `${String(opts.percent ?? 0)}%` : '0%',
        'donations.raisedOfGoal': opts ? `${String(opts.raised ?? '')} raised of ${String(opts.goal ?? '')}` : 'Raised',
        'donations.selectCampaign': 'Choose campaign',
        'donations.selected': 'Selected',
        'donations.stats.raised': 'Raised',
        'donations.stats.donors': 'Donors',
        'donations.status.pending': 'Pending',
        'donations.status.completed': 'Completed',
        'donations.status.failed': 'Failed',
        'donations.status.refunded': 'Refunded',
        'browseOrganisations': 'Browse organisations',
        'viewOpportunity': 'View',
        'apply': 'Apply',
        'applyError': 'Could not apply.',
        'signInRequiredTitle': 'Sign in required',
        'signInRequiredMessage': 'Sign in to apply.',
        'noDescription': 'No description.',
        'deadlineShort': opts ? String(opts.date ?? '') : 'Deadline',
        'tryAgain': 'Try again',
        'noApplications': 'No applications yet.',
        'withdraw': 'Withdraw',
        'withdrawError': 'Could not withdraw.',
        'appliedOn': opts ? `Applied ${String(opts.date ?? '')}` : 'Applied',
        'applicationStatus.pending': 'Pending',
        'applicationStatus.approved': 'Approved',
        'applicationStatus.declined': 'Declined',
        'logHours': 'Log hours',
        'logHoursHint': 'Log your hours.',
        'noLoggableOrganisations': 'No organisations.',
        'hoursPlaceholder': 'Hours',
        'hoursDateLabel': 'Date you volunteered',
        'hoursDatePlaceholder': 'Date, for example 2026-06-30',
        'hoursDateInvalid': 'Enter the date as YYYY-MM-DD.',
        'hoursDateFuture': 'You cannot log hours for a date in the future.',
        'hoursLoggedTitle': 'Hours sent for checking',
        'hoursLoggedMessage': 'The organisation has to confirm your hours.',
        'hoursDescriptionPlaceholder': 'Description',
        'submitHours': 'Submit hours',
        'hoursRequired': 'Enter hours.',
        'hoursLogError': 'Could not log hours.',
        'byOrganisation': 'By organisation',
        'hoursValue': opts ? `${String(opts.count ?? 0)}h` : '0h',
        'hoursStats.verified': 'Verified',
        'hoursStats.pending': 'Pending',
        'hoursStats.declined': 'Declined',
        'remote': 'Remote',
        'status.open': 'Open',
        'status.filled': 'Filled',
        'status.closed': 'Closed',
        'deadline': opts ? `Deadline: ${String(opts.date ?? '')}` : 'Deadline',
        'hoursPerWeek': opts ? `${String(opts.hours ?? 0)} hrs/week` : '0 hrs/week',
        'common:actions.retry': 'Retry',
        'common:back': 'Back',
        'common:errors.alertTitle': 'Error',
      };
      return map[key] ?? key;
    },
    i18n: { language: 'en' },
  }),
}));

jest.mock('@/lib/hooks/useTenant', () => ({
  usePrimaryColor: () => '#6366f1',
  useTenant: () => ({ tenant: mockTenant, hasFeature: (feature: string) => !mockFeaturesOff.includes(feature) }),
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
    success: '#16a34a',
    warning: '#f59e0b',
  }),
}));

jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => ({ isAuthenticated: true }),
}));

const mockUnsavedGuard = jest.fn();
jest.mock('@/lib/hooks/useUnsavedChangesGuard', () => ({
  useUnsavedChangesGuard: (options: unknown) => mockUnsavedGuard(options),
}));

const mockUseApi = jest.fn();
jest.mock('@/lib/hooks/useApi', () => ({
  useApi: (...args: unknown[]) => mockUseApi(...args),
}));

const mockUsePaginatedApi = jest.fn();
/*
  🔴 Five of this screen's tabs moved from `useApi` to `usePaginatedApi` when they were
  given paging — applications, shifts, my organisations, expenses and donations. This file
  stubs `useApi` POSITIONALLY, one entry per hook call in declaration order, in fourteen
  separate arrays. Rather than rewrite all fourteen (and lose the ordering they encode),
  those five draw from the SAME sequence: they consume the next `mockUseApi` slot and run
  the screen's real extractor over it, so the extractors are exercised, not bypassed.

  The Opportunities list is told apart by its ARGUMENTS, not by counting: it is the only
  paginated call on this screen with no `options`, because it is the only one that is not
  gated on being signed in. Tests stub it through `mockUsePaginatedApi` as before.

  Fixtures written before paging carry no `cursor`/`has_more`; those defaults are filled in
  here rather than caught-and-ignored, so an extractor reading a genuinely missing field
  still throws.
*/
type MockPaginatedExtract = { items: unknown[]; cursor: string | null; hasMore: boolean };
/** The dependency list each auth-gated paginated call was created with, in order. */
const mockPaginatedDeps: unknown[][] = [];
const mockPaginatedOptions: { enabled?: boolean }[] = [];
const mockMutateItems = jest.fn();
const mockWithPaginationDefaults = (response: unknown): unknown => {
  if (!response || typeof response !== 'object') return response;
  const body = response as Record<string, unknown>;
  const inner = body.data;
  return {
    meta: { cursor: null, has_more: false },
    ...body,
    data: inner && typeof inner === 'object' && !Array.isArray(inner)
      ? { cursor: null, has_more: false, items: [], ...(inner as Record<string, unknown>) }
      : inner,
  };
};
jest.mock('@/lib/hooks/usePaginatedApi', () => ({
  usePaginatedApi: (
    fetchFn: unknown,
    extractor: (response: unknown) => MockPaginatedExtract,
    deps?: unknown,
    options?: unknown,
  ) => {
    if (options === undefined) {
      const list = mockUsePaginatedApi(fetchFn, extractor, deps) as { isLoading?: boolean };
      // Each answer carries the search it answers; the tests here search for nothing.
      return { response: list.isLoading ? null : { search: '' }, mutateItems: mockMutateItems, ...list };
    }
    mockPaginatedOptions.push(options as { enabled?: boolean });
    mockPaginatedDeps.push(Array.isArray(deps) ? deps : []);
    const state = mockUseApi() as { data?: unknown; isLoading?: boolean; error?: string | null; refresh?: () => void } | undefined;
    const extracted = state?.data
      ? extractor(mockWithPaginationDefaults(state.data))
      : { items: [], cursor: null, hasMore: false };
    return {
      items: extracted.items ?? [],
      response: state?.data ?? null,
      mutateItems: mockMutateItems,
      isLoading: state?.isLoading ?? false,
      isLoadingMore: false,
      error: state?.error ?? null,
      errorStatus: null,
      errorCode: null,
      hasMore: extracted.hasMore ?? false,
      loadMore: jest.fn(),
      refresh: state?.refresh ?? jest.fn(),
    };
  },
}));

jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn().mockResolvedValue(undefined),
  ImpactFeedbackStyle: { Light: 'light' },
}));

jest.mock('@react-native-community/datetimepicker', () => 'DateTimePicker');

jest.mock('@expo/vector-icons', () => ({
  Ionicons: 'View',
}));

jest.mock('@/lib/api/volunteering', () => ({
  getOpportunities: jest.fn(),
  getMyApplications: jest.fn(),
  getMyShifts: jest.fn(),
  getOpportunity: jest.fn(),
  getHoursSummary: jest.fn(),
  getMyOrganisations: jest.fn(),
  getVolunteerCertificates: jest.fn(),
  generateVolunteerCertificate: jest.fn().mockResolvedValue({ data: {} }),
  getVolunteerExpenses: jest.fn(),
  submitVolunteerExpense: jest.fn().mockResolvedValue({ data: {} }),
  getVolunteerGivingDays: jest.fn(),
  getVolunteerDonations: jest.fn(),
  submitVolunteerDonation: jest.fn().mockResolvedValue({ data: {} }),
  getOpportunityShifts: (...args: unknown[]) => mockGetOpportunityShifts(...args),
  requestShiftSwap: (...args: unknown[]) => mockRequestShiftSwap(...args),
  getShiftSwaps: jest.fn(),
  getOrganisation: jest.fn(),
  getOrganisationApplications: jest.fn(),
  getOrganisationPendingHours: jest.fn(),
  getOrganisationStats: jest.fn(),
  getOrganisationVolunteers: jest.fn(),
  getOrganisationWalletTransactions: jest.fn(),
  depositOrganisationWallet: jest.fn().mockResolvedValue({ data: {} }),
  setOrganisationAutoPay: jest.fn().mockResolvedValue({ data: {} }),
  updateOrganisation: jest.fn().mockResolvedValue({ data: {} }),
  verifyVolunteerHours: jest.fn().mockResolvedValue({ data: {} }),
  respondToShiftSwap: jest.fn().mockResolvedValue({ data: {} }),
  cancelShiftSwap: jest.fn().mockResolvedValue(undefined),
  expressInterest: jest.fn().mockResolvedValue({}),
  cancelShiftSignup: jest.fn().mockResolvedValue(undefined),
  withdrawApplication: jest.fn().mockResolvedValue({}),
  logVolunteerHours: jest.fn().mockResolvedValue({ data: {} }),
}));

jest.mock('@/components/ui/LoadingSpinner', () => () => null);
jest.mock('@/components/ui/Avatar', () => 'View');

jest.mock('@/components/ui/AppToast', () => {
  // Stable references so screens that put `show` in a useCallback/useEffect
  // dependency array don't re-run their effects on every render.
  const show = jest.fn();
  const hide = jest.fn();
  return { useAppToast: () => ({ show, hide, isToastVisible: false }) };
});

// --- Tests ---

jest.mock('@/components/ui/ConfirmDialog', () => {
  const React = require('react');
  const { Pressable, Text, View } = require('react-native');
  return {
    __esModule: true,
    default: ({ visible, title, cancelLabel, confirmLabel, cancelTestID, confirmTestID, onClose, onConfirm }: Record<string, unknown>) =>
      visible ? (
        <View>
          <Text>{title as string}</Text>
          <Pressable testID={cancelTestID as string} onPress={onClose as () => void}><Text>{cancelLabel as string}</Text></Pressable>
          <Pressable testID={confirmTestID as string} onPress={onConfirm as () => void}><Text>{confirmLabel as string}</Text></Pressable>
        </View>
      ) : null,
  };
});

import { router } from 'expo-router';
import { cancelShiftSignup, cancelShiftSwap, expressInterest, getOpportunity, logVolunteerHours, respondToShiftSwap, submitVolunteerDonation, withdrawApplication } from '@/lib/api/volunteering';
import { announceApplied } from '@/lib/volunteering/opportunityChanges';
import VolunteeringScreen from './volunteering';
import { useAppToast } from '@/components/ui/AppToast';

const defaultPaginatedState = {
  items: [],
  isLoading: false,
  isLoadingMore: false,
  error: null,
  hasMore: false,
  loadMore: jest.fn(),
  refresh: jest.fn(),
};

/** The five sections that are not in the strip open from More. */
function openFromMore(section: string) {
  fireEvent.press(shown.getByTestId('volunteering-section-tools'));
  fireEvent.press(shown.getByTestId(`volunteering-more-${section}`));
}

beforeEach(() => {
  mockTenant = { currency: 'GBP' };
  mockFeaturesOff = [];
  mockPaginatedOptions.length = 0;
  mockMutateItems.mockClear();
  mockUsePaginatedApi.mockReturnValue(defaultPaginatedState);
  // An answer with nothing in it. No answer at all counts as still loading.
  mockUseApi.mockReturnValue({
    data: { data: [] },
    isLoading: false,
    error: null,
    refresh: jest.fn(),
  });
});

const mockOpportunity = {
  id: 10,
  title: 'Garden Helper',
  description: 'Help maintain the community garden.',
  status: 'open' as const,
  is_remote: false,
  location: 'Dublin',
  hours_per_week: 3,
  deadline: null,
  skills_needed: ['Gardening'],
  organisation: { id: 5, name: 'Green Spaces' },
};

describe('VolunteeringScreen', () => {
  afterEach(() => {
    mockParams = {};
  });

  describe('tab load failures', () => {
    function stubFailure(slot: number) {
      const refresh = jest.fn();
      const emptyTop = { data: { data: [] }, isLoading: false, error: null, refresh: jest.fn() };
      const emptyNested = { data: { data: { items: [], cursor: null, has_more: false } }, isLoading: false, error: null, refresh: jest.fn() };
      const responses: Record<string, unknown>[] = [
        emptyTop,
        emptyNested,
        { data: { data: { total_verified: 0, total_pending: 0, total_declined: 0, by_organization: [], by_month: [] } }, isLoading: false, error: null, refresh: jest.fn() },
        emptyTop,
        emptyNested,
        { data: { data: { items: [], expenses: [], stats: {}, cursor: null, has_more: false } }, isLoading: false, error: null, refresh: jest.fn() },
        emptyTop,
        { data: { data: { items: [], next_cursor: null } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { swaps: [] } }, isLoading: false, error: null, refresh: jest.fn() },
      ];
      responses[slot] = { data: null, isLoading: false, error: 'Network unavailable', refresh };
      let call = 0;
      mockUseApi.mockImplementation(() => responses[call++ % responses.length]);
      return refresh;
    }

    it.each([
      ['applications', 0, 'volunteering-applications-error', 'No applications yet.'],
      ['shifts', 1, 'volunteering-shifts-error', 'No confirmed shifts yet.'],
      ['hours', 2, 'volunteering-hours-error', null],
      ['organisations', 3, 'volunteering-organisations-error', 'No managed organisations yet'],
      ['certificates', 4, 'volunteering-certificates-error', 'No certificates yet'],
      ['expenses', 5, 'volunteering-expenses-error', 'No expenses yet'],
      ['donations', 6, 'volunteering-donations-error', 'No donations yet'],
      ['swaps', 8, 'volunteering-swaps-error', 'No shift swaps yet'],
    ])('shows a retryable %s failure without claiming the result is empty', (tab, slot, testID, emptyText) => {
      const refresh = stubFailure(slot as number);
      mockParams = { tab: tab as string };
      const screen = render(<VolunteeringScreen />);

      expect(screen.getByTestId(testID as string)).toBeTruthy();
      if (emptyText) expect(screen.queryByText(emptyText as string)).toBeNull();
      fireEvent.press(screen.getByLabelText('common:buttons.retry'));
      expect(refresh).toHaveBeenCalled();
    });
  });

  it('refreshes applications after a refused withdrawal so a competing approval is shown', async () => {
    const refresh = jest.fn();
    const applicationResponse = {
      data: [{
        id: 41,
        status: 'pending',
        created_at: '2026-09-14T12:00:00Z',
        org_note: null,
        opportunity: { id: 10, title: 'Garden Helper' },
        organization: { id: 5, name: 'Green Spaces' },
      }],
      meta: { cursor: null, has_more: false },
    };
    let apiCall = 0;
    mockUseApi.mockImplementation(() => {
      const call = apiCall++ % 9;
      return {
        data: call === 0 ? applicationResponse : null,
        isLoading: false,
        error: null,
        refresh: call === 0 ? refresh : jest.fn(),
      };
    });
    jest.mocked(withdrawApplication).mockRejectedValueOnce(new Error('Application was already approved'));
    mockParams = { tab: 'applications' };
    const screen = render(<VolunteeringScreen />);

    fireEvent.press(screen.getByTestId('volunteering-withdraw-41'));
    await act(async () => {
      fireEvent.press(screen.getByTestId('volunteering-confirm-withdraw-41'));
    });

    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  });

  /*
    A link that names a tab has to land on it. This asserts the SCREEN's half of that: given
    the parameter, the donations panel is what renders. The intent mapper's half is covered
    by `nativeIntent.test.ts`, and journey 7.2 records what was measured on a device.
  */
  /*
    🔴 A recorded donation is a PLEDGE: the server stores it as `pending`, so the campaign
    totals on the same screen cannot move and the only other evidence is a row below the
    form. Measured on a device on 2026-08-24 — 201 from the server, form cleared, "raised"
    still €0.00, and nothing said so. Silence after a successful write reads as a failure.
  */
  it('tells the member when a donation pledge has been recorded', async () => {
    mockParams = { tab: 'donations' };
    const { show } = useAppToast() as unknown as { show: jest.Mock };
    const { getByText, getByTestId } = render(<VolunteeringScreen />);

    fireEvent.changeText(getByTestId('volunteering-donation-amount'), '25');
    fireEvent.press(getByText('Record pledge'));

    await waitFor(() =>
      expect(show).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Pledge recorded', variant: 'success' }),
      ),
    );
    await waitFor(() => expect(getByTestId('volunteering-donation-amount').props.value).toBe(''));
  });

  it('serializes donation taps and reuses the same intent key after a lost response', async () => {
    mockParams = { tab: 'donations' };
    let rejectFirst!: (reason: Error) => void;
    jest.mocked(submitVolunteerDonation)
      .mockReset()
      .mockReturnValueOnce(new Promise((_resolve, reject) => { rejectFirst = reject; }))
      .mockResolvedValueOnce({ data: {} as never });
    const screen = render(<VolunteeringScreen />);
    fireEvent.changeText(screen.getByTestId('volunteering-donation-amount'), '25');

    const submitButton = screen.getByText('Record pledge');
    fireEvent.press(submitButton);
    fireEvent.press(submitButton);
    expect(submitVolunteerDonation).toHaveBeenCalledTimes(1);
    const firstKey = jest.mocked(submitVolunteerDonation).mock.calls[0]?.[1];
    expect(firstKey).toEqual(expect.any(String));

    rejectFirst(new Error('response lost'));
    await waitFor(() => expect(screen.getByText('Record pledge')).toBeTruthy());
    fireEvent.press(screen.getByText('Record pledge'));
    await waitFor(() => expect(submitVolunteerDonation).toHaveBeenCalledTimes(2));
    expect(jest.mocked(submitVolunteerDonation).mock.calls[1]?.[1]).toBe(firstKey);
    await waitFor(() => expect(screen.getByTestId('volunteering-donation-amount').props.value).toBe(''));
  });

  it('keeps a donation draft across tab switches and protects route leave', async () => {
    mockParams = { tab: 'donations' };
    const screen = render(<VolunteeringScreen />);
    fireEvent.changeText(screen.getByTestId('volunteering-donation-amount'), '31.50');
    await waitFor(() => expect(mockUnsavedGuard).toHaveBeenLastCalledWith(expect.objectContaining({ isDirty: true })));

    const opportunitiesTab = screen.getAllByText('Opportunities').at(-1);
    expect(opportunitiesTab).toBeDefined();
    fireEvent.press(opportunitiesTab!);
    openFromMore('donations');

    expect(screen.getByTestId('volunteering-donation-amount').props.value).toBe('31.50');
  });

  /**
   * 🔴 Asking for a swap existed NOWHERE on the platform before 2026-08-24 — not here, not
   * on the website — because the endpoint demanded the id of the volunteer you wanted to
   * swap with, and nothing tells a member who is on which shift. The server resolves that
   * now, so these cases pin the member's half: pick a shift, never a person.
   */
  describe('asking to swap a shift', () => {
    const shiftRow = {
      id: 66,
      application_id: 240,
      opportunity_id: 128,
      opportunity_title: 'Saturday garden session',
      start_time: '2099-08-26T10:00:00Z',
      end_time: '2099-08-26T12:00:00Z',
      capacity: 1,
      signup_count: 1,
      spots_available: 0,
      location: 'Riverside',
    };

    beforeEach(() => {
      mockParams = { tab: 'shifts' };
      mockGetOpportunityShifts.mockReset();
      mockRequestShiftSwap.mockReset().mockResolvedValue({ data: { id: 9 } });
      mockReserveShiftSwapRequestOperation.mockReset().mockResolvedValue({
        storageKey: 'shift-swap-storage-key',
        key: 'shift-swap-request-key',
        createdAt: 1,
      });
      mockCompleteShiftSwapRequestOperation.mockReset().mockResolvedValue(undefined);
      (useAppToast() as unknown as { show: jest.Mock }).show.mockClear();
      mockUseApi.mockImplementation(() => ({
        data: { data: { items: [shiftRow] } },
        isLoading: false,
        error: null,
        refresh: jest.fn(),
      }));
    });

    it('offers only future shifts that somebody is actually on', async () => {
      mockGetOpportunityShifts.mockResolvedValue({
        data: [
          { id: 66, start_time: '2099-08-26T10:00:00Z', end_time: '2099-08-26T12:00:00Z', capacity: 1, signup_count: 1, spots_available: 0 },
          { id: 67, start_time: '2099-08-29T10:00:00Z', end_time: '2099-08-29T12:00:00Z', capacity: 1, signup_count: 1, spots_available: 0 },
          { id: 68, start_time: '2099-08-31T10:00:00Z', end_time: '2099-08-31T12:00:00Z', capacity: 1, signup_count: 0, spots_available: 1 },
          { id: 69, start_time: '2000-01-01T10:00:00Z', end_time: '2000-01-01T12:00:00Z', capacity: 1, signup_count: 1, spots_available: 0 },
        ],
      });

      const { getByTestId, queryByTestId } = render(<VolunteeringScreen />);
      fireEvent.press(getByTestId('shift-swap-ask-66'));

      await waitFor(() => expect(getByTestId('shift-swap-option-67')).toBeTruthy());
      // Not the member's own shift, not an empty shift (nobody to swap with), not the past.
      expect(queryByTestId('shift-swap-option-66')).toBeNull();
      expect(queryByTestId('shift-swap-option-68')).toBeNull();
      expect(queryByTestId('shift-swap-option-69')).toBeNull();
    });

    it('asks by shift and never sends a member id', async () => {
      mockGetOpportunityShifts.mockResolvedValue({
        data: [{ id: 67, start_time: '2099-08-29T10:00:00Z', end_time: '2099-08-29T12:00:00Z', capacity: 1, signup_count: 1, spots_available: 0 }],
      });
      const { show } = useAppToast() as unknown as { show: jest.Mock };

      const { getByTestId } = render(<VolunteeringScreen />);
      fireEvent.press(getByTestId('shift-swap-ask-66'));
      await waitFor(() => expect(getByTestId('shift-swap-option-67')).toBeTruthy());
      fireEvent.press(getByTestId('shift-swap-option-67'));

      await waitFor(() => expect(mockRequestShiftSwap).toHaveBeenCalledWith(
        { from_shift_id: 66, to_shift_id: 67 },
        'shift-swap-request-key',
      ));
      // 🔴 The load-bearing assertion: no counterpart id is sent, so the app never has to
      // know — and never has to show — who is on the other shift.
      expect(mockRequestShiftSwap.mock.calls[0][0]).not.toHaveProperty('to_user_id');
      // A sent request is invisible until the other person answers, so it must be said.
      expect(show).toHaveBeenCalledWith(expect.objectContaining({ title: 'Swap request sent', variant: 'success' }));
      expect(mockCompleteShiftSwapRequestOperation).toHaveBeenCalledWith(expect.objectContaining({ key: 'shift-swap-request-key' }));
    });

    it('reuses the durable request key after a lost creation response', async () => {
      mockGetOpportunityShifts.mockResolvedValue({
        data: [{ id: 67, start_time: '2099-08-29T10:00:00Z', end_time: '2099-08-29T12:00:00Z', capacity: 1, signup_count: 1, spots_available: 0 }],
      });
      const { ApiResponseError } = jest.requireActual('@/lib/api/client');
      mockRequestShiftSwap
        .mockRejectedValueOnce(new ApiResponseError(0, 'Response unavailable'))
        .mockResolvedValueOnce({ data: { id: 9 } });

      const { getByTestId } = render(<VolunteeringScreen />);
      fireEvent.press(getByTestId('shift-swap-ask-66'));
      await waitFor(() => expect(getByTestId('shift-swap-option-67')).toBeTruthy());
      fireEvent.press(getByTestId('shift-swap-option-67'));

      await waitFor(() => expect(mockRequestShiftSwap).toHaveBeenCalledTimes(2));
      expect(mockRequestShiftSwap).toHaveBeenNthCalledWith(1, { from_shift_id: 66, to_shift_id: 67 }, 'shift-swap-request-key');
      expect(mockRequestShiftSwap).toHaveBeenNthCalledWith(2, { from_shift_id: 66, to_shift_id: 67 }, 'shift-swap-request-key');
      expect(mockCompleteShiftSwapRequestOperation).toHaveBeenCalledTimes(1);
    });

    it('says so plainly when there is nobody to swap with', async () => {
      mockGetOpportunityShifts.mockResolvedValue({
        data: [{ id: 68, start_time: '2099-08-31T10:00:00Z', end_time: '2099-08-31T12:00:00Z', capacity: 2, signup_count: 0, spots_available: 2 }],
      });

      const { getByTestId } = render(<VolunteeringScreen />);
      fireEvent.press(getByTestId('shift-swap-ask-66'));

      await waitFor(() => expect(getByTestId('shift-swap-no-options')).toBeTruthy());
    });

    it('passes the server\'s own refusal on to the member', async () => {
      mockGetOpportunityShifts.mockResolvedValue({
        data: [{ id: 67, start_time: '2099-08-29T10:00:00Z', end_time: '2099-08-29T12:00:00Z', capacity: 1, signup_count: 1, spots_available: 0 }],
      });
      // A real refusal, not a plain object: describeApiError deliberately trusts only
      // ApiResponseError, so a hand-rolled shape would silently take the fallback path and
      // this test would prove nothing.
      const { ApiResponseError } = jest.requireActual('@/lib/api/client');
      mockRequestShiftSwap.mockRejectedValue(
        new ApiResponseError(409, 'A swap request already exists for these shifts', undefined, 'ALREADY_EXISTS'),
      );
      const { show } = useAppToast() as unknown as { show: jest.Mock };

      const { getByTestId } = render(<VolunteeringScreen />);
      fireEvent.press(getByTestId('shift-swap-ask-66'));
      await waitFor(() => expect(getByTestId('shift-swap-option-67')).toBeTruthy());
      fireEvent.press(getByTestId('shift-swap-option-67'));

      await waitFor(() => expect(show).toHaveBeenCalledWith(expect.objectContaining({
        description: 'A swap request already exists for these shifts',
        variant: 'danger',
      })));
    });
  });

  it('opens the tab a link asked for', () => {
    mockParams = { tab: 'donations' };
    const { getByText } = render(<VolunteeringScreen />);
    expect(getByText('Make a donation')).toBeTruthy();
  });

  it('falls back to opportunities when the link names a tab that does not exist', () => {
    mockParams = { tab: 'not-a-tab' };
    const { getByPlaceholderText } = render(<VolunteeringScreen />);
    expect(getByPlaceholderText('Search opportunities…')).toBeTruthy();
  });

  it('renders the screen title via navigation options (no crash)', () => {
    const { toJSON } = render(<VolunteeringScreen />);
    expect(toJSON()).toBeTruthy();
  });

  it('renders the search input', () => {
    const { getByPlaceholderText } = render(<VolunteeringScreen />);
    expect(getByPlaceholderText('Search opportunities…')).toBeTruthy();
  });

  it('renders empty state when no items and not loading', () => {
    const { getByText } = render(<VolunteeringScreen />);
    expect(getByText('No opportunities found.')).toBeTruthy();
  });

  it('renders opportunity cards when items are provided', () => {
    mockUsePaginatedApi.mockReturnValueOnce({
      items: [mockOpportunity],
      isLoading: false,
      isLoadingMore: false,
      error: null,
      hasMore: false,
      loadMore: jest.fn(),
      refresh: jest.fn(),
    });

    const { getByText } = render(<VolunteeringScreen />);
    expect(getByText('Garden Helper')).toBeTruthy();
    expect(getByText('Green Spaces')).toBeTruthy();
  });

  it('does not render empty state when loading', () => {
    mockUsePaginatedApi.mockReturnValueOnce({
      items: [],
      isLoading: true,
      isLoadingMore: false,
      error: null,
      hasMore: false,
      loadMore: jest.fn(),
      refresh: jest.fn(),
    });

    const { queryByText } = render(<VolunteeringScreen />);
    expect(queryByText('No opportunities found.')).toBeNull();
  });

  it('says on the card only what sets a role apart: applied, or closed because its last day has passed', () => {
    mockUsePaginatedApi.mockReturnValue({ ...defaultPaginatedState, items: [
      mockOpportunity,
      { ...mockOpportunity, id: 11, title: 'Applied role', has_applied: true },
      { ...mockOpportunity, id: 12, title: 'Ended role', end_date: '2020-01-01T00:00:00Z' },
    ] });
    const { getByTestId, getByText, queryByText, queryByTestId } = render(<VolunteeringScreen />);
    expect(queryByText('Open')).toBeNull();
    expect(queryByTestId('volunteering-opportunity-status-10')).toBeNull();
    expect(getByText('Applied')).toBeTruthy();
    expect(getByText('Closed')).toBeTruthy();
    expect(getByTestId('volunteering-opportunity-12').props.accessibilityLabel).toContain('Closed');
  });

  it('🔴 a tap on a card opens the role and never sends an application', () => {
    mockUsePaginatedApi.mockReturnValue({ ...defaultPaginatedState, items: [mockOpportunity] });
    const { getByTestId, queryByText } = render(<VolunteeringScreen />);
    fireEvent.press(getByTestId('volunteering-opportunity-10'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/(modals)/volunteering-detail', params: { id: '10' } });
    expect(expressInterest).not.toHaveBeenCalled();
    expect(queryByText('Apply')).toBeNull();
  });

  it('marks the one card when the member applies on the role page, without loading the list again', () => {
    const refresh = jest.fn();
    mockUsePaginatedApi.mockReturnValue({ ...defaultPaginatedState, refresh, items: [mockOpportunity] });
    render(<VolunteeringScreen />);
    act(() => announceApplied(10, true));
    const update = mockMutateItems.mock.calls.at(-1)?.[0] as (rows: unknown[]) => unknown[];
    expect(update([{ id: 10 }, { id: 11 }])).toEqual([{ id: 10, has_applied: true }, { id: 11 }]);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('🔴 sends a pledge in the community\'s own currency, and offers no currency box', async () => {
    jest.mocked(submitVolunteerDonation).mockReset().mockResolvedValue({ data: {} as never });
    mockParams = { tab: 'donations' };
    const { getByTestId, getByText, queryByPlaceholderText, unmount } = render(<VolunteeringScreen />);
    expect(getByText('Amount (GBP)')).toBeTruthy();
    expect(queryByPlaceholderText('EUR')).toBeNull();
    fireEvent.changeText(getByTestId('volunteering-donation-amount'), '25');
    await act(async () => { fireEvent.press(getByText('Record pledge')); });
    expect(submitVolunteerDonation).toHaveBeenCalledWith(expect.objectContaining({ amount: 25, currency: 'GBP' }), expect.any(String));
    unmount();
  });

  it('🔴 lets the server choose the currency when the community\'s is not known', async () => {
    jest.mocked(submitVolunteerDonation).mockReset().mockResolvedValue({ data: {} as never });
    mockTenant = {};
    mockParams = { tab: 'donations' };
    const { getByTestId, getByText } = render(<VolunteeringScreen />);
    fireEvent.changeText(getByTestId('volunteering-donation-amount'), '25');
    await act(async () => { fireEvent.press(getByText('Record pledge')); });
    expect(jest.mocked(submitVolunteerDonation).mock.calls[0][0]).not.toHaveProperty('currency');
  });

  it('🔴 hides the sections a community has switched off', () => {
    mockTenant = { volunteering_config: {
      'volunteering.tab_hours': false, 'volunteering.tab_swaps': false, 'volunteering.expenses_enabled': false,
    } };
    mockFeaturesOff = ['organisations'];
    const { getByTestId, queryByTestId, queryByText } = render(<VolunteeringScreen />);
    expect(queryByTestId('volunteering-section-hours')).toBeNull();
    expect(queryByText('Browse organisations')).toBeNull();
    fireEvent.press(getByTestId('volunteering-section-tools'));
    expect(getByTestId('volunteering-more-donations')).toBeTruthy();
    for (const key of ['swaps', 'expenses', 'organisations']) expect(queryByTestId(`volunteering-more-${key}`)).toBeNull();
    // Without the feature the server refuses "my organisations", so it is not asked.
    expect(mockPaginatedOptions[2]).toEqual({ enabled: false });
  });

  it('a link to a section that is switched off lands on Opportunities', async () => {
    mockTenant = { volunteering_config: { 'volunteering.tab_donations': false } };
    mockParams = { tab: 'donations' };
    const { findByTestId } = render(<VolunteeringScreen />);
    expect(await findByTestId('volunteering-search')).toBeTruthy();
  });

  it('asks for a section only once it is opened', () => {
    const { getByTestId } = render(<VolunteeringScreen />);
    // applications, shifts, organisations, expenses, donations, swaps
    expect(mockPaginatedOptions.slice(0, 6).map((options) => options.enabled)).toEqual([false, false, true, false, false, false]);
    mockPaginatedOptions.length = 0;
    fireEvent.press(getByTestId('volunteering-section-applications'));
    expect(mockPaginatedOptions.slice(0, 6).map((options) => options.enabled)).toEqual([true, false, true, false, false, false]);
  });

  it('🔴 puts the next shift first and offers nothing on a finished one', () => {
    const row = (id: number, title: string, start: string, end: string) => ({
      id, application_id: id, opportunity_id: 128, opportunity_title: title, start_time: start, end_time: end,
      capacity: 4, signup_count: 1, spots_available: 3, location: null,
    });
    mockUseApi.mockImplementation(() => ({ data: { data: { items: [
      row(3, 'Finished', '2020-01-01T10:00:00Z', '2020-01-01T12:00:00Z'),
      row(2, 'Later', '2099-03-01T10:00:00Z', '2099-03-01T12:00:00Z'),
      row(1, 'Sooner', '2099-02-01T10:00:00Z', '2099-02-01T12:00:00Z'),
    ] } }, isLoading: false, error: null, refresh: jest.fn() }));
    mockParams = { tab: 'shifts' };
    const { getAllByTestId, getByText, queryByTestId, getByTestId } = render(<VolunteeringScreen />);
    expect(getAllByTestId(/^volunteering-shift-\d+$/).map((node) => node.props.testID)).toEqual([
      'volunteering-shift-1', 'volunteering-shift-2', 'volunteering-shift-3',
    ]);
    expect(getByText('Past shifts')).toBeTruthy();
    expect(getByTestId('volunteering-cancel-shift-1')).toBeTruthy();
    expect(getByTestId('shift-code-1')).toBeTruthy();
    for (const id of ['volunteering-cancel-shift-3', 'shift-swap-ask-3', 'shift-code-3']) expect(queryByTestId(id)).toBeNull();
  });

  it('keeps the check-in code to hand after a shift ends, for signing out', () => {
    const hour = 60 * 60_000;
    mockUseApi.mockImplementation(() => ({ data: { data: { items: [{
      id: 5, application_id: 5, opportunity_id: 128, opportunity_title: 'Just over', location: null,
      start_time: new Date(Date.now() - 3 * hour).toISOString(), end_time: new Date(Date.now() - hour).toISOString(),
      capacity: 4, signup_count: 1, spots_available: 3,
    }] } }, isLoading: false, error: null, refresh: jest.fn() }));
    mockParams = { tab: 'shifts' };
    const { getByTestId, queryByTestId } = render(<VolunteeringScreen />);
    expect(getByTestId('shift-code-5')).toBeTruthy();
    expect(queryByTestId('volunteering-cancel-shift-5')).toBeNull();
  });

  it('🔴 loads an opened section again after the member has been on another page', () => {
    const refreshes = Array.from({ length: 9 }, () => jest.fn());
    let call = 0;
    mockUseApi.mockImplementation(() => ({ data: { data: [] }, isLoading: false, error: null, refresh: refreshes[call++ % 9] }));
    const { getByTestId } = render(<VolunteeringScreen />);
    fireEvent.press(getByTestId('volunteering-section-applications'));
    fireEvent.press(getByTestId('volunteering-section-opportunities'));
    expect(refreshes[0]).not.toHaveBeenCalled();
    // Away on the role's page, and back.
    act(() => { mockFocus.leave?.(); mockFocus.leave = mockFocus.enter?.() ?? undefined; });
    expect(refreshes[0]).not.toHaveBeenCalled();
    fireEvent.press(getByTestId('volunteering-section-applications'));
    expect(refreshes[0]).toHaveBeenCalledTimes(1);
  });

  it('🔴 says a certificate was withdrawn and does not offer to open it', () => {
    const certificate = (id: number, revoked_at: string | null) => ({
      id, verification_code: `CODE${id}`, verification_url: '', total_hours: 12, date_range: { start: '2026-05-01', end: '2026-05-31' },
      organizations: [], generated_at: '2026-06-01T00:00:00Z', downloaded_at: null, revoked_at,
    });
    mockUseApi.mockImplementation(() => ({
      data: { data: { items: [certificate(1, null), certificate(2, '2026-06-02T00:00:00Z')] } }, isLoading: false, error: null, refresh: jest.fn(),
    }));
    mockParams = { tab: 'certificates' };
    const { getByText, getByLabelText, queryByLabelText } = render(<VolunteeringScreen />);
    expect(getByText('Withdrawn')).toBeTruthy();
    expect(getByText('Your community has withdrawn this certificate.')).toBeTruthy();
    expect(getByLabelText('Open certificate CODE1')).toBeTruthy();
    expect(queryByLabelText('Open certificate CODE2')).toBeNull();
  });

  it('says there may be more until the last page is in', () => {
    mockUsePaginatedApi.mockReturnValue({ ...defaultPaginatedState, items: [mockOpportunity], hasMore: true });
    const { getByText } = render(<VolunteeringScreen />);
    expect(getByText('1+ opportunities')).toBeTruthy();
  });

  it('lets the card grow at 200% text instead of cutting its title', () => {
    const dimensions = jest.spyOn(ReactNative, 'useWindowDimensions').mockReturnValue({ width: 360, height: 800, scale: 1, fontScale: 2 });
    const title = 'A very long community gardening opportunity title that must remain readable';
    mockUsePaginatedApi.mockReturnValue({ ...defaultPaginatedState, items: [{ ...mockOpportunity, title }] });
    const { getByText } = render(<VolunteeringScreen />);
    expect(getByText(title).props.numberOfLines).toBeUndefined();
    dimensions.mockRestore();
  });

  it('renders managed volunteering organisations and dashboard entry points', () => {
    let apiCall = 0;
    mockUseApi.mockImplementation(() => {
      const responses = [
        { data: { data: [] }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { items: [], cursor: null, has_more: false } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { total_verified: 0, total_pending: 0, total_declined: 0, by_organization: [], by_month: [] } }, isLoading: false, error: null, refresh: jest.fn() },
        {
          data: {
            data: [{
              id: 5,
              name: 'Green Spaces',
              description: 'Community gardens and food growing.',
              status: 'approved',
              member_role: 'owner',
              balance: 14,
              logo_url: null,
            }],
          },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
        { data: { data: { items: [], cursor: null, has_more: false } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { items: [], expenses: [], stats: {}, cursor: null, has_more: false } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: [] }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { items: [], next_cursor: null } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { swaps: [] } }, isLoading: false, error: null, refresh: jest.fn() },
      ];
      const response = responses[apiCall % responses.length];
      apiCall += 1;
      return response;
    });

    const { getByText } = render(<VolunteeringScreen />);

    openFromMore('organisations');

    expect(getByText('Green Spaces')).toBeTruthy();
    expect(getByText('Community gardens and food growing.')).toBeTruthy();
    expect(getByText('14h available')).toBeTruthy();
    expect(getByText('Manage')).toBeTruthy();
  });

  it('lets approved volunteers log hours for application organisations', () => {
    let apiCall = 0;
    mockUseApi.mockImplementation(() => {
      const responses = [
        {
          data: {
            data: [{
              id: 21,
              status: 'approved',
              message: null,
              opportunity: { id: 10, title: 'Garden Helper' },
              organization: { id: 5, name: 'Green Spaces', logo_url: null },
              created_at: '2026-05-01T00:00:00Z',
            }],
          },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
        {
          data: { data: { items: [], cursor: null, has_more: false } },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
        {
          data: { data: { total_verified: 0, total_pending: 0, total_declined: 0, by_organization: [], by_month: [] } },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
        {
          data: { data: [] },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
        {
          data: { data: { items: [], cursor: null, has_more: false } },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
        {
          data: { data: { items: [], expenses: [], stats: {}, cursor: null, has_more: false } },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
        {
          data: { data: [] },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
        {
          data: { data: { items: [], next_cursor: null } },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
        {
          data: { data: { swaps: [] } },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
      ];
      const response = responses[apiCall % responses.length];
      apiCall += 1;
      return response;
    });

    const { getByText } = render(<VolunteeringScreen />);

    fireEvent.press(getByText('My Hours'));

    expect(getByText('Green Spaces')).toBeTruthy();
    expect(getByText('Log your hours.')).toBeTruthy();
  });

  it('🔴 logs a comma decimal as the number the member meant', async () => {
    // "1,5" is what a German, French, Spanish, Italian or Portuguese keypad produces.
    // `Number("1,5")` is NaN, so the form answered "Enter hours." for input the member
    // could see was valid, and the journey simply could not be completed (E/F-7).
    let apiCall = 0;
    mockUseApi.mockImplementation(() => {
      const responses = [
        {
          data: {
            data: [{
              id: 21,
              status: 'approved',
              message: null,
              opportunity: { id: 10, title: 'Garden Helper' },
              organization: { id: 5, name: 'Green Spaces', logo_url: null },
              created_at: '2026-05-01T00:00:00Z',
            }],
          },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
        { data: { data: { items: [], cursor: null, has_more: false } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { total_verified: 0, total_pending: 0, total_declined: 0, by_organization: [], by_month: [] } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: [] }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { items: [], cursor: null, has_more: false } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { items: [], expenses: [], stats: {}, cursor: null, has_more: false } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: [] }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { items: [], next_cursor: null } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { swaps: [] } }, isLoading: false, error: null, refresh: jest.fn() },
      ];
      const response = responses[apiCall % responses.length];
      apiCall += 1;
      return response;
    });

    const { getByTestId, getByText } = render(<VolunteeringScreen />);

    fireEvent.press(getByText('My Hours'));
    fireEvent.changeText(getByTestId('volunteering-hours-amount'), '1,5');
    fireEvent.press(getByText('Submit hours'));

    await waitFor(() =>
      expect(logVolunteerHours).toHaveBeenCalledWith(expect.objectContaining({ hours: 1.5 }), expect.any(String)),
    );
    await waitFor(() => expect(getByTestId('volunteering-hours-amount').props.value).toBe(''));
  });

  it('🔴 records the day the work was actually done, and says it needs checking', async () => {
    // The date was hard-coded to today with no field to change it, so a volunteer who
    // worked yesterday evening could not record it at all. And a successful log said
    // nothing — not that it worked, and not that the organisation has to confirm the
    // hours before they become time credits (E/F-6).
    let apiCall = 0;
    mockUseApi.mockImplementation(() => {
      const responses = [
        {
          data: {
            data: [{
              id: 21,
              status: 'approved',
              message: null,
              opportunity: { id: 10, title: 'Garden Helper' },
              organization: { id: 5, name: 'Green Spaces', logo_url: null },
              created_at: '2026-05-01T00:00:00Z',
            }],
          },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
        { data: { data: { items: [], cursor: null, has_more: false } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { total_verified: 0, total_pending: 0, total_declined: 0, by_organization: [], by_month: [] } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: [] }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { items: [], cursor: null, has_more: false } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { items: [], expenses: [], stats: {}, cursor: null, has_more: false } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: [] }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { items: [], next_cursor: null } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { swaps: [] } }, isLoading: false, error: null, refresh: jest.fn() },
      ];
      const response = responses[apiCall % responses.length];
      apiCall += 1;
      return response;
    });

    const { getByTestId, getByText } = render(<VolunteeringScreen />);

    fireEvent.press(getByText('My Hours'));
    fireEvent.press(getByTestId('volunteering-hours-date'));
    fireEvent(getByTestId('volunteering-hours-date-picker'), 'change', { type: 'set' }, new Date(2020, 2, 4, 12));
    fireEvent.changeText(getByTestId('volunteering-hours-amount'), '2');
    fireEvent.press(getByText('Submit hours'));

    await waitFor(() =>
      expect(logVolunteerHours).toHaveBeenCalledWith(expect.objectContaining({ date: '2020-03-04', hours: 2 }), expect.any(String)),
    );
    await waitFor(() =>
      expect((useAppToast() as unknown as { show: jest.Mock }).show).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Hours sent for checking', variant: 'success' }),
      ),
    );
    await waitFor(() => expect(getByTestId('volunteering-hours-amount').props.value).toBe(''));
  });

  it('🔴 refuses a date in the future rather than sending it', async () => {
    (logVolunteerHours as jest.Mock).mockClear();
    let apiCall = 0;
    mockUseApi.mockImplementation(() => {
      const responses = [
        {
          data: {
            data: [{
              id: 21,
              status: 'approved',
              message: null,
              opportunity: { id: 10, title: 'Garden Helper' },
              organization: { id: 5, name: 'Green Spaces', logo_url: null },
              created_at: '2026-05-01T00:00:00Z',
            }],
          },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
        { data: { data: { items: [], cursor: null, has_more: false } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { total_verified: 0, total_pending: 0, total_declined: 0, by_organization: [], by_month: [] } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: [] }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { items: [], cursor: null, has_more: false } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { items: [], expenses: [], stats: {}, cursor: null, has_more: false } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: [] }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { items: [], next_cursor: null } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { swaps: [] } }, isLoading: false, error: null, refresh: jest.fn() },
      ];
      const response = responses[apiCall % responses.length];
      apiCall += 1;
      return response;
    });

    const { getByTestId, getByText } = render(<VolunteeringScreen />);

    fireEvent.press(getByText('My Hours'));
    fireEvent.press(getByTestId('volunteering-hours-date'));
    fireEvent(getByTestId('volunteering-hours-date-picker'), 'change', { type: 'set' }, new Date(2099, 0, 1, 12));
    fireEvent.changeText(getByTestId('volunteering-hours-amount'), '2');
    fireEvent.press(getByText('Submit hours'));

    expect(logVolunteerHours).not.toHaveBeenCalled();
  });

  it('renders confirmed volunteer shifts and cancel actions', () => {
    let apiCall = 0;
    mockUseApi.mockImplementation(() => {
      const responses = [
        {
          data: { data: [] },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
        {
          data: {
            data: {
              items: [{
                id: 42,
                opportunity_id: 10,
                opportunity_title: 'Garden Helper',
                location: 'Dublin',
                application_id: 21,
                start_time: '2099-06-01T10:00:00Z',
                end_time: '2099-06-01T12:00:00Z',
                capacity: 8,
                signup_count: 3,
                spots_available: 5,
              }],
              cursor: null,
              has_more: false,
            },
          },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
        {
          data: { data: { total_verified: 0, total_pending: 0, total_declined: 0, by_organization: [], by_month: [] } },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
        {
          data: { data: [] },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
        {
          data: { data: { items: [], cursor: null, has_more: false } },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
        {
          data: { data: { items: [], expenses: [], stats: {}, cursor: null, has_more: false } },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
        {
          data: { data: [] },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
        {
          data: { data: { items: [], next_cursor: null } },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
        {
          data: { data: { swaps: [] } },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
      ];
      const response = responses[apiCall % responses.length];
      apiCall += 1;
      return response;
    });

    const { getByText } = render(<VolunteeringScreen />);

    fireEvent.press(getByText('My Shifts'));

    expect(getByText('Garden Helper')).toBeTruthy();
    expect(getByText('Cancel shift')).toBeTruthy();
  });

  it('🔴 releases a shift place only after confirmation and verifies a lost response', async () => {
    // The DETAIL screen has confirmed this same call since S4-16 — "one tap used to
    // release the place with no way back" — and the hub was never brought along, so the
    // identical action a tap away was still unguarded (E/F-12).
    const { ApiResponseError } = jest.requireActual('@/lib/api/client');
    jest.mocked(cancelShiftSignup).mockRejectedValueOnce(new ApiResponseError(0, 'Network unavailable'));
    jest.mocked(getOpportunity).mockResolvedValueOnce({
      data: {
        id: 10,
        title: 'Garden Helper',
        description: null,
        organization: null,
        location: null,
        is_remote: false,
        skills_needed: [],
        status: 'open',
        created_at: '2026-01-01T00:00:00Z',
        application: { id: 21, status: 'approved', shift_id: null },
      },
    });
    let apiCall = 0;
    mockUseApi.mockImplementation(() => {
      const responses = [
        { data: { data: [] }, isLoading: false, error: null, refresh: jest.fn() },
        {
          data: {
            data: {
              items: [{
                id: 77,
                opportunity_id: 10,
                opportunity_title: 'Garden Helper',
                location: 'Dublin',
                application_id: 21,
                start_time: '2099-06-01T09:00:00Z',
                end_time: '2099-06-01T12:00:00Z',
                capacity: 8,
                signup_count: 3,
                spots_available: 5,
              }],
              cursor: null,
              has_more: false,
            },
          },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
        { data: { data: { total_verified: 0, total_pending: 0, total_declined: 0, by_organization: [], by_month: [] } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: [] }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { items: [], cursor: null, has_more: false } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { items: [], expenses: [], stats: {}, cursor: null, has_more: false } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: [] }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { items: [], next_cursor: null } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { swaps: [] } }, isLoading: false, error: null, refresh: jest.fn() },
      ];
      const response = responses[apiCall % responses.length];
      apiCall += 1;
      return response;
    });

    const { getByTestId, getByText } = render(<VolunteeringScreen />);

    fireEvent.press(getByText('My Shifts'));
    fireEvent.press(getByTestId('volunteering-cancel-shift-77'));

    expect(cancelShiftSignup).not.toHaveBeenCalled();

    fireEvent.press(getByTestId('volunteering-confirm-cancel-shift-77'));
    await waitFor(() => expect(cancelShiftSignup).toHaveBeenCalledWith(77));
    await waitFor(() => expect(getOpportunity).toHaveBeenCalledWith(10));
  });

  it('renders native volunteer shift swaps and received actions', () => {
    let apiCall = 0;
    mockUseApi.mockImplementation(() => {
      const responses = [
        { data: { data: [] }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { items: [], cursor: null, has_more: false } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { total_verified: 0, total_pending: 0, total_declined: 0, by_organization: [], by_month: [] } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: [] }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { items: [], cursor: null, has_more: false } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { items: [], expenses: [], stats: {}, cursor: null, has_more: false } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: [] }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { items: [], next_cursor: null } }, isLoading: false, error: null, refresh: jest.fn() },
        {
          data: {
            data: {
              swaps: [{
                id: 77,
                status: 'pending',
                direction: 'received',
                requester: { id: 12, name: 'Alex Volunteer', avatar_url: null },
                recipient: { id: 1, name: 'Current User', avatar_url: null },
                original_shift: {
                  id: 42,
                  start_time: '2026-06-01T10:00:00Z',
                  end_time: '2026-06-01T12:00:00Z',
                  opportunity_title: 'Garden Helper',
                  organization_name: 'Green Spaces',
                },
                proposed_shift: {
                  id: 43,
                  start_time: '2026-06-02T10:00:00Z',
                  end_time: '2026-06-02T12:00:00Z',
                  opportunity_title: 'Food Pantry',
                  organization_name: 'Care Hub',
                },
                message: 'Can we trade shifts?',
                created_at: '2026-05-29T10:00:00Z',
              }],
            },
          },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
      ];
      const response = responses[apiCall % responses.length];
      apiCall += 1;
      return response;
    });

    const { getByText } = render(<VolunteeringScreen />);

    openFromMore('swaps');

    expect(getByText('From Alex Volunteer')).toBeTruthy();
    expect(getByText('Garden Helper')).toBeTruthy();
    expect(getByText('Food Pantry')).toBeTruthy();
    expect(getByText('Accept')).toBeTruthy();
    expect(getByText('Reject')).toBeTruthy();
  });

  it('renders volunteer certificates in the native certificates tab', () => {
    let apiCall = 0;
    mockUseApi.mockImplementation(() => {
      const responses = [
        {
          data: { data: [] },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
        {
          data: { data: { items: [], cursor: null, has_more: false } },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
        {
          data: { data: { total_verified: 0, total_pending: 0, total_declined: 0, by_organization: [], by_month: [] } },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
        {
          data: { data: [] },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
        {
          data: {
            data: {
              items: [{
                id: 9,
                verification_code: 'ABC123',
                verification_url: 'https://api.test/verify/ABC123',
                total_hours: 12,
                date_range: { start: '2026-05-01', end: '2026-05-31' },
                organizations: [{ name: 'Green Spaces', hours: 12 }],
                generated_at: '2026-06-01T00:00:00Z',
                downloaded_at: null,
              }],
              cursor: null,
              has_more: false,
            },
          },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
        {
          data: { data: { items: [], expenses: [], stats: {}, cursor: null, has_more: false } },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
        {
          data: { data: [] },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
        {
          data: { data: { items: [], next_cursor: null } },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
        {
          data: { data: { swaps: [] } },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
      ];
      const response = responses[apiCall % responses.length];
      apiCall += 1;
      return response;
    });

    const { getByText } = render(<VolunteeringScreen />);

    openFromMore('certificates');

    expect(getByText('12 verified hours')).toBeTruthy();
    expect(getByText('ABC123')).toBeTruthy();
  });

  it('renders volunteer expenses in the native expenses tab', () => {
    let apiCall = 0;
    mockUseApi.mockImplementation(() => {
      const responses = [
        { data: { data: [] }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { items: [], cursor: null, has_more: false } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { total_verified: 0, total_pending: 0, total_declined: 0, by_organization: [], by_month: [] } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: [{ id: 5, name: 'Green Spaces', status: 'approved', member_role: 'volunteer' }] }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { items: [], cursor: null, has_more: false } }, isLoading: false, error: null, refresh: jest.fn() },
        {
          data: {
            data: {
              items: [{
                id: 7,
                expense_type: 'travel',
                amount: '12.50',
                currency: 'EUR',
                description: 'Bus ticket',
                status: 'pending',
                submitted_at: '2026-06-01T00:00:00Z',
              }],
              expenses: [],
              stats: {},
              cursor: null,
              has_more: false,
            },
          },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
        { data: { data: [] }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { items: [], next_cursor: null } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { swaps: [] } }, isLoading: false, error: null, refresh: jest.fn() },
      ];
      const response = responses[apiCall % responses.length];
      apiCall += 1;
      return response;
    });

    const { getAllByText, getByText } = render(<VolunteeringScreen />);

    openFromMore('expenses');

    expect(getAllByText('Submit expense').length).toBeGreaterThan(0);
    expect(getByText('Bus ticket')).toBeTruthy();
    expect(getByText('Pending')).toBeTruthy();
  });

  it('renders volunteer giving days and donation history in the native donations tab', () => {
    let apiCall = 0;
    mockUseApi.mockImplementation(() => {
      const responses = [
        { data: { data: [] }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { items: [], cursor: null, has_more: false } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { total_verified: 0, total_pending: 0, total_declined: 0, by_organization: [], by_month: [] } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: [] }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { items: [], cursor: null, has_more: false } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { items: [], expenses: [], stats: {}, cursor: null, has_more: false } }, isLoading: false, error: null, refresh: jest.fn() },
        {
          data: {
            data: [{
              id: 8,
              title: 'Spring Giving Day',
              description: 'Support volunteer projects.',
              goal_amount: '500.00',
              raised_amount: '125.00',
              donor_count: 4,
              start_date: '2026-06-01',
              end_date: '2026-06-30',
              is_active: true,
            }],
          },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
        {
          data: {
            data: {
              items: [{
                id: 11,
                amount: '25.00',
                currency: 'EUR',
                payment_method: 'bank_transfer',
                message: 'For the campaign',
                is_anonymous: false,
                status: 'completed',
                giving_day_id: 8,
                created_at: '2026-06-02T00:00:00Z',
              }],
              next_cursor: null,
            },
          },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
        { data: { data: { swaps: [] } }, isLoading: false, error: null, refresh: jest.fn() },
      ];
      const response = responses[apiCall % responses.length];
      apiCall += 1;
      return response;
    });

    const { getAllByText, getByText } = render(<VolunteeringScreen />);

    openFromMore('donations');

    expect(getByText('Spring Giving Day')).toBeTruthy();
    expect(getByText('For the campaign')).toBeTruthy();
    expect(getByText('Completed')).toBeTruthy();
    expect(getAllByText('Record pledge').length).toBeGreaterThan(0);
  });
  /**
   * 🔴 The swap payload is REQUESTER-relative and the card labelled it viewer-relative,
   * so on every request you can actually act on, the two shifts were the wrong way round.
   *
   * `original_shift` is always the requester's own shift; `proposed_shift` is always the
   * one they are asking for. Walked on two devices 2026-08-23: UserB (on Aug 26) asked
   * UserA (on Aug 29) to swap, and UserA's card read "YOUR SHIFT — Aug 26 / PROPOSED
   * SHIFT — Aug 29". Both wrong, on the one card carrying Accept and Reject.
   *
   * The two fixtures below deliberately give the shifts different opportunity titles so
   * a swapped pairing cannot pass by coincidence.
   */
  function swapPanelApi(
    direction: 'sent' | 'received',
    recipient: { id: number | null; name: string | null; avatar_url: null } = { id: 1, name: 'Current User', avatar_url: null },
    status: string = 'pending',
  ) {
    let apiCall = 0;
    const swap = {
      id: 77,
      status,
      direction,
      requester: { id: 12, name: 'Alex Volunteer', avatar_url: null },
      recipient,
      original_shift: {
        id: 42,
        start_time: '2026-06-01T10:00:00Z',
        end_time: '2026-06-01T12:00:00Z',
        opportunity_title: 'Requester Shift',
        organization_name: 'Green Spaces',
      },
      proposed_shift: {
        id: 43,
        start_time: '2026-06-02T10:00:00Z',
        end_time: '2026-06-02T12:00:00Z',
        opportunity_title: 'Recipient Shift',
        organization_name: 'Care Hub',
      },
      message: 'Can we trade shifts?',
      created_at: '2026-05-29T10:00:00Z',
    };

    mockUseApi.mockImplementation(() => {
      const responses = [
        { data: { data: [] }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { items: [], cursor: null, has_more: false } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { total_verified: 0, total_pending: 0, total_declined: 0, by_organization: [], by_month: [] } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: [] }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { items: [], cursor: null, has_more: false } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { items: [], expenses: [], stats: {}, cursor: null, has_more: false } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: [] }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { items: [], next_cursor: null } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { swaps: [swap] } }, isLoading: false, error: null, refresh: jest.fn() },
      ];
      const response = responses[apiCall % responses.length];
      apiCall += 1;
      return response;
    });
  }

  it('shows the recipient THEIR OWN shift under "your shift" on a received swap', () => {
    swapPanelApi('received');

    const { getByTestId } = render(<VolunteeringScreen />);
    openFromMore('swaps');

    // The viewer is the recipient, so their shift is `proposed_shift`.
    expect(getByTestId('swap-own-detail-77')).toHaveTextContent(/Care Hub/);
    expect(getByTestId('swap-other-label-77').props.children).toBe('Their shift');
    expect(getByTestId('swap-other-detail-77')).toHaveTextContent(/Green Spaces/);
  });

  it('shows the requester their own shift under "your shift" on a sent swap', () => {
    swapPanelApi('sent');

    const { getByTestId } = render(<VolunteeringScreen />);
    openFromMore('swaps');

    // The viewer is the requester, so their shift is `original_shift`.
    expect(getByTestId('swap-own-detail-77')).toHaveTextContent(/Green Spaces/);
    expect(getByTestId('swap-other-label-77').props.children).toBe('Proposed shift');
    expect(getByTestId('swap-other-detail-77')).toHaveTextContent(/Care Hub/);
  });

  /*
    Once a swap has gone through the two volunteers have changed places, so "Your shift"
    names the shift the viewer no longer has (found walking the journey, 19 Oct 2026). A
    completed card says which shift the viewer gave up and which they now hold.
  */
  it('relabels both shifts once a sent swap has been accepted', () => {
    swapPanelApi('sent', undefined, 'accepted');

    const { getByTestId, queryByText } = render(<VolunteeringScreen />);
    openFromMore('swaps');

    // The requester gave up `original_shift` and now holds `proposed_shift`.
    expect(getByTestId('swap-own-label-77').props.children).toBe('Shift you gave up');
    expect(getByTestId('swap-own-detail-77')).toHaveTextContent(/Green Spaces/);
    expect(getByTestId('swap-other-label-77').props.children).toBe('Shift you now have');
    expect(getByTestId('swap-other-detail-77')).toHaveTextContent(/Care Hub/);
    expect(queryByText('Your shift')).toBeNull();
  });

  it('relabels both shifts once an admin has approved a received swap', () => {
    swapPanelApi('received', undefined, 'admin_approved');

    const { getByTestId, queryByText } = render(<VolunteeringScreen />);
    openFromMore('swaps');

    // The recipient gave up `proposed_shift` and now holds `original_shift`.
    expect(getByTestId('swap-own-label-77').props.children).toBe('Shift you gave up');
    expect(getByTestId('swap-own-detail-77')).toHaveTextContent(/Care Hub/);
    expect(getByTestId('swap-other-label-77').props.children).toBe('Shift you now have');
    expect(getByTestId('swap-other-detail-77')).toHaveTextContent(/Green Spaces/);
    expect(queryByText('Their shift')).toBeNull();
  });

  // M1 (7 Oct 2026): the server withholds the recipient of a sent request until they
  // agree, and the card read "Sent to " with nothing after it.
  it('says the other volunteer is named once they agree, instead of a blank name, on a sent swap', () => {
    swapPanelApi('sent', { id: null, name: null, avatar_url: null });

    const { getByText, queryByText } = render(<VolunteeringScreen />);
    openFromMore('swaps');

    expect(getByText('Sent to the volunteer on that shift (named once they agree)')).toBeTruthy();
    expect(queryByText('Sent to ')).toBeNull();
  });

  it('names the other volunteer on a sent swap once they have agreed', () => {
    swapPanelApi('sent', { id: 5, name: 'Jordan Helper', avatar_url: null });

    const { getByText } = render(<VolunteeringScreen />);
    openFromMore('swaps');

    expect(getByText('Sent to Jordan Helper')).toBeTruthy();
  });

  it('serializes rapid conflicting responses to one received shift swap', async () => {
    let resolveResponse!: (value: { data: unknown }) => void;
    jest.mocked(respondToShiftSwap).mockClear();
    jest.mocked(respondToShiftSwap).mockReturnValueOnce(new Promise((resolve) => { resolveResponse = resolve; }));
    swapPanelApi('received');
    const screen = render(<VolunteeringScreen />);
    openFromMore('swaps');

    fireEvent.press(screen.getByText('Accept'));
    expect(respondToShiftSwap).not.toHaveBeenCalled();
    fireEvent.press(screen.getByTestId('volunteering-confirm-swap-accept-77'));
    fireEvent.press(screen.getByText('Reject'));
    expect(respondToShiftSwap).toHaveBeenCalledTimes(1);
    expect(respondToShiftSwap).toHaveBeenCalledWith(77, 'accept');

    resolveResponse({ data: {} });
    await waitFor(() => expect(screen.getByText('Accept')).toBeTruthy());
  });

  it('replays the exact received-swap decision once when its response is lost', async () => {
    const { ApiResponseError } = jest.requireActual('@/lib/api/client');
    jest.mocked(respondToShiftSwap)
      .mockReset()
      .mockRejectedValueOnce(new ApiResponseError(0, 'Response unavailable'))
      .mockResolvedValueOnce({ data: { id: 77, status: 'accepted' } });
    swapPanelApi('received');
    const screen = render(<VolunteeringScreen />);
    openFromMore('swaps');

    fireEvent.press(screen.getByText('Accept'));
    expect(respondToShiftSwap).not.toHaveBeenCalled();
    fireEvent.press(screen.getByTestId('volunteering-confirm-swap-accept-77'));

    await waitFor(() => expect(respondToShiftSwap).toHaveBeenCalledTimes(2));
    expect(respondToShiftSwap).toHaveBeenNthCalledWith(1, 77, 'accept');
    expect(respondToShiftSwap).toHaveBeenNthCalledWith(2, 77, 'accept');
  });

  /*
    Found walking the swaps journey on 19 Oct 2026: the server lets a requester withdraw a
    request while an admin is still deciding on it, but this card hid the button the moment
    the other volunteer agreed.
  */
  it('still offers Cancel request on a sent swap that is awaiting admin approval', async () => {
    jest.mocked(cancelShiftSwap).mockReset().mockResolvedValue(undefined);
    swapPanelApi('sent', { id: 1, name: 'Current User', avatar_url: null }, 'admin_pending');
    const screen = render(<VolunteeringScreen />);
    openFromMore('swaps');

    fireEvent.press(screen.getByTestId('volunteering-swap-cancel-77'));
    expect(cancelShiftSwap).not.toHaveBeenCalled();
    fireEvent.press(screen.getByTestId('volunteering-confirm-swap-cancel-77'));

    await waitFor(() => expect(cancelShiftSwap).toHaveBeenCalledWith(77));
  });

  it('replays the exact sent-swap cancellation once when its response is lost', async () => {
    const { ApiResponseError } = jest.requireActual('@/lib/api/client');
    jest.mocked(cancelShiftSwap)
      .mockReset()
      .mockRejectedValueOnce(new ApiResponseError(0, 'Response unavailable'))
      .mockResolvedValueOnce(undefined);
    swapPanelApi('sent');
    const screen = render(<VolunteeringScreen />);
    openFromMore('swaps');

    fireEvent.press(screen.getByText('Cancel request'));
    fireEvent.press(screen.getByTestId('volunteering-confirm-swap-cancel-77'));

    await waitFor(() => expect(cancelShiftSwap).toHaveBeenCalledTimes(2));
    expect(cancelShiftSwap).toHaveBeenNthCalledWith(1, 77);
    expect(cancelShiftSwap).toHaveBeenNthCalledWith(2, 77);
  });

  it('refreshes canonical swaps and explains uncertainty when both decision responses are lost', async () => {
    const { ApiResponseError } = jest.requireActual('@/lib/api/client');
    const refresh = jest.fn();
    const { show } = useAppToast() as unknown as { show: jest.Mock };
    show.mockClear();
    jest.mocked(respondToShiftSwap)
      .mockReset()
      .mockRejectedValue(new ApiResponseError(0, 'Response unavailable'));
    swapPanelApi('received');
    // Swaps are the ninth useApi call in this screen.
    let apiCall = 0;
    const previousImplementation = mockUseApi.getMockImplementation();
    mockUseApi.mockImplementation(() => {
      const response = previousImplementation?.();
      apiCall += 1;
      return apiCall % 9 === 0 ? { ...(response as object), refresh } : response;
    });
    const screen = render(<VolunteeringScreen />);
    openFromMore('swaps');

    fireEvent.press(screen.getByText('Accept'));
    expect(respondToShiftSwap).not.toHaveBeenCalled();
    fireEvent.press(screen.getByTestId('volunteering-confirm-swap-accept-77'));

    await waitFor(() => expect(respondToShiftSwap).toHaveBeenCalledTimes(2));
    expect(refresh).toHaveBeenCalled();
    expect(show).toHaveBeenCalledWith(expect.objectContaining({
      description: 'We could not confirm the change. Refresh your shifts before trying again.',
      variant: 'danger',
    }));
  });
  it('🔴 tells a member their organisation registration was refused', () => {
    // A declined registration used to slide out of the amber "awaiting approval" block
    // and into the ordinary managed list with a Manage button and no sign of the
    // refusal, while the Create-opportunity pill stayed hidden with no explanation
    // (E/F-5).
    let apiCall = 0;
    mockUseApi.mockImplementation(() => {
      const responses = [
        { data: { data: [] }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { items: [], cursor: null, has_more: false } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { total_verified: 0, total_pending: 0, total_declined: 0, by_organization: [], by_month: [] } }, isLoading: false, error: null, refresh: jest.fn() },
        {
          data: {
            data: [{
              id: 6,
              name: 'Riverbank Trust',
              description: 'Riverside clean-ups.',
              status: 'declined',
              member_role: 'owner',
              balance: null,
              logo_url: null,
            }],
          },
          isLoading: false,
          error: null,
          refresh: jest.fn(),
        },
        { data: { data: { items: [], cursor: null, has_more: false } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { items: [], expenses: [], stats: {}, cursor: null, has_more: false } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: [] }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { items: [], next_cursor: null } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { swaps: [] } }, isLoading: false, error: null, refresh: jest.fn() },
      ];
      const response = responses[apiCall % responses.length];
      apiCall += 1;
      return response;
    });

    const { getByTestId, getByText, queryByText } = render(<VolunteeringScreen />);

    openFromMore('organisations');

    expect(getByTestId('volunteering-declined-organisations')).toBeTruthy();
    expect(getByText('This registration was not approved.')).toBeTruthy();
    // It must NOT sit in the managed list looking approved.
    expect(queryByText('Manage')).toBeNull();
  });

  /**
   * 🔴 Only the Opportunities tab paged. Applications, shifts, my organisations, expenses
   * and donations each asked for one page of twenty and stopped, so a volunteer with more
   * than twenty applications could not reach their oldest one, and nothing on the screen
   * said there was more. Every one of those endpoints accepts a cursor.
   */
  describe('paging the member lists', () => {
    /** Declaration order after Opportunities: applications, shifts, hours, organisations,
     *  certificates, expenses, giving days, donations, swaps. */
    function stub(slot: number, state: Record<string, unknown>) {
      const emptyTop = { data: { data: [] }, isLoading: false, error: null, refresh: jest.fn() };
      const emptyNested = { data: { data: { items: [], cursor: null, has_more: false } }, isLoading: false, error: null, refresh: jest.fn() };
      const hours = { data: { data: { total_verified: 0, total_pending: 0, total_declined: 0, by_organization: [], by_month: [] } }, isLoading: false, error: null, refresh: jest.fn() };
      const responses: Record<string, unknown>[] = [
        emptyTop, emptyNested, hours, emptyTop, emptyNested,
        { data: { data: { items: [], expenses: [], stats: {}, cursor: null, has_more: false } }, isLoading: false, error: null, refresh: jest.fn() },
        emptyTop,
        { data: { data: { items: [], next_cursor: null } }, isLoading: false, error: null, refresh: jest.fn() },
        { data: { data: { swaps: [] } }, isLoading: false, error: null, refresh: jest.fn() },
      ];
      responses[slot] = state;
      let call = 0;
      mockUseApi.mockImplementation(() => responses[call++ % responses.length]);
    }

    it('offers Load more on the applications tab when the server says there are more', () => {
      stub(0, {
        data: {
          data: [{ id: 21, status: 'approved', message: null, opportunity: { id: 10, title: 'Garden Helper' }, organization: { id: 5, name: 'Green Spaces', logo_url: null }, created_at: '2026-05-01T00:00:00Z' }],
          meta: { cursor: 'abc', has_more: true },
        },
        isLoading: false, error: null, refresh: jest.fn(),
      });
      mockParams = { tab: 'applications' };

      const { getByTestId } = render(<VolunteeringScreen />);
      expect(getByTestId('volunteering-applications-load-more')).toBeTruthy();
    });

    it('offers no Load more when the applications list is complete', () => {
      stub(0, {
        data: {
          data: [{ id: 21, status: 'approved', message: null, opportunity: { id: 10, title: 'Garden Helper' }, organization: { id: 5, name: 'Green Spaces', logo_url: null }, created_at: '2026-05-01T00:00:00Z' }],
          meta: { cursor: null, has_more: false },
        },
        isLoading: false, error: null, refresh: jest.fn(),
      });
      mockParams = { tab: 'applications' };

      const { queryByTestId } = render(<VolunteeringScreen />);
      expect(queryByTestId('volunteering-applications-load-more')).toBeNull();
    });

    /*
      The swaps list read one page of twenty and stopped, on the stale belief that the
      server could not page it; `GET /v2/volunteering/swaps` has answered with
      `meta.cursor` / `meta.has_more` since September 2026 (19 Oct 2026).
    */
    it('offers Load more on the swaps tab when the server says there are more', () => {
      stub(8, {
        data: {
          data: [{
            id: 77, status: 'pending', direction: 'sent',
            requester: { id: 1, name: 'Current User', avatar_url: null },
            recipient: { id: 12, name: 'Alex Volunteer', avatar_url: null },
            original_shift: { id: 42, start_time: '2026-06-01T10:00:00Z', end_time: '2026-06-01T12:00:00Z', opportunity_title: 'Garden Helper', organization_name: 'Green Spaces' },
            proposed_shift: { id: 43, start_time: '2026-06-02T10:00:00Z', end_time: '2026-06-02T12:00:00Z', opportunity_title: 'Food Pantry', organization_name: 'Care Hub' },
            message: null, created_at: '2026-05-29T10:00:00Z',
          }],
          meta: { cursor: 'abc', has_more: true },
        },
        isLoading: false, error: null, refresh: jest.fn(),
      });
      mockParams = { tab: 'swaps' };

      const { getByTestId, getByText } = render(<VolunteeringScreen />);
      expect(getByText('Garden Helper')).toBeTruthy();
      expect(getByTestId('volunteering-swaps-load-more')).toBeTruthy();
    });

    it('offers no Load more on the swaps tab when the list is complete', () => {
      stub(8, { data: { data: [], meta: { cursor: null, has_more: false } }, isLoading: false, error: null, refresh: jest.fn() });
      mockParams = { tab: 'swaps' };

      const { queryByTestId } = render(<VolunteeringScreen />);
      expect(queryByTestId('volunteering-swaps-load-more')).toBeNull();
    });

    it('offers Load more on donations, which report only a next cursor', () => {
      stub(7, {
        data: { data: { items: [{ id: 3, amount: 5, currency: 'EUR', created_at: '2026-05-01T00:00:00Z', payment_method: 'card', message: null }], next_cursor: 42 } },
        isLoading: false, error: null, refresh: jest.fn(),
      });
      mockParams = { tab: 'donations' };

      const { getByTestId } = render(<VolunteeringScreen />);
      expect(getByTestId('volunteering-donations-load-more')).toBeTruthy();
    });
  });

  /**
   * 🔴 Registering an organisation replaced this screen with itself, carrying
   * `tab=organisations&submitted=<id>`. React reuses the mounted instance — and it always
   * is mounted, because Register is reached from this very tab — so a fetch with an empty
   * dependency list never ran again. The member landed on a list that did not contain the
   * organisation they had just created, with no way to tell whether it had worked.
   */
  it('re-reads the organisations list when it is returned to after a registration', () => {
    mockPaginatedDeps.length = 0;
    mockParams = { tab: 'organisations', submitted: '77' };

    render(<VolunteeringScreen />);

    // Second auth-gated paginated call in declaration order: applications, shifts,
    // organisations. Its deps must carry the new organisation's id.
    expect(mockPaginatedDeps[2]).toEqual(['77']);
  });

  it('carries no registration id when the screen is opened normally', () => {
    mockPaginatedDeps.length = 0;
    mockParams = { tab: 'organisations' };

    render(<VolunteeringScreen />);

    expect(mockPaginatedDeps[2]).toEqual(['']);
  });
});
