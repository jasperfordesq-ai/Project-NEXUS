// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { ScrollView } from 'react-native';
import type { WalletBalanceResponse } from '@/lib/api/wallet';

// --- Mocks ---

let mockFocus: () => void | (() => void) = () => undefined;
const mockGetWalletBalance = jest.fn<Promise<WalletBalanceResponse>, []>();
jest.mock('@/lib/api/wallet', () => ({
  getWalletBalance: () => mockGetWalletBalance(),
}));

jest.mock('expo-router', () => ({
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn(), setOptions: jest.fn() }),
  // Runs when the screen gets focus: on mount here, and again when a test calls mockFocus().
  useFocusEffect: (callback: () => void | (() => void)) => {
    const { useEffect } = require('react');
    useEffect(() => {
      mockFocus = callback;
      return callback();
    }, [callback]);
  },
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn() },
  useLocalSearchParams: () => ({}),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      const map: Record<string, string> = {
        'timeBalance': 'Time balance',
        'hubEyebrow': 'Your timebank space',
        'sessionUnavailableTitle': 'Your session is unavailable',
        'sessionUnavailableSubtitle': 'We could not load your profile. Please sign in again.',
        'auth:login.submit': 'Sign in',
        'balanceLabel': `${String(opts?.balance ?? '')} hrs · Time balance`,
        'viewWallet': 'View wallet',
        'editProfile': 'Edit profile',
        'browseMembers': 'Browse Members',
        'settings': 'Settings',
        'menuLabels.helpSupport': 'Help & support',
        'navDescriptions.helpSupport': 'Ask a question, report a problem or share an idea with your community’s support team.',
        'wallet': 'Wallet',
        'messages': 'Messages',
        'notifications': 'Notifications',
        'matches': '[object Object]',
        'reviews': '[object Object]',
        'menuLabels.activity': 'Activity',
        'menuLabels.matches': 'Matches',
        'menuLabels.reviews': 'Reviews',
        'listings': 'Listings',
        'marketplace': 'Marketplace',
        'marketplaceSection': 'Marketplace',
        'marketplaceBrowse': 'Browse marketplace',
        'marketplaceSearch': 'Marketplace search',
        'marketplaceNearby': 'Nearby marketplace',
        'marketplaceFree': 'Free items',
        'marketplaceSell': 'Sell something',
        'marketplaceMyListings': 'My marketplace listings',
        'marketplaceSellerSetup': 'Seller setup',
        'marketplaceOrders': 'Marketplace orders',
        'marketplaceSales': 'Sales orders',
        'marketplacePickups': 'Marketplace pickups',
        'marketplaceShipping': 'Shipping options',
        'marketplaceCoupons': 'Marketplace coupons',
        'marketplaceOffers': 'Marketplace offers',
        'marketplaceSaved': 'Saved marketplace',
        'marketplaceSellerCoupons': 'Seller coupons',
        'marketplacePickupTools': 'Pickup tools',
        'marketplacePromotions': 'Promotions',
        'marketplaceSavedSearches': 'Saved searches',
        'marketplaceTools': 'Seller tools',
        'marketplacePayments': 'Seller payments',
        'signOut': 'Sign out',
        'signOutConfirmTitle': 'Sign out',
        'signOutConfirmMessage': 'Are you sure you want to sign out?',
        'hrs': 'hrs',
        'search': 'Search',
        'jobs': 'Jobs',
        'groups': 'Groups',
        'groupExchanges': 'Group exchanges',
        'connections': 'Connections',
        'events': 'Events',
        'aiChat': 'AI Assistant',
        'achievements': 'Achievements',
        'myGoals': 'My Goals',
        'volunteering': 'Volunteering',
        'organisations': 'Organisations',
        'blog': 'Blog',
        'skills': 'Skills & Endorsements',
        'courses:title': 'Courses',
        'courses:subtitle': 'Learn new skills with your community',
        'podcasts:title': 'Podcasts',
        'podcasts:subtitle': 'Community audio from members.',
        'clubs:title': 'Clubs & Associations',
        'clubs:subtitle': 'Find local clubs and associations.',
        'venues:directory.title': 'Partner venues',
        'venues:directory.intro': 'Local places that welcome members.',
        'federation': 'Federation',
        'federationSection': 'Partner communities',
        'federationHub': 'Federation hub',
        'federationPartners': 'Partner communities',
        'federationMembers': 'Federated members',
        'federationConnections': 'Federation connections',
        'federationMessages': 'Federated messages',
        'federationListings': 'Federated listings',
        'federationGroups': 'Federated groups',
        'federationEvents': 'Federated events',
        'federationSettings': 'Federation settings',
        'myProfile': 'My Profile',
        'mySpace': 'My Space',
        'discover': 'Discover',
        'explore': 'Explore',
        'account': 'Account',
        'quickStats.profile': 'Profile',
        'quickStats.profileIncomplete': 'To finish',
        'navDescriptions.myProfile': 'View your public profile and federation visibility.',
        'navDescriptions.wallet': 'Review your balance, transactions, and time credit history.',
        'navDescriptions.messages': 'Open conversations and federation messages.',
        'navDescriptions.notifications': 'Review recent alerts and mark updates as read.',
        'navDescriptions.activity': 'Review your recent hours, connections, posts, skills, and timeline.',
        'navDescriptions.matches': 'Review recommended listings, jobs, volunteering, and groups.',
        'navDescriptions.reviews': 'Review feedback you have received and exchanges waiting for a review.',
        'navDescriptions.achievements': 'Badges, levels, streaks, and community progress.',
        'navDescriptions.myGoals': 'Track personal goals and timebank milestones.',
        'navDescriptions.discover': 'Open the discovery hub with listings, events, groups, members, and posts.',
        'navDescriptions.groups': 'Your community spaces and group conversations.',
        'navDescriptions.groupExchanges': 'Review multi-person time exchanges, splits, confirmations, and completion status.',
        'navDescriptions.search': 'Search listings, members, events, groups, and posts.',
        'navDescriptions.listings': 'Browse offers, requests, and timebank exchanges.',
        'navDescriptions.marketplace': 'Buy, sell, save, and manage community marketplace listings.',
        'navDescriptions.marketplaceBrowse': 'Browse all marketplace listings, categories, and maps.',
        'navDescriptions.marketplaceSearch': 'Search marketplace listings by keyword, category, delivery method, and price.',
        'navDescriptions.marketplaceNearby': 'Find marketplace listings around you on the map.',
        'navDescriptions.marketplaceFree': 'Browse free community items and giveaway listings.',
        'navDescriptions.marketplaceSell': 'Create a new marketplace listing with photos, price, delivery, and category details.',
        'navDescriptions.marketplaceMyListings': 'Review, edit, and manage the marketplace items you have listed.',
        'navDescriptions.marketplaceSellerSetup': 'Create or update the seller profile used by marketplace buyers.',
        'navDescriptions.marketplaceOrders': 'Track marketplace purchases, sales, payments, pickup, delivery, ratings, and disputes.',
        'navDescriptions.marketplaceSales': 'Manage orders placed with you, including fulfillment, pickup, delivery, and buyer updates.',
        'navDescriptions.marketplacePickups': 'Show pickup reservations and QR codes for click-and-collect orders.',
        'navDescriptions.marketplaceShipping': 'Review postage, collection, local delivery, and community delivery options.',
        'navDescriptions.marketplaceCoupons': 'Browse active merchant coupons and show checkout QR codes.',
        'navDescriptions.marketplaceOffers': 'Review offers you have made or received on marketplace listings.',
        'navDescriptions.marketplaceSaved': 'Open your saved marketplace collections and saved search alerts.',
        'navDescriptions.marketplaceSellerCoupons': 'Create, edit, and review redemptions for your seller coupons.',
        'navDescriptions.marketplacePickupTools': 'Manage pickup slots, scan pickup QR codes, and review reservations.',
        'navDescriptions.marketplacePromotions': 'Promote active listings and review marketplace campaign metrics.',
        'navDescriptions.marketplaceSavedSearches': 'Create saved marketplace searches and manage alert preferences.',
        'navDescriptions.marketplaceTools': 'Manage seller tools, promotions, pickup slots, collections, searches, and coupons.',
        'navDescriptions.marketplacePayments': 'Set up or review Stripe Connect seller payments.',
        'navDescriptions.jobs': 'Browse job vacancies, applications, and your own postings.',
        'navDescriptions.events': 'Browse workshops, meetups, and community gatherings.',
        'navDescriptions.browseMembers': 'Find neighbours by name, profile, or shared interests.',
        'navDescriptions.volunteering': 'Discover opportunities, hours, and applications.',
        'navDescriptions.organisations': 'Browse local partners and community organisations.',
        'navDescriptions.blog': 'Read community news, stories, and platform updates.',
        'navDescriptions.skills': 'Manage your skills and member endorsements.',
        'navDescriptions.aiChat': 'Ask the assistant for help finding your way around.',
        'navDescriptions.federation': 'Explore partner communities and cross-timebank tools.',
        'navDescriptions.federationHub': 'Review federation status, partners, activity, and quick links.',
        'navDescriptions.federationPartners': 'Browse partner communities connected to your timebank.',
        'navDescriptions.federationMembers': 'Find members across connected communities.',
        'navDescriptions.federationConnections': 'Manage cross-community connection requests.',
        'navDescriptions.federationMessages': 'Open conversations with members in partner communities.',
        'navDescriptions.federationListings': 'Browse federated offers and requests.',
        'navDescriptions.federationGroups': 'Explore groups shared by partner communities.',
        'navDescriptions.federationEvents': 'Discover events from connected communities.',
        'navDescriptions.federationSettings': 'Review federation visibility and sharing preferences.',
        'navDescriptions.settings': 'Security, notifications, preferences, and account controls.',
        'common:buttons.cancel': 'Cancel',
        // Rendered by <SourceRepositoryLink />, which reads the 'common' namespace directly.
        attribution: 'Project NEXUS is open-source software licensed under AGPL-3.0-or-later.',
        'sourceRepo.builtOn': 'Built on Project NEXUS by Jasper Ford',
        'sourceRepo.accessibilityLabel':
          'Built on Project NEXUS by Jasper Ford. Opens the source code repository on GitHub.',
      };
      return map[key] ?? key;
    },
    i18n: { language: 'en' },
  }),
}));

