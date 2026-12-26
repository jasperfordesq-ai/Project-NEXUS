// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

jest.mock('@/lib/observability/report', () => ({ reportException: jest.fn() }));
jest.mock('@/lib/walletOperation', () => ({
  reserveWalletOperation: jest.fn().mockResolvedValue({ key: 'saved-federation-key', storageKey: 'saved', createdAt: 1 }),
  completeWalletOperation: jest.fn().mockResolvedValue(undefined),
  isUnresolvedWalletOperationError: jest.fn((error: { code?: string }) => error?.code === 'WALLET_OPERATION_UNRESOLVED'),
}));

import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { reserveWalletOperation, completeWalletOperation } from '@/lib/walletOperation';

// --- Mocks ---

let mockParams: Record<string, string | undefined> = { id: '7' };
const mockHasFeature = jest.fn<boolean, [string]>(() => true);
const mockHasModule = jest.fn<boolean, [string]>(() => true);

jest.mock('expo-router', () => ({
  useFocusEffect: jest.fn(),
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn() },
  useLocalSearchParams: () => mockParams,
  useNavigation: () => ({ setOptions: jest.fn() }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      const map: Record<string, string> = {
        'profile.loadError': 'Failed to load member profile.',
        'profile.verified': 'Verified',
        'profile.endorseLabel': 'Endorse',
        'profile.endorseHint': 'Tap a skill to endorse it.',
        'profile.endorsedTitle': 'Endorsement added',
        'profile.endorsedMessage': 'Done.',
        'profile.endorseError': 'Could not add that endorsement.',
        'profile.sayThanks': 'Say thanks',
        'profile.transferConfirmTitle': 'Send credits to another community?',
        'profile.transferConfirmMessage': 'This cannot be undone.',
        'common:buttons.cancel': 'Cancel',
        'profile.thanksTitle': 'Thank them',
        'profile.thanksPlaceholder': 'What are you thanking them for?',
        'profile.thanksPublic': 'Everyone can see this',
        'profile.thanksPrivate': 'Only they can see this',
        'profile.thanksPublicHint': 'Public.',
        'profile.thanksPrivateHint': 'Private.',
        'profile.thanksSend': 'Send thanks',
        'profile.thanksSending': 'Sending…',
        'profile.thanksSentTitle': 'Thanks sent',
        'profile.thanksSentMessage': 'Done.',
        'profile.thanksError': 'Could not send that thank-you.',
        'profile.federatedMember': 'Federated member',
        'profile.federatedProfile': 'Federated profile',
        'profile.federatedProfileHint': opts ? `This profile is shared from ${String(opts.community ?? '')}.` : 'This profile is federated.',
        'profile.externalFederatedMember': 'External federated member',
        'profile.externalFederatedMemberDescription': 'This member is shared by an external federation partner.',
        'profile.externalFederatedTrustHint': 'Partner-provided reviews appear here.',
        'profile.backToFederatedMembers': 'Back to federated members',
        'profile.federatedMessaging': 'Messaging enabled',
        'profile.federatedExchanges': 'Exchanges enabled',
        'profile.pendingReceived': 'Connection request',
        'profile.accept': 'Accept',
        'profile.decline': 'Decline',
        'profile.connected': 'Connected',
        'profile.disconnect': 'Disconnect',
        'profile.connectionError': 'Connection could not be updated.',
        'profile.pendingSent': 'Request sent',
        'connections.cancel': 'Cancel request',
        'connections.cancelConfirmTitle': 'Cancel this request?',
        'connections.cancelConfirmMessage': 'This connection request will be withdrawn. You can send a new request later.',
        'profile.sendCredits': 'Send credits',
        'profile.sendCreditsTo': opts ? `Send credits to ${String(opts.name ?? '')}` : 'Send credits',
        'profile.amountHours': 'Amount (hours)',
        'profile.amountPlaceholder': '1-100',
        'profile.transferDescription': 'Description',
        'profile.transferDescriptionPlaceholder': 'What are these credits for?',
        'profile.transferSummary': opts ? `Sending ${String(opts.amount ?? '')} hour(s) to ${String(opts.name ?? '')}.` : 'Sending credits.',
        'profile.transferValidationTitle': 'Check transfer details',
        'profile.transferAmountRequired': 'Enter a whole-hour amount between 1 and 100.',
        'profile.transferDescriptionRequired': 'Add a description for this transfer.',
        'profile.transferSuccessTitle': 'Credits sent',
        'profile.transferSuccessMessage': opts ? `${String(opts.amount ?? '')} hour(s) sent to ${String(opts.name ?? '')}.` : 'Credits sent.',
        'profile.transferFailedTitle': 'Could not send credits',
        'profile.transferFailedMessage': 'Please check federation exchanges are enabled and try again.',
        'actions.unresolvedTitle': 'Wallet action needs checking',
        'actions.unresolvedOperation': 'An earlier wallet action is still unconfirmed.',
        'actions.reviewHistory': 'Review transaction history',
        'actions.contactCommunity': 'Contact your community',
        'profile.cancelTransfer': 'Cancel transfer',
        'profile.hoursGiven': 'Hours Given',
        'profile.hoursReceived': 'Hours Received',
        'profile.totalHours': 'Total Hours',
        'profile.activeListings': 'Active Listings',
        'profile.groups': 'Groups',
        'profile.events': 'Events',
        'profile.skills': 'Skills',
        'profile.noSkills': 'No skills listed.',
        'profile.trustStatus': 'Trust status',
        'profile.trustStatusHint': 'Verification labels are loaded from the member verification system.',
        'profile.achievements': 'Achievements',
        'profile.achievementsSummary': opts ? `Level ${String(opts.level ?? 1)} · ${String(opts.count ?? 0)} badges` : 'Achievements summary',
        'profile.level': opts ? `Level ${String(opts.level ?? 1)}` : 'Level 1',
        'profile.xp': 'XP',
        'profile.badges': 'Badges',
        'profile.nextLevel': 'To next level',
        'profile.noBadges': 'No badges earned yet.',
        'profile.viewAllAchievements': 'View all achievements',
        'profile.memberListings': 'Member listings',
        'profile.noListings': 'No public listings yet.',
        'profile.offer': 'Offer',
        'profile.request': 'Request',
        'profile.viewListing': opts ? `View ${String(opts.title ?? '')}` : 'View listing',
        'profile.hoursEstimate': opts ? `${String(opts.hours ?? '')} hrs` : 'hrs',
        'profile.reviews': 'Reviews',
        'profile.noReviews': 'No reviews yet.',
        'profile.reviewCount': opts ? `${String(opts.count ?? '')} reviews` : 'reviews',
        'profile.anonymousReviewer': 'Community member',
        'federation:reviews.fromPartner': opts ? `via ${String(opts.partner ?? '')}` : 'via partner',
        'federation:reviews.verified': 'Verified',
        'profile.sendMessage': 'Send Message',
        'profile.safety': 'Safety',
        'profile.safetyHint': 'Block this member if they should not contact you.',
        'profile.block': 'Block member',
        'profile.blockConfirmTitle': opts ? `Block ${String(opts.name ?? '')}?` : 'Block member?',
        'profile.blockConfirmMessage': 'You will not be able to contact each other.',
        'profile.blockSuccessTitle': 'Member blocked',
        'profile.blockSuccessMessage': 'This member can no longer contact you.',
        'profile.blockFailed': 'Could not block this member',
        'profile.memberSince': opts ? `Member since ${String(opts.date ?? '')}` : 'Member since',
        'federation:directory.members.title': 'Federated Members',
        'federation:directory.members.memberFallback': 'Member',
        'federation:directory.unknownCommunity': 'Partner community',
        'common:errors.notFound': 'Member not found.',
        'common:buttons.back': 'Go Back',
      };
      return map[key] ?? key;
    },
    i18n: { language: 'en' },
  }),
}));

