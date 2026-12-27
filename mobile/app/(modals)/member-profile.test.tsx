// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { ScrollView, Share, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import i18next from 'i18next';

import enCommon from '@/locales/en/common.json';
import enFederation from '@/locales/en/federation.json';
import enMembers from '@/locales/en/members.json';
import enWallet from '@/locales/en/wallet.json';
import { ApiResponseError } from '@/lib/api/client';

// --- Mocks: the server, the phone and the native sheets. Everything between is real. ---

let mockParams: Record<string, string | undefined> = { id: '7' };
let mockUser: Record<string, unknown> | null = { id: 1, name: 'Test User', tenant_id: 2 };
const mockOff = new Set<string>();
const mockFocus = new Set<() => void>();

jest.mock('expo-router', () => ({
  useFocusEffect: (cb: () => void) => {
    const { useEffect } = require('react');
    useEffect(() => { mockFocus.add(cb); cb(); return () => { mockFocus.delete(cb); }; }, [cb]);
  },
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: jest.fn(() => false) },
  useRouter: () => require('expo-router').router,
  useLocalSearchParams: () => mockParams,
  useNavigation: () => ({ setOptions: jest.fn() }),
}));

// The real English wording, so a key missing from the files fails here.
const mockI18n = i18next.createInstance();
jest.mock('react-i18next', () => {
  const cache: Record<string, unknown> = {};
  return {
    useTranslation: (ns?: string | string[]) => {
      const key = String(ns);
      cache[key] ??= (k: string, opts?: Record<string, unknown>) => mockI18n.t(k, { ns: ns ?? 'common', ...opts });
      return { t: cache[key], i18n: { language: 'en' } };
    },
  };
});

jest.mock('@/lib/hooks/useTenant', () => {
  const on = (key: string) => !mockOff.has(key);
  const tenant = { id: 2, slug: 'hour-timebank' };
  return { usePrimaryColor: () => '#6366f1', useTenant: () => ({ hasFeature: on, hasModule: on, tenant }) };
});
jest.mock('@/lib/hooks/useAuth', () => ({ useAuth: () => ({ user: mockUser, isAuthenticated: !!mockUser }) }));
jest.mock('@/lib/observability/report', () => ({ reportException: jest.fn() }));
jest.mock('@/lib/walletOperation', () => ({
  reserveWalletOperation: jest.fn(),
  completeWalletOperation: jest.fn(),
  settleFailedWalletOperation: jest.fn(),
  isUnresolvedWalletOperationError: jest.fn((error: { code?: string }) => error?.code === 'WALLET_OPERATION_UNRESOLVED'),
}));
jest.mock('@/lib/haptics', () => ({
  impactAsync: jest.fn(), notificationAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light' }, NotificationFeedbackType: { Success: 's', Error: 'e' },
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'View' }));
jest.mock('@/components/ContentTranslation', () => {
  const { View } = require('react-native');
  return (props: Record<string, unknown>) => <View testID="translation" {...props} />;
});

jest.mock('@/lib/api/members', () => ({ getMember: jest.fn(), getMemberListings: jest.fn(), getMemberReviews: jest.fn() }));
jest.mock('@/lib/listings/listingChanges', () => ({ ...jest.requireActual('@/lib/listings/listingChanges'), markListingsStale: jest.fn() }));
jest.mock('@/lib/events/eventChanges', () => ({ ...jest.requireActual('@/lib/events/eventChanges'), markEventsStale: jest.fn() }));
jest.mock('@/lib/api/settings', () => ({ blockUser: jest.fn(), hasBlockedUser: jest.fn() }));
jest.mock('@/lib/api/endorsements', () => ({ endorseSkill: jest.fn(), removeSkillEndorsement: jest.fn(), getUserEndorsements: jest.fn() }));
jest.mock('@/lib/api/appreciations', () => ({ sendAppreciation: jest.fn() }));
jest.mock('@/lib/api/verification', () => ({ getUserVerificationBadges: jest.fn(), clearVerificationBadgeCache: jest.fn() }));
jest.mock('@/lib/api/gamification', () => ({ getGamificationProfile: jest.fn(), getBadges: jest.fn() }));
jest.mock('@/lib/api/connections', () => ({
  getConnectionStatus: jest.fn(), sendConnectionRequest: jest.fn(), acceptConnection: jest.fn(), declineConnection: jest.fn(), removeConnection: jest.fn(),
}));
jest.mock('@/lib/api/federation', () => ({
  getFederationMember: jest.fn(), getFederationMemberReviews: jest.fn(), getFederationConnectionStatus: jest.fn(), sendFederationConnectionRequest: jest.fn(),
  acceptFederationConnection: jest.fn(), rejectFederationConnection: jest.fn(), removeFederationConnection: jest.fn(), sendFederationTransaction: jest.fn(),
}));

