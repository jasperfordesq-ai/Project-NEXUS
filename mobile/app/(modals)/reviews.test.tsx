// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

const mockUseApi = jest.fn();
const mockUseAuth = jest.fn();
const mockCreateReview = jest.fn();
const mockDeleteReview = jest.fn();
const mockSearchParams: { tab?: string; transaction_id?: string } = {};

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockSearchParams,
  router: { push: jest.fn() },
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn() }),
  useFocusEffect: jest.fn(),
}));
jest.mock('@/components/ui/AppToast', () => {
  const show = jest.fn();
  const hide = jest.fn();
  return { useAppToast: () => ({ show, hide, isToastVisible: false }) };
});
// Confirmations resolve immediately so the guarded action runs in the test.
jest.mock('@/components/ui/useConfirm', () => ({
  useConfirm: () => ({
    confirm: (options: { onConfirm: () => void }) => options.onConfirm(),
    confirmDialog: null,
  }),
}));

jest.mock('@/lib/hooks/useApi', () => ({
  useApi: (...args: unknown[]) => mockUseApi(...args),
}));

jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: (...args: unknown[]) => mockUseAuth(...args),
}));

jest.mock('@/lib/hooks/useTenant', () => ({
  useTenant: () => ({ tenant: { slug: 'hour-timebank' }, hasFeature: () => true, hasModule: () => true }),
  usePrimaryColor: () => '#6366f1',
}));

jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({
    text: '#111827',
    textSecondary: '#4b5563',
    textMuted: '#6b7280',
    border: '#e5e7eb',
    surface: '#ffffff',
    success: '#22c55e',
    warning: '#f59e0b',
    error: '#ef4444',
    onPrimary: '#ffffff',
  }),
}));

jest.mock('@expo/vector-icons', () => ({
  Ionicons: 'View',
}));

jest.mock('@/components/ModalErrorBoundary', () => ({ children }: { children: React.ReactNode }) => children);
jest.mock('@/components/ui/BottomSheet', () => {
  const React = require('react');
  const { View } = require('react-native');
  return ({ children, visible }: { children: React.ReactNode; visible: boolean }) =>
    visible ? <View testID="review-form-sheet">{children}</View> : null;
});
jest.mock('@/components/ui/AppTopBar', () => {
  const { Text } = require('react-native');
  return function MockAppTopBar({ title }: { title: string }) {
    return <Text>{title}</Text>;
  };
});
jest.mock('@/components/ui/LoadingSpinner', () => () => null);

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      const map: Record<string, string> = {
        'common:back': 'Back',
        'common:buttons.retry': 'Retry',
        'reviews.title': 'Reviews',
        'reviews.subtitle': 'Trust signals from completed exchanges.',
        'reviews.received': 'Received',
        'reviews.given': 'Given',
        'reviews.pending': 'Pending',
        'reviews.total': 'Total reviews',
        'reviews.average': 'Average rating',
        'reviews.pendingCount': 'Pending reviews',
        'reviews.delete': 'Delete',
        'reviews.deleteSuccess': 'Review deleted.',
        'reviews.write': 'Write review',
        'reviews.cancel': 'Cancel',
        'reviews.submit': 'Submit review',
        'reviews.comment': 'Comment',
        'reviews.commentPlaceholder': 'Share what went well...',
        'reviews.emptyReceivedTitle': 'No received reviews yet',
        'reviews.emptyGivenTitle': 'No given reviews yet',
        'reviews.emptyPendingTitle': 'No pending reviews',
        'reviews.emptySubtitle': 'Reviews will appear here after completed exchanges.',
        'reviews.errorTitle': 'Could not load reviews',
        'reviews.anonymous': 'Anonymous member',
        'common:labels.member': 'Member',
        'reviews.ratingLabel': opts ? `${String(opts.rating)} out of 5` : 'Rating',
        'reviews.rateStar': opts ? `Rate ${String(opts.star)} stars` : 'Rate stars',
        'reviews.forExchange': opts ? `For ${String(opts.title)}` : 'For exchange',
      };
      return map[key] ?? key;
    },
  }),
}));

