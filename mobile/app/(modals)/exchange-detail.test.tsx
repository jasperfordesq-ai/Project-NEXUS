// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { RefreshControl, StyleSheet } from 'react-native';
import { act, fireEvent, render, renderHook, waitFor } from '@testing-library/react-native';

// --- Mocks ---
let mockRouteId: string | string[] | undefined = '5';
let mockUserId = 99;
let mockTenantId = 2;
let mockMessaging = true;
let mockListingConfig: Record<string, unknown> | undefined;

jest.mock('expo-router', () => ({
  useFocusEffect: jest.fn(),
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn() },
  useLocalSearchParams: () => ({ id: mockRouteId }),
  useNavigation: () => ({ setOptions: jest.fn() }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      const map: Record<string, string> = {
        'detail.title': 'Exchange Details',
        'detail.invalidId': 'Invalid exchange ID.',
        'detail.notFound': 'Exchange not found.',
        'detail.goBack': 'Go Back',
        'detail.postedBy': 'Posted by',
        'detail.timeEstimate': 'Time Estimate',
        'detail.requestService': 'Request this Service',
        'detail.offerHelp': 'Offer Help',
        'detail.requestExchange': 'Request exchange',
        'detail.requestHoursPlaceholder': 'Proposed hours',
        'detail.requestMessagePlaceholder': 'Add a note for the member',
        'detail.sendRequest': 'Send request',
        'detail.cancel': 'Cancel',
        'detail.exchangeActive': 'Exchange open',
        'detail.exchangeActiveTitle': 'Exchange already open',
        'detail.exchangeActiveMessage': 'You already have an exchange in progress for this listing.',
        'detail.messageMember': 'Message',
        'detail.save': 'Save',
        'detail.communityActions': 'Community actions',
        'detail.like': 'Like',
        'detail.comment': 'Comment',
        'detail.share': 'Share',
        'detail.report': 'Report',
        'detail.reported': 'Reported',
        'detail.renew': 'Renew',
        'detail.delete': 'Delete',
        'detail.deleteTitle': 'Delete listing',
        'detail.deleteMessage': 'Delete this listing?',
        'detail.deleteConfirm': 'Delete',
        'detail.reportTitle': 'Report this listing',
        'detail.reportSubmit': 'Submit report',
        'detail.reportDetailsPlaceholder': 'Add details (optional)',
        'detail.reportReason.safety_concern': 'Safety concern',
        'detail.reportReason.spam': 'Spam',
        'detail.ownerTools': 'Listing tools',
        'offering': 'Offering',
        'requesting': 'Requesting',
        'common:errors.alertTitle': 'Error',
        'common:buttons.cancel': 'Cancel',
        'detail.imageThumbnail': opts ? `Show listing image ${String(opts.number ?? '')}` : 'Show listing image',
        'exchanges:detail.hours': opts ? `${String((opts.replace as { count?: string } | undefined)?.count ?? opts.count ?? 0)} hrs` : '0 hrs',
        'mine.visibleUntil': `Visible until ${String(opts?.date ?? '')}`,
        'mine.rejectedReason': `Reason given: ${String(opts?.reason ?? '')}`,
      };
      return map[key] ?? key;
    },
    i18n: { language: 'en' },
  }),
}));

jest.mock('@/lib/hooks/useTenant', () => ({
  usePrimaryColor: () => '#6366f1',
  useTenant: () => ({
    tenant: { id: mockTenantId, listing_config: mockListingConfig },
    hasFeature: (feature: string) => feature !== 'direct_messaging' || mockMessaging,
    hasModule: () => true,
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
    borderSubtle: '#eeeeee',
    error: '#e53e3e',
    success: '#22c55e',
    warning: '#f59e0b',
    info: '#3b82f6',
    errorBg: '#fee2e2',
    successBg: '#dcfce7',
    infoBg: '#dbeafe',
  }),
}));

const mockUseApi = jest.fn();
jest.mock('@/lib/hooks/useApi', () => ({
  useApi: (...args: unknown[]) => mockUseApi(...args),
}));

jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: mockUserId, name: 'Current User' } }),
}));

jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn().mockResolvedValue(undefined),
  ImpactFeedbackStyle: { Medium: 'medium', Light: 'light' },
  notificationAsync: jest.fn().mockResolvedValue(undefined),
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
}));

jest.mock('@expo/vector-icons', () => ({
  Ionicons: 'View',
}));

// Mirror the volunteering-detail.test.tsx convention: the project BottomSheet
// wrapper renders its title + children inline when visible, nothing otherwise.
jest.mock('@/components/ui/BottomSheet', () => {
  const React = require('react');
  const { Text, View } = require('react-native');
  return function MockBottomSheet({
    children,
    footer,
    headerActions,
    testID,
    visible,
    title,
  }: {
    children: React.ReactNode;
    footer?: React.ReactNode;
    headerActions?: React.ReactNode;
    testID?: string;
    visible: boolean;
    title?: string;
  }) {
    return visible ? (
      <View testID={testID}>
        {title ? <Text>{title}</Text> : null}
        {headerActions ? <View testID={testID ? `${testID}-header-actions` : undefined}>{headerActions}</View> : null}
        {children}
        {footer ? <View testID={testID ? `${testID}-footer` : undefined}>{footer}</View> : null}
      </View>
    ) : null;
  };
});

