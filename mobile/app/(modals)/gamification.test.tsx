// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

jest.mock('react-i18next', () => {
  // The real English words, so a key that does not exist fails here.
  const files: Record<string, unknown> = { gamification: require('@/locales/en/gamification.json'), badge_copy: require('@/locales/en/badge_copy.json'), common: require('@/locales/en/common.json') };
  const make = (own: string) => (key: string, options?: Record<string, unknown>) => {
    const [ns, path] = key.includes(':') ? key.split(':') : [own, key];
    const read = (at: string) => at.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], files[ns]);
    const plural = options?.count === undefined ? undefined : read(`${path}_${options.count === 1 ? 'one' : 'other'}`);
    const value = plural ?? read(path) ?? options?.defaultValue;
    return typeof value === 'string' ? value.replace(/{{(\w+)}}/g, (_, name: string) => String(options?.[name])) : key;
  };
  const translators: Record<string, unknown> = {};
  return { useTranslation: (ns: string | string[]) => {
    const own = Array.isArray(ns) ? ns[0] : ns;
    translators[own] ??= make(own);
    return { t: translators[own], i18n: { language: 'en' } };
  } };
});
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'View' }));
jest.mock('@/lib/observability/report', () => ({ reportException: jest.fn() }));
jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({ bg: '#fff', surface: '#fff', text: '#000', textSecondary: '#666', textMuted: '#999', border: '#ddd', borderSubtle: '#eee', error: '#e00', success: '#0a0' }),
}));
jest.mock('@/lib/hooks/useTenant', () => ({
  usePrimaryColor: () => '#6366f1',
  useTenant: () => ({ tenant: { id: 2, slug: 'hour-timebank' }, hasFeature: (name: string) => name !== 'volunteering', hasModule: () => true }),
}));
jest.mock('@/lib/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 7 } }) }));
const mockShowToast = jest.fn();
jest.mock('@/components/ui/AppToast', () => ({ useAppToast: () => ({ show: mockShowToast, hide: jest.fn(), isToastVisible: false }) }));


const mockPush = jest.fn();
let mockParams: Record<string, string | undefined> = {};
let mockPathname = '/gamification';
jest.mock('expo-router', () => ({
  router: { push: (...args: unknown[]) => mockPush(...args), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
  useFocusEffect: jest.fn(),
  usePathname: () => mockPathname,
  useLocalSearchParams: () => mockParams,
  useNavigation: () => ({ setOptions: jest.fn(), addListener: jest.fn(() => jest.fn()), dispatch: jest.fn() }),
}));
jest.mock('@/components/ui/Avatar', () => 'View');
jest.mock('@/components/ui/BottomSheet', () => {
  const { View } = require('react-native');
  return ({ visible, children, footer, testID }: { visible: boolean; children: React.ReactNode; footer?: React.ReactNode; testID?: string }) => (visible ? <View testID={testID}>{children}{footer}</View> : null);
});
const mockConfirm = jest.fn();
jest.mock('@/components/ui/useConfirm', () => ({ useConfirm: () => ({ confirm: mockConfirm, confirmDialog: null }) }));
jest.mock('@/lib/api/describeApiError', () => ({ describeApiError: (_: unknown, fallback: string) => fallback }));
jest.mock('@/lib/api/gamification', () => ({
  LEADERBOARD_MAX: 100,
  getGamificationProfile: jest.fn(), getDailyRewardStatus: jest.fn(), getMyBadges: jest.fn(), getChallenges: jest.fn(),
  getBadgeCollections: jest.fn(), getLeaderboard: jest.fn(), getNexusScore: jest.fn(), getShopItems: jest.fn(),
  claimDailyReward: jest.fn(), claimChallengeReward: jest.fn(), purchaseShopItem: jest.fn(), updateBadgeShowcase: jest.fn(),
}));

import GamificationScreen from './gamification';
import * as gamificationApi from '@/lib/api/gamification';
import { ApiResponseError } from '@/lib/api/client';

const api = gamificationApi as unknown as Record<string, jest.Mock>;

// The shapes below are the server's own answers, cut down.
const profile = {
  xp: 1564, level: 6, badges_count: 2, current_streak: 0,
  level_progress: { current_xp: 1564, xp_for_current_level: 1500, xp_for_next_level: 2200, progress_percentage: 9 },
};
const earnedBadge = {
  id: 3158, badge_key: 'post_1', name: 'Server name', description: 'Server words', icon: '✏️', type: 'post', threshold: 1,
  awarded_at: '2026-12-27 17:40:00', earned_at: null, is_showcased: 0, earned: true,
  name_code: 'badges.post_1.name', description_code: 'badges.post_1.description',
};
const locked = (over: Record<string, unknown>) => ({ name: 'A', description: '', icon: 'star', earned: false, threshold: 10, progress: 0, ...over });

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = {};
  mockPathname = '/gamification';
  api.getGamificationProfile.mockResolvedValue({ data: profile });
  api.getDailyRewardStatus.mockResolvedValue({ data: { claimed_today: false, reward_xp: 5, next_reward_xp: 7, current_streak: 3 } });
  api.getMyBadges.mockResolvedValue({ data: [earnedBadge] });
  api.getChallenges.mockResolvedValue({ data: [] });
  api.getBadgeCollections.mockResolvedValue({ data: [] });
  api.getLeaderboard.mockResolvedValue({ data: [], meta: {} });
  api.getNexusScore.mockResolvedValue({ data: null });
  api.getShopItems.mockResolvedValue({ data: [], meta: { user_xp: 1564 } });
});