jest.mock('@/lib/hooks/useTenant', () => ({
  usePrimaryColor: () => '#6366f1',
  useTenant: () => ({ hasFeature: mockHasFeature, hasModule: mockHasModule }),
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
    info: '#3b82f6',
    errorBg: '#fef2f2',
    successBg: '#f0fdf4',
    infoBg: '#eff6ff',
    warningBg: '#fffbeb',
  }),
}));

const mockUseApi = jest.fn();
jest.mock('@/lib/hooks/useApi', () => ({
  useApi: (...args: unknown[]) => mockUseApi(...args),
}));

jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn().mockResolvedValue(undefined),
  ImpactFeedbackStyle: { Light: 'light' },
}));

jest.mock('@expo/vector-icons', () => ({
  Ionicons: 'View',
}));

jest.mock('@/lib/api/members', () => ({
  getMember: jest.fn(),
  getMemberListings: jest.fn().mockResolvedValue({ data: [] }),
  getMemberReviews: jest.fn().mockResolvedValue({ data: [] }),
}));

jest.mock('@/lib/api/settings', () => ({
  blockUser: jest.fn().mockResolvedValue({ data: { success: true } }),
}));

jest.mock('@/lib/api/federation', () => ({
  acceptFederationConnection: jest.fn().mockResolvedValue({}),
  getFederationMember: jest.fn(),
  getFederationMemberReviews: jest.fn().mockResolvedValue({ data: [] }),
  getFederationConnectionStatus: jest.fn().mockResolvedValue({ data: { status: 'none', connection_id: null } }),
  rejectFederationConnection: jest.fn().mockResolvedValue({}),
  removeFederationConnection: jest.fn().mockResolvedValue({}),
  sendFederationTransaction: jest.fn().mockResolvedValue({ data: { transaction_id: 44, status: 'completed' } }),
  sendFederationConnectionRequest: jest.fn().mockResolvedValue({ data: { connection_id: 20 } }),
}));

jest.mock('@/lib/api/connections', () => ({
  getConnectionStatus: jest.fn().mockResolvedValue({ data: { status: 'none', connection_id: null } }),
  sendConnectionRequest: jest.fn().mockResolvedValue({ data: { connection_id: 10 } }),
  acceptConnection: jest.fn().mockResolvedValue({}),
  declineConnection: jest.fn().mockResolvedValue({}),
  removeConnection: jest.fn().mockResolvedValue({}),
}));

jest.mock('@/lib/api/verification', () => ({
  getUserVerificationBadges: jest.fn().mockResolvedValue([]),
}));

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

jest.mock('@/lib/api/endorsements', () => ({
  endorseSkill: jest.fn().mockResolvedValue({ data: { endorsement_id: 1, message: "ok" } }),
}));

jest.mock('@/lib/api/appreciations', () => ({
  sendAppreciation: jest.fn().mockResolvedValue({ data: { id: 9 } }),
}));

jest.mock('@/components/ui/BottomSheet', () => {
  const React = require('react');
  const { View } = require('react-native');
  return ({ children, visible }: { children: React.ReactNode; visible: boolean }) =>
    visible ? <View>{children}</View> : null;
});

jest.mock('@/lib/api/gamification', () => ({
  getGamificationProfile: jest.fn().mockResolvedValue({ data: null }),
  getBadges: jest.fn().mockResolvedValue({ data: [] }),
}));

jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 1, name: 'Test User', tenant_id: 2 }, isAuthenticated: true }),
}));

jest.mock('@/components/ReportMemberSheet', () => {
  const { View } = require('react-native');
  return ({ visible, target, subjectName }: { visible: boolean; target: { type: string; id: number } | null; subjectName: string }) =>
    visible && target ? <View testID="mock-report-sheet" accessibilityLabel={`${target.type}:${target.id}:${subjectName}`} /> : null;
});
jest.mock('@/components/ui/Avatar', () => 'View');
jest.mock('@/components/ui/LoadingSpinner', () => () => null);

jest.mock('@/components/ui/AppToast', () => {
  // Stable references so screens that put `show` in a useCallback/useEffect
  // dependency array don't re-run their effects on every render.
  const show = jest.fn();
  const hide = jest.fn();
  return { useAppToast: () => ({ show, hide, isToastVisible: false }) };
});