jest.mock('@/lib/api/exchanges', () => ({
  getExchange: jest.fn(),
  getExchangeWorkflowConfig: jest.fn().mockResolvedValue({ data: { exchange_workflow_enabled: true } }),
  checkActiveExchange: jest.fn().mockResolvedValue({ data: null }),
  getExchangeComments: jest.fn().mockResolvedValue({ data: { comments: [], count: 0 } }),
  createExchangeRequest: jest.fn(),
  deleteExchange: jest.fn(),
  renewExchange: jest.fn(),
  saveExchange: jest.fn(),
  unsaveExchange: jest.fn(),
  submitExchangeComment: jest.fn(),
  toggleExchangeLike: jest.fn(),
  reportExchange: jest.fn(),
}));

jest.mock('@/lib/api/verification', () => ({
  getUserVerificationBadges: jest.fn().mockResolvedValue([]),
}));

jest.mock('@/components/ui/AppToast', () => {
  // Stable references so screens that put `show` in a useCallback/useEffect
  // dependency array don't re-run their effects on every render.
  const show = jest.fn();
  const hide = jest.fn();
  return { useAppToast: () => ({ show, hide, isToastVisible: false }) };
});

// Auto-confirm: invoking confirm() runs the action immediately, mirroring the
// old Alert.alert destructive-button-press simulation.
jest.mock('@/components/ui/useConfirm', () => ({
  useConfirm: () => ({
    confirm: (opts: { onConfirm: () => void | Promise<void> }) => {
      void opts.onConfirm();
    },
    confirmDialog: null,
  }),
}));

jest.mock('@/components/ui/Avatar', () => 'View');
jest.mock('@/components/ui/LoadingSpinner', () => () => null);
jest.mock('@/components/comments/CommentSheet', () => {
  const React = require('react');
  const { Text } = require('react-native');

  return function MockCommentSheet({
    visible,
    targetType,
    targetId,
  }: {
    visible: boolean;
    targetType: string;
    targetId: number;
  }) {
    return visible ? <Text>{`comments-${targetType}-${targetId}`}</Text> : null;
  };
});

// --- Tests ---

import ExchangeDetailModal from './exchange-detail';
import { useFeedListEdits } from '@/lib/feed/feedListEdits';
import { listingsVersion, onListingSaved } from '@/lib/listings/listingChanges';

const defaultApiState = { data: null, isLoading: false, error: null, refresh: jest.fn() };

beforeEach(() => {
  mockRouteId = '5';
  mockUserId = 99;
  mockTenantId = 2;
  mockMessaging = true;
  mockListingConfig = undefined;
  mockUseApi.mockReturnValue(defaultApiState);
  const exchangeApi = jest.requireMock('@/lib/api/exchanges') as Record<string, jest.Mock>;
  exchangeApi.getExchange.mockReset();
  exchangeApi.getExchangeWorkflowConfig.mockReset().mockResolvedValue({ data: { exchange_workflow_enabled: true } });
  exchangeApi.checkActiveExchange.mockReset().mockResolvedValue({ data: null });
  exchangeApi.createExchangeRequest.mockReset();
  exchangeApi.deleteExchange.mockReset();
  exchangeApi.renewExchange.mockReset();
  exchangeApi.saveExchange.mockReset();
  exchangeApi.unsaveExchange.mockReset();
  exchangeApi.toggleExchangeLike.mockReset();
  exchangeApi.reportExchange.mockReset();
});

const mockExchange = {
  id: 5,
  title: 'Homemade Bread Baking Lessons',
  description: 'I will teach you how to bake sourdough bread at home.',
  type: 'offer' as const,
  hours_estimate: 2,
  image_url: null,
  user: {
    id: 42,
    name: 'Alice Baker',
    avatar_url: null,
  },
};