jest.mock('@/components/ui/BottomSheet', () => {
  const { Text, View } = require('react-native');
  return ({ children, visible, title }: { children: React.ReactNode; visible: boolean; title?: string }) =>
    visible ? <View><Text>{title}</Text>{children}</View> : null;
});
/*
  🔴 A stand-in that still REQUIRES the second tap, so a new one-tap way to send credits,
  block someone or end a connection cannot pass here unnoticed (audit 2026-09-07, G/F-4).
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
            <Text>{options.message as string}</Text>
            <Pressable testID={(options.confirmTestID as string) ?? 'confirm'} onPress={() => { setOptions(null); void (options.onConfirm as () => void)(); }}>
              <Text>{`confirm: ${options.confirmLabel as string}`}</Text>
            </Pressable>
          </View>
        ) : null,
      };
    },
  };
});
jest.mock('@/components/ReportMemberSheet', () => {
  const { View } = require('react-native');
  return ({ visible, target, subjectName }: { visible: boolean; target: { type: string; id: number } | null; subjectName: string }) =>
    visible && target ? <View testID="report-sheet" accessibilityLabel={`${target.type}:${target.id}:${subjectName}`} /> : null;
});
jest.mock('@/components/ui/AppToast', () => {
  const show = jest.fn();
  const hide = jest.fn();
  return { useAppToast: () => ({ show, hide, isToastVisible: false }) };
});
// A 3-button Android bar: inside a modal the usual inset is 0, so the recorded one must be used.
jest.mock('@/lib/ui/rootInsets', () => ({ useBottomInset: () => 48, getRootBottomInset: () => 48, setRootBottomInset: jest.fn() }));

import { router } from 'expo-router';
import { useAppToast } from '@/components/ui/AppToast';
import { sendAppreciation } from '@/lib/api/appreciations';
import * as connections from '@/lib/api/connections';
import { endorseSkill, getUserEndorsements, removeSkillEndorsement } from '@/lib/api/endorsements';
import * as federation from '@/lib/api/federation';
import { getBadges, getGamificationProfile } from '@/lib/api/gamification';
import { getMember, getMemberListings, getMemberReviews } from '@/lib/api/members';
import { blockUser, hasBlockedUser } from '@/lib/api/settings';
import { connectionStatusesSince, connectionStatusMark } from '@/lib/profile/connectionChanges';
import { clearVerificationBadgeCache, getUserVerificationBadges } from '@/lib/api/verification';
import { rememberAppResolvedMember } from '@/lib/federation/appResolvedMembers';
import { markEventsStale } from '@/lib/events/eventChanges';
import { markListingsStale } from '@/lib/listings/listingChanges';
import { completeWalletOperation, reserveWalletOperation, settleFailedWalletOperation } from '@/lib/walletOperation';
import MemberProfileScreen from './member-profile';

const { show: toast } = useAppToast();
const api = <T,>(fn: T) => fn as unknown as jest.Mock;

const alice = {
  id: 7, name: 'Alice', tagline: 'Always curious', bio: 'I mend bikes.\n\nAnd I bake.', avatar_url: 'https://x.test/a.jpg', location: 'Dublin',
  skills: ['Bikes', 'Baking'], created_at: '2025-10-02T00:00:00Z', total_hours_given: 14, total_hours_received: 1.5, groups_count: 1, events_attended: 5,
  stats: { listings_count: 2, reviews_count: 8, average_rating: 4.8 }, rating: 4.8, connection_status: null,
};
const bob = {
  id: 7, name: 'Bob', bio: 'From the next valley.', skills: ['Fencing'], tenant_id: 9, timebank: { id: 9, name: 'Vale Timebank' },
  messaging_enabled: true, transactions_enabled: true, reputation_score: 4, reputation_count: 3, connection_status: { status: 'none', connection_id: null },
  listings: [{ id: 31, title: 'Dry stone walling', type: 'offer' }],
};
const listing = (id: number, more = {}) => ({ id, title: `Listing ${id}`, type: 'offer', hours_estimate: '1.00', category_name: 'Home', ...more });
const review = (id: number, more = {}) => ({ id, rating: 5, comment: `Comment ${id}`, created_at: '2026-12-02T00:00:00Z', reviewer: { id: 100 + id, name: `Reviewer ${id}` }, ...more });
const page = (items: unknown[], cursor: string | null = null) => ({ data: items, meta: { cursor, has_more: cursor !== null } });
/** A fault that is not tried again by itself, so no test has to wait for that. */
const fault = new ApiResponseError(429, 'Busy');
const refused = (status: number, code?: string) => new ApiResponseError(status, 'Refused', undefined, code);

