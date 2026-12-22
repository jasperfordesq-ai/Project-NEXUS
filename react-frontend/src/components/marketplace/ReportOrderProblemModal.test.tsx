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

import { ReportOrderProblemModal, canReportOrderProblem } from './ReportOrderProblemModal';

const onClose = vi.fn();
const onReported = vi.fn();
const open = () => render(<ReportOrderProblemModal orderId={10} onClose={onClose} onReported={onReported} />);

describe('ReportOrderProblemModal', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('is offered from payment to delivery only', () => {
    expect(['paid', 'shipped', 'delivered'].every((status) => canReportOrderProblem({ status }))).toBe(true);
    expect(['pending_payment', 'completed', 'cancelled', 'refunded', 'disputed'].some((status) => canReportOrderProblem({ status }))).toBe(false);
    // An administrator has already decided this order's problem.
    expect(canReportOrderProblem({ status: 'shipped', can_report_problem: false })).toBe(false);
  });

  it('asks for a reason and a description before sending', async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole('button', { name: 'Send report' }));
    expect(screen.getByText('Select what is wrong')).toBeInTheDocument();
    expect(mockApi.post).not.toHaveBeenCalled();
  });

  it('sends the report and marks the order', async () => {
    const user = userEvent.setup();
    mockApi.post.mockResolvedValue({ success: true });
    open();
    await user.click(screen.getByRole('radio', { name: 'It has not arrived' }));
    await user.type(screen.getByRole('textbox'), 'Nothing came.');
    await user.click(screen.getByRole('button', { name: 'Send report' }));
    await waitFor(() => expect(mockApi.post).toHaveBeenCalledWith(
      '/v2/marketplace/orders/10/dispute', { reason: 'not_received', description: 'Nothing came.' },
    ));
    await waitFor(() => expect(onReported).toHaveBeenCalledWith(10));
    expect(onClose).toHaveBeenCalled();
  });

  it('stays open with the server reason when refused', async () => {
    const user = userEvent.setup();
    mockApi.post.mockResolvedValue({ success: false, error: 'Already reported.' });
    open();
    await user.click(screen.getByRole('radio', { name: 'Something else' }));
    await user.type(screen.getByRole('textbox'), 'Help.');
    await user.click(screen.getByRole('button', { name: 'Send report' }));
    await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith('Already reported.'));
    expect(onClose).not.toHaveBeenCalled();
  });
});
