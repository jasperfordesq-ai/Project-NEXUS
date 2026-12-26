// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import * as ReactNative from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { ApiResponseError } from '@/lib/api/client';

jest.mock('@/lib/observability/report', () => ({ reportException: jest.fn() }));

const mockPush = jest.fn();
let mockRouteParams: Record<string, string> = { id: '5' };
let mockDeclineNoteRequired = false;
let mockWellbeingTab: boolean | undefined;

jest.mock('expo-router', () => ({
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn(), setOptions: jest.fn() }),
  useFocusEffect: jest.fn(),
  // Lazy wrapper: the factory runs before `const mockPush` is initialised, so a direct reference is undefined.
  router: { push: (...args: unknown[]) => mockPush(...args), replace: jest.fn(), back: jest.fn(), canGoBack: jest.fn(() => false) },
  useLocalSearchParams: () => mockRouteParams,
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      const map: Record<string, string> = {
        'org.title': 'Organisation dashboard',
        'org.dashboardEyebrow': 'Organiser tools',
        'org.invalid': 'Organisation not found.',
        'org.loadError': 'Could not load this organisation dashboard.',
        'org.notYoursTitle': 'You do not manage this organisation',
        'org.notYoursHint': 'Applications, hours and the wallet are only visible to the people who run it.',
        'org.backToVolunteering': 'Back to volunteering',
        'org.wallet.confirmTitle': 'Move credits to this organisation?',
        'org.wallet.confirmMessage': 'Confirm this deposit.',
        'org.wallet.depositDoneTitle': 'Credits moved',
        'org.wallet.depositDoneMessage': 'Deposit complete.',
        'org.wallet.validation': 'Enter an amount greater than zero.',
        'org.wallet.depositError': 'Could not deposit credits.',
        'actions.unresolvedTitle': 'Wallet action needs checking',
        'actions.unresolvedOperation': 'An earlier wallet action is still unconfirmed.',
        'actions.reviewHistory': 'Review transaction history',
        'actions.contactCommunity': 'Contact your community',
        'common:buttons.cancel': 'Cancel',
        'common:unsavedChanges.title': 'Leave without saving?',
        'common:unsavedChanges.message': 'Your changes on this screen have not been saved yet.',
        'common:unsavedChanges.discard': 'Leave',
        'common:unsavedSaving.title': 'Still saving',
        'common:unsavedSaving.message': 'Your changes are still being saved.',
        'common:unsavedSaving.leave': 'Leave anyway',
        'common:unsavedSaving.wait': 'Keep waiting',
        'org.statsUnavailable': 'Organisation stats are unavailable.',
        'org.reviewApplications': 'Review applications',
        'org.reviewHours': 'Review hours',
        'org.postOpportunity': 'Post opportunity',
        'org.tabs.overview': 'Overview',
        'org.tabs.applications': 'Applications',
        'org.tabs.hours': 'Hours review',
        'org.tabs.volunteers': 'Volunteers',
        'org.tabs.wallet': 'Wallet',
        'org.tabs.wellbeing': 'Wellbeing',
        'org.tabs.settings': 'Settings',
        'org.stats.volunteers': 'Volunteers',
        'org.stats.pendingApplications': 'Applications',
        'org.stats.pendingHours': 'Hours to review',
        'org.stats.walletBalance': 'Wallet',
        'org.stats.approvedHours': 'Approved hours',
        'org.stats.activeOpportunities': 'Active opportunities',
        'org.status.pending': 'Pending',
        'org.status.approved': 'Approved',
        'org.applications.empty': 'No applications to review.',
        'org.applications.applied': opts ? `Applied ${String(opts.date ?? '')}` : 'Applied',
        'org.applications.actionError': 'Could not update this application.',
        'org.hours.empty': 'No hours are waiting for review.',
        'org.hours.approve': 'Approve hours',
        'org.hours.decline': 'Decline',
        'org.volunteers.empty': 'No approved volunteers yet.',
        'org.volunteers.summary': opts ? `${String(opts.hours ?? 0)}h across ${String(opts.count ?? 0)} applications` : '0h across 0 applications',
        'org.volunteers.openProfile': opts ? `Open profile for ${String(opts.name ?? '')}` : 'Open profile',
        'org.wallet.balance': 'Wallet balance',
        'org.wallet.autoPayToggle': 'Toggle auto-pay',
        'org.wallet.autoPayOn': 'Auto-pay is on for approved hours.',
        'org.wallet.autoPayOff': 'Auto-pay is off. Approved hours will need manual payment.',
        'org.wallet.amountPlaceholder': 'Amount',
        'org.wallet.notePlaceholder': 'Optional note',
        'org.wallet.deposit': 'Deposit credits',
        'org.wallet.transactions': 'Transactions',
        'org.wallet.empty': 'No wallet transactions yet.',
        'org.wallet.transactionFallback': 'Wallet transaction',
        'org.settings.heading': 'Organisation settings',
        'org.settings.namePlaceholder': 'Organisation name',
        'org.settings.descriptionPlaceholder': 'Description',
        'org.settings.emailPlaceholder': 'Contact email',
        'org.settings.websitePlaceholder': 'Website',
        'org.settings.save': 'Save organisation',
        'volunteeringOrganiser:opportunities.tab': 'Opportunities',
        'tools.heading': 'Organiser tools',
        'tools.opportunities': 'Opportunities and shifts',
        'tools.opportunitiesHint': 'Everything this organisation has posted.',
        'tools.expenses': 'Expense claims',
        'tools.expensesHint': 'Approve, reject and pay claims.',
        'tools.fundraising': 'Fundraising',
        'tools.fundraisingHint': 'Run campaigns.',
        'opportunities.intro': 'Everything this organisation has posted.',
        'opportunities.filterLabel': 'Show opportunities',
        'opportunities.filter.open': 'Open',
        'opportunities.filter.closed': 'Closed',
        'opportunities.filter.cancelled': 'Cancelled',
        'opportunities.filter.all': 'All',
        'opportunities.state.open': 'Open',
        'opportunities.state.closed': 'Closed to new volunteers',
        'opportunities.state.cancelled': 'Cancelled',
        'opportunities.remote': 'Remote',
        'opportunities.pending': opts ? `Waiting for a decision: ${String(opts.n ?? 0)}` : 'Waiting',
        'opportunities.approved': opts ? `Approved: ${String(opts.n ?? 0)}` : 'Approved',
        'opportunities.upcomingShifts': opts ? `Upcoming shifts: ${String(opts.n ?? 0)}` : 'Upcoming shifts',
        'opportunities.noUpcomingShifts': 'No upcoming shifts',
        'opportunities.shifts': 'Shifts',
        'opportunities.shiftsLabel': opts ? `Manage the shifts for ${String(opts.title ?? '')}` : 'Manage shifts',
        'opportunities.edit': 'Edit',
        'opportunities.editLabel': opts ? `Edit ${String(opts.title ?? '')}` : 'Edit',
        'opportunities.view': 'View',
        'opportunities.viewLabel': opts ? `Open ${String(opts.title ?? '')}` : 'Open',
        'opportunities.emptyOpen': 'No open opportunities. Post one to start finding volunteers.',
        'opportunities.emptyOther': 'Nothing here.',
        'applications.approve': 'Approve',
        'applications.decline': 'Decline',
        'hoursValue': opts ? `${String(opts.count ?? 0)}h` : '0h',
        'tryAgain': 'Try again',
        'common:back': 'Back',
        'common:errors.alertTitle': 'Error',
        'common:errors.refreshFailedTitle': 'Couldn’t refresh',
        'common:errors.refreshFailedSubtitle': 'You’re still seeing what loaded earlier.',
        'common:buttons.retry': 'Retry',
      };
      return map[key] ?? key;
    },
  }),
}));