beforeAll(() => mockI18n.init({
  lng: 'en', resources: { en: { members: enMembers, common: enCommon, federation: enFederation, wallet: enWallet } }, interpolation: { escapeValue: false },
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = { id: '7' };
  mockUser = { id: 1, name: 'Test User', tenant_id: 2 };
  mockOff.clear();
  api(router.canGoBack).mockReturnValue(false);
  api(getMember).mockReset().mockResolvedValue({ data: alice });
  api(getMemberListings).mockReset().mockResolvedValue(page([listing(21), listing(22, { type: 'request' })]));
  api(getMemberReviews).mockReset().mockResolvedValue(page([review(1)]));
  api(getUserEndorsements).mockReset().mockResolvedValue({ data: [] });
  api(endorseSkill).mockReset().mockResolvedValue({ data: {} });
  api(removeSkillEndorsement).mockReset().mockResolvedValue({ data: {} });
  api(sendAppreciation).mockReset().mockResolvedValue({ data: { id: 9 } });
  api(getUserVerificationBadges).mockReset().mockResolvedValue([]);
  api(getGamificationProfile).mockReset().mockResolvedValue({ data: null });
  api(getBadges).mockReset().mockResolvedValue({ data: [] });
  api(blockUser).mockReset().mockResolvedValue({ data: {} });
  api(hasBlockedUser).mockReset().mockResolvedValue(false);
  api(connections.getConnectionStatus).mockReset().mockResolvedValue({ data: { status: 'none', connection_id: null } });
  api(connections.sendConnectionRequest).mockReset().mockResolvedValue({ data: { connection_id: 10 } });
  api(connections.acceptConnection).mockReset().mockResolvedValue({});
  api(connections.declineConnection).mockReset().mockResolvedValue({});
  api(connections.removeConnection).mockReset().mockResolvedValue({});
  api(federation.getFederationMember).mockReset().mockResolvedValue({ data: bob });
  api(federation.getFederationMemberReviews).mockReset().mockResolvedValue({ data: [] });
  api(federation.getFederationConnectionStatus).mockReset().mockResolvedValue({ data: { status: 'none', connection_id: null } });
  api(federation.sendFederationConnectionRequest).mockReset().mockResolvedValue({ data: { connection_id: 20 } });
  api(federation.acceptFederationConnection).mockReset().mockResolvedValue({});
  api(federation.rejectFederationConnection).mockReset().mockResolvedValue({});
  api(federation.removeFederationConnection).mockReset().mockResolvedValue({});
  api(federation.sendFederationTransaction).mockReset().mockResolvedValue({ data: { transaction_id: 44 } });
  api(reserveWalletOperation).mockReset().mockResolvedValue({ key: 'saved-key', storageKey: 'saved', createdAt: 1 });
  api(completeWalletOperation).mockReset().mockResolvedValue(undefined);
});

async function open(name: string | RegExp = 'Alice') {
  render(<MemberProfileScreen />);
  await waitFor(() => expect(screen.getAllByText(name).length).toBeGreaterThan(0));
  await act(async () => {});
}
const press = async (target: ReturnType<typeof screen.getByTestId>) => { await act(async () => { fireEvent.press(target); }); };
/** Opens the "…" menu and presses one of its rows, which act once the sheet has closed. */
async function menu(label: string) {
  await press(screen.getByLabelText('More options'));
  await press(screen.getByLabelText(label));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 230)); });
}
const status = (value: string, id: number | null) => api(connections.getConnectionStatus).mockResolvedValue({ data: { status: value, connection_id: id } });