// Auto-confirm: triggering the confirm runs the action immediately,
// mirroring the old Alert.alert button-press simulation.
/*
  🔴 A stand-in that still REQUIRES the second tap.

  This used to be `confirm: (opts) => void opts.onConfirm()` — it ran the action the
  instant it was asked to confirm. That made the block-member test easy to write and it
  made every confirmation on this screen unobservable: a new one-tap money path could be
  added and no test here could tell. A cross-community transfer of up to 100 hours was
  exactly that (audit 2026-09-07, G/F-4).

  It now records the options and exposes a pressable confirm, so a test must press it.
  A dialog with no `confirmTestID` of its own gets `member-profile-confirm`.
*/
jest.mock('@/components/ui/useConfirm', () => {
  const React = require('react');
  const { Pressable, Text, View } = require('react-native');
  return {
    useConfirm: () => {
      const [options, setOptions] = React.useState(null);
      return {
        confirm: (opts: Record<string, unknown>) => setOptions(opts as never),
        confirmDialog: options ? (
          <View>
            <Text>{options.title as string}</Text>
            <Pressable
              testID={(options.confirmTestID as string) ?? 'member-profile-confirm'}
              onPress={() => {
                const action = options.onConfirm as () => void | Promise<void>;
                setOptions(null);
                void action();
              }}
            >
              <Text>{options.confirmLabel as string}</Text>
            </Pressable>
          </View>
        ) : null,
      };
    },
  };
});

// --- Tests ---

// A 3-button Android nav bar: the raw safe-area hook reports 0 inside modal routes,
// so the root-recorded value is what the screen must honour.
jest.mock('@/lib/ui/rootInsets', () => ({
  useBottomInset: () => 48,
  getRootBottomInset: () => 48,
  setRootBottomInset: jest.fn(),
}));

import { ScrollView, StyleSheet } from 'react-native';
import { endorseSkill } from '@/lib/api/endorsements';
import { sendAppreciation } from '@/lib/api/appreciations';
import MemberProfileScreen from './member-profile';
import {
  acceptFederationConnection,
  getFederationMember,
  getFederationMemberReviews,
  rejectFederationConnection,
  removeFederationConnection,
  sendFederationTransaction,
} from '@/lib/api/federation';
import { getMember } from '@/lib/api/members';
import { declineConnection, getConnectionStatus, removeConnection, sendConnectionRequest } from '@/lib/api/connections';
import { blockUser } from '@/lib/api/settings';

const defaultApiState = { data: null, isLoading: false, error: null, refresh: jest.fn() };

beforeEach(() => {
  mockParams = { id: '7' };
  jest.clearAllMocks();
  mockHasFeature.mockReturnValue(true);
  mockHasModule.mockReturnValue(true);
  mockUseApi.mockReturnValue(defaultApiState);
});

const mockMember = {
  id: 7,
  name: 'Alice Tanner',
  bio: 'Passionate community gardener and timebank advocate.',
  avatar_url: null,
  location: 'Cork, Ireland',
  time_balance: 12,
  skills: ['Gardening', 'Cooking'],
  joined_at: '2024-06-15T00:00:00Z',
  last_active_at: '2026-03-20T10:00:00Z',
  total_hours_given: 15,
  total_hours_received: 8,
  rating: 4.7,
  is_verified: false,
  stats: { listings_count: 1 },
  groups_count: 2,
  events_attended: 3,
  listings: [
    {
      id: 55,
      title: 'Garden help',
      type: 'offer',
      category_name: 'Gardening',
      description: 'Help with raised beds.',
      hours_estimate: 2,
    },
  ],
  reviews: [
    {
      id: 91,
      rating: 5,
      comment: 'Lovely exchange.',
      created_at: '2026-03-22T10:00:00Z',
      reviewer: { id: 8, first_name: 'Nora', last_name: 'Walsh' },
    },
  ],
  achievements: {
    profile: {
      xp: 250,
      level: 3,
      next_level_xp: 500,
      badges: [],
      badges_count: 2,
      rank: null,
      streak_days: 0,
    },
    badges: [
      {
        id: 1,
        name: 'First Exchange',
        description: 'Completed an exchange.',
        icon: 'exchange',
        earned_at: '2026-01-01T00:00:00Z',
        is_earned: true,
      },
    ],
  },
};