jest.mock('@expo/vector-icons', () => ({ Ionicons: 'View' }));
jest.mock('@/lib/haptics', () => ({
  notificationAsync: jest.fn().mockResolvedValue(undefined),
  selectionAsync: jest.fn().mockResolvedValue(undefined),
  impactAsync: jest.fn().mockResolvedValue(undefined),
  NotificationFeedbackType: { Success: 'success', Error: 'error' },
  ImpactFeedbackStyle: { Light: 'light' },
}));
jest.mock('@/lib/hooks/useTenant', () => ({
  useTenant: () => ({ tenant: { id: 2, slug: 'hour-timebank', volunteering_config: { 'volunteering.require_org_note_on_decline': mockDeclineNoteRequired, ...(mockWellbeingTab === undefined ? {} : { 'volunteering.tab_wellbeing': mockWellbeingTab }) } }, hasFeature: () => true, hasModule: () => true }), usePrimaryColor: () => '#6366f1' }));
// The panel has its own suite (components/volunteering/OrgWellbeingPanel.test.tsx); here it
// only has to be mounted for the right tab.
jest.mock('@/components/volunteering/OrgWellbeingPanel', () => {
  const { Text } = require('react-native');
  return ({ orgId }: { orgId: number }) => <Text testID="org-wellbeing-panel">{`wellbeing for ${orgId}`}</Text>;
});
jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 7 } }),
}));
jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({
    bg: '#fff',
    surface: '#f8f9fa',
    text: '#111',
    textSecondary: '#666',
    textMuted: '#999',
    error: '#dc2626',
    success: '#16a34a',
    warning: '#f59e0b',
  }),
}));

const mockUseApi = jest.fn();
jest.mock('@/lib/hooks/useApi', () => ({
  useApi: (...args: unknown[]) => mockUseApi(...args),
}));

