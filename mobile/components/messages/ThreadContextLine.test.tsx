// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

import ThreadContextLine from '@/components/messages/ThreadContextLine';
import { ApiResponseError } from '@/lib/api/client';
import { getMarketplaceListing } from '@/lib/api/marketplace';
import { getJobDetail } from '@/lib/api/jobs';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ router: { push: (...args: unknown[]) => mockPush(...args) } }));
jest.mock('@/lib/api/marketplace', () => ({ getMarketplaceListing: jest.fn() }));
jest.mock('@/lib/api/jobs', () => ({ getJobDetail: jest.fn() }));
jest.mock('@/lib/api/exchanges', () => ({ getExchange: jest.fn() }));
jest.mock('@/lib/api/events', () => ({ getEvent: jest.fn() }));
jest.mock('@/lib/api/volunteering', () => ({ getOpportunity: jest.fn() }));

beforeEach(() => mockPush.mockClear());

it('names the marketplace item and opens the marketplace, not a timebank listing with the same number', async () => {
  (getMarketplaceListing as jest.Mock).mockResolvedValue({ data: { title: 'Ladder to borrow' } });
  const screen = render(<ThreadContextLine context={{ type: 'marketplace', id: 9 }} />);
  await waitFor(() => expect(screen.getByLabelText('Open Marketplace item: Ladder to borrow')).toBeTruthy());
  fireEvent.press(screen.getByTestId('thread-context-card'));
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/(modals)/marketplace-detail', params: { id: '9' } });
});

it('says an item that is gone is no longer available, and opens nothing', async () => {
  (getJobDetail as jest.Mock).mockRejectedValue(new ApiResponseError(404, 'Not found'));
  const screen = render(<ThreadContextLine context={{ type: 'job', id: 44 }} />);
  await waitFor(() => expect(screen.getByLabelText('Job, No longer available')).toBeTruthy());
  fireEvent.press(screen.getByTestId('thread-context-card'));
  expect(mockPush).not.toHaveBeenCalled();
});

it('shows the kind alone, never a number, until the title is known', async () => {
  (getJobDetail as jest.Mock).mockReturnValue(new Promise(() => {}));
  const screen = render(<ThreadContextLine context={{ type: 'job', id: 44 }} />);
  await act(async () => {});
  expect(screen.getByText('Job')).toBeTruthy();
  expect(screen.queryByText(/44/)).toBeNull();
});