const mockLogout = jest.fn();
const mockUseAuth = jest.fn();
const mockHasFeature = jest.fn<boolean, [string]>(() => true);
const mockHasModule = jest.fn<boolean, [string]>(() => true);

jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: (...args: unknown[]) => mockUseAuth(...args),
}));

// The community on screen. `settings` carries its Admin → Welcome steps choice.
let mockTenant: { settings?: Record<string, unknown> } | null = null;

const defaultAuthState = {
  isLoading: false,
  user: {
    id: 1,
    email: 'alice@example.com',
    name: 'Alice Smith',
    avatar_url: null,
    balance: 4.5,
  },
  displayName: 'Alice Smith',
  logout: mockLogout,
  refreshUser: jest.fn(),
};

jest.mock('@/lib/hooks/useTenant', () => ({
  usePrimaryColor: () => '#006FEE',
  useTenant: () => ({
    tenant: mockTenant,
    hasFeature: (feature: string) => mockHasFeature(feature),
    hasModule: (module: string) => mockHasModule(module),
  }),
}));

jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({
    bg: '#ffffff',
    surface: '#f8f9fa',
    text: '#000000',
    textSecondary: '#666666',
    textMuted: '#999999',
    border: '#dddddd',
  }),
}));

jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn().mockResolvedValue(undefined),
  notificationAsync: jest.fn().mockResolvedValue(undefined),
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
}));

