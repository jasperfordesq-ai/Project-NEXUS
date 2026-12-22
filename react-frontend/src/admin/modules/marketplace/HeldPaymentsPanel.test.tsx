// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@/test/test-utils';
import userEvent from '@testing-library/user-event';
import { createMockContexts } from '@/test/mock-contexts';

const { mockApi, mockToast } = vi.hoisted(() => ({
  mockApi: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  mockToast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

vi.mock('@/lib/api', () => ({ api: mockApi, default: mockApi }));
vi.mock('@/lib/logger', () => ({ logError: vi.fn() }));
vi.mock('@/contexts', () => createMockContexts({ useToast: () => mockToast }));

import { HeldPaymentsPanel } from './HeldPaymentsPanel';

/** The dialog's button: the row has one with the same name. */
function confirmButton() {
  const buttons = screen.getAllByRole('button', { name: 'Pay the seller' });
  return buttons[buttons.length - 1]!;
}

const waiting = {
  id: 31, order_id: 90, order_number: 'MKT-90', order_status: 'shipped', listing_title: 'Garden chair',
  amount: 25, currency: 'EUR', held_at: '2026-09-01T10:00:00Z', held_too_long: true, pays_after: null,
  why: 'awaiting_buyer', own_order: false, can_release: true, buyer: 'Bea Buyer', seller: 'Sam Seller',
};
const list = (...items: object[]) =>
  mockApi.get.mockResolvedValue({ success: true, data: items, meta: { total: items.length } });

describe('HeldPaymentsPanel', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('says who, how much, why and that it has waited too long', async () => {
    list(waiting);
    render(<HeldPaymentsPanel />);
    expect(await screen.findByText('MKT-90')).toBeInTheDocument();
    expect(mockApi.get).toHaveBeenCalledWith('/v2/admin/marketplace/held-payments?page=1&per_page=20');
    expect(screen.getByText('Waiting for the buyer to confirm delivery')).toBeInTheDocument();
    expect(screen.getByText('Held for more than 60 days')).toBeInTheDocument();
    expect(screen.getByText(/25\.00/)).toBeInTheDocument();
  });

  it('pays only with a written reason, then refreshes', async () => {
    const user = userEvent.setup();
    list(waiting);
    mockApi.post.mockResolvedValue({ success: true });
    render(<HeldPaymentsPanel />);
    await user.click(await screen.findByRole('button', { name: 'Pay the seller' }));
    expect(screen.getByText(/to Sam Seller/)).toBeInTheDocument();
    expect(confirmButton()).toBeDisabled();
    await user.type(screen.getByLabelText(/why are you paying now/i), 'Both say it arrived.');
    await user.click(confirmButton());
    await waitFor(() => expect(mockApi.post).toHaveBeenCalledWith(
      '/v2/admin/marketplace/held-payments/31/release', { reason: 'Both say it arrived.' },
    ));
    await waitFor(() => expect(mockApi.get).toHaveBeenCalledTimes(2));
  });

  it('steps back when the only payment on the last page has been paid', async () => {
    const user = userEvent.setup();
    let paid = false;
    mockApi.get.mockImplementation((url: string) => Promise.resolve(url.includes('?page=2&')
      ? { success: true, data: paid ? [] : [{ ...waiting, order_number: 'MKT-21' }], meta: { total: paid ? 20 : 21 } }
      : { success: true, data: [waiting], meta: { total: paid ? 20 : 21 } }));
    mockApi.post.mockImplementation(() => { paid = true; return Promise.resolve({ success: true }); });
    render(<HeldPaymentsPanel />);
    await screen.findByText('MKT-90');
    await user.click(screen.getByRole('button', { name: '2' }));
    await screen.findByText('MKT-21');
    await user.click(screen.getByRole('button', { name: 'Pay the seller' }));
    await user.type(screen.getByLabelText(/why are you paying now/i), 'Both say it arrived.');
    await user.click(confirmButton());
    expect(await screen.findByText('MKT-90')).toBeInTheDocument();
  });

  it('shows the server reason when a payment is refused', async () => {
    const user = userEvent.setup();
    list(waiting);
    mockApi.post.mockResolvedValue({ success: false, error: 'Stripe said no.' });
    render(<HeldPaymentsPanel />);
    await user.click(await screen.findByRole('button', { name: 'Pay the seller' }));
    await user.type(screen.getByLabelText(/why are you paying now/i), 'Both say it arrived.');
    await user.click(confirmButton());
    await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith('Stripe said no.'));
  });

  it('offers no button on an own order or while the buyer still has time', async () => {
    list(
      { ...waiting, own_order: true, can_release: false },
      { ...waiting, id: 32, order_number: 'MKT-91', why: 'delivery_window', pays_after: '2026-12-30T10:00:00Z', can_release: false },
    );
    render(<HeldPaymentsPanel />);
    expect(await screen.findByText('MKT-91')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pay the seller' })).toBeNull();
    expect(screen.getByText(/another administrator must decide/)).toBeInTheDocument();
    expect(screen.getByText(/report a problem until .*2026/)).toBeInTheDocument();
  });
});