describe('someone else’s profile', () => {
  it('shows who they are and what they do here', async () => {
    await open();
    for (const text of ['Alice', 'Always curious', 'Dublin', 'Member since October 2025', 'Bikes', 'Listing 21', 'Listing 22', 'Comment 1']) expect(screen.getByText(text)).toBeTruthy();
    expect(screen.getByText(/4\.8 · 8 reviews/)).toBeTruthy();
    // Its paragraphs are kept.
    expect(screen.getByText('I mend bikes.\n\nAnd I bake.', { normalizer: (text) => text })).toBeTruthy();
    expect(screen.getByLabelText('1 group')).toBeTruthy();
    expect(screen.getByLabelText('1.5 hours received')).toBeTruthy();
    expect(screen.queryByText(/profile\.|missing|undefined|NaN/)).toBeNull();
  });

  it('opens the photo, every listing and every reviewer', async () => {
    await open();
    await press(screen.getByTestId('member-profile-photo'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/(modals)/image-viewer', params: expect.objectContaining({ uri: 'https://x.test/a.jpg' }) });
    await press(screen.getByTestId('profile-listing-21'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/(modals)/exchange-detail', params: { id: '21' } });
    await press(screen.getByTestId('profile-reviewer-1'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/(modals)/member-profile', params: { id: '101' } });
  });

  it('opens a conversation, the wallet, their thank-you notes and their collections', async () => {
    await open();
    await press(screen.getByTestId('member-profile-message'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/(modals)/thread', params: { recipientId: '7', name: 'Alice' } });
    await press(screen.getByTestId('profile-send-credits'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/(modals)/wallet', params: { to: '7', name: 'Alice' } });
    await press(screen.getByTestId('profile-appreciations'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/(modals)/appreciations', params: { userId: '7', name: 'Alice' } });
    await press(screen.getByTestId('profile-collections'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/(modals)/profile-collections', params: { userId: '7', name: 'Alice', scope: 'public' } });
  });

  it('does not make their numbers look like links', async () => {
    await open();
    expect(screen.queryByTestId('profile-stat-groups')).toBeNull();
    expect(screen.queryByTestId('profile-edit')).toBeNull();
  });

  it('keeps the bar above the phone’s own buttons', async () => {
    await open();
    expect(StyleSheet.flatten(screen.getByTestId('member-profile-footer').props.style).paddingBottom).toBeGreaterThanOrEqual(48);
  });

  it('hides a tagline that only repeats the start of the bio', async () => {
    api(getMember).mockResolvedValue({ data: { ...alice, tagline: 'I mend bikes.' } });
    await open();
    expect(screen.queryByText('I mend bikes.')).toBeNull();
    expect(screen.getByTestId('translation').props).toMatchObject({ contentType: 'profile_bio', fields: { tagline: '' }, companionFields: { skills: 'Bikes\nBaking' } });
  });

  it('offers and asks for only what the community has switched on', async () => {
    ['listings', 'reviews', 'gamification', 'wallet', 'messages', 'connections', 'appreciations', 'groups', 'events'].forEach((key) => mockOff.add(key));
    await open();
    for (const id of ['member-profile-footer', 'profile-send-credits', 'profile-say-thanks', 'profile-listing-21', 'profile-reviewer-1', 'profile-appreciations']) expect(screen.queryByTestId(id)).toBeNull();
    expect(screen.queryByText(/8 reviews/)).toBeNull();
    for (const fn of [getMemberListings, getMemberReviews, getGamificationProfile, getBadges, connections.getConnectionStatus]) expect(fn).not.toHaveBeenCalled();
    expect(screen.getByTestId('profile-collections')).toBeTruthy();
  });

  it('withdraws every way to make contact when a safeguarding rule forbids it, and says so', async () => {
    api(getMember).mockResolvedValue({ data: { ...alice, safeguarding: { contact_allowed: false } } });
    await open();
    expect(screen.getByTestId('member-profile-no-contact')).toBeTruthy();
    for (const id of ['member-profile-message', 'member-profile-connect', 'profile-send-credits']) expect(screen.queryByTestId(id)).toBeNull();
  });

  it('shows more reviews, then the next page of them', async () => {
    api(getMemberReviews).mockResolvedValueOnce(page([1, 2, 3, 4, 5].map((id) => review(id)), 'c1')).mockResolvedValueOnce(page([review(6)]));
    await open();
    expect(screen.queryByText('Comment 5')).toBeNull();
    await press(screen.getByTestId('profile-more-reviews'));
    expect(screen.getByText('Comment 5')).toBeTruthy();
    await press(screen.getByTestId('profile-more-reviews'));
    expect(getMemberReviews).toHaveBeenLastCalledWith(7, expect.any(Number), 'c1');
    expect(screen.getByText('Comment 6')).toBeTruthy();
    expect(screen.queryByTestId('profile-more-reviews')).toBeNull();
  });

  it('leaves no gap when a new review has come in since more were opened', async () => {
    api(getMemberReviews).mockResolvedValueOnce(page([9, 8, 7, 6].map((id) => review(id)), 'c1')).mockResolvedValueOnce(page([5, 4].map((id) => review(id))));
    await open();
    await press(screen.getByTestId('profile-more-reviews'));
    await press(screen.getByTestId('profile-more-reviews'));
    expect(screen.getByText('Comment 4')).toBeTruthy();
    api(getMemberReviews).mockResolvedValueOnce(page([10, 9, 8, 7].map((id) => review(id)), 'c2')).mockResolvedValueOnce(page([6, 5, 4].map((id) => review(id))));
    await act(async () => { screen.UNSAFE_getByType(ScrollView).props.refreshControl.props.onRefresh(); });
    expect(screen.queryByText('Comment 5')).toBeNull();
    await press(screen.getByTestId('profile-more-reviews'));
    expect(getMemberReviews).toHaveBeenLastCalledWith(7, expect.any(Number), 'c2');
    for (const id of [10, 9, 8, 7, 6, 5, 4]) expect(screen.getByText(`Comment ${id}`)).toBeTruthy();
  });
});

describe('connecting', () => {
  it('sends a request and then shows it as sent', async () => {
    await open();
    await press(screen.getByTestId('member-profile-connect'));
    expect(connections.sendConnectionRequest).toHaveBeenCalledWith(7);
    expect(screen.getByTestId('member-profile-standing')).toBeTruthy();
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'success' }));
  });

  it('believes the server, not a lost answer', async () => {
    api(connections.sendConnectionRequest).mockRejectedValue(new Error('Network'));
    await open();
    status('pending_sent', 10);
    await press(screen.getByTestId('member-profile-connect'));
    expect(screen.getByTestId('member-profile-standing')).toBeTruthy();
    expect(toast).not.toHaveBeenCalledWith(expect.objectContaining({ variant: 'danger' }));
  });

  it('says so when a request really failed', async () => {
    api(connections.sendConnectionRequest).mockRejectedValue(new Error('Network'));
    await open();
    await press(screen.getByTestId('member-profile-connect'));
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'danger' }));
    expect(screen.getByTestId('member-profile-connect')).toBeTruthy();
  });

  it.each([['accept', connections.acceptConnection], ['decline', connections.declineConnection]])('can %s a request from them', async (button, call) => {
    status('pending_received', 12);
    await open();
    expect(screen.getByTestId('member-profile-request')).toBeTruthy();
    await press(screen.getByTestId(`member-profile-${button}`));
    expect(call).toHaveBeenCalledWith(12);
    expect(screen.queryByTestId('member-profile-request')).toBeNull();
  });

  it.each([['pending_sent', 'Cancel request', 'pending'], ['connected', 'Remove connection', 'accepted']])('ends one that is %s only after asking', async (now, label, was) => {
    status(now, 12);
    await open();
    await menu(label);
    expect(connections.removeConnection).not.toHaveBeenCalled();
    await press(screen.getByTestId('confirm'));
    expect(connections.removeConnection).toHaveBeenCalledWith(12, was);
    expect(screen.getByTestId('member-profile-connect')).toBeTruthy();
  });

  it('tells the Connections list underneath what happened here', async () => {
    status('connected', 12);
    await open();
    const mark = connectionStatusMark();
    await menu('Remove connection');
    await press(screen.getByTestId('confirm'));
    expect(connectionStatusesSince(mark).get(7)).toBe('none');
  });

  it('is not undone by a slower answer from before the press', async () => {
    let answer!: (value: unknown) => void;
    await open();
    api(connections.getConnectionStatus).mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    await act(async () => { screen.UNSAFE_getByType(ScrollView).props.refreshControl.props.onRefresh(); });
    await press(screen.getByTestId('member-profile-connect'));
    await act(async () => { answer({ data: { status: 'none', connection_id: null } }); });
    expect(screen.queryByTestId('member-profile-connect')).toBeNull();
  });

  it('offers to check again when the status cannot be read', async () => {
    api(connections.getConnectionStatus).mockRejectedValueOnce(new Error('Network'));
    await open();
    await press(screen.getByTestId('member-profile-connect'));
    expect(connections.sendConnectionRequest).not.toHaveBeenCalled();
    expect(connections.getConnectionStatus).toHaveBeenCalledTimes(2);
  });
});

describe('the menu', () => {
  it('shares a link to this community’s profile', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
    await open();
    await menu('Share profile');
    expect(share).toHaveBeenCalledWith({ message: expect.stringContaining('/hour-timebank/profile/7') });
  });

  it('reports this member', async () => {
    await open();
    await menu('Report Alice');
    expect(screen.getByTestId('report-sheet').props.accessibilityLabel).toBe('member:7:Alice');
  });

  it('blocks only after asking, then leaves the page', async () => {
    await open();
    await menu('Block member');
    expect(blockUser).not.toHaveBeenCalled();
    await press(screen.getByTestId('confirm'));
    expect(blockUser).toHaveBeenCalledWith(7);
    expect(router.replace).toHaveBeenCalledWith('/(modals)/members');
  });

  it.each([[['connections'], '/(tabs)/explore'], [['connections', 'explore'], '/(tabs)/home']])('leaves for a page that exists when %j is switched off', async (off, address) => {
    off.forEach((key) => mockOff.add(key));
    await open();
    await menu('Block member');
    await press(screen.getByTestId('confirm'));
    expect(router.replace).toHaveBeenCalledWith(address);
    expect(markListingsStale).toHaveBeenCalled();
    expect(markEventsStale).toHaveBeenCalled();
  });

  it('stays, and says so, when blocking fails', async () => {
    api(blockUser).mockRejectedValue(new Error('Network'));
    await open();
    await menu('Block member');
    await press(screen.getByTestId('confirm'));
    expect(router.replace).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'danger' }));
  });
});

describe('endorsing and thanking', () => {
  it('endorses a skill and can take that back', async () => {
    await open();
    await press(screen.getByTestId('profile-endorse-Bikes'));
    expect(endorseSkill).toHaveBeenCalledWith(7, 'Bikes');
    expect(screen.getByTestId('profile-endorse-Bikes').props.accessibilityState).toMatchObject({ selected: true });
    await press(screen.getByTestId('profile-endorse-Bikes'));
    expect(removeSkillEndorsement).toHaveBeenCalledWith(7, 'Bikes');
    expect(screen.getByTestId('profile-endorse-Bikes').props.accessibilityState).toMatchObject({ selected: false });
  });

  it('keeps an endorsement through a refresh that set out before it, and never counts it twice', async () => {
    const refresh = () => act(async () => { screen.UNSAFE_getByType(ScrollView).props.refreshControl.props.onRefresh(); });
    await open();
    await press(screen.getByTestId('profile-endorse-Bikes'));
    await refresh();
    expect(screen.getByTestId('profile-endorse-Bikes').props.accessibilityState).toMatchObject({ selected: true });
    api(getUserEndorsements).mockResolvedValue({ data: [{ id: 1, skill: { name: 'Bikes' }, endorsed_by: { id: 1 } }] });
    await refresh();
    expect(screen.getByTestId('profile-endorse-Bikes').props.accessibilityLabel).toContain('1 endorsement');
  });

  it('knows which skills this reader has already endorsed', async () => {
    api(getUserEndorsements).mockResolvedValue({ data: [{ id: 1, skill: { name: 'bikes' }, endorsed_by: { id: 1 } }, { id: 2, skill: { name: 'Bikes' }, endorsed_by: { id: 3 } }] });
    await open();
    expect(screen.getByTestId('profile-endorse-Bikes').props.accessibilityLabel).toContain('2 endorsements');
    await press(screen.getByTestId('profile-endorse-Bikes'));
    expect(endorseSkill).not.toHaveBeenCalled();
    expect(removeSkillEndorsement).toHaveBeenCalledWith(7, 'Bikes');
    const now = screen.getByTestId('profile-endorse-Bikes').props;
    expect(now.accessibilityState).toMatchObject({ selected: false });
    expect(now.accessibilityLabel).toContain('1 endorsement');
  });

  it('believes the server again once it has agreed', async () => {
    const refresh = () => act(async () => { screen.UNSAFE_getByType(ScrollView).props.refreshControl.props.onRefresh(); });
    await open();
    await press(screen.getByTestId('profile-endorse-Bikes'));
    api(getUserEndorsements).mockResolvedValueOnce({ data: [{ id: 1, skill: { name: 'Bikes' }, endorsed_by: { id: 1 } }] });
    await refresh();
    // Taken back somewhere else, such as on the website.
    await refresh();
    expect(screen.getByTestId('profile-endorse-Bikes').props.accessibilityState).toMatchObject({ selected: false });
  });

  it('shows an endorsement the server says was already there', async () => {
    api(endorseSkill).mockRejectedValue(refused(409, 'ALREADY_ENDORSED'));
    await open();
    await press(screen.getByTestId('profile-endorse-Bikes'));
    expect(screen.getByTestId('profile-endorse-Bikes').props.accessibilityState).toMatchObject({ selected: true });
  });

  it('sends a private thank-you and never promises it is public', async () => {
    await open();
    await press(screen.getByTestId('profile-say-thanks'));
    expect(screen.getByText(/Only Alice will see this/)).toBeTruthy();
    expect(screen.queryByText(/Everyone can see/)).toBeNull();
    fireEvent.changeText(screen.getByTestId('profile-thanks-input'), '  For the bike  ');
    await press(screen.getByTestId('profile-thanks-send'));
    expect(sendAppreciation).toHaveBeenCalledWith({ receiver_id: 7, message: 'For the bike', is_public: false });
    expect(screen.queryByTestId('profile-thanks-sheet')).toBeNull();
  });

  it('keeps what was written, and explains the daily limit, when it is refused', async () => {
    api(sendAppreciation).mockRejectedValue(refused(429, 'RATE_LIMIT_EXCEEDED'));
    await open();
    await press(screen.getByTestId('profile-say-thanks'));
    fireEvent.changeText(screen.getByTestId('profile-thanks-input'), 'Thank you');
    await press(screen.getByTestId('profile-thanks-send'));
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: enMembers.profile.thanksTooMany }));
    expect(screen.getByTestId('profile-thanks-input').props.value).toBe('Thank you');
  });
});

describe('your own profile', () => {
  beforeEach(() => { mockParams = {}; api(getMember).mockResolvedValue({ data: { ...alice, id: 1, name: 'Test User' } }); });

  it('opens the records behind each number, and offers no way to contact yourself', async () => {
    await open('Test User');
    expect(getMember).toHaveBeenCalledWith(1);
    await press(screen.getByTestId('profile-edit'));
    expect(router.push).toHaveBeenLastCalledWith('/(modals)/edit-profile');
    await press(screen.getByTestId('profile-manage-skills'));
    expect(router.push).toHaveBeenLastCalledWith('/(modals)/skills');
    await press(screen.getByTestId('profile-stat-hours-given'));
    expect(router.push).toHaveBeenLastCalledWith('/(modals)/wallet');
    await press(screen.getByTestId('profile-stat-groups'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/(modals)/groups', params: { scope: 'joined' } });
    await press(screen.getByTestId('profile-stat-events'));
    expect(router.replace).toHaveBeenLastCalledWith({ pathname: '/(tabs)/events', params: { scope: 'mine' } });
    for (const id of ['member-profile-footer', 'profile-send-credits', 'profile-say-thanks', 'profile-endorse-Bikes']) expect(screen.queryByTestId(id)).toBeNull();
    expect(screen.queryByLabelText('More options')).toBeNull();
    expect(screen.getByLabelText('Share profile')).toBeTruthy();
    expect(connections.getConnectionStatus).not.toHaveBeenCalled();
  });

  it('leads a new member to each thing that is missing', async () => {
    api(getMember).mockResolvedValue({ data: { id: 1, name: 'Test User', skills: [], bio: null } });
    api(getMemberListings).mockResolvedValue(page([]));
    await open('Test User');
    await press(screen.getByTestId('profile-add-bio'));
    expect(router.push).toHaveBeenLastCalledWith('/(modals)/edit-profile');
    await press(screen.getByTestId('profile-add-skills'));
    expect(router.push).toHaveBeenLastCalledWith('/(modals)/skills');
    expect(screen.getByTestId('profile-add-listing')).toBeTruthy();
  });

  it('is read again when the member comes back from editing it', async () => {
    await open('Test User');
    api(getMember).mockResolvedValue({ data: { ...alice, id: 1, name: 'Test User', location: 'Cork' } });
    await act(async () => { mockFocus.forEach((cb) => cb()); });
    await waitFor(() => expect(screen.getByText('Cork')).toBeTruthy());
  });
});

describe('when it cannot be shown', () => {
  it.each([
    [404, 'PROFILE_PRIVATE', enMembers.profile.notShared],
    [404, 'PROFILE_INCOMPLETE', enMembers.profile.notAvailable],
    [404, undefined, enMembers.profile.notFound],
    [403, undefined, enMembers.profile.notVisible],
  ])('explains a %s %s and offers the way back, not "Try again"', async (code, name, text) => {
    api(getMember).mockRejectedValue(refused(code, name));
    await open(text);
    expect(screen.queryByText('Retry')).toBeNull();
    await press(screen.getAllByText('Back').at(-1)!);
    expect(router.replace).toHaveBeenCalledWith('/(modals)/members');
  });

  it('leads to the list of blocked people when the block is the reader’s own', async () => {
    api(getMember).mockRejectedValue(refused(403));
    api(hasBlockedUser).mockResolvedValue(true);
    await open(enMembers.profile.youBlocked);
    await press(screen.getByText(enMembers.profile.manageBlocked));
    expect(router.push).toHaveBeenCalledWith('/(modals)/settings-blocked-users');
  });

  it('offers to try again after a fault', async () => {
    api(getMember).mockRejectedValueOnce(fault);
    await open(enMembers.profile.loadError);
    await press(screen.getByText('Retry'));
    await waitFor(() => expect(screen.getByText('Always curious')).toBeTruthy());
  });

  it('says so when the next page of reviews cannot be read, and tries again', async () => {
    api(getMemberReviews).mockResolvedValueOnce(page([4, 3, 2, 1].map((id) => review(id)), 'c1')).mockRejectedValueOnce(fault).mockResolvedValue(page([review(50)]));
    await open();
    await press(screen.getByTestId('profile-more-reviews'));
    await press(screen.getByTestId('profile-more-reviews'));
    expect(screen.queryByText('Comment 50')).toBeNull();
    expect(screen.getByText(mockI18n.t('members:profile.moreFailed'))).toBeTruthy();
    await press(screen.getByTestId('profile-more-reviews'));
    expect(screen.getByText('Comment 50')).toBeTruthy();
  });

  it('reads the badges again on a refresh, and the page again on coming back later', async () => {
    await open();
    await act(async () => { screen.UNSAFE_getByType(ScrollView).props.refreshControl.props.onRefresh(); });
    expect(getUserVerificationBadges).toHaveBeenCalledTimes(2);
    expect(clearVerificationBadgeCache).toHaveBeenCalledWith(7);
    const reads = api(getMember).mock.calls.length;
    const later = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 11_000);
    await act(async () => { mockFocus.forEach((again) => again()); });
    later.mockRestore();
    expect(getMember).toHaveBeenCalledTimes(reads + 1);
  });

  it('keeps the page, its listings and its reviews when a refresh fails', async () => {
    await open();
    api(getMember).mockRejectedValueOnce(fault);
    await act(async () => { screen.UNSAFE_getByType(ScrollView).props.refreshControl.props.onRefresh(); });
    expect(screen.getByText('Always curious')).toBeTruthy();
    expect(screen.getByTestId('refresh-failed-notice')).toBeTruthy();
    api(getMemberListings).mockRejectedValueOnce(new Error('Network'));
    await act(async () => { screen.UNSAFE_getByType(ScrollView).props.refreshControl.props.onRefresh(); });
    expect(screen.getByText('Listing 21')).toBeTruthy();
  });

  it('takes the page away when the server now refuses it', async () => {
    await open();
    api(getMember).mockRejectedValue(refused(403));
    await act(async () => { screen.UNSAFE_getByType(ScrollView).props.refreshControl.props.onRefresh(); });
    expect(screen.queryByText('Always curious')).toBeNull();
    expect(screen.getByTestId('member-profile-unavailable')).toBeTruthy();
  });

  it.each(['abc', '0', '7x'])('does not show the reader their own page for the address "%s"', async (id) => {
    mockParams = { id };
    await open(enMembers.profile.notFound);
    expect(getMember).not.toHaveBeenCalled();
  });
});

describe('a member of another community here', () => {
  beforeEach(() => { mockParams = { id: '7', tenant_id: '9' }; });

  it('shows what that community shares, and no empty numbers', async () => {
    api(federation.getFederationMemberReviews).mockResolvedValue({ data: [review(4)] });
    await open('Bob');
    expect(federation.getFederationMember).toHaveBeenCalledWith(7, 9);
    expect(getMember).not.toHaveBeenCalled();
    for (const text of ['Dry stone walling', 'Comment 4', 'Fencing']) expect(screen.getByText(text)).toBeTruthy();
    expect(screen.getAllByText(/Vale Timebank/).length).toBeGreaterThan(0);
    for (const id of ['member-profile-activity', 'profile-say-thanks', 'profile-endorse-Fencing', 'profile-collections']) expect(screen.queryByTestId(id)).toBeNull();
    await press(screen.getByLabelText('More options'));
    expect(screen.queryByLabelText('Share profile')).toBeNull();
    expect(screen.queryByLabelText('Report Bob')).toBeNull();
    expect(screen.getByLabelText('Block member')).toBeTruthy();
  });

  it('messages and connects through the federated addresses', async () => {
    await open('Bob');
    await press(screen.getByTestId('member-profile-message'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/(modals)/federation-messages', params: { compose: 'true', to_user: '7', to_tenant: '9' } });
    await press(screen.getByTestId('member-profile-connect'));
    expect(federation.sendFederationConnectionRequest).toHaveBeenCalledWith(7, 9);
    expect(connections.sendConnectionRequest).not.toHaveBeenCalled();
  });

  it('is not talked out of a request just sent by a profile that set out before it', async () => {
    let arrive!: (value: unknown) => void;
    await open('Bob');
    api(federation.getFederationMember).mockReturnValueOnce(new Promise((resolve) => { arrive = resolve; }));
    await act(async () => { screen.UNSAFE_getByType(ScrollView).props.refreshControl.props.onRefresh(); });
    await press(screen.getByTestId('member-profile-connect'));
    api(federation.getFederationConnectionStatus).mockResolvedValue({ data: { status: 'pending', direction: 'outgoing', connection_id: 20 } });
    await act(async () => { arrive({ data: { ...bob } }); });
    expect(screen.getByTestId('member-profile-standing')).toBeTruthy();
    expect(screen.queryByTestId('member-profile-connect')).toBeNull();
  });

  it('ignores a profile that arrives while the request is still being sent', async () => {
    let sent!: (value: unknown) => void;
    await open('Bob');
    api(federation.sendFederationConnectionRequest).mockReturnValueOnce(new Promise((resolve) => { sent = resolve; }));
    await press(screen.getByTestId('member-profile-connect'));
    api(federation.getFederationMember).mockResolvedValue({ data: { ...bob, connection_status: { status: 'accepted', connection_id: 5 } } });
    await act(async () => { screen.UNSAFE_getByType(ScrollView).props.refreshControl.props.onRefresh(); });
    expect(screen.queryByText('Connected')).toBeNull();
    await act(async () => { sent({ data: { connection_id: 20 } }); });
    expect(screen.getByTestId('member-profile-standing')).toBeTruthy();
  });

  it('does not offer a message or a connection they have switched off', async () => {
    api(federation.getFederationMember).mockResolvedValue({ data: { ...bob, messaging_enabled: false, transactions_enabled: false } });
    await open('Bob');
    for (const id of ['member-profile-message', 'member-profile-connect', 'profile-send-credits']) expect(screen.queryByTestId(id)).toBeNull();
  });

  it.each([['accept', federation.acceptFederationConnection], ['decline', federation.rejectFederationConnection]])('can %s their request', async (button, call) => {
    api(federation.getFederationMember).mockResolvedValue({ data: { ...bob, connection_status: { status: 'pending', direction: 'incoming', connection_id: 20 } } });
    await open('Bob');
    await press(screen.getByTestId(`member-profile-${button}`));
    expect(call).toHaveBeenCalledWith(20);
  });

  it('leads a reader who has not joined to where they can', async () => {
    api(federation.getFederationMember).mockRejectedValue(refused(403, 'FEDERATION_NOT_ENABLED'));
    await open(enFederation.directory.optIn.title);
    await press(screen.getByText(enFederation.directory.optIn.action));
    expect(router.push).toHaveBeenCalledWith('/(modals)/federation-onboarding');
  });

  async function fillTransfer(amount: string, reason = 'Walling') {
    await open('Bob');
    await press(screen.getByTestId('profile-send-credits'));
    fireEvent.changeText(screen.getByLabelText(enMembers.profile.amountHours), amount);
    fireEvent.changeText(screen.getByLabelText(enMembers.profile.transferDescription), reason);
    await press(screen.getByTestId('federation-send-credits'));
  }

  it('sends credits only after asking, under one saved key', async () => {
    await fillTransfer('2');
    // Who and where, in full: this cannot be undone.
    expect(screen.getByText('Sending 2 hours to Bob.')).toBeTruthy();
    expect(screen.getByText(/2 hours will leave your wallet and go to Bob in Vale Timebank\./)).toBeTruthy();
    expect(federation.sendFederationTransaction).not.toHaveBeenCalled();
    await press(screen.getByTestId('federation-confirm-transfer'));
    expect(reserveWalletOperation).toHaveBeenCalledWith('federation', JSON.stringify([7, 9, 2, 'Walling']));
    expect(federation.sendFederationTransaction).toHaveBeenCalledWith({ idempotency_key: 'saved-key', receiver_id: 7, receiver_tenant_id: 9, amount: 2, description: 'Walling' });
    expect(completeWalletOperation).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: '2 hours sent to Bob.' }));
    expect(screen.queryByTestId('federation-transfer-sheet')).toBeNull();
  });

  it.each([['0', 'x'], ['101', 'x'], ['1.5', 'x'], ['', 'x'], ['2', '  ']])('refuses %s hours for "%s"', async (amount, reason) => {
    await fillTransfer(amount, reason);
    expect(screen.queryByTestId('federation-confirm-transfer')).toBeNull();
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'warning' }));
  });

  it('does not invite a second payment when the first may have gone through', async () => {
    api(federation.sendFederationTransaction).mockRejectedValue(Object.assign(new Error('?'), { code: 'WALLET_OPERATION_UNRESOLVED' }));
    await fillTransfer('2');
    await press(screen.getByTestId('federation-confirm-transfer'));
    expect(completeWalletOperation).not.toHaveBeenCalled();
    expect(screen.getByTestId('wallet-unresolved-operation')).toBeTruthy();
    await press(screen.getByTestId('federation-send-credits'));
    expect(screen.queryByTestId('federation-confirm-transfer')).toBeNull();
  });

  it('never says a transfer failed when it may have gone, and keeps saying so', async () => {
    api(federation.sendFederationTransaction).mockRejectedValue(new TypeError('Network request failed'));
    api(settleFailedWalletOperation).mockResolvedValue('uncertain');
    await fillTransfer('2');
    await press(screen.getByTestId('federation-confirm-transfer'));
    expect(toast).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'We are not sure the credits went' }));
    expect(screen.getByText(/It is safe to try again with the same details/)).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText(enMembers.profile.transferDescription), 'Something else');
    expect(screen.getByText(/You have changed the details since/)).toBeTruthy();
  });

  it('hands a refused transfer back, so the same one is not blocked a day later', async () => {
    const refused = new ApiResponseError(403, 'Not open to transfers', undefined, 'TRANSACTIONS_NOT_ALLOWED');
    api(federation.sendFederationTransaction).mockRejectedValue(refused);
    await fillTransfer('2');
    await press(screen.getByTestId('federation-confirm-transfer'));
    expect(settleFailedWalletOperation).toHaveBeenCalledWith(expect.objectContaining({ key: 'saved-key' }), refused);
    expect(completeWalletOperation).not.toHaveBeenCalled();
  });

  it('treats a link carrying this community’s own number as an ordinary profile', async () => {
    mockParams = { id: '7', tenant_id: '2' };
    await open();
    expect(getMember).toHaveBeenCalledWith(7);
    expect(federation.getFederationMember).not.toHaveBeenCalled();
  });
});

describe('a member on another platform', () => {
  it('never takes a name from the link (F-118)', async () => {
    mockParams = { id: 'ext-3-55', name: 'Your Bank' };
    await open(enMembers.profile.externalFederatedMember);
    expect(screen.queryByText('Your Bank')).toBeNull();
  });

  it('uses the name the app itself read, shows shared reviews and can be messaged', async () => {
    mockParams = { id: 'ext-3-56' };
    rememberAppResolvedMember('ext-3-56', 'ext-3', { name: 'Ciara', community: 'Elsewhere' });
    api(federation.getFederationMemberReviews).mockResolvedValue({ data: [review(8)] });
    await open('Ciara');
    await waitFor(() => expect(screen.getByText('Comment 8')).toBeTruthy());
    await press(screen.getByTestId('member-profile-message'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/(modals)/federation-messages', params: { compose: 'true', to_user: 'ext-3-56', to_tenant: 'ext-3' } });
    expect(federation.getFederationMember).not.toHaveBeenCalled();
  });
});

it('asks a signed-out visitor to sign in', async () => {
  mockUser = null;
  mockParams = {};
  await open(enMembers.profile.signInRequired);
  expect(getMember).not.toHaveBeenCalled();
});