/*
  The real ConfirmDialog renders inside a HeroUI portal that the test renderer cannot see
  into, so it is stood in for by plain views. It still requires the second tap, which is
  the whole point of the change being tested.
*/
jest.mock('@/components/ui/ConfirmDialog', () => {
  const React = require('react');
  const { Pressable, Text, View } = require('react-native');
  return {
    __esModule: true,
    default: ({ visible, title, message, cancelLabel, confirmLabel, cancelTestID, confirmTestID, onClose, onConfirm }: Record<string, unknown>) =>
      visible ? (
        <View>
          <Text>{title as string}</Text>
          <Text>{message as string}</Text>
          <Pressable testID={cancelTestID as string} onPress={onClose as () => void}><Text>{cancelLabel as string}</Text></Pressable>
          <Pressable testID={confirmTestID as string} onPress={onConfirm as () => void}><Text>{confirmLabel as string}</Text></Pressable>
        </View>
      ) : null,
  };
});

jest.mock('@/components/ui/LoadingSpinner', () => () => null);
jest.mock('@/components/ui/Avatar', () => 'View');

jest.mock('@/components/ui/AppToast', () => {
  // Stable references so screens that put `show` in a useCallback/useEffect
  // dependency array don't re-run their effects on every render.
  const show = jest.fn();
  const hide = jest.fn();
  return { useAppToast: () => ({ show, hide, isToastVisible: false }) };
});

jest.mock('@/lib/api/volunteering', () => ({
  depositOrganisationWallet: jest.fn().mockResolvedValue({ data: {} }),
  getOrganisation: jest.fn(),
  getOrganisationApplications: jest.fn(),
  getOrganisationPendingHours: jest.fn(),
  getOrganisationStats: jest.fn(),
  getOrganisationVolunteers: jest.fn(),
  getOrganisationWalletTransactions: jest.fn(),
  handleVolunteerApplication: jest.fn().mockResolvedValue({ data: {} }),
  setOrganisationAutoPay: jest.fn().mockResolvedValue({ data: {} }),
  updateOrganisation: jest.fn().mockResolvedValue({ data: {} }),
  verifyVolunteerHours: jest.fn().mockResolvedValue({ data: {} }),
}));

jest.mock('@/lib/api/volunteeringOrganiser', () => ({
  getOrganisationOpportunities: jest.fn(),
  unwrapList: (raw: unknown, key: string) => {
    if (Array.isArray(raw)) return raw;
    const inner = (raw as Record<string, unknown> | null | undefined)?.[key];
    return Array.isArray(inner) ? inner : [];
  },
}));

import { depositOrganisationWallet, handleVolunteerApplication, updateOrganisation, verifyVolunteerHours } from '@/lib/api/volunteering';
import VolunteeringOrgDashboard from './volunteering-org-dashboard';

function mockDashboardApis(overrides: Partial<Record<number, Record<string, unknown>>> = {}) {
  let call = 0;
  const refresh = jest.fn();
  mockUseApi.mockImplementation(() => {
    const responses = [
      {
        data: { data: { id: 5, name: 'Green Spaces', description: 'Community gardens.', status: 'approved', balance: 14, auto_pay_enabled: true } },
        isLoading: false,
        error: null,
        refresh,
      },
      {
        data: { data: { org_name: 'Green Spaces', total_volunteers: 3, pending_applications: 1, pending_hours: 2, total_approved_hours: 22, active_opportunities: 4, wallet_balance: 14, auto_pay_enabled: true } },
        isLoading: false,
        error: null,
        refresh,
      },
      {
        data: { data: { items: [{ id: 7, status: 'pending', message: 'I can help', created_at: '2026-05-01T00:00:00Z', user: { id: 9, name: 'Alex Volunteer', avatar_url: null }, opportunity: { id: 3, title: 'Garden Helper' }, shift: null }], cursor: null, has_more: false } },
        isLoading: false,
        error: null,
        refresh,
      },
      {
        data: { data: { items: [{ id: 12, hours: 2, date: '2026-05-02', description: 'Watered beds', status: 'pending', created_at: '2026-05-02T00:00:00Z', user: { id: 9, name: 'Alex Volunteer', avatar_url: null }, opportunity: { id: 3, title: 'Garden Helper' } }], cursor: null, has_more: false } },
        isLoading: false,
        error: null,
        refresh,
      },
      {
        data: { data: { items: [{ id: 9, name: 'Alex Volunteer', avatar_url: null, total_hours: 8, applications_count: 2, applied_at: '2026-05-01' }], cursor: null, has_more: false } },
        isLoading: false,
        error: null,
        refresh,
      },
      {
        data: { data: { items: [{ id: 99, type: 'deposit', amount: 5, note: 'Top-up', created_at: '2026-05-03T00:00:00Z' }], cursor: null, has_more: false } },
        isLoading: false,
        error: null,
        refresh,
      },
      {
        // GET /organisations/{id}/opportunities — the seventh call, in the order the screen makes them.
        data: {
          data: {
            items: [
              { id: 3, title: 'Garden Helper', state: 'open', location: 'Allotments', is_remote: false, start_date: '2026-06-01', end_date: null, pending_applications: 1, approved_volunteers: 2, upcoming_shifts: 0 },
              { id: 4, title: 'Old Fair', state: 'cancelled', location: null, is_remote: true, start_date: null, end_date: null, pending_applications: 0, approved_volunteers: 0, upcoming_shifts: 0 },
            ],
          },
        },
        isLoading: false,
        error: null,
        refresh,
      },
    ];
    const index = call % responses.length;
    const response = overrides[index] ?? responses[index];
    call += 1;
    return response;
  });
}