async function open(tab?: string) {
  const view = render(<GamificationScreen />);
  await act(async () => {});
  if (tab) await act(async () => { fireEvent.press(view.getByTestId(`achievements-tab-${tab}`)); });
  return view;
}

describe('Achievements', () => {
  it('fills the level bar from this level to the next, not from nothing', async () => {
    const view = await open();
    expect(view.getByText('Level 6')).toBeTruthy();
    expect(view.getByText('636 XP to level 7')).toBeTruthy();
    expect(view.getByLabelText('636 XP to level 7').props.accessibilityValue).toEqual({ min: 0, max: 100, now: 9 });
    expect(view.getByText('2 badges · 3 day streak')).toBeTruthy();
  });

  it('says so at the top level', async () => {
    api.getGamificationProfile.mockResolvedValue({ data: { ...profile, level_progress: { xp_for_current_level: 110000, xp_for_next_level: 110000, progress_percentage: 0 } } });
    expect((await open()).getByText('You have reached the top level')).toBeTruthy();
  });

  it('loads a tab when it is first opened, and only once', async () => {
    const view = await open();
    expect(api.getMyBadges).toHaveBeenCalledTimes(1);
    expect(api.getNexusScore).not.toHaveBeenCalled();
    expect(api.getShopItems).not.toHaveBeenCalled();
    await act(async () => { fireEvent.press(view.getByTestId('achievements-tab-shop')); });
    await act(async () => { fireEvent.press(view.getByTestId('achievements-tab-badges')); });
    await act(async () => { fireEvent.press(view.getByTestId('achievements-tab-shop')); });
    expect(api.getShopItems).toHaveBeenCalledTimes(1);
  });

  it.each([['/leaderboard', 'getLeaderboard'], ['/nexus-score', 'getNexusScore']])('opens %s on its own tab', async (path, call) => {
    mockPathname = path;
    await open();
    expect(api[call]).toHaveBeenCalled();
    expect(api.getMyBadges).not.toHaveBeenCalled();
  });

  it('claims the daily reward once for two quick taps', async () => {
    api.claimDailyReward.mockResolvedValue({ data: { claimed: true, reward: { xp_earned: 5 } } });
    const view = await open();
    await act(async () => {
      const claim = view.getByTestId('daily-reward-claim');
      fireEvent.press(claim);
      fireEvent.press(claim);
    });
    expect(api.claimDailyReward).toHaveBeenCalledTimes(1);
    expect(mockShowToast).toHaveBeenCalledWith({ title: 'You earned 5 XP.', variant: 'success' });
    expect(view.getByText('Claimed. Come back tomorrow for 7 XP.')).toBeTruthy();
    expect(view.queryByTestId('daily-reward-claim')).toBeNull();
  });

  it('offers a retry when the page itself could not be loaded', async () => {
    api.getGamificationProfile.mockRejectedValue(new ApiResponseError(403, 'No'));
    expect((await open()).getByTestId('gamification-load-failed')).toBeTruthy();
  });

  it('says a part could not be loaded instead of claiming there is nothing', async () => {
    api.getMyBadges.mockRejectedValue(new ApiResponseError(403, 'No'));
    const view = await open();
    expect(view.getByTestId('gamification-section-failed')).toBeTruthy();
    expect(view.getByText('Level 6')).toBeTruthy();
    expect(view.queryByText('No badges yet.')).toBeNull();
  });
});