jest.mock('@/lib/api/reviews', () => ({
  getUserReviews: jest.fn(),
  getGivenReviews: jest.fn(),
  getPendingReviews: jest.fn(),
  createReview: (...args: unknown[]) => mockCreateReview(...args),
  deleteReview: (...args: unknown[]) => mockDeleteReview(...args),
}));

import ReviewsScreen from './reviews';

describe('ReviewsScreen', () => {
  const refreshReceived = jest.fn();
  const refreshGiven = jest.fn();
  const refreshPending = jest.fn();
  let useApiCall = 0;

  beforeEach(() => {
    jest.clearAllMocks();
    delete mockSearchParams.tab;
    delete mockSearchParams.transaction_id;
    useApiCall = 0;
    mockUseAuth.mockReturnValue({ user: { id: 7 } });
    mockCreateReview.mockResolvedValue({ success: true });
    mockDeleteReview.mockResolvedValue({ success: true });
    const reviewsState = {
        data: {
          items: [
            {
              id: 1,
              rating: 5,
              comment: 'Thoughtful exchange.',
              reviewer: { id: 2, name: 'Niamh' },
              created_at: '2026-05-29T10:00:00Z',
            },
            {
              id: 5,
              rating: 4,
              comment: 'Kind and on time.',
              is_anonymous: true,
              // What an administrator is sent for an anonymous review.
              reviewer: { id: 44, name: 'Secret Writer' },
              created_at: '2026-05-28T10:00:00Z',
            },
            {
              id: 6,
              rating: 5,
              comment: 'From somewhere else.',
              reviewer: { id: null, name: '' },
              created_at: '2026-05-27T10:00:00Z',
            },
          ],
          cursor: null,
          hasMore: false,
        },
        isLoading: false,
        error: null,
        refresh: refreshReceived,
      };
    const pendingState = {
        data: [
          {
            exchange_id: 22,
            receiver_id: 8,
            receiver_name: 'Sam',
            receiver_avatar: null,
            transaction_id: 99,
            exchange_title: 'Garden help',
          },
        ],
        isLoading: false,
        error: null,
        refresh: refreshPending,
      };
    /*
      🔴 Three loads now, in this order: received, GIVEN, pending.

      The reviews a member has written come from their own endpoint. Both tabs used to
      be filtered out of the received list, and the server scopes that query to
      `receiver_id` — so the Given tab could only ever be empty (F/F-2). The fixture
      below reflects that: the received page holds only a review the member RECEIVED.
    */
    const givenState = {
      data: {
        items: [
          {
            id: 2,
            rating: 4,
            comment: 'I shared a lift.',
            // No `reviewer`: ReviewService::getGivenByUser() sends only who it is about.
            receiver: { id: 8, name: 'Sam' },
            created_at: '2026-05-28T10:00:00Z',
            direction: 'given',
          },
        ],
        cursor: null,
        hasMore: false,
      },
      isLoading: false,
      error: null,
      refresh: refreshGiven,
    };
    mockUseApi.mockImplementation(() => {
      const states = [reviewsState, givenState, pendingState];
      const state = states[useApiCall % 3];
      useApiCall += 1;
      return state;
    });
  });

  it('renders received reviews, stats, and pending review count', () => {
    const { getAllByText, getByText } = render(<ReviewsScreen />);

    expect(getAllByText('Reviews').length).toBeGreaterThan(0);
    expect(getByText('Total reviews')).toBeTruthy();
    expect(getAllByText('5 out of 5').length).toBeGreaterThan(0);
    expect(getByText('Thoughtful exchange.')).toBeTruthy();
    expect(getByText('Pending reviews')).toBeTruthy();
  });

  it('submits a pending review and refreshes the pending list', async () => {
    const { getByLabelText, getByPlaceholderText, getByTestId, getByText } = render(<ReviewsScreen />);

    fireEvent.press(getByText('Pending'));
    fireEvent.press(getByText('Write review'));
    expect(getByTestId('review-form-sheet')).toBeTruthy();
    fireEvent.press(getByLabelText('Rate 4 stars'));
    fireEvent.changeText(getByPlaceholderText('Share what went well...'), 'Friendly and clear.');
    fireEvent.press(getByText('Submit review'));

    await waitFor(() => expect(mockCreateReview).toHaveBeenCalledWith({
      receiver_id: 8,
      rating: 4,
      comment: 'Friendly and clear.',
      transaction_id: 99,
    }));
    expect(refreshPending).toHaveBeenCalled();
  });

  it('opens the matching pending composer from a review-request deep link', async () => {
    mockSearchParams.tab = 'pending';
    mockSearchParams.transaction_id = '99';

    const { findByTestId, getAllByText } = render(<ReviewsScreen />);

    expect(await findByTestId('review-form-sheet')).toBeTruthy();
    expect(getAllByText('For Garden help').length).toBeGreaterThan(0);
  });

  it('deletes a given review', async () => {
    const { getByText } = render(<ReviewsScreen />);

    fireEvent.press(getByText('Given'));
    fireEvent.press(getByText('Delete'));

    await waitFor(() => expect(mockDeleteReview).toHaveBeenCalledWith(2));
    expect(refreshGiven).toHaveBeenCalled();
  });
  it('🔴 shows the reviews the member has written, from the endpoint that returns them', () => {
    const { getByText, queryByText } = render(<ReviewsScreen />);

    // Not on Received: the server only ever sends reviews the member was given.
    expect(queryByText('I shared a lift.')).toBeNull();

    fireEvent.press(getByText('Given'));

    expect(getByText('I shared a lift.')).toBeTruthy();
    expect(getByText('Delete')).toBeTruthy();
  });

  describe('names', () => {
    const opens = (id: string) => ({ pathname: '/(modals)/member-profile', params: { id } });

    it('opens whoever wrote a received review', () => {
      const { router } = require('expo-router');
      const { getByTestId } = render(<ReviewsScreen />);
      fireEvent.press(getByTestId('review-member-1'));
      expect(router.push).toHaveBeenCalledWith(opens('2'));
    });

    it('🔴 never names or links the writer of an anonymous review', () => {
      const { getByText, queryByText, queryByTestId } = render(<ReviewsScreen />);
      expect(getByText('Anonymous member')).toBeTruthy();
      expect(queryByText('Secret Writer')).toBeNull();
      expect(queryByTestId('review-member-5')).toBeNull();
    });

    it('says "Member", without a link, when the writer is not in this community', () => {
      const { getByText, queryByTestId } = render(<ReviewsScreen />);
      expect(getByText('Member')).toBeTruthy();
      expect(queryByTestId('review-member-6')).toBeNull();
    });

    it('shows and opens who a given review is about', () => {
      const { router } = require('expo-router');
      const { getByText, getByTestId } = render(<ReviewsScreen />);
      fireEvent.press(getByText('Given'));
      expect(getByText('Sam')).toBeTruthy();
      fireEvent.press(getByTestId('review-member-2'));
      expect(router.push).toHaveBeenCalledWith(opens('8'));
    });

    it('opens the member a review is still to be written for, without starting the review', () => {
      const { router } = require('expo-router');
      const { getByText, getByTestId, queryByTestId } = render(<ReviewsScreen />);
      fireEvent.press(getByText('Pending'));
      fireEvent.press(getByTestId('pending-review-member-22'));
      expect(router.push).toHaveBeenCalledWith(opens('8'));
      expect(queryByTestId('review-form-sheet')).toBeNull();
    });
  });
});