jest.mock('@expo/vector-icons', () => ({
  Ionicons: 'View',
}));

jest.mock('@/components/ui/Avatar', () => () => null);
jest.mock('@/components/ui/Skeleton', () => ({
  ProfileSkeleton: () => null,
  ExchangeCardSkeleton: () => null,
}));

// Auto-confirm: invoking confirm() runs the action immediately, mirroring the
// old Alert.alert destructive button-press simulation.
jest.mock('@/components/ui/useConfirm', () => ({
  useConfirm: () => ({
    confirm: (opts: { onConfirm: () => void | Promise<void> }) => {
      void opts.onConfirm();
    },
    confirmDialog: null,
  }),
}));

/*
  These screens now open external links through `useOpenExternalUrl`, which reports a
  failure to the member with a toast. `useToast` throws outside a ToastProvider, and these
  tests render the screen on its own. Stable references so a screen holding `show` in a
  dependency array does not re-run its effects on every render.
*/
jest.mock('@/components/ui/AppToast', () => {
  const show = jest.fn();
  const hide = jest.fn();
  return { useAppToast: () => ({ show, hide, isToastVisible: false }) };
});


// --- Tests ---

import MoreScreen from './profile';
import { router } from 'expo-router';

describe('MoreScreen (More tab)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseAuth.mockReturnValue(defaultAuthState);
    mockHasFeature.mockReturnValue(true);
    mockHasModule.mockReturnValue(true);
    mockTenant = null;
    // Unanswered unless a test answers it, so the signed-in record's balance is on screen.
    mockGetWalletBalance.mockReset().mockReturnValue(new Promise(() => undefined));
  });

  describe('the wallet balance and button', () => {
    const answer = (balance: number): WalletBalanceResponse => ({
      data: { balance, total_credits: 0, total_debits: 0, currency: 'hours' },
    });

    it('shows a quarter hour exactly, not rounded to one place', () => {
      mockUseAuth.mockReturnValue({ ...defaultAuthState, user: { ...defaultAuthState.user, balance: 2.25 } });

      const { getByText } = render(<MoreScreen />);

      expect(getByText('2.25 hrs · Time balance')).toBeTruthy();
    });

    it('shows neither the balance nor the wallet button when the community has no wallet', () => {
      mockHasModule.mockImplementation((module) => module !== 'wallet');

      const { getByText, queryByTestId, queryByText } = render(<MoreScreen />);

      expect(getByText('Edit profile')).toBeTruthy();
      expect(queryByTestId('profile-view-wallet')).toBeNull();
      expect(queryByText('4.5 hrs · Time balance')).toBeNull();
      expect(mockGetWalletBalance).not.toHaveBeenCalled();
    });

    it('reads the balance once on opening and once each time the member comes back', async () => {
      mockGetWalletBalance.mockResolvedValueOnce(answer(10));
      const { findByText, getByText, queryByText } = render(<MoreScreen />);
      expect(await findByText('10 hrs · Time balance')).toBeTruthy();
      expect(mockGetWalletBalance).toHaveBeenCalledTimes(1);

      let resolve: (value: WalletBalanceResponse) => void = () => undefined;
      mockGetWalletBalance.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
      act(() => { mockFocus(); });

      // The old figure stays on screen while the new one is on its way.
      expect(mockGetWalletBalance).toHaveBeenCalledTimes(2);
      expect(getByText('10 hrs · Time balance')).toBeTruthy();

      await act(async () => { resolve(answer(8)); });
      expect(getByText('8 hrs · Time balance')).toBeTruthy();
      expect(queryByText('10 hrs · Time balance')).toBeNull();
      expect(mockGetWalletBalance).toHaveBeenCalledTimes(2);
    });

    it('keeps the last known balance when it cannot be read again', async () => {
      const { ApiResponseError } = jest.requireActual('@/lib/api/client');
      mockGetWalletBalance.mockResolvedValueOnce(answer(10));
      const { findByText, getByText } = render(<MoreScreen />);
      await findByText('10 hrs · Time balance');

      mockGetWalletBalance.mockRejectedValueOnce(new ApiResponseError(429, 'Too many requests'));
      await act(async () => { mockFocus(); });

      await waitFor(() => expect(mockGetWalletBalance).toHaveBeenCalledTimes(2));
      expect(getByText('10 hrs · Time balance')).toBeTruthy();
    });
  });

  /*
    Where a community has made the welcome steps optional the app no longer sends an
    unfinished member to them, so this card is how they get back to them (13 Nov 2026).
  */
  describe('the "Profile — To finish" card', () => {
    const unfinished = { ...defaultAuthState, user: { ...defaultAuthState.user, onboarding_completed: false } };

    it('opens the welcome steps for a member who has not finished them', () => {
      mockUseAuth.mockReturnValue(unfinished);
      mockTenant = { settings: { onboarding_enabled: true, onboarding_mandatory: false } };

      const { getByTestId } = render(<MoreScreen />);
      fireEvent.press(getByTestId('profile-finish-welcome-steps'));

      expect(router.push).toHaveBeenCalledWith('/(modals)/onboarding');
    });

    it('is not shown while the community has the steps switched off', () => {
      mockUseAuth.mockReturnValue(unfinished);
      mockTenant = { settings: { onboarding_enabled: false } };

      const { queryByTestId, queryByText } = render(<MoreScreen />);

      expect(queryByTestId('profile-finish-welcome-steps')).toBeNull();
      expect(queryByText('To finish')).toBeNull();
    });

    it('is not shown to a member who has finished, and neither is a count of menu items', () => {
      mockUseAuth.mockReturnValue({ ...defaultAuthState, user: { ...defaultAuthState.user, onboarding_completed: true } });

      const { queryByTestId, queryByText } = render(<MoreScreen />);

      expect(queryByTestId('profile-finish-welcome-steps')).toBeNull();
      expect(queryByText('quickStats.profileComplete')).toBeNull();
      expect(queryByText('quickStats.network')).toBeNull();
    });
  });

  it('renders the user display name and email', () => {
    const { getByText } = render(<MoreScreen />);
    expect(getByText('Alice Smith')).toBeTruthy();
    expect(getByText('alice@example.com')).toBeTruthy();
  });

  it('renders the time balance chip when balance is present', () => {
    const { getByText } = render(<MoreScreen />);
    // Chip text: "{balance} hrs · Time balance"
    expect(getByText('4.5 hrs · Time balance')).toBeTruthy();
  });

  it('renders Edit Profile and View Wallet action buttons', () => {
    const { getByText } = render(<MoreScreen />);
    expect(getByText('Edit profile')).toBeTruthy();
    expect(getByText('View wallet')).toBeTruthy();
  });

  it('renders My Space section with profile navigation items', () => {
    const { getByLabelText, getByText, queryByText } = render(<MoreScreen />);
    expect(getByText('My Space')).toBeTruthy();
    expect(queryByText('My Profile')).toBeNull();
    fireEvent.press(getByLabelText('My Space'));
    expect(getByText('My Profile')).toBeTruthy();
    expect(getByText('Wallet')).toBeTruthy();
    expect(getByText('Messages')).toBeTruthy();
    expect(getByText('Notifications')).toBeTruthy();
    expect(getByText('Reviews')).toBeTruthy();
    expect(getByText('Achievements')).toBeTruthy();
    expect(getByText('My Goals')).toBeTruthy();
  });

  it('renders Discover section with community navigation items', () => {
    const { getAllByText, getByText, queryByText } = render(<MoreScreen />);
    // The section heading only: the link inside it is called Explore.
    expect(getAllByText('Discover')).toHaveLength(1);
    expect(getByText('Explore')).toBeTruthy();
    expect(getByText('Open the discovery hub with listings, events, groups, members, and posts.')).toBeTruthy();
    expect(getByText('Browse marketplace')).toBeTruthy();
    expect(getByText('Browse all marketplace listings, categories, and maps.')).toBeTruthy();
    expect(getByText('Search')).toBeTruthy();
    expect(getByText('Listings')).toBeTruthy();
    expect(queryByText('Buy, sell, save, and manage community marketplace listings.')).toBeNull();
    expect(getByText('Jobs')).toBeTruthy();
    expect(getByText('Events')).toBeTruthy();
    expect(getByText('Groups')).toBeTruthy();
    expect(getByText('Group exchanges')).toBeTruthy();
    expect(getByText('Browse Members')).toBeTruthy();
    expect(getByText('Volunteering')).toBeTruthy();
    expect(queryByText('Blog')).toBeNull();
    expect(getByText('Skills & Endorsements')).toBeTruthy();
    expect(getByText('AI Assistant')).toBeTruthy();
  });

  it('puts Explore first, then Browse members, and Group exchanges between Groups and Connections', () => {
    const { getAllByRole, getByLabelText, toJSON } = render(<MoreScreen />);
    expect(getAllByRole('header').length).toBeGreaterThan(0);
    expect(getByLabelText('Browse Members')).toBeTruthy();
    // The pull-down control is an element, which cannot be written out as text.
    const tree = JSON.stringify(toJSON(), (key, value) => (key === 'refreshControl' ? undefined : value));
    const at = (label: string) => tree.indexOf(`"accessibilityLabel":"${label}"`);
    const order = ['Explore', 'Browse Members', 'Volunteering', 'Organisations', 'Events', 'Groups', 'Group exchanges', 'Connections'].map(at);
    expect(order.every((position) => position > -1)).toBe(true);
    expect(order).toEqual([...order].sort((x, y) => x - y));
    // Search closes the list: every other link in this section comes before it.
    const { getAllByRole: links } = render(<MoreScreen />);
    const labels = links('button').map((link) => link.props.accessibilityLabel);
    expect(labels.indexOf('Search')).toBeGreaterThan(labels.indexOf('AI Assistant'));
    expect(labels[labels.indexOf('Search') + 1]).toBe('Partner communities');
    // The link was called Discover until 26 Dec 2026; only the heading keeps that word.
    expect(at('Discover')).toBe(-1);
  });

  it('reads the balance again when the page is pulled down', async () => {
    const { UNSAFE_getByType } = render(<MoreScreen />);
    await waitFor(() => expect(mockGetWalletBalance).toHaveBeenCalled());
    const before = mockGetWalletBalance.mock.calls.length;
    const { refreshControl } = UNSAFE_getByType(ScrollView).props;
    await act(async () => { refreshControl.props.onRefresh(); });
    expect(mockGetWalletBalance.mock.calls.length).toBe(before + 1);
  });

  it('opens the Explore page from the Explore link', () => {
    const { getByLabelText } = render(<MoreScreen />);

    fireEvent.press(getByLabelText('Explore'));

    expect(router.push).toHaveBeenCalledWith('/(tabs)/explore');
  });

  it('keeps only Browse marketplace in Discover and removes Marketplace shortcut clutter', () => {
    const { getByText, queryByLabelText, queryByText } = render(<MoreScreen />);

    expect(getByText('Browse marketplace')).toBeTruthy();
    expect(queryByLabelText('Marketplace')).toBeNull();
    expect(queryByText('Marketplace search')).toBeNull();
    expect(queryByText('Nearby marketplace')).toBeNull();
    expect(queryByText('Free items')).toBeNull();
    expect(queryByText('Sell something')).toBeNull();
    expect(queryByText('My marketplace listings')).toBeNull();
    expect(queryByText('Seller setup')).toBeNull();
    expect(queryByText('Marketplace orders')).toBeNull();
    expect(queryByText('Sales orders')).toBeNull();
    expect(queryByText('Marketplace pickups')).toBeNull();
    expect(queryByText('Shipping options')).toBeNull();
    expect(queryByText('Marketplace coupons')).toBeNull();
    expect(queryByText('Marketplace offers')).toBeNull();
    expect(queryByText('Saved marketplace')).toBeNull();
    expect(queryByText('Seller coupons')).toBeNull();
    expect(queryByText('Pickup tools')).toBeNull();
    expect(queryByText('Promotions')).toBeNull();
    expect(queryByText('Saved searches')).toBeNull();
    expect(queryByText('Seller tools')).toBeNull();
    expect(queryByText('Seller payments')).toBeNull();
  });

  it('keeps My Space collapsed above Account until opened', () => {
    const { getAllByText, getByLabelText, getByText, queryByText } = render(<MoreScreen />);

    expect(getByText('My Space')).toBeTruthy();
    expect(queryByText('My Profile')).toBeNull();
    expect(getAllByText('Account').length).toBeGreaterThanOrEqual(1);

    fireEvent.press(getByLabelText('My Space'));
    expect(getByText('My Profile')).toBeTruthy();
  });

  it('renders direct federation shortcuts in the partner communities section', () => {
    const { getByLabelText, getByText } = render(<MoreScreen />);

    expect(getByText('Partner communities')).toBeTruthy();
    fireEvent.press(getByLabelText('Partner communities'));
    expect(getByText('Federation hub')).toBeTruthy();
    expect(getByText('Federated members')).toBeTruthy();
    expect(getByText('Federation connections')).toBeTruthy();
    expect(getByText('Federated messages')).toBeTruthy();
    expect(getByText('Federated listings')).toBeTruthy();
    expect(getByText('Federated groups')).toBeTruthy();
    expect(getByText('Federated events')).toBeTruthy();
    expect(getByText('Federation settings')).toBeTruthy();
  });

  it('opens federated members directly from the partner communities shortcuts', () => {
    const { getByLabelText } = render(<MoreScreen />);

    fireEvent.press(getByLabelText('Partner communities'));
    fireEvent.press(getByLabelText('Federated members'));

    expect(router.push).toHaveBeenCalledWith('/(modals)/federation-members');
  });

  it('renders Settings in the Account section', () => {
    const { getAllByText, getByText } = render(<MoreScreen />);
    expect(getAllByText('Account').length).toBeGreaterThanOrEqual(1);
    expect(getByText('Settings')).toBeTruthy();
  });

  it('offers Help & support in the Account section, opening the native form', () => {
    const { getByLabelText } = render(<MoreScreen />);

    fireEvent.press(getByLabelText('Help & support'));

    expect(router.push).toHaveBeenCalledWith('/(modals)/help-support');
  });

  it('keeps Help & support reachable even when every module is switched off', () => {
    // Asking for help is how a member reports that something is NOT working.
    mockHasModule.mockImplementation(() => false);
    mockHasFeature.mockImplementation(() => false);

    const { getByText } = render(<MoreScreen />);

    expect(getByText('Help & support')).toBeTruthy();
  });

  it('makes the newly completed member modules reachable from ordinary navigation', () => {
    const { getByLabelText, getByText } = render(<MoreScreen />);

    expect(getByText('Courses')).toBeTruthy();
    expect(getByText('Podcasts')).toBeTruthy();
    expect(getByText('Clubs & Associations')).toBeTruthy();
    expect(getByText('Partner venues')).toBeTruthy();

    fireEvent.press(getByLabelText('Courses'));
    fireEvent.press(getByLabelText('Podcasts'));
    fireEvent.press(getByLabelText('Clubs & Associations'));
    fireEvent.press(getByLabelText('Partner venues'));

    expect(router.push).toHaveBeenNthCalledWith(1, '/(modals)/courses');
    expect(router.push).toHaveBeenNthCalledWith(2, '/(modals)/podcasts');
    expect(router.push).toHaveBeenNthCalledWith(3, '/(modals)/clubs');
    expect(router.push).toHaveBeenNthCalledWith(4, '/(modals)/venues');
  });

  it('hides More menu buttons when their backend module is disabled', () => {
    mockHasModule.mockImplementation((module: string) => !['wallet', 'messages', 'notifications', 'listings', 'settings'].includes(module));

    const { getByText, queryByText } = render(<MoreScreen />);

    expect(queryByText('Wallet')).toBeNull();
    expect(queryByText('Messages')).toBeNull();
    expect(queryByText('Notifications')).toBeNull();
    expect(queryByText('Listings')).toBeNull();
    expect(queryByText('Settings')).toBeNull();
    expect(getByText('Browse marketplace')).toBeTruthy();
  });

  it('hides More menu buttons when their backend feature is disabled', () => {
    mockHasFeature.mockImplementation((feature: string) => !['marketplace', 'events', 'groups', 'volunteering', 'blog', 'ai_chat', 'federation', 'courses', 'podcasts', 'partner_venues', 'caring_community'].includes(feature));

    const { getByLabelText, queryByText } = render(<MoreScreen />);

    expect(queryByText('Browse marketplace')).toBeNull();
    expect(queryByText('Events')).toBeNull();
    expect(queryByText('Groups')).toBeNull();
    expect(queryByText('Volunteering')).toBeNull();
    // The server refuses organisations too when volunteering is off.
    expect(queryByText('Organisations')).toBeNull();
    expect(queryByText('Blog')).toBeNull();
    expect(queryByText('AI Assistant')).toBeNull();
    expect(queryByText('Federation')).toBeNull();
    expect(queryByText('Courses')).toBeNull();
    expect(queryByText('Podcasts')).toBeNull();
    expect(queryByText('Partner venues')).toBeNull();
    // Clubs belong to Caring Community (owner, 27 Dec 2026).
    expect(queryByText('Clubs & Associations')).toBeNull();
    fireEvent.press(getByLabelText('My Space'));
    expect(queryByText('Wallet')).toBeTruthy();
  });

  it('renders the Sign out button', () => {
    const { getByTestId, getByText } = render(<MoreScreen />);
    expect(getByText('Sign out')).toBeTruthy();
    expect(getByTestId('profile-sign-out')).toBeTruthy();
  });

  // 🔴 These two used to be one test called "renders ProfileSkeleton when user is null",
  // because the screen could not tell the cases apart: `!user` meant both "still loading" and
  // "finished, no session", and both drew a skeleton. A member whose session failed to restore
  // therefore sat in front of a loading placeholder for ever, with no way out but to kill the
  // app. This screen had no failure branch at all.
  it('shows the skeleton WHILE auth is still resolving', () => {
    mockUseAuth.mockReturnValueOnce({
      user: null,
      isLoading: true,
      displayName: '',
      logout: jest.fn(),
      refreshUser: jest.fn(),
    });

    const { queryByText, queryByTestId } = render(<MoreScreen />);

    expect(queryByText('Alice Smith')).toBeNull();
    // Still loading is not a failure — no error state yet.
    expect(queryByTestId('profile-session-unavailable')).toBeNull();
  });

  it('🔴 explains itself, with a way out, once auth has finished and there is no session', () => {
    mockUseAuth.mockReturnValueOnce({
      user: null,
      isLoading: false,
      displayName: '',
      logout: jest.fn(),
      refreshUser: jest.fn(),
    });

    const { queryByText, getByTestId } = render(<MoreScreen />);

    expect(queryByText('Alice Smith')).toBeNull();
    expect(queryByText('alice@example.com')).toBeNull();
    // The dead end is the defect. There must be an explanation and an action.
    expect(getByTestId('profile-session-unavailable')).toBeTruthy();
    expect(queryByText('Your session is unavailable')).toBeTruthy();
    expect(queryByText('Sign in')).toBeTruthy();
  });

  // AGPL-3.0-or-later Section 7(b): the notice AND the source link must both stay
  // reachable from ordinary navigation. Fix the screen if these fail, not the test.
  it('renders the AGPL attribution footer', () => {
    const { getByText } = render(<MoreScreen />);
    expect(getByText(/AGPL-3\.0-or-later/)).toBeTruthy();
  });

  it('renders the source-repository link alongside the attribution footer', () => {
    const { getByTestId, getByText } = render(<MoreScreen />);
    expect(getByTestId('source-repository-link')).toBeTruthy();
    expect(getByText('Built on Project NEXUS by Jasper Ford')).toBeTruthy();
  });
});