describe('badges', () => {
  it('shows an earned badge in the reader’s words with its date', async () => {
    const view = await open();
    expect(view.getByText('First Post')).toBeTruthy();
    expect(view.queryByText('Server name')).toBeNull();
    expect(view.getByText('27 Dec 2026')).toBeTruthy();
  });

  it('lists what is still to earn, nearest first, without what the community has switched off', async () => {
    api.getMyBadges.mockResolvedValue({ data: [
      earnedBadge,
      locked({ badge_key: 'far', name: 'Far', type: 'post', progress: 1 }),
      locked({ badge_key: 'near', name: 'Near', type: 'post', progress: 8 }),
      locked({ badge_key: 'off', name: 'Off', type: 'vol', progress: 9 }),
    ] });
    const view = await open();
    fireEvent.press(view.getByText('Still to earn (2)'));
    expect(view.getAllByTestId(/^badge-(far|near|off)$/).map((row) => row.props.testID)).toEqual(['badge-near', 'badge-far']);
    expect(view.getByText('8 of 10')).toBeTruthy();
  });

  it('chooses up to five badges to show', async () => {
    api.updateBadgeShowcase.mockResolvedValue({ data: {} });
    api.getMyBadges.mockResolvedValue({ data: Array.from({ length: 6 }, (_, i) => ({ ...earnedBadge, id: i, badge_key: `b${i}`, name_code: null, name: `B${i}`, is_showcased: i === 0 ? 1 : 0 })) });
    const view = await open();
    fireEvent.press(view.getByTestId('badge-showcase-open'));
    for (const i of [1, 2, 3, 4]) fireEvent.press(view.getByTestId(`badge-showcase-b${i}`));
    expect(view.getByText('5 of 5 chosen')).toBeTruthy();
    fireEvent.press(view.getByTestId('badge-showcase-b5'));
    fireEvent.press(view.getByTestId('badge-showcase-b0'));
    await act(async () => { fireEvent.press(view.getByTestId('badge-showcase-save')); });
    expect(api.updateBadgeShowcase).toHaveBeenCalledWith(['b1', 'b2', 'b3', 'b4']);
  });
});

describe('challenges and journeys', () => {
  const challenge = { id: 11, title: 'Share your skills', description: 'Post two offers.', reward_xp: 40, user_progress: 2, target_count: 2, progress_percent: 100, end_date: '2027-01-31T00:00:00.000000Z', is_completed: true, reward_claimed: false };

  it('claims a finished challenge once', async () => {
    api.getChallenges.mockResolvedValue({ data: [challenge] });
    api.claimChallengeReward.mockResolvedValue({});
    const view = await open('challenges');
    await act(async () => {
      const claim = view.getByTestId('challenge-claim-11');
      fireEvent.press(claim);
      fireEvent.press(claim);
    });
    expect(api.claimChallengeReward).toHaveBeenCalledTimes(1);
    expect(view.queryByTestId('challenge-claim-11')).toBeNull();
    expect(view.getByText('2 of 2 · 40 XP claimed')).toBeTruthy();
  });

  it('names every badge of a journey, says how to get the missing ones and what finishing brings', async () => {
    api.getBadgeCollections.mockResolvedValue({ data: [{
      id: 7, name: 'First steps', description: '', bonus_xp: 100, earned_count: 1, total_count: 2, is_completed: false,
      badges: [{ key: 'a', name: 'First Offer', description: 'Post your first offer', icon: null, earned: true }, { key: 'b', name: 'Helping Hand', description: 'Volunteer 10 hours', icon: null, earned: false }],
    }] });
    const view = await open('journeys');
    expect(view.getByText('1 of 2 badges · 100 XP for all of them')).toBeTruthy();
    expect(view.getByText('First Offer')).toBeTruthy();
    expect(view.queryByText('Post your first offer')).toBeNull();
    expect(view.getByText('Volunteer 10 hours')).toBeTruthy();
  });
});