describe('MemberProfileScreen', () => {
  it('renders without crashing when data is loaded', () => {
    mockUseApi.mockReturnValue({ data: { data: mockMember }, isLoading: false, error: null, refresh: jest.fn() });

    const { toJSON } = render(<MemberProfileScreen />);
    expect(toJSON()).toBeTruthy();
  });

  /**
   * 🔴 Owner's screenshot, 2026-09-05: "Connect / Send credits / Send Message" sat
   * under Android's back / home / recents bar. The bar is absolutely positioned, so
   * the SafeAreaView's padding never reached it, and inside a modal route that
   * padding is 0 anyway. The footer must pad by the root-recorded inset itself, and
   * the scroll content must reserve the same extra room so nothing hides behind it.
   */
  it('keeps the action bar clear of the Android navigation bar', () => {
    mockUseApi.mockReturnValue({ data: { data: mockMember }, isLoading: false, error: null, refresh: jest.fn() });

    const { getByTestId } = render(<MemberProfileScreen />);

    const footer = StyleSheet.flatten(getByTestId('member-profile-footer').props.style);
    expect(footer.paddingBottom).toBe(48 + 12);
  });

  it('lays the action bar out two per row so labels are not truncated, and reserves its measured height', () => {
    mockUseApi.mockReturnValue({ data: { data: mockMember }, isLoading: false, error: null, refresh: jest.fn() });
    const view = render(<MemberProfileScreen />);
    const footer = view.getByTestId('member-profile-footer');
    const halves = footer.findAll((node) => StyleSheet.flatten(node.props?.style)?.flexBasis === '47%', { deep: true });
    expect(halves.length).toBeGreaterThanOrEqual(2);
    act(() => { footer.props.onLayout({ nativeEvent: { layout: { height: 180, width: 400, x: 0, y: 0 } } }); });
    const scroll = view.UNSAFE_getAllByType(ScrollView)[0];
    expect(StyleSheet.flatten(scroll.props.contentContainerStyle).paddingBottom).toBe(196);
  });

  it('renders a loading spinner when the API is loading', () => {
    mockUseApi.mockReturnValue({ data: null, isLoading: true, error: null, refresh: jest.fn() });

    const { toJSON } = render(<MemberProfileScreen />);
    expect(toJSON()).toBeTruthy();
  });

  it('renders the member name when loaded', () => {
    mockUseApi.mockReturnValue({ data: { data: mockMember }, isLoading: false, error: null, refresh: jest.fn() });

    const { getByText } = render(<MemberProfileScreen />);
    expect(getByText('Alice Tanner')).toBeTruthy();
  });

  it('renders the not-found state when data is null after loading', () => {
    mockUseApi.mockReturnValue({ data: null, isLoading: false, error: null, refresh: jest.fn() });

    const { getByText } = render(<MemberProfileScreen />);
    expect(getByText('Failed to load member profile.')).toBeTruthy();
    expect(getByText('Go Back')).toBeTruthy();
  });

  it('renders the Send Message button when member is loaded', () => {
    mockUseApi.mockReturnValue({ data: { data: mockMember }, isLoading: false, error: null, refresh: jest.fn() });

    const { getByText } = render(<MemberProfileScreen />);
    expect(getByText('Send Message')).toBeTruthy();
  });

  it('uses the dedicated decline endpoint for a local incoming request', async () => {
    jest.mocked(getConnectionStatus).mockResolvedValueOnce({
      data: { status: 'pending_received', connection_id: 81, direction: 'received' },
    });
    mockUseApi.mockReturnValue({ data: { data: mockMember }, isLoading: false, error: null, refresh: jest.fn() });

    const { getByText } = render(<MemberProfileScreen />);
    await waitFor(() => expect(getByText('Decline')).toBeTruthy());
    fireEvent.press(getByText('Decline'));

    await waitFor(() => expect(declineConnection).toHaveBeenCalledWith(81));
  });

  it('recovers a lost connect response from authoritative relationship state', async () => {
    mockUseApi.mockReturnValue({ data: { data: mockMember }, isLoading: false, error: null, refresh: jest.fn() });
    const { getByLabelText, getByText } = render(<MemberProfileScreen />);
    await waitFor(() => expect(getByLabelText('profile.connect')).toBeTruthy());

    jest.mocked(sendConnectionRequest).mockRejectedValueOnce(new Error('connection lost'));
    jest.mocked(getConnectionStatus).mockResolvedValueOnce({
      data: { status: 'pending_sent', connection_id: 82, direction: 'sent' },
    });
    fireEvent.press(getByLabelText('profile.connect'));

    await waitFor(() => expect(getByText('Request sent')).toBeTruthy());
    expect(sendConnectionRequest).toHaveBeenCalledWith(7);
  });

  it('lets the requester cancel a sent request from the member profile with pending-state protection', async () => {
    jest.mocked(getConnectionStatus).mockResolvedValueOnce({
      data: { status: 'pending_sent', connection_id: 82, direction: 'sent' },
    });
    mockUseApi.mockReturnValue({ data: { data: mockMember }, isLoading: false, error: null, refresh: jest.fn() });

    const { getByTestId, getByText, queryByText } = render(<MemberProfileScreen />);
    await waitFor(() => expect(getByText('Cancel request')).toBeTruthy());

    fireEvent.press(getByText('Cancel request'));
    expect(removeConnection).not.toHaveBeenCalled();
    expect(getByText('Cancel this request?')).toBeTruthy();

    await act(async () => { fireEvent.press(getByTestId('member-profile-confirm')); });

    await waitFor(() => expect(removeConnection).toHaveBeenCalledWith(82, 'pending'));
    await waitFor(() => expect(queryByText('Request sent')).toBeNull());
  });

  it('shows the accepted state when another device accepts before profile cancellation', async () => {
    jest.mocked(getConnectionStatus)
      .mockResolvedValueOnce({ data: { status: 'pending_sent', connection_id: 83, direction: 'sent' } })
      .mockResolvedValueOnce({ data: { status: 'connected', connection_id: 83, direction: null } });
    jest.mocked(removeConnection).mockRejectedValueOnce(new Error('state changed'));
    mockUseApi.mockReturnValue({ data: { data: mockMember }, isLoading: false, error: null, refresh: jest.fn() });

    const { getByTestId, getByText } = render(<MemberProfileScreen />);
    await waitFor(() => expect(getByText('Cancel request')).toBeTruthy());
    fireEvent.press(getByText('Cancel request'));
    await act(async () => { fireEvent.press(getByTestId('member-profile-confirm')); });

    await waitFor(() => expect(getByText('Connected')).toBeTruthy());
    expect(removeConnection).toHaveBeenCalledWith(83, 'pending');
    expect(getConnectionStatus).toHaveBeenCalledTimes(2);
  });

  it.each([false, true])('handles confirmed member blocking with rejection: %s', async (reject) => {
    mockUseApi.mockReturnValue({ data: { data: mockMember }, isLoading: false, error: null, refresh: jest.fn() });
    const { router } = require('expo-router');
    const { getByTestId, getByText } = render(<MemberProfileScreen />);

    fireEvent.press(getByText('Block member'));
    // Blocking is irreversible from here, so it asks first.
    expect(blockUser).not.toHaveBeenCalled();
    if (reject) jest.mocked(blockUser).mockRejectedValueOnce(new Error('Blocking refused'));
    await act(async () => { fireEvent.press(getByTestId('member-profile-confirm')); });

    await waitFor(() => {
      expect(blockUser).toHaveBeenCalledWith(7);
      if (reject) expect(router.replace).not.toHaveBeenCalled();
      else expect(router.replace).toHaveBeenCalledWith('/(modals)/members');
    });
  });

  it('does not offer the local block endpoint on federated profiles', () => {
    mockParams = { id: '272', tenant_id: '5' };
    mockUseApi.mockReturnValue({
      data: { data: { ...mockMember, id: 272, tenant_id: 5, timebank: { id: 5, name: 'Partner Demo' } } },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { queryByText } = render(<MemberProfileScreen />);

    expect(queryByText('Block member')).toBeNull();
    expect(screen.queryByTestId('member-profile-report')).toBeNull();
  });

  it('offers Report beside Block and opens the report sheet for this member', () => {
    mockUseApi.mockReturnValue({ data: { data: mockMember }, isLoading: false, error: null, refresh: jest.fn() });
    render(<MemberProfileScreen />);

    expect(screen.queryByTestId('mock-report-sheet')).toBeNull();
    fireEvent.press(screen.getByTestId('member-profile-report'));
    expect(screen.getByTestId('mock-report-sheet').props.accessibilityLabel).toBe('member:7:Alice Tanner');
  });

  it('shows a bio with the paragraphs and signs the member typed', () => {
    mockUseApi.mockReturnValue({ data: { data: { ...mockMember, bio: 'I <3 gardens.\n\n5 > 4.' } }, isLoading: false, error: null, refresh: jest.fn() });
    const { getByText } = render(<MemberProfileScreen />);
    expect(getByText('I <3 gardens.\n\n5 > 4.', { normalizer: (text) => text })).toBeTruthy();
  });

  it('keeps a loaded profile on screen when fetching it again fails', () => {
    const refresh = jest.fn();
    mockUseApi.mockReturnValue({ data: { data: mockMember }, isLoading: false, error: 'offline', refresh });
    const { getByText, getByTestId } = render(<MemberProfileScreen />);
    expect(getByText('Alice Tanner')).toBeTruthy();
    expect(getByTestId('refresh-failed-notice')).toBeTruthy();
  });

  it('shows a tagline, but not the start of the bio the server sends in place of one', () => {
    const show = (tagline: string) => {
      mockUseApi.mockReturnValue({ data: { data: { ...mockMember, tagline } }, isLoading: false, error: null, refresh: jest.fn() });
      return render(<MemberProfileScreen />);
    };
    const own = show('Always learning');
    expect(own.getByText('Always learning')).toBeTruthy();
    own.unmount();
    expect(show(mockMember.bio.slice(0, 20)).queryByText(mockMember.bio.slice(0, 20))).toBeNull();
  });

  it.each([['your own', true, 1], ['another member\'s', false, 0]])('coming back to %s profile fetches it again: %s', (_label, isOwn, calls) => {
    const { useFocusEffect } = require('expo-router');
    mockParams = { id: isOwn ? '1' : '7' };
    const refresh = jest.fn();
    mockUseApi.mockReturnValue({ data: { data: { ...mockMember, id: Number(mockParams.id) } }, isLoading: false, error: null, refresh });
    render(<MemberProfileScreen />);
    // Children register focus effects too, so run every distinct one, as a real focus does.
    const effects = new Set<() => void>(useFocusEffect.mock.calls.map(([effect]: [() => void]) => effect));
    const focus = () => act(() => { effects.forEach((effect) => { effect(); }); });
    focus();
    expect(refresh).not.toHaveBeenCalled();
    focus();
    expect(refresh).toHaveBeenCalledTimes(calls);
  });

  it('does not offer Report on your own profile', () => {
    mockParams = { id: '1' };
    mockUseApi.mockReturnValue({ data: { data: { ...mockMember, id: 1, name: 'Test User' } }, isLoading: false, error: null, refresh: jest.fn() });
    render(<MemberProfileScreen />);

    expect(screen.queryByTestId('member-profile-report')).toBeNull();
  });

  it('opens same-community wallet transfers from member profiles', () => {
    mockHasFeature.mockReturnValue(false);
    mockHasModule.mockImplementation((module: string) => module === 'wallet');
    mockUseApi.mockReturnValue({ data: { data: mockMember }, isLoading: false, error: null, refresh: jest.fn() });
    const { router } = require('expo-router');

    const { getByLabelText } = render(<MemberProfileScreen />);
    fireEvent.press(getByLabelText('Send credits'));

    expect(router.push).toHaveBeenCalledWith({
      pathname: '/(modals)/wallet',
      params: { to: '7', name: 'Alice Tanner' },
    });
  });

  it('renders profile parity sections for stats, achievements, listings, reviews, and trust status', () => {
    mockUseApi.mockReturnValue({ data: { data: mockMember }, isLoading: false, error: null, refresh: jest.fn() });

    const { getByText } = render(<MemberProfileScreen />);
    expect(getByText('Active Listings')).toBeTruthy();
    expect(getByText('Trust status')).toBeTruthy();
    expect(getByText('Achievements')).toBeTruthy();
    expect(getByText('Level 3')).toBeTruthy();
    expect(getByText('Member listings')).toBeTruthy();
    expect(getByText('Garden help')).toBeTruthy();
    expect(getByText('Reviews')).toBeTruthy();
    expect(getByText('Lovely exchange.')).toBeTruthy();
  });

  it('opens member listings from HeroUI Native-backed listing rows', () => {
    mockUseApi.mockReturnValue({ data: { data: mockMember }, isLoading: false, error: null, refresh: jest.fn() });
    const { router } = require('expo-router');

    const { getByLabelText } = render(<MemberProfileScreen />);
    fireEvent.press(getByLabelText('View Garden help'));

    expect(router.push).toHaveBeenCalledWith({
      pathname: '/(modals)/exchange-detail',
      params: { id: '55' },
    });
  });

  it('uses the federation member endpoint when a partner tenant_id is present', async () => {
    mockParams = { id: '272', tenant_id: '5' };
    (getFederationMember as jest.Mock).mockResolvedValue({
      data: {
        ...mockMember,
        id: 272,
        tenant_id: 5,
        timebank: { id: 5, name: 'Partner Demo' },
        reputation_score: 4.8,
      },
    });
    (getFederationMemberReviews as jest.Mock).mockResolvedValue({
      data: [{
        id: 'fed-91',
        rating: 5,
        comment: 'Trusted across our network.',
        created_at: '2026-03-22T10:00:00Z',
        reviewer: { name: 'Partner reviewer' },
        partner: { id: 5, name: 'Partner Demo' },
        verified: true,
      }],
    });
    mockUseApi.mockImplementation((loader: () => Promise<unknown>) => ({
      data: { data: { ...mockMember, id: 272, tenant_id: 5, timebank: { id: 5, name: 'Partner Demo' } } },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
      __loader: loader,
    }));

    render(<MemberProfileScreen />);
    const loader = mockUseApi.mock.calls[0][0] as () => Promise<unknown>;
    await loader();

    expect(getFederationMember).toHaveBeenCalledWith(272, 5);
    expect(getFederationMemberReviews).toHaveBeenCalledWith(272, 5);
    expect(getMember).not.toHaveBeenCalled();
  });

  it('renders federated reviews with partner trust context', () => {
    mockParams = { id: '272', tenant_id: '5' };
    mockUseApi.mockReturnValue({
      data: {
        data: {
          ...mockMember,
          id: 272,
          tenant_id: 5,
          timebank: { id: 5, name: 'Partner Demo' },
          rating: 4.8,
          reviews: [{
            id: 'fed-91',
            rating: 5,
            comment: 'Trusted across our network.',
            created_at: '2026-03-22T10:00:00Z',
            reviewer: { name: 'Partner reviewer' },
            partner: { id: 5, name: 'Partner Demo' },
            verified: true,
          }],
        },
      },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { getByText } = render(<MemberProfileScreen />);

    expect(getByText('Trusted across our network.')).toBeTruthy();
    expect(getByText('via Partner Demo')).toBeTruthy();
    expect(getByText('Verified')).toBeTruthy();
  });

  it('accepts incoming federated connection requests through the federation API', async () => {
    mockParams = { id: '272', tenant_id: '5' };
    mockUseApi.mockReturnValue({
      data: {
        data: {
          ...mockMember,
          id: 272,
          tenant_id: 5,
          timebank: { id: 5, name: 'Partner Demo' },
          connection_status: { status: 'pending', direction: 'incoming', connection_id: 77 },
        },
      },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { getByText } = render(<MemberProfileScreen />);

    await waitFor(() => expect(getByText('Accept')).toBeTruthy());
    fireEvent.press(getByText('Accept'));

    await waitFor(() => {
      expect(acceptFederationConnection).toHaveBeenCalledWith(77);
    });
  });

  // F-118: `?name=` in a deep link is the link author's claim. An external federated
  // member cannot be looked up again, so the profile names them only from what the
  // app's own directory read from the server.
  it('does not head an external federated profile with the name from the link', () => {
    mockParams = { id: 'ext-7-123', tenant_id: 'ext-7', name: 'Community Coordinator' };
    mockUseApi.mockReturnValue({ data: { data: [] }, isLoading: false, error: null, refresh: jest.fn() });

    const { queryByText, getAllByText } = render(<MemberProfileScreen />);

    expect(queryByText('Community Coordinator')).toBeNull();
    expect(getAllByText('External federated member').length).toBeGreaterThan(0);
  });

  it('names an external federated member the app itself read from the directory', () => {
    const { rememberAppResolvedMember, clearAppResolvedMembers } = require('@/lib/federation/appResolvedMembers');
    rememberAppResolvedMember('ext-7-123', 'ext-7', { name: 'Sam Partner' });
    mockParams = { id: 'ext-7-123', tenant_id: 'ext-7', name: 'Community Coordinator' };
    mockUseApi.mockReturnValue({ data: { data: [] }, isLoading: false, error: null, refresh: jest.fn() });

    const { queryByText, getByText } = render(<MemberProfileScreen />);

    expect(getByText('Sam Partner')).toBeTruthy();
    expect(queryByText('Community Coordinator')).toBeNull();
    clearAppResolvedMembers();
  });

  it('declines incoming federated connection requests through the federation API', async () => {
    mockParams = { id: '272', tenant_id: '5' };
    mockUseApi.mockReturnValue({
      data: {
        data: {
          ...mockMember,
          id: 272,
          tenant_id: 5,
          timebank: { id: 5, name: 'Partner Demo' },
          connection_status: { status: 'pending', direction: 'incoming', connection_id: 78 },
        },
      },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { getByText } = render(<MemberProfileScreen />);

    await waitFor(() => expect(getByText('Decline')).toBeTruthy());
    fireEvent.press(getByText('Decline'));

    await waitFor(() => {
      expect(rejectFederationConnection).toHaveBeenCalledWith(78);
    });
  });

  it('cancels outgoing federated connection requests from the member profile', async () => {
    mockParams = { id: '272', tenant_id: '5' };
    mockUseApi.mockReturnValue({
      data: {
        data: {
          ...mockMember,
          id: 272,
          tenant_id: 5,
          timebank: { id: 5, name: 'Partner Demo' },
          connection_status: { status: 'pending', direction: 'outgoing', connection_id: 79 },
        },
      },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { getByTestId, getByText } = render(<MemberProfileScreen />);
    await waitFor(() => expect(getByText('Cancel request')).toBeTruthy());
    fireEvent.press(getByText('Cancel request'));
    await act(async () => { fireEvent.press(getByTestId('member-profile-confirm')); });

    await waitFor(() => expect(removeFederationConnection).toHaveBeenCalledWith(79, 'pending'));
  });

  it('sends federated time credits from a partner member profile', async () => {
    mockParams = { id: '272', tenant_id: '5' };
    mockUseApi.mockReturnValue({
      data: {
        data: {
          ...mockMember,
          id: 272,
          tenant_id: 5,
          timebank: { id: 5, name: 'Partner Demo' },
          transactions_enabled: true,
        },
      },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { getAllByText, getByPlaceholderText, getByTestId } = render(<MemberProfileScreen />);

    fireEvent.press(getAllByText('Send credits')[0]);
    fireEvent.changeText(getByPlaceholderText('1-100'), '2');
    fireEvent.changeText(getByPlaceholderText('What are these credits for?'), 'Repair help');
    fireEvent.press(getByTestId('federation-send-credits'));
    fireEvent.press(getByTestId('federation-confirm-transfer'));

    await waitFor(() => {
      expect(sendFederationTransaction).toHaveBeenCalledWith({
        receiver_id: 272,
        receiver_tenant_id: 5,
        idempotency_key: 'saved-federation-key',
        amount: 2,
        description: 'Repair help',
      });
    });
  });
  it.each([false, true])('confirms cross-community credits and retains retry identity after response loss=%s', async (loseResponse) => {
    (sendFederationTransaction as jest.Mock).mockClear();
    jest.mocked(completeWalletOperation).mockClear();
    if (loseResponse) jest.mocked(sendFederationTransaction).mockRejectedValueOnce(new Error('Response lost'));
    mockParams = { id: '272', tenant_id: '5' };
    mockUseApi.mockReturnValue({
      data: {
        data: {
          ...mockMember,
          id: 272,
          tenant_id: 5,
          timebank: { id: 5, name: 'Partner Demo' },
          transactions_enabled: true,
        },
      },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { getAllByText, getByPlaceholderText, getByTestId } = render(<MemberProfileScreen />);

    fireEvent.press(getAllByText('Send credits')[0]);
    fireEvent.changeText(getByPlaceholderText('1-100'), '2');
    fireEvent.changeText(getByPlaceholderText('What are these credits for?'), 'Repair help');
    fireEvent.press(getByTestId('federation-send-credits'));

    // 🔴 Up to 100 hours used to leave the wallet on ONE tap, cross-community and not
    // reversible from the app (G/F-4).
    expect(sendFederationTransaction).not.toHaveBeenCalled();

    await act(async () => { fireEvent.press(getByTestId('federation-confirm-transfer')); });
    if (loseResponse) {
      expect(completeWalletOperation).not.toHaveBeenCalled();
      expect(getByPlaceholderText('What are these credits for?').props.value).toBe('Repair help');
      fireEvent.press(getByTestId('federation-send-credits'));
      await act(async () => { fireEvent.press(getByTestId('federation-confirm-transfer')); });
    }
    expect(reserveWalletOperation).toHaveBeenCalledWith('federation', '[272,5,2,"Repair help"]');
    expect(completeWalletOperation).toHaveBeenCalledWith(expect.objectContaining({ key: 'saved-federation-key' }));
    await waitFor(() => {
      expect(sendFederationTransaction).toHaveBeenCalledWith({
        receiver_id: 272,
        receiver_tenant_id: 5,
        idempotency_key: 'saved-federation-key',
        amount: 2,
        description: 'Repair help',
      });
    });
  });

  it('gives an expired unknown federation transfer persistent reconciliation actions', async () => {
    jest.mocked(reserveWalletOperation).mockRejectedValueOnce(Object.assign(
      new Error('An earlier wallet action is still unconfirmed.'),
      { code: 'WALLET_OPERATION_UNRESOLVED' },
    ));
    mockParams = { id: '272', tenant_id: '5' };
    mockUseApi.mockReturnValue({
      data: { data: { ...mockMember, id: 272, tenant_id: 5, timebank: { id: 5, name: 'Partner Demo' }, transactions_enabled: true } },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const ui = render(<MemberProfileScreen />);
    fireEvent.press(ui.getAllByText('Send credits')[0]);
    fireEvent.changeText(ui.getByPlaceholderText('1-100'), '2');
    fireEvent.changeText(ui.getByPlaceholderText('What are these credits for?'), 'Repair help');
    fireEvent.press(ui.getByTestId('federation-send-credits'));
    await act(async () => { fireEvent.press(ui.getByTestId('federation-confirm-transfer')); });

    expect(await ui.findByTestId('wallet-unresolved-operation')).toBeTruthy();
    expect(ui.getByText('Review transaction history')).toBeTruthy();
    expect(ui.getByTestId('federation-send-credits')).toBeDisabled();
    fireEvent.press(ui.getByText('Review transaction history'));
    expect(require('expo-router').router.push).toHaveBeenCalledWith('/(modals)/wallet');
  });

  it('opens external federated member deep links as messageable partner profiles', () => {
    mockParams = { id: 'ext-7-123', name: 'External Sam' };
    mockUseApi.mockReturnValue({ data: null, isLoading: false, error: null, refresh: jest.fn() });

    const { router } = require('expo-router');
    const { getAllByText, getByText, queryByText } = render(<MemberProfileScreen />);

    // F-118: the link's `name` is not shown; the app has no server record of this member.
    expect(queryByText('External Sam')).toBeNull();
    expect(getAllByText('External federated member').length).toBeGreaterThan(0);

    fireEvent.press(getByText('Send Message'));

    expect(router.push).toHaveBeenCalledWith({
      pathname: '/(modals)/federation-messages',
      params: {
        compose: 'true',
        to_user: 'ext-7-123',
        to_tenant: 'ext-7',
      },
    });
  });

  it('loads backend-supported reviews for external federated member deep links', async () => {
    mockParams = { id: 'ext-7-123', name: 'External Sam' };
    mockUseApi
      .mockReturnValueOnce({ data: null, isLoading: false, error: null, refresh: jest.fn() })
      .mockReturnValueOnce({
        data: {
          data: [{
            id: 'external-review-1',
            rating: 5,
            comment: 'Reliable cross-network helper.',
            created_at: '2026-03-22T10:00:00Z',
            reviewer: { name: 'Partner reviewer' },
            partner: { id: 'ext-7', name: 'Remote partner' },
            verified: true,
          }],
        },
        isLoading: false,
        error: null,
        refresh: jest.fn(),
      });

    const { getByText } = render(<MemberProfileScreen />);
    const reviewsLoader = mockUseApi.mock.calls[1][0] as () => Promise<unknown>;
    await reviewsLoader();

    expect(getFederationMemberReviews).toHaveBeenCalledWith('ext-7-123', 'ext-7');
    expect(getByText('Partner-provided reviews appear here.')).toBeTruthy();
    expect(getByText('Reliable cross-network helper.')).toBeTruthy();
    expect(getByText('via Remote partner')).toBeTruthy();
  });
  it('🔴 lets a member endorse a skill, which nothing in the app could do', async () => {
    // `endorseSkill` had zero callers app-wide and these chips were inert grey text, so
    // endorsements could only ever arrive from the website. The client also sent
    // `skill_id` alone, which the server refuses — it requires the NAME (F/F-3).
    mockUseApi.mockReturnValue({ data: { data: mockMember }, isLoading: false, error: null, refresh: jest.fn() });

    const { getByTestId } = render(<MemberProfileScreen />);

    fireEvent.press(getByTestId('profile-endorse-Gardening'));

    await waitFor(() => expect(endorseSkill).toHaveBeenCalledWith(mockMember.id, 'Gardening'));
  });

  it('🔴 lets a member write a thank-you, on a wall that was read-only', async () => {
    // The appreciations wall could be read and reacted to, and there was no way anywhere
    // in the app to write one, though `POST /v2/appreciations` has been live all along
    // (F/F-4).
    mockUseApi.mockReturnValue({ data: { data: mockMember }, isLoading: false, error: null, refresh: jest.fn() });

    const { getByTestId, queryByTestId } = render(<MemberProfileScreen />);

    expect(queryByTestId('profile-thanks-sheet')).toBeNull();
    fireEvent.press(getByTestId('profile-say-thanks'));

    fireEvent.changeText(getByTestId('profile-thanks-input'), 'You fixed my bike, thank you.');
    fireEvent.press(getByTestId('profile-thanks-send'));

    await waitFor(() => expect(sendAppreciation).toHaveBeenCalledWith({
      receiver_id: mockMember.id,
      message: 'You fixed my bike, thank you.',
      is_public: true,
    }));
  });

  it('sends a thank-you privately when the member chooses that', async () => {
    mockUseApi.mockReturnValue({ data: { data: mockMember }, isLoading: false, error: null, refresh: jest.fn() });

    const { getByTestId } = render(<MemberProfileScreen />);

    fireEvent.press(getByTestId('profile-say-thanks'));
    fireEvent.press(getByTestId('profile-thanks-visibility'));
    fireEvent.changeText(getByTestId('profile-thanks-input'), 'Quietly grateful.');
    fireEvent.press(getByTestId('profile-thanks-send'));

    await waitFor(() => expect(sendAppreciation).toHaveBeenCalledWith(
      expect.objectContaining({ is_public: false }),
    ));
  });
});

/*
  The stat cards on the member's OWN profile open the records behind them, as on the
  website (ProfilePage.tsx): hours -> Wallet, listings -> My Listings, groups -> My Groups,
  events -> My Events. On anyone else's profile they must stay plain numbers.
*/
describe('MemberProfileScreen own-profile stat cards', () => {
  const ownMember = { ...mockMember, id: 1, name: 'Test User' };
  const STAT_IDS = [
    'profile-stat-hours-given',
    'profile-stat-hours-received',
    'profile-stat-total-hours',
    'profile-stat-listings',
    'profile-stat-groups',
    'profile-stat-events',
  ];

  it('opens the wallet, My Listings, My Groups and My Events from your own profile', () => {
    mockParams = { id: '1' };
    mockUseApi.mockReturnValue({ data: { data: ownMember }, isLoading: false, error: null, refresh: jest.fn() });
    const { router } = require('expo-router');

    const { getByTestId } = render(<MemberProfileScreen />);

    fireEvent.press(getByTestId('profile-stat-hours-given'));
    fireEvent.press(getByTestId('profile-stat-hours-received'));
    fireEvent.press(getByTestId('profile-stat-total-hours'));
    expect(router.push).toHaveBeenCalledTimes(3);
    expect(router.push).toHaveBeenNthCalledWith(1, '/(modals)/wallet');
    expect(router.push).toHaveBeenNthCalledWith(3, '/(modals)/wallet');

    fireEvent.press(getByTestId('profile-stat-listings'));
    expect(router.push).toHaveBeenLastCalledWith('/(modals)/my-listings');

    fireEvent.press(getByTestId('profile-stat-groups'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/(modals)/groups', params: { scope: 'joined' } });

    // Events is a tab: reached the way every link reaches a tab, with My Events selected.
    fireEvent.press(getByTestId('profile-stat-events'));
    expect(router.replace).toHaveBeenCalledWith({ pathname: '/(tabs)/events', params: { scope: 'mine' } });
  });

  it('tells a screen reader what each card is and where it goes', () => {
    mockParams = { id: '1' };
    mockUseApi.mockReturnValue({ data: { data: ownMember }, isLoading: false, error: null, refresh: jest.fn() });

    const { getByTestId } = render(<MemberProfileScreen />);

    const card = getByTestId('profile-stat-listings');
    expect(card.props.accessibilityRole).toBe('button');
    expect(card.props.accessibilityHint).toBe('profile.statOpensListings');
    expect(card.props.accessibilityLabel).toBe('profile.statA11y');
  });

  it('shows half hours instead of rounding them', () => {
    mockUseApi.mockReturnValue({
      data: { data: { ...mockMember, total_hours_given: 14, total_hours_received: 16.5 } },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { getByText } = render(<MemberProfileScreen />);

    expect(getByText('14')).toBeTruthy();
    expect(getByText('16.5')).toBeTruthy();
    expect(getByText('30.5')).toBeTruthy();
  });

  it("leaves someone else's stat cards as plain numbers", () => {
    mockUseApi.mockReturnValue({ data: { data: mockMember }, isLoading: false, error: null, refresh: jest.fn() });

    const { queryByTestId, getByText } = render(<MemberProfileScreen />);

    expect(getByText('Hours Given')).toBeTruthy();
    for (const id of STAT_IDS) expect(queryByTestId(id)).toBeNull();
  });

  it('leaves a federated profile with your own id as plain numbers', () => {
    mockParams = { id: '1', tenant_id: '5' };
    mockUseApi.mockReturnValue({
      data: { data: { ...ownMember, tenant_id: 5, timebank: { id: 5, name: 'Partner Demo' } } },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { queryByTestId } = render(<MemberProfileScreen />);

    for (const id of STAT_IDS) expect(queryByTestId(id)).toBeNull();
  });

  it('does not link a card to a module or feature the community has switched off', () => {
    mockParams = { id: '1' };
    mockHasModule.mockReturnValue(false);
    mockHasFeature.mockImplementation((feature: string) => feature === 'events');
    mockUseApi.mockReturnValue({ data: { data: ownMember }, isLoading: false, error: null, refresh: jest.fn() });

    const { queryByTestId, getByTestId } = render(<MemberProfileScreen />);

    expect(queryByTestId('profile-stat-hours-given')).toBeNull();
    expect(queryByTestId('profile-stat-listings')).toBeNull();
    expect(queryByTestId('profile-stat-groups')).toBeNull();
    expect(getByTestId('profile-stat-events')).toBeTruthy();
  });
});