describe('VolunteeringOrgDashboard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRouteParams = { id: '5' };
    mockDeclineNoteRequired = false;
    mockWellbeingTab = undefined;
    mockDashboardApis();
  });

  // Deep audit 21 Oct 2026, finding 4: the organisation's wellbeing push opens this tab.
  it('opens the wellbeing tab named by the organisation wellbeing push', () => {
    mockRouteParams = { id: '5', tab: 'wellbeing' };
    const screen = render(<VolunteeringOrgDashboard />);
    expect(screen.getByTestId('org-wellbeing-panel').props.children).toBe('wellbeing for 5');
    expect(screen.getByTestId('org-dashboard-tab-wellbeing').props.accessibilityState).toEqual(expect.objectContaining({ selected: true }));
  });

  it('hides the wellbeing tab and falls back to the overview when the community has it switched off', () => {
    mockWellbeingTab = false;
    mockRouteParams = { id: '5', tab: 'wellbeing' };
    const screen = render(<VolunteeringOrgDashboard />);
    expect(screen.queryByTestId('org-wellbeing-panel')).toBeNull();
    expect(screen.queryByTestId('org-dashboard-tab-wellbeing')).toBeNull();
    expect(screen.getByText('Review applications')).toBeTruthy();
  });

  it('renders the native organisation overview', () => {
    const { getAllByText, getByText } = render(<VolunteeringOrgDashboard />);
    expect(getAllByText('Green Spaces').length).toBeGreaterThan(0);
    expect(getByText('Community gardens.')).toBeTruthy();
    expect(getByText('22h')).toBeTruthy();
    expect(getByText('Review applications')).toBeTruthy();
  });

  it('opens the applications tab named by a notification deep link', () => {
    mockRouteParams = { id: '5', tab: 'applications' };
    const { getByText } = render(<VolunteeringOrgDashboard />);

    expect(getByText('Alex Volunteer')).toBeTruthy();
    expect(getByText('I can help')).toBeTruthy();
  });

  it('preserves a rejected decision note and sends it again on retry', async () => {
    mockDeclineNoteRequired = true;
    mockRouteParams = { id: '5', tab: 'applications' };
    jest.mocked(handleVolunteerApplication).mockRejectedValueOnce(new Error('Offline'));
    const screen = render(<VolunteeringOrgDashboard />);
    expect(screen.getByText('applications.decisionNoteRequired')).toBeTruthy();
    fireEvent.press(screen.getByText('Decline'));
    expect(handleVolunteerApplication).not.toHaveBeenCalled();
    fireEvent.changeText(screen.getByLabelText('applications.decisionNoteLabel'), 'Please try the next session.');
    await act(async () => { fireEvent.press(screen.getByText('Decline')); });
    expect(handleVolunteerApplication).toHaveBeenCalledWith(7, 'decline', 'Please try the next session.');
    expect(screen.getByLabelText('applications.decisionNoteLabel').props.value).toBe('Please try the next session.');
    await act(async () => { fireEvent.press(screen.getByText('Decline')); });
    expect(handleVolunteerApplication).toHaveBeenCalledTimes(2);
  });

  it('switches through organiser workflow tabs', () => {
    const { getByText, getAllByText } = render(<VolunteeringOrgDashboard />);

    fireEvent.press(getAllByText('Applications')[0]);
    expect(getByText('Alex Volunteer')).toBeTruthy();
    expect(getByText('I can help')).toBeTruthy();

    fireEvent.press(getByText('Hours review'));
    expect(getByText('Watered beds')).toBeTruthy();
    expect(getByText('Approve hours')).toBeTruthy();

    fireEvent.press(getAllByText('Volunteers')[0]);
    expect(getByText('8h across 2 applications')).toBeTruthy();

    fireEvent.press(getAllByText('Wallet')[0]);
    expect(getByText('Top-up')).toBeTruthy();
    expect(getByText('Deposit credits')).toBeTruthy();
  });

  it('stacks populated organiser cards and paired decisions at large text', () => {
    const dimensions = jest.spyOn(ReactNative, 'useWindowDimensions').mockReturnValue({ width: 360, height: 800, scale: 1, fontScale: 2 });

    const overview = render(<VolunteeringOrgDashboard />);
    expect(overview.getByTestId('org-dashboard-identity').props.className).not.toContain('flex-row');
    expect(overview.getByTestId('org-dashboard-stats').props.className).not.toContain('flex-row');
    overview.unmount();

    mockRouteParams = { id: '5', tab: 'applications' };
    mockDashboardApis();
    const applications = render(<VolunteeringOrgDashboard />);
    expect(applications.getByTestId('org-application-7-identity').props.className).not.toContain('flex-row');
    expect(applications.getByTestId('org-application-7-actions').props.className).not.toContain('flex-row');
    applications.unmount();

    mockRouteParams = { id: '5', tab: 'hours' };
    mockDashboardApis();
    const hours = render(<VolunteeringOrgDashboard />);
    expect(hours.getByTestId('org-hours-12-identity').props.className).not.toContain('flex-row');
    expect(hours.getByTestId('org-hours-12-actions').props.className).not.toContain('flex-row');

    dimensions.mockRestore();
  });

  it.each([
    ['applications', 2, 'org-applications-error', 'No applications to review.'],
    ['hours', 3, 'org-hours-error', 'No hours are waiting for review.'],
    ['volunteers', 4, 'org-volunteers-error', 'No approved volunteers yet.'],
    ['wallet', 5, 'org-wallet-error', 'No wallet transactions yet.'],
  ])('shows a retryable %s load failure instead of an unsupported empty claim', (tab, apiIndex, testId, emptyText) => {
    const retry = jest.fn();
    mockRouteParams = { id: '5', tab };
    mockDashboardApis({
      [apiIndex]: { data: null, isLoading: false, error: 'Network down', errorStatus: 500, errorCode: null, refresh: retry },
    });

    const screen = render(<VolunteeringOrgDashboard />);
    expect(screen.getByTestId(testId)).toBeTruthy();
    expect(screen.queryByText(emptyText)).toBeNull();
    fireEvent.press(screen.getByLabelText('Retry'));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('serializes rapid conflicting hour decisions before the buttons rerender', async () => {
    mockRouteParams = { id: '5', tab: 'hours' };
    const screen = render(<VolunteeringOrgDashboard />);

    fireEvent.press(screen.getByText('Approve hours'));
    fireEvent.press(screen.getByText('Decline'));

    await waitFor(() => expect(verifyVolunteerHours).toHaveBeenCalledTimes(1));
    expect(verifyVolunteerHours).toHaveBeenCalledWith(12, 'approve');
  });

  it('locks wallet inputs while the confirmed deposit is pending', async () => {
    let resolveDeposit!: (value: { data: { message: string; new_balance: number } }) => void;
    jest.mocked(depositOrganisationWallet).mockReturnValueOnce(new Promise((resolve) => { resolveDeposit = resolve; }));
    mockRouteParams = { id: '5', tab: 'wallet' };
    const screen = render(<VolunteeringOrgDashboard />);
    fireEvent.changeText(screen.getByPlaceholderText('Amount'), '5');
    fireEvent.changeText(screen.getByPlaceholderText('Optional note'), 'Community fund');
    fireEvent.press(screen.getByTestId('org-wallet-deposit'));
    fireEvent.press(screen.getByTestId('org-wallet-confirm-deposit'));

    fireEvent.changeText(screen.getByPlaceholderText('Amount'), '99');
    fireEvent.changeText(screen.getByPlaceholderText('Optional note'), 'Changed after send');
    expect(screen.getByPlaceholderText('Amount').props.value).toBe('5');
    expect(screen.getByPlaceholderText('Optional note').props.value).toBe('Community fund');
    resolveDeposit({ data: { message: 'Deposited', new_balance: 19 } });
    await waitFor(() => expect(screen.getByPlaceholderText('Amount').props.value).toBe(''));
  });

  it('locks organisation settings and serializes rapid saves while the update is pending', async () => {
    let resolveUpdate!: (value: { data: { id: number; name: string } }) => void;
    jest.mocked(updateOrganisation).mockReturnValueOnce(new Promise((resolve) => { resolveUpdate = resolve; }));
    mockRouteParams = { id: '5', tab: 'settings' };
    const screen = render(<VolunteeringOrgDashboard />);

    fireEvent.press(screen.getByText('Save organisation'));
    fireEvent.press(screen.getByText('Save organisation'));
    expect(updateOrganisation).toHaveBeenCalledTimes(1);
    fireEvent.changeText(screen.getByPlaceholderText('Organisation name'), 'Changed after send');
    fireEvent.changeText(screen.getByPlaceholderText('Description'), 'Changed after send');
    expect(screen.getByPlaceholderText('Organisation name').props.value).toBe('Green Spaces');
    expect(screen.getByPlaceholderText('Description').props.value).toBe('Community gardens.');
    fireEvent.press(screen.getByText('Overview'));
    expect(screen.getByText('Still saving')).toBeTruthy();
    expect(screen.getByPlaceholderText('Organisation name')).toBeTruthy();
    fireEvent.press(screen.getByText('Keep waiting'));
    resolveUpdate({ data: { id: 5, name: 'Green Spaces' } });
    await waitFor(() => expect(screen.getByPlaceholderText('Organisation name').props.editable).toBe(true));
  });

  it('preserves a settings draft through refresh and confirms before discarding it for another tab', async () => {
    mockRouteParams = { id: '5', tab: 'settings' };
    const screen = render(<VolunteeringOrgDashboard />);
    fireEvent.changeText(screen.getByPlaceholderText('Description'), 'Unsaved community description');

    mockDashboardApis({
      0: {
        data: { data: { id: 5, name: 'Green Spaces from refresh', description: 'Remote refresh value', status: 'approved', balance: 14, auto_pay_enabled: true } },
        isLoading: false,
        error: null,
        refresh: jest.fn(),
      },
    });
    screen.rerender(<VolunteeringOrgDashboard />);
    expect(screen.getByPlaceholderText('Description').props.value).toBe('Unsaved community description');

    fireEvent.press(screen.getByText('Overview'));
    expect(screen.getByText('Leave without saving?')).toBeTruthy();
    expect(screen.getByPlaceholderText('Description').props.value).toBe('Unsaved community description');
    await act(async () => { fireEvent.press(screen.getByTestId('org-settings-discard-confirm')); });
    expect(screen.queryByText('Leave without saving?')).toBeNull();

    fireEvent.press(screen.getByText('Settings'));
    expect(screen.getByPlaceholderText('Description').props.value).toBe('Remote refresh value');
  });

  it('keeps a rejected settings draft, clears optional fields, and becomes clean after retry succeeds', async () => {
    jest.mocked(updateOrganisation)
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce({ data: { id: 5, name: 'Green Spaces' } } as never);
    mockRouteParams = { id: '5', tab: 'settings' };
    const screen = render(<VolunteeringOrgDashboard />);
    fireEvent.changeText(screen.getByPlaceholderText('Description'), '');
    fireEvent.changeText(screen.getByPlaceholderText('Contact email'), '');
    fireEvent.changeText(screen.getByPlaceholderText('Website'), '');

    await act(async () => { fireEvent.press(screen.getByText('Save organisation')); });
    expect(updateOrganisation).toHaveBeenLastCalledWith(5, {
      name: 'Green Spaces',
      description: null,
      contact_email: null,
      website: null,
    });
    expect(screen.getByPlaceholderText('Description').props.value).toBe('');

    await act(async () => { fireEvent.press(screen.getByText('Save organisation')); });
    await waitFor(() => expect(screen.getByPlaceholderText('Organisation name').props.editable).toBe(true));
    expect(updateOrganisation).toHaveBeenCalledTimes(2);
    fireEvent.press(screen.getByText('Overview'));
    expect(screen.queryByText('Leave without saving?')).toBeNull();
  });
  it('🔴 does not move credits until the deposit is confirmed', async () => {
    mockRouteParams = { id: '5', tab: 'wallet' };
    const { getByPlaceholderText, getByTestId } = render(<VolunteeringOrgDashboard />);

    fireEvent.changeText(getByPlaceholderText('Amount'), '5');
    fireEvent.press(getByTestId('org-wallet-deposit'));

    // Credits leave the member’s OWN wallet — one tap used to be enough.
    expect(depositOrganisationWallet).not.toHaveBeenCalled();

    fireEvent.press(getByTestId('org-wallet-confirm-deposit'));

    await waitFor(() => expect(depositOrganisationWallet).toHaveBeenCalledTimes(1));
  });

  it('🔴 sends an idempotency key, and reuses it when a failed deposit is retried', async () => {
    (depositOrganisationWallet as jest.Mock)
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce({ data: {} });

    mockRouteParams = { id: '5', tab: 'wallet' };
    const { getByPlaceholderText, getByTestId, queryByTestId } = render(<VolunteeringOrgDashboard />);

    fireEvent.changeText(getByPlaceholderText('Amount'), '5');
    fireEvent.press(getByTestId('org-wallet-deposit'));
    fireEvent.press(getByTestId('org-wallet-confirm-deposit'));
    await waitFor(() => expect(depositOrganisationWallet).toHaveBeenCalledTimes(1));
    // Wait for the failure to land: the dialog closes and the button re-enables only
    // after the catch has run, so pressing before that would hit a disabled button.
    await waitFor(() => expect(queryByTestId('org-wallet-confirm-deposit')).toBeNull());

    fireEvent.press(getByTestId('org-wallet-deposit'));
    fireEvent.press(getByTestId('org-wallet-confirm-deposit'));
    await waitFor(() => expect(depositOrganisationWallet).toHaveBeenCalledTimes(2));

    const first = (depositOrganisationWallet as jest.Mock).mock.calls[0];
    const second = (depositOrganisationWallet as jest.Mock).mock.calls[1];
    expect(first[3]).toEqual(expect.any(String));
    expect(first[3]).not.toEqual('');
    // The SAME key both times: the server collapses the retry into one movement of
    // credits instead of taking them twice.
    expect(second[3]).toBe(first[3]);
  });

  it('never says a deposit failed when it may have gone', async () => {
    jest.mocked(depositOrganisationWallet).mockRejectedValueOnce(new Error('timeout'));
    mockRouteParams = { id: '5', tab: 'wallet' };
    const { getByPlaceholderText, getByTestId, getByText } = render(<VolunteeringOrgDashboard />);
    fireEvent.changeText(getByPlaceholderText('Amount'), '9');
    fireEvent.press(getByTestId('org-wallet-deposit'));
    fireEvent.press(getByTestId('org-wallet-confirm-deposit'));
    await waitFor(() => expect(getByTestId('wallet-uncertain')).toBeTruthy());
    expect(getByText('actions.uncertainSame')).toBeTruthy();
    fireEvent.changeText(getByPlaceholderText('Amount'), '8');
    expect(getByText('actions.uncertainChanged')).toBeTruthy();
  });

  it('forgets the key of a deposit the server clearly refused, so it is not blocked a day later', async () => {
    jest.mocked(depositOrganisationWallet)
      .mockRejectedValueOnce(new ApiResponseError(400, 'Not enough credits', undefined, 'VALIDATION_ERROR'))
      .mockResolvedValueOnce({ data: {} } as never);
    mockRouteParams = { id: '5', tab: 'wallet' };
    const { getByPlaceholderText, getByTestId, queryByTestId } = render(<VolunteeringOrgDashboard />);

    fireEvent.changeText(getByPlaceholderText('Amount'), '7');
    for (const times of [1, 2]) {
      fireEvent.press(getByTestId('org-wallet-deposit'));
      fireEvent.press(getByTestId('org-wallet-confirm-deposit'));
      await waitFor(() => expect(depositOrganisationWallet).toHaveBeenCalledTimes(times));
      await waitFor(() => expect(queryByTestId('org-wallet-confirm-deposit')).toBeNull());
    }

    const [first, second] = jest.mocked(depositOrganisationWallet).mock.calls;
    expect(second[3]).toEqual(expect.any(String));
    expect(second[3]).not.toBe(first[3]);
  });

  it('clears a confirmed deposit even when secure-store cleanup fails', async () => {
    jest.mocked(SecureStore.deleteItemAsync).mockRejectedValueOnce(new Error('Secure storage unavailable'));
    mockRouteParams = { id: '5', tab: 'wallet' };
    const screen = render(<VolunteeringOrgDashboard />);
    fireEvent.changeText(screen.getByPlaceholderText('Amount'), '5');
    fireEvent.press(screen.getByTestId('org-wallet-deposit'));
    fireEvent.press(screen.getByTestId('org-wallet-confirm-deposit'));
    await waitFor(() => expect(depositOrganisationWallet).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByPlaceholderText('Amount').props.value).toBe(''));
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('"completed":true'));
  });

  it('gives an expired unknown organisation deposit persistent reconciliation actions', async () => {
    jest.mocked(SecureStore.getItemAsync).mockRejectedValueOnce(new ApiResponseError(
      0,
      'An earlier wallet action is still unconfirmed.',
      undefined,
      'WALLET_OPERATION_UNRESOLVED',
    ));
    mockRouteParams = { id: '5', tab: 'wallet' };
    const screen = render(<VolunteeringOrgDashboard />);

    fireEvent.changeText(screen.getByPlaceholderText('Amount'), '5');
    fireEvent.press(screen.getByTestId('org-wallet-deposit'));
    fireEvent.press(screen.getByTestId('org-wallet-confirm-deposit'));

    expect(await screen.findByTestId('wallet-unresolved-operation')).toBeTruthy();
    expect(screen.getByText('Review transaction history')).toBeTruthy();
    expect(screen.getByText('Contact your community')).toBeTruthy();
    expect(screen.getByTestId('org-wallet-deposit')).toBeDisabled();
  });

  it('🔴 accepts a comma decimal, which the amount field used to reject outright', async () => {
    mockRouteParams = { id: '5', tab: 'wallet' };
    const { getByPlaceholderText, getByTestId } = render(<VolunteeringOrgDashboard />);

    fireEvent.changeText(getByPlaceholderText('Amount'), '1,5');
    fireEvent.press(getByTestId('org-wallet-deposit'));
    fireEvent.press(getByTestId('org-wallet-confirm-deposit'));

    await waitFor(() =>
      expect(depositOrganisationWallet).toHaveBeenCalledWith(5, 1.5, undefined, expect.any(String)),
    );
  });
  it('lists the organisation\'s own opportunities with a way into their shifts, hiding cancelled ones by default', () => {
    mockRouteParams = { id: '5', tab: 'opportunities' };
    const screen = render(<VolunteeringOrgDashboard />);

    expect(screen.getByText('Garden Helper')).toBeTruthy();
    expect(screen.getByText('Waiting for a decision: 1')).toBeTruthy();
    expect(screen.getByText('No upcoming shifts')).toBeTruthy();
    expect(screen.queryByText('Old Fair')).toBeNull();

    fireEvent.press(screen.getByTestId('org-opportunity-3-shifts'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/(modals)/volunteering-shift-list', params: { opportunityId: '3', title: 'Garden Helper' } });
    fireEvent.press(screen.getByTestId('org-opportunity-3-edit'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/(modals)/edit-volunteering', params: { id: '3' } });

    fireEvent.press(screen.getByLabelText('Cancelled'));
    expect(screen.getByText('Old Fair')).toBeTruthy();
    // A cancelled opportunity has no shifts to manage and nothing to edit.
    expect(screen.queryByTestId('org-opportunity-4-shifts')).toBeNull();
    expect(screen.queryByTestId('org-opportunity-4-edit')).toBeNull();
  });

  it('shows a retryable opportunities load failure instead of an empty claim', () => {
    const retry = jest.fn();
    mockRouteParams = { id: '5', tab: 'opportunities' };
    mockDashboardApis({ 6: { data: null, isLoading: false, error: 'Network down', errorStatus: 500, errorCode: null, refresh: retry } });
    const screen = render(<VolunteeringOrgDashboard />);
    expect(screen.getByTestId('org-opportunities-error')).toBeTruthy();
    expect(screen.queryByText('No open opportunities. Post one to start finding volunteers.')).toBeNull();
    fireEvent.press(screen.getByLabelText('Retry'));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('opens the expense review and fundraising screens for this organisation from the overview', () => {
    const screen = render(<VolunteeringOrgDashboard />);
    fireEvent.press(screen.getByTestId('org-dashboard-tool-expenses'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/(modals)/volunteering-org-expenses', params: { id: '5' } });
    fireEvent.press(screen.getByTestId('org-dashboard-tool-fundraising'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/(modals)/volunteering-org-fundraising', params: { id: '5' } });
    fireEvent.press(screen.getByTestId('org-dashboard-tool-opportunities'));
    expect(screen.getByText('Garden Helper')).toBeTruthy();
  });

  it('🔴 says access was refused rather than claiming every list is empty', () => {
    // `getOrganisation` succeeds for anybody — it is the public record — while the five
    // organiser calls answer 403. The screen used to show a Retry that could never
    // succeed, and under it "No pending applications", "No hours to review" and
    // "No transactions", none of which was true (E/F-8).
    const refresh = jest.fn();
    let call = 0;
    mockUseApi.mockImplementation(() => {
      const org = {
        data: { data: { id: 5, name: 'Green Spaces', description: null, status: 'approved' } },
        isLoading: false,
        error: null,
        errorStatus: null,
        errorCode: null,
        refresh,
      };
      const forbidden = { data: null, isLoading: false, error: 'Forbidden', errorStatus: 403, errorCode: 'FORBIDDEN', refresh };
      const state = call === 0 ? org : forbidden;
      call += 1;
      return state;
    });

    const { getByTestId, queryByText } = render(<VolunteeringOrgDashboard />);

    expect(getByTestId('org-dashboard-refused')).toBeTruthy();
    expect(queryByText('Try again')).toBeNull();
    expect(queryByText('No applications to review.')).toBeNull();
    expect(queryByText('No wallet transactions yet.')).toBeNull();
  });
});

import * as SecureStore from 'expo-secure-store';
jest.mock('@/lib/storage', () => ({ storage: { get: async () => 'hour-timebank', getJson: async () => ({ id: 674 }) } }));
jest.mock('expo-crypto', () => ({ CryptoDigestAlgorithm: { SHA256: 'SHA256' }, digestStringAsync: async (_: unknown, text: string) => require('crypto').createHash('sha256').update(text).digest('hex') }));
beforeEach(() => {
  const persisted = new Map<string, string>();
  jest.mocked(SecureStore.getItemAsync).mockImplementation(async key => persisted.get(key) ?? null);
  jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => { persisted.set(key, value); });
  jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async key => { persisted.delete(key); });
});