describe('ExchangeDetailModal', () => {
  it.each(['Infinity', '1.5', '1e2', '0x10', '9007199254740993', ' 5 ', ['5'], ['5', '6'], '', '0', '-1', undefined])('rejects malformed listing ID %j without enabling requests', invalidId => {
    mockRouteId = invalidId;
    const screen = render(<ExchangeDetailModal />);
    expect(screen.getByText('Invalid exchange ID.')).toBeTruthy();
    expect(mockUseApi).toHaveBeenLastCalledWith(expect.any(Function), [0], { enabled: false });
    const { checkActiveExchange, getExchangeWorkflowConfig } = require('@/lib/api/exchanges');
    expect(checkActiveExchange).not.toHaveBeenCalled();
    expect(getExchangeWorkflowConfig).not.toHaveBeenCalled();
  });

  it.each([false, true])('a like given here fills the heart in the feed behind it (page already left: %s)', async (left) => {
    const mutate = jest.fn();
    renderHook(() => useFeedListEdits(mutate));
    let finish!: () => void;
    const { toggleExchangeLike } = require('@/lib/api/exchanges');
    toggleExchangeLike.mockReturnValue(new Promise((resolve) => { finish = () => resolve({ data: { action: 'liked', likes_count: 3 } }); }));
    mockUseApi.mockReturnValue({ ...defaultApiState, data: { data: mockExchange } });
    const screen = render(<ExchangeDetailModal />);
    fireEvent.press(screen.getByText('Like'));
    if (left) screen.unmount();
    await act(async () => { finish(); });

    const edit = mutate.mock.lastCall![0] as (items: object[]) => object[];
    expect(edit([{ type: 'listing', id: 5 }])[0]).toMatchObject({ is_liked: true, likes_count: 3, reactions: { user_reaction: 'like' } });
  });

  it('offers retry after a transient listing load failure and renders the recovered listing', () => {
    const refresh = jest.fn();
    mockUseApi.mockReturnValue({ ...defaultApiState, error: 'Offline', errorStatus: 0, refresh });
    const screen = render(<ExchangeDetailModal />);
    fireEvent.press(screen.getByText('common:buttons.retry'));
    expect(refresh).toHaveBeenCalledTimes(1);
    mockUseApi.mockReturnValue({ ...defaultApiState, data: { data: mockExchange }, refresh });
    screen.rerender(<ExchangeDetailModal />);
    expect(screen.getByText(mockExchange.title)).toBeTruthy();
  });

  it.each([403, 404])('does not offer retry for unavailable listing status %i', status => {
    mockUseApi.mockReturnValue({ ...defaultApiState, error: 'Unavailable', errorStatus: status });
    const screen = render(<ExchangeDetailModal />);
    expect(screen.getByText('Unavailable')).toBeTruthy();
    expect(screen.queryByText('common:buttons.retry')).toBeNull();
  });

  it('renders without crashing when data is loaded', () => {
    mockUseApi.mockReturnValue({ data: { data: mockExchange }, isLoading: false, error: null, refresh: jest.fn() });

    const { toJSON } = render(<ExchangeDetailModal />);
    expect(toJSON()).toBeTruthy();
  });

  it('renders the loading state without crashing', () => {
    mockUseApi.mockReturnValue({ data: null, isLoading: true, error: null, refresh: jest.fn() });

    expect(() => render(<ExchangeDetailModal />)).not.toThrow();
  });

  it('renders the exchange title when loaded', () => {
    mockUseApi.mockReturnValue({ data: { data: mockExchange }, isLoading: false, error: null, refresh: jest.fn() });

    const { getByText } = render(<ExchangeDetailModal />);
    expect(getByText('Homemade Bread Baking Lessons')).toBeTruthy();
  });

  it('keeps pull-to-refresh active until the exchange request completes', () => {
    jest.useFakeTimers();
    const apiState = {
      data: { data: mockExchange },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    };
    mockUseApi.mockImplementation(() => apiState);

    const screen = render(<ExchangeDetailModal />);
    fireEvent(screen.UNSAFE_getByType(RefreshControl), 'refresh');

    apiState.isLoading = true;
    screen.rerender(<ExchangeDetailModal />);
    jest.advanceTimersByTime(2000);
    screen.rerender(<ExchangeDetailModal />);
    expect(screen.UNSAFE_getByType(RefreshControl).props.refreshing).toBe(true);

    apiState.isLoading = false;
    screen.rerender(<ExchangeDetailModal />);
    expect(screen.UNSAFE_getByType(RefreshControl).props.refreshing).toBe(false);
    jest.useRealTimers();
  });

  it('renders the not found state when data is null after loading', () => {
    mockUseApi.mockReturnValue({ data: null, isLoading: false, error: null, refresh: jest.fn() });

    const { getAllByText, getByText } = render(<ExchangeDetailModal />);
    expect(getByText('Exchange not found.')).toBeTruthy();
    expect(getAllByText('common:back').length).toBeGreaterThan(0);
  });

  it('renders the exchange type (offer/request) badge', () => {
    mockUseApi.mockReturnValue({ data: { data: mockExchange }, isLoading: false, error: null, refresh: jest.fn() });

    const { getByText } = render(<ExchangeDetailModal />);
    // type is 'offer', so badge text is 'Offering'
    expect(getByText('Offering')).toBeTruthy();
  });

  it('opens author profiles from HeroUI Native-backed author cards', () => {
    mockUseApi.mockReturnValue({ data: { data: mockExchange }, isLoading: false, error: null, refresh: jest.fn() });
    const { router } = require('expo-router');

    const { getByLabelText } = render(<ExchangeDetailModal />);
    fireEvent.press(getByLabelText('Alice Baker'));

    expect(router.push).toHaveBeenCalledWith({
      pathname: '/(modals)/member-profile',
      params: { id: '42' },
    });
  });

  it('keeps member workflow actions available in the bottom footer', async () => {
    mockUseApi.mockReturnValue({ data: { data: mockExchange }, isLoading: false, error: null, refresh: jest.fn() });

    const { getByLabelText, getByText } = render(<ExchangeDetailModal />);
    await waitFor(() => expect(getByLabelText('Request exchange')).toBeEnabled());

    expect(getByLabelText('Save')).toBeTruthy();
    expect(getByLabelText('Message')).toBeTruthy();
    expect(getByText('Request exchange').props.numberOfLines).toBe(1);
    expect(getByText('Message').props.numberOfLines).toBe(1);
  });

  /** "Message" and "Request this service" stood side by side and opened the same empty conversation. */
  it('offers one plain message button where the community does not use exchange requests', async () => {
    const { getExchangeWorkflowConfig } = require('@/lib/api/exchanges');
    getExchangeWorkflowConfig.mockResolvedValue({ data: { exchange_workflow_enabled: false } });
    mockUseApi.mockReturnValue({ ...defaultApiState, data: { data: mockExchange } });
    const screen = render(<ExchangeDetailModal />);
    await waitFor(() => expect(screen.queryByLabelText('Request exchange')).toBeNull());
    expect(screen.getAllByLabelText('Message')).toHaveLength(1);
  });

  it('offers no message button where the community has switched messages off', async () => {
    mockMessaging = false;
    mockUseApi.mockReturnValue({ ...defaultApiState, data: { data: mockExchange } });
    const screen = render(<ExchangeDetailModal />);
    await waitFor(() => expect(screen.getByLabelText('Request exchange')).toBeEnabled());
    expect(screen.queryByLabelText('Message')).toBeNull();
  });

  it('offers no save button where the community has switched saving off', () => {
    mockListingConfig = { 'listing.enable_favourites': false };
    mockUseApi.mockReturnValue({ ...defaultApiState, data: { data: mockExchange } });
    expect(render(<ExchangeDetailModal />).queryByTestId('exchange-detail-save-action')).toBeNull();
  });

  it('pins the detail content and member action footer to a full-height Android layout', () => {
    mockUseApi.mockReturnValue({ data: { data: mockExchange }, isLoading: false, error: null, refresh: jest.fn() });

    const { getByTestId } = render(<ExchangeDetailModal />);

    expect(StyleSheet.flatten(getByTestId('exchange-detail-screen').props.style)).toEqual(
      expect.objectContaining({ flex: 1, backgroundColor: '#ffffff' }),
    );
    expect(StyleSheet.flatten(getByTestId('exchange-detail-scroll').props.style)).toEqual(
      expect.objectContaining({ flex: 1, backgroundColor: '#ffffff' }),
    );
    expect(StyleSheet.flatten(getByTestId('exchange-detail-footer').props.style)).toEqual(
      expect.objectContaining({ position: 'absolute', bottom: 0, left: 0, right: 0 }),
    );
    expect(StyleSheet.flatten(getByTestId('exchange-detail-save-action').props.style)).toEqual(
      expect.objectContaining({ height: 48, width: 48, flexShrink: 0 }),
    );
  });

  it('opens member messages with the listing context attached', () => {
    mockUseApi.mockReturnValue({ data: { data: mockExchange }, isLoading: false, error: null, refresh: jest.fn() });
    const { router } = require('expo-router');

    const { getByLabelText } = render(<ExchangeDetailModal />);
    fireEvent.press(getByLabelText('Message'));

    expect(router.push).toHaveBeenCalledWith({
      pathname: '/(modals)/thread',
      params: { recipientId: '42', name: 'Alice Baker', listing: '5' },
    });
  });

  it('opens the request exchange form as a bottom sheet', async () => {
    mockUseApi.mockReturnValue({ data: { data: mockExchange }, isLoading: false, error: null, refresh: jest.fn() });

    const { getByLabelText, getByTestId, queryByTestId } = render(<ExchangeDetailModal />);

    await waitFor(() => {
      expect(getByLabelText('Request exchange')).toBeEnabled();
    });

    expect(queryByTestId('exchange-request-sheet')).toBeNull();
    fireEvent.press(getByLabelText('Request exchange'));

    await waitFor(() => {
      expect(getByTestId('exchange-request-sheet')).toBeTruthy();
      expect(getByTestId('exchange-request-bottom-sheet-header-actions')).toBeTruthy();
      expect(getByLabelText('Proposed hours')).toBeTruthy();
      expect(getByLabelText('Add a note for the member')).toBeTruthy();
      expect(getByLabelText('Send request')).toBeTruthy();
    });
  });

  it('submits an exchange request from the bottom sheet and closes it', async () => {
    mockUseApi.mockReturnValue({ data: { data: mockExchange }, isLoading: false, error: null, refresh: jest.fn() });
    const { createExchangeRequest } = require('@/lib/api/exchanges');
    (createExchangeRequest as jest.Mock).mockClear();
    (createExchangeRequest as jest.Mock).mockResolvedValue({ data: { id: 77, status: 'requested' } });

    const { getByLabelText, getByTestId, queryByTestId } = render(<ExchangeDetailModal />);

    await waitFor(() => {
      expect(getByLabelText('Request exchange')).toBeEnabled();
    });
    fireEvent.press(getByLabelText('Request exchange'));

    await waitFor(() => {
      expect(getByTestId('exchange-request-sheet')).toBeTruthy();
    });

    fireEvent.changeText(getByLabelText('Proposed hours'), '3');
    fireEvent.changeText(getByLabelText('Add a note for the member'), 'I would love a lesson.');
    fireEvent.press(getByLabelText('Send request'));

    await waitFor(() => {
      expect(createExchangeRequest).toHaveBeenCalledWith({
        listing_id: 5,
        proposed_hours: 3,
        message: 'I would love a lesson.',
      });
    });
    await waitFor(() => {
      expect(queryByTestId('exchange-request-sheet')).toBeNull();
    });
  });

  it('sends only one exchange request when two taps arrive before React re-renders', async () => {
    mockUseApi.mockReturnValue({ data: { data: mockExchange }, isLoading: false, error: null, refresh: jest.fn() });
    const { createExchangeRequest } = require('@/lib/api/exchanges');
    (createExchangeRequest as jest.Mock).mockClear();
    let resolveRequest!: (value: unknown) => void;
    (createExchangeRequest as jest.Mock).mockReturnValue(new Promise((resolve) => {
      resolveRequest = resolve;
    }));

    const { getByLabelText, getByTestId } = render(<ExchangeDetailModal />);
    await waitFor(() => expect(getByLabelText('Request exchange')).toBeEnabled());
    fireEvent.press(getByLabelText('Request exchange'));
    await waitFor(() => expect(getByTestId('exchange-request-sheet')).toBeTruthy());

    const submit = getByLabelText('Send request');
    fireEvent.press(submit);
    fireEvent.press(submit);

    expect(createExchangeRequest).toHaveBeenCalledTimes(1);
    resolveRequest({ data: { id: 78, status: 'requested' } });
    await waitFor(() => expect(createExchangeRequest).toHaveBeenCalledTimes(1));
  });

  it('sends only one bookmark write when two taps arrive before React re-renders', () => {
    mockUseApi.mockReturnValue({ data: { data: mockExchange }, isLoading: false, error: null, refresh: jest.fn() });
    const { saveExchange } = require('@/lib/api/exchanges');
    (saveExchange as jest.Mock).mockClear();
    (saveExchange as jest.Mock).mockReturnValue(new Promise(() => undefined));

    const { getByLabelText } = render(<ExchangeDetailModal />);
    const save = getByLabelText('Save');
    fireEvent.press(save);
    fireEvent.press(save);

    expect(saveExchange).toHaveBeenCalledTimes(1);
  });

  it('keeps the intended bookmark state when readback proves a lost response committed', async () => {
    mockUseApi.mockReturnValue({ data: { data: mockExchange }, isLoading: false, error: null, refresh: jest.fn() });
    const { ApiResponseError } = require('@/lib/api/client');
    const { getExchange, saveExchange } = require('@/lib/api/exchanges');
    (saveExchange as jest.Mock).mockReset().mockRejectedValue(new ApiResponseError(0, 'Connection lost'));
    (getExchange as jest.Mock).mockReset().mockResolvedValue({ data: { ...mockExchange, is_favorited: true } });

    const { getByLabelText } = render(<ExchangeDetailModal />);
    fireEvent.press(getByLabelText('Save'));

    await waitFor(() => expect(getExchange).toHaveBeenCalledWith(5));
    await waitFor(() => expect(getByLabelText('detail.savedShort')).toBeTruthy());
  });

  it('recovers an exchange request whose accepted response was lost', async () => {
    mockUseApi.mockReturnValue({ data: { data: mockExchange }, isLoading: false, error: null, refresh: jest.fn() });
    const { ApiResponseError } = require('@/lib/api/client');
    const { checkActiveExchange, createExchangeRequest } = require('@/lib/api/exchanges');
    (createExchangeRequest as jest.Mock).mockReset().mockRejectedValue(new ApiResponseError(0, 'Connection lost'));
    (checkActiveExchange as jest.Mock).mockReset()
      .mockResolvedValueOnce({ data: null })
      .mockResolvedValueOnce({ data: { id: 79, status: 'requested' } });

    const { getByLabelText, getByTestId, queryByTestId } = render(<ExchangeDetailModal />);
    await waitFor(() => expect(getByLabelText('Request exchange')).toBeEnabled());
    fireEvent.press(getByLabelText('Request exchange'));
    await waitFor(() => expect(getByTestId('exchange-request-sheet')).toBeTruthy());
    fireEvent.press(getByLabelText('Send request'));

    await waitFor(() => expect(checkActiveExchange).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(queryByTestId('exchange-request-sheet')).toBeNull());
    expect(getByLabelText('Exchange open')).toBeTruthy();
  });

  it('does not publish a request result after the screen unmounts', async () => {
    mockUseApi.mockReturnValue({ data: { data: mockExchange }, isLoading: false, error: null, refresh: jest.fn() });
    const { createExchangeRequest } = require('@/lib/api/exchanges');
    const toast = (jest.requireMock('@/components/ui/AppToast') as { useAppToast: () => { show: jest.Mock } }).useAppToast().show;
    toast.mockClear();
    let resolveRequest!: (value: unknown) => void;
    (createExchangeRequest as jest.Mock).mockReturnValue(new Promise((resolve) => { resolveRequest = resolve; }));

    const { getByLabelText, getByTestId, unmount } = render(<ExchangeDetailModal />);
    await waitFor(() => expect(getByLabelText('Request exchange')).toBeEnabled());
    fireEvent.press(getByLabelText('Request exchange'));
    await waitFor(() => expect(getByTestId('exchange-request-sheet')).toBeTruthy());
    fireEvent.press(getByLabelText('Send request'));
    await waitFor(() => expect(createExchangeRequest).toHaveBeenCalledTimes(1));

    unmount();
    resolveRequest({ data: { id: 80, status: 'requested' } });
    await Promise.resolve();

    expect(toast).not.toHaveBeenCalled();
  });

  it('leaves a deleted owner listing when a 404 readback resolves a lost response', async () => {
    const ownerExchange = { ...mockExchange, user_id: 99, renewal_count: 0 };
    mockUseApi.mockReturnValue({ data: { data: ownerExchange }, isLoading: false, error: null, refresh: jest.fn() });
    const { ApiResponseError } = require('@/lib/api/client');
    const { deleteExchange, getExchange } = require('@/lib/api/exchanges');
    const { router } = require('expo-router');
    (deleteExchange as jest.Mock).mockReset().mockRejectedValue(new ApiResponseError(0, 'Connection lost'));
    (getExchange as jest.Mock).mockReset().mockRejectedValue(new ApiResponseError(404, 'Not found'));

    const { getByText } = render(<ExchangeDetailModal />);
    fireEvent.press(getByText('Delete'));

    await waitFor(() => expect(getExchange).toHaveBeenCalledWith(5));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/(tabs)/exchanges'));
  });

  it.each(['route', 'account', 'tenant', 'unmount'])('does not publish a late report failure after %s replacement', async replacement => {
    mockUseApi.mockReturnValue({ ...defaultApiState, data: { data: mockExchange } });
    const { reportExchange } = require('@/lib/api/exchanges');
    const toast = (jest.requireMock('@/components/ui/AppToast') as { useAppToast: () => { show: jest.Mock } }).useAppToast().show;
    const haptics = jest.requireMock('expo-haptics');
    let reject!: (error: Error) => void;
    reportExchange.mockImplementationOnce(() => new Promise((_, rejectPromise) => { reject = rejectPromise; }));
    const screen = render(<ExchangeDetailModal />);
    fireEvent.press(screen.getByText('Report'));
    fireEvent.press(screen.getByText('Spam'));
    fireEvent.changeText(screen.getByPlaceholderText('Add details (optional)'), 'Old report draft');
    fireEvent.press(screen.getByLabelText('Submit report'));
    expect(reportExchange).toHaveBeenCalledTimes(1);
    if (replacement === 'route') mockRouteId = '6';
    if (replacement === 'account') mockUserId = 100;
    if (replacement === 'tenant') mockTenantId = 3;
    if (replacement === 'unmount') screen.unmount();
    else {
      screen.rerender(<ExchangeDetailModal />);
      expect(screen.queryByTestId('exchange-report-sheet')).toBeNull();
      fireEvent.press(screen.getByText('Report'));
      expect(screen.getByPlaceholderText('Add details (optional)').props.value).toBe('');
    }
    toast.mockClear();
    haptics.notificationAsync.mockClear();
    await act(async () => reject(new Error('Late failure')));
    expect(toast).not.toHaveBeenCalled();
    expect(haptics.notificationAsync).not.toHaveBeenCalled();
  });

  it('keeps a failed report draft available for retry on the current screen', async () => {
    mockUseApi.mockReturnValue({ ...defaultApiState, data: { data: mockExchange } });
    const { reportExchange } = require('@/lib/api/exchanges');
    const toast = (jest.requireMock('@/components/ui/AppToast') as { useAppToast: () => { show: jest.Mock } }).useAppToast().show;
    reportExchange.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce({});
    const screen = render(<ExchangeDetailModal />);
    fireEvent.press(screen.getByText('Report'));
    fireEvent.press(screen.getByText('Spam'));
    fireEvent.changeText(screen.getByPlaceholderText('Add details (optional)'), 'Retain these details');
    toast.mockClear();
    await act(async () => fireEvent.press(screen.getByLabelText('Submit report')));
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'danger' }));
    expect(screen.getByPlaceholderText('Add details (optional)').props.value).toBe('Retain these details');
    await act(async () => fireEvent.press(screen.getByLabelText('Submit report')));
    expect(reportExchange).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('exchange-report-sheet')).toBeNull();
  });

  it('opens the report listing form as a bottom sheet and submits it', async () => {
    mockUseApi.mockReturnValue({ data: { data: mockExchange }, isLoading: false, error: null, refresh: jest.fn() });
    const { reportExchange } = require('@/lib/api/exchanges');
    (reportExchange as jest.Mock).mockResolvedValue({});

    const { getByLabelText, getByPlaceholderText, getByTestId, getByText, queryByTestId } = render(<ExchangeDetailModal />);

    expect(queryByTestId('exchange-report-sheet')).toBeNull();
    fireEvent.press(getByText('Report'));

    await waitFor(() => {
      expect(getByTestId('exchange-report-sheet')).toBeTruthy();
      expect(getByText('Safety concern')).toBeTruthy();
    });

    fireEvent.press(getByText('Spam'));
    fireEvent.changeText(getByPlaceholderText('Add details (optional)'), 'This looks like spam.');
    fireEvent.press(getByLabelText('Submit report'));

    await waitFor(() => {
      expect(reportExchange).toHaveBeenCalledWith(5, {
        reason: 'spam',
        details: 'This looks like spam.',
      });
    });
    await waitFor(() => {
      expect(queryByTestId('exchange-report-sheet')).toBeNull();
    });
  });

  it('sends no report until a reason is chosen, and limits the details to what the server takes', async () => {
    mockUseApi.mockReturnValue({ ...defaultApiState, data: { data: mockExchange } });
    const { reportExchange } = require('@/lib/api/exchanges');
    const screen = render(<ExchangeDetailModal />);
    fireEvent.press(screen.getByText('Report'));
    fireEvent.press(screen.getByLabelText('Submit report'));
    expect(reportExchange).not.toHaveBeenCalled();
    expect(screen.getByPlaceholderText('Add details (optional)').props.maxLength).toBe(500);
  });

  it('says a second report was already made, not that it failed', async () => {
    mockUseApi.mockReturnValue({ ...defaultApiState, data: { data: mockExchange } });
    const { ApiResponseError } = require('@/lib/api/client');
    const { reportExchange } = require('@/lib/api/exchanges');
    const toast = (jest.requireMock('@/components/ui/AppToast') as { useAppToast: () => { show: jest.Mock } }).useAppToast().show;
    toast.mockClear();
    reportExchange.mockRejectedValue(new ApiResponseError(409, 'Already reported', undefined, 'ALREADY_REPORTED'));
    const screen = render(<ExchangeDetailModal />);
    fireEvent.press(screen.getByText('Report'));
    fireEvent.press(screen.getByText('Spam'));
    await act(async () => fireEvent.press(screen.getByLabelText('Submit report')));
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'detail.reportAlreadyTitle', variant: 'default' }));
    expect(screen.getByText('Reported')).toBeTruthy();
  });

  describe('the member\'s own listing', () => {
    const own = (extra: Record<string, unknown> = {}) => mockUseApi.mockReturnValue({
      ...defaultApiState, data: { data: { ...mockExchange, user_id: 99, status: 'active', moderation_status: null, expires_at: null, ...extra } },
    });

    /** Renewing a listing with no end date gave it one, and it was taken down 30 days later. */
    it('has nothing to renew when it has no end date', () => {
      own();
      const screen = render(<ExchangeDetailModal />);
      expect(screen.getByText('Delete')).toBeTruthy();
      expect(screen.queryByText('Renew')).toBeNull();
      expect(screen.queryByText('detail.extend')).toBeNull();
    });

    it.each([
      ['an ended listing', { status: 'expired', expires_at: '2026-01-01T00:00:00Z' }, 'Renew'],
      ['a live listing with an end date', { expires_at: '2027-01-01T00:00:00Z' }, 'detail.extend'],
    ])('renews %s, says until when, and tells the Listings page', async (_name, extra, label) => {
      own(extra);
      const { renewExchange } = require('@/lib/api/exchanges');
      const toast = (jest.requireMock('@/components/ui/AppToast') as { useAppToast: () => { show: jest.Mock } }).useAppToast().show;
      toast.mockClear();
      renewExchange.mockResolvedValue({ data: { renewed: true, new_expires_at: '2027-02-03T00:00:00Z' } });
      const before = listingsVersion();
      const screen = render(<ExchangeDetailModal />);
      await act(async () => fireEvent.press(screen.getByText(label)));
      expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: expect.stringMatching(/^Visible until .*2027/), variant: 'success' }));
      expect(listingsVersion()).not.toBe(before);
    });

    it.each([
      ['waiting for review', { moderation_status: 'pending_review', expires_at: '2027-01-01' }, 'mine.state.review'],
      ['not approved', { moderation_status: 'rejected', rejection_reason: 'Too vague', expires_at: '2027-01-01' }, 'mine.state.rejected Reason given: Too vague'],
      ['closed', { status: 'closed', expires_at: '2027-01-01' }, 'mine.state.closed'],
    ])('says it is %s, and does not offer to renew it', (_name, extra, sentence) => {
      own(extra);
      const screen = render(<ExchangeDetailModal />);
      expect(screen.getByTestId('exchange-detail-state')).toHaveTextContent(sentence);
      expect(screen.queryByText('Renew')).toBeNull();
      expect(screen.queryByText('detail.extend')).toBeNull();
    });

    it('says nothing extra about a live listing', () => {
      own();
      expect(render(<ExchangeDetailModal />).queryByTestId('exchange-detail-state')).toBeNull();
    });

    it('tells the Listings page when it is deleted', async () => {
      own();
      const { deleteExchange } = require('@/lib/api/exchanges');
      deleteExchange.mockResolvedValue(undefined);
      const before = listingsVersion();
      const screen = render(<ExchangeDetailModal />);
      await act(async () => fireEvent.press(screen.getByText('Delete')));
      expect(listingsVersion()).not.toBe(before);
    });
  });

  it('tells the Listings page that it was saved, even after the member has left', async () => {
    mockUseApi.mockReturnValue({ ...defaultApiState, data: { data: mockExchange } });
    const { saveExchange } = require('@/lib/api/exchanges');
    let finish!: () => void;
    saveExchange.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
    const heard = jest.fn();
    const stop = onListingSaved(heard);
    const screen = render(<ExchangeDetailModal />);
    fireEvent.press(screen.getByLabelText('Save'));
    screen.unmount();
    await act(async () => { finish(); });
    expect(heard).toHaveBeenCalledWith(5, true);
    stop();
  });

  it('keeps the paragraphs of a description and lists its service details apart', () => {
    mockUseApi.mockReturnValue({ ...defaultApiState, data: { data: {
      ...mockExchange,
      hours_estimate: '1.50',
      description: '<p>First part.</p><p>Second &amp; last.</p>\n\n---\nExperience: Beginner-friendly\nAccessibility notes: Ground floor\nDeposit: 20 credits',
    } } });
    const screen = render(<ExchangeDetailModal />);
    expect(screen.getByText('First part.\n\nSecond & last.')).toBeTruthy();
    expect(screen.getByText('form.experienceBeginner')).toBeTruthy();
    expect(screen.getByText('Ground floor')).toBeTruthy();
    // A line this version of the app does not know is shown as written, never dropped.
    expect(screen.getByText('Deposit: 20 credits')).toBeTruthy();
    expect(screen.getByText('1.5 hrs')).toBeTruthy();
  });

  it('opens the photo full size', () => {
    mockUseApi.mockReturnValue({ ...defaultApiState, data: { data: { ...mockExchange, image_url: 'https://example.test/bread.jpg', image_alt: 'A loaf' } } });
    const { router } = require('expo-router');
    const screen = render(<ExchangeDetailModal />);
    fireEvent.press(screen.getByLabelText('A loaf. messages:thread.attachments.openPhoto'));
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/(modals)/image-viewer', params: { uri: 'https://example.test/bread.jpg', title: mockExchange.title },
    });
  });

  it('names a member who has gone, never "?"', () => {
    mockUseApi.mockReturnValue({ ...defaultApiState, data: { data: { ...mockExchange, user: null } } });
    const screen = render(<ExchangeDetailModal />);
    expect(screen.queryByText('?')).toBeNull();
    expect(screen.getByText('detail.communityMember')).toBeTruthy();
  });

  it('opens listing comments in a native bottom sheet', () => {
    mockUseApi.mockReturnValue({ data: { data: mockExchange }, isLoading: false, error: null, refresh: jest.fn() });

    const { getByText } = render(<ExchangeDetailModal />);
    fireEvent.press(getByText('Comment'));

    expect(getByText('comments-listing-5')).toBeTruthy();
  });

  it('renders backend listing image galleries from detail responses', () => {
    mockUseApi.mockReturnValue({
      data: {
        data: {
          ...mockExchange,
          images: [
            { id: 10, url: '/uploads/listings/first.jpg', sort_order: 0, alt_text: 'Fresh bread on a table' },
            { id: 11, url: '/uploads/listings/second.jpg', sort_order: 1, alt_text: null },
          ],
        },
      },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { getByLabelText } = render(<ExchangeDetailModal />);

    fireEvent.press(getByLabelText('Show listing image 2'));
    expect(getByLabelText('Show listing image 1')).toBeTruthy();
    expect(getByLabelText('Show listing image 2')).toBeTruthy();
  });
});