describe('leaderboard', () => {
  const rows = (count: number) => Array.from({ length: count }, (_, i) => ({ position: i + 1, user: { id: i + 1, name: `Member ${i + 1}`, avatar_url: null }, level: 2, xp: 500 - i, is_current_user: false }));

  it('says where the member stands, also when that is below the rows shown', async () => {
    api.getLeaderboard.mockResolvedValue({ data: rows(20), meta: { your_position: 34, total_entries: 41, has_more: true } });
    const view = await open('leaderboard');
    expect(view.getByText('You are number 34 of 41')).toBeTruthy();
    expect(view.queryByText(/0 badges/)).toBeNull();
    fireEvent.press(view.getByLabelText(/ 1\. Level 2\. 500 XP/));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/(modals)/member-profile', params: { id: '1' } });
  });

  it('keeps the rows while asking for more, stops at a hundred and says so', async () => {
    api.getLeaderboard.mockResolvedValue({ data: rows(20), meta: { has_more: true } });
    const view = await open('leaderboard');
    expect(api.getLeaderboard).toHaveBeenLastCalledWith('monthly', 20);
    fireEvent.press(view.getByTestId('leaderboard-show-more'));
    expect(view.getByText('Member 20')).toBeTruthy();
    await act(async () => {});
    expect(api.getLeaderboard).toHaveBeenLastCalledWith('monthly', 60);
    await act(async () => { fireEvent.press(view.getByTestId('leaderboard-show-more')); });
    expect(api.getLeaderboard).toHaveBeenLastCalledWith('monthly', 100);
    expect(view.queryByTestId('leaderboard-show-more')).toBeNull();
    expect(view.getByTestId('leaderboard-cap')).toBeTruthy();
    await act(async () => { fireEvent.press(view.getByText('All Time')); });
    expect(api.getLeaderboard).toHaveBeenLastCalledWith('all_time', 20);
  });
});

describe('Nexus Score', () => {
  it('names the tier and the parts itself, and shows a tip without its technical parts', async () => {
    api.getNexusScore.mockResolvedValue({ data: {
      total_score: 374, max_score: 1000, percentage: 37.4, percentile: 50, tier: { name: 'Developing', icon: '🌱' },
      breakdown: [{ key: 'quality', label: 'Contribution Quality', score: 186, max: 200, percentage: 93.1 }],
      insights: [{ type: 'strength', title: 'Strongest: quality', message: 'You are at 93%.', icon: '🏆' }],
    } });
    const view = await open('score');
    expect(view.getByText('374 / 1,000')).toBeTruthy();
    expect(view.getByText('Developing')).toBeTruthy();
    expect(view.getByText('Quality of help')).toBeTruthy();
    expect(view.getByText('You are at 93%.')).toBeTruthy();
    expect(view.queryByText(/strength|🏆/)).toBeNull();
  });

  it('says when there is none', async () => {
    expect((await open('score')).getByText('No Nexus Score yet.')).toBeTruthy();
  });
});

describe('XP shop', () => {
  const item = (over: Record<string, unknown>) => ({ id: 5, name: 'Card', description: '', icon: null, item_type: 'cosmetic', cost_xp: 50, stock_limit: null, stock_remaining: null, per_user_limit: null, is_active: true, user_purchases: 0, can_purchase: true, ...over });

  it('says why something cannot be bought, and lets an unlimited one be bought again', async () => {
    api.getShopItems.mockResolvedValue({ meta: { user_xp: 1564 }, data: [
      item({ id: 1, user_purchases: 3 }),
      item({ id: 2, user_purchases: 1, per_user_limit: 1, can_purchase: false }),
      item({ id: 3, cost_xp: 2000, can_purchase: false, stock_limit: 10, stock_remaining: 3 }),
      item({ id: 4, stock_limit: 3, stock_remaining: 0, can_purchase: false }),
    ] });
    const view = await open('shop');
    expect(view.getAllByTestId(/^shop-buy-/).map((button) => button.props.testID)).toEqual(['shop-buy-1']);
    expect(view.getByText('50 XP · Owned')).toBeTruthy();
    expect(view.getByText(/3 left · You need 436 more XP$/)).toBeTruthy();
    expect(view.getByText('50 XP · Sold out')).toBeTruthy();
  });

  it('asks before spending, and repeats the same key after an uncertain failure', async () => {
    api.getShopItems.mockResolvedValue({ meta: { user_xp: 1564 }, data: [item({})] });
    api.purchaseShopItem.mockRejectedValueOnce(new Error('lost')).mockResolvedValue({});
    const view = await open('shop');
    fireEvent.press(view.getByTestId('shop-buy-5'));
    expect(api.purchaseShopItem).not.toHaveBeenCalled();
    await act(async () => { await mockConfirm.mock.calls[0][0].onConfirm(); });
    expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'danger' }));
    await act(async () => { await mockConfirm.mock.calls[0][0].onConfirm(); });
    const [first, second] = api.purchaseShopItem.mock.calls;
    expect(second).toEqual(first);
    await waitFor(() => expect(api.getShopItems).toHaveBeenCalledTimes(2));
    await act(async () => { await mockConfirm.mock.calls[0][0].onConfirm(); });
    expect(api.purchaseShopItem.mock.calls[2][1]).not.toBe(first[1]);
  });
});
