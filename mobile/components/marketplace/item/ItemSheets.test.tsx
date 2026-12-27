// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { ReactNode } from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

const mockShow = jest.fn();
jest.mock('react-i18next', () => {
  const t = (key: string, values?: Record<string, unknown>) => [key, ...Object.values(values ?? {})].join(' ');
  return { useTranslation: () => ({ t }) };
});
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('@/lib/hooks/useTenant', () => ({ usePrimaryColor: () => '#006fee', useTenant: () => ({ tenant: { id: 2 } }) }));
jest.mock('@/components/ui/AppToast', () => ({ useAppToast: () => ({ show: mockShow }) }));
jest.mock('@/components/ui/BottomSheet', () => ({
  __esModule: true,
  default: ({ visible, children }: { visible: boolean; children: ReactNode }) => (visible ? children : null),
}));
jest.mock('@/lib/haptics', () => ({ selectionAsync: jest.fn(), impactAsync: jest.fn(), ImpactFeedbackStyle: {} }));
jest.mock('@/lib/api/marketplace', () => ({
  addMarketplaceCollectionItem: jest.fn(), getMarketplaceCollections: jest.fn(), getMarketplaceOffers: jest.fn(),
  makeMarketplaceOffer: jest.fn(), reportMarketplaceListing: jest.fn(),
}));

import { router } from 'expo-router';
import { ApiResponseError } from '@/lib/api/client';
import {
  addMarketplaceCollectionItem,
  getMarketplaceCollections,
  getMarketplaceOffers,
  makeMarketplaceOffer,
  reportMarketplaceListing,
  type MarketplaceListingDetail,
} from '@/lib/api/marketplace';
import { CollectionSheet, OfferSheet, ReportSheet } from './ItemSheets';

const listing = { id: 9, title: 'Table' } as MarketplaceListingDetail;
const onClose = jest.fn();
const danger = expect.objectContaining({ variant: 'danger' });

beforeEach(() => { jest.resetAllMocks(); });

describe('an offer', () => {
  const open = () => render(<OfferSheet listing={listing} visible onClose={onClose} askingPrice="€25" currency="EUR" />);

  it('shows the asking price and its currency, and reads a decimal comma as it was meant', async () => {
    const ui = open();
    expect(ui.getByText('offers.askingPrice €25')).toBeTruthy();
    expect(ui.getByText('offers.amountIn EUR')).toBeTruthy();
    fireEvent.changeText(ui.getByPlaceholderText('offers.amountPlaceholder'), '12,50');
    fireEvent.press(ui.getByTestId('marketplace-send-offer'));
    await waitFor(() => expect(makeMarketplaceOffer).toHaveBeenCalledWith(9, { amount: 12.5, message: null }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    mockShow.mock.calls[0][0].onActionPress();
    expect(router.push).toHaveBeenCalledWith({ pathname: '/(modals)/marketplace-offers', params: { mode: 'sent' } });
  });

  it('sends nothing without an amount', () => {
    const ui = open();
    fireEvent.press(ui.getByTestId('marketplace-send-offer'));
    expect(makeMarketplaceOffer).not.toHaveBeenCalled();
    expect(mockShow).toHaveBeenCalledWith(expect.objectContaining({ description: 'offers.amountRequired' }));
  });

  it('says that it failed when the answer was lost and the offer is not there', async () => {
    jest.mocked(makeMarketplaceOffer).mockRejectedValue(new ApiResponseError(0, 'Network request failed'));
    jest.mocked(getMarketplaceOffers).mockResolvedValue({ data: [] } as never);
    const ui = open();
    fireEvent.changeText(ui.getByPlaceholderText('offers.amountPlaceholder'), '20');
    fireEvent.press(ui.getByTestId('marketplace-send-offer'));
    await waitFor(() => expect(mockShow).toHaveBeenCalledWith(danger));
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('a report', () => {
  it('tells a screen reader which reason is chosen, and leads to my reports', async () => {
    const ui = render(<ReportSheet listing={listing} visible onClose={onClose} />);
    fireEvent.press(ui.getByTestId('marketplace-report-reason-unsafe'));
    expect(ui.getByTestId('marketplace-report-reason-unsafe').props.accessibilityState).toMatchObject({ selected: true });
    expect(ui.getByTestId('marketplace-report-reason-misleading').props.accessibilityState).toMatchObject({ selected: false });
    // The server needs some words.
    fireEvent.press(ui.getByTestId('marketplace-send-report'));
    expect(reportMarketplaceListing).not.toHaveBeenCalled();
    fireEvent.changeText(ui.getByPlaceholderText('detail.reportDescriptionPlaceholder'), ' Bare wires ');
    fireEvent.press(ui.getByTestId('marketplace-send-report'));
    await waitFor(() => expect(reportMarketplaceListing).toHaveBeenCalledWith(9, { reason: 'unsafe', description: 'Bare wires' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    mockShow.mock.calls.at(-1)![0].onActionPress();
    expect(router.push).toHaveBeenCalledWith('/(modals)/marketplace-reports');
  });

  it('keeps the words when sending fails', async () => {
    jest.mocked(reportMarketplaceListing).mockRejectedValue(new ApiResponseError(422, 'Already reported'));
    const ui = render(<ReportSheet listing={listing} visible onClose={onClose} />);
    fireEvent.changeText(ui.getByPlaceholderText('detail.reportDescriptionPlaceholder'), 'Bare wires');
    fireEvent.press(ui.getByTestId('marketplace-send-report'));
    await waitFor(() => expect(mockShow).toHaveBeenCalledWith(danger));
    expect(ui.getByPlaceholderText('detail.reportDescriptionPlaceholder').props.value).toBe('Bare wires');
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('collections', () => {
  it('says so when they could not be loaded, instead of that there are none', async () => {
    jest.mocked(getMarketplaceCollections).mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce({ data: [{ id: 4, name: 'Shed' }] } as never);
    const ui = render(<CollectionSheet listing={listing} visible onClose={onClose} />);
    expect(await ui.findByText('collections.unableToLoad')).toBeTruthy();
    expect(ui.queryByText('collections.empty')).toBeNull();
    fireEvent.press(ui.getByText('common:buttons.retry'));
    fireEvent.press(await ui.findByText('Shed'));
    await waitFor(() => expect(addMarketplaceCollectionItem).toHaveBeenCalledWith(4, 9));
    await act(async () => {});
    expect(mockShow).toHaveBeenCalledWith(expect.objectContaining({ description: 'collections.addedHint Shed' }));
  });
});
