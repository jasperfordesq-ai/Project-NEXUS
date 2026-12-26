// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor, within } from '@/test/test-utils';
import userEvent from '@testing-library/user-event';
import { createMockContexts } from '@/test/mock-contexts';
import { API_WRITE_EVENT } from '@/lib/api';

const { getGroupExchanges, mockNavigate } = vi.hoisted(() => ({ getGroupExchanges: vi.fn(), mockNavigate: vi.fn() }));

vi.mock('@/admin/api/adminApi', () => ({ adminBroker: { getGroupExchanges } }));
vi.mock('@/lib/logger', () => ({ logError: vi.fn() }));
vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useNavigate: () => mockNavigate,
}));
vi.mock('@/contexts', () =>
  createMockContexts({
    useTenant: () => ({
      tenant: { id: 2, name: 'Test', slug: 'test' },
      tenantPath: (p: string) => `/test${p}`,
      hasFeature: vi.fn(() => true),
      hasModule: vi.fn(() => true),
    }),
  }),
);

import GroupExchangesPage from './GroupExchangesPage';

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

const row = (overrides = {}) => ({
  id: 9,
  title: 'Garden day',
  organizer_id: 3,
  organizer_name: 'Olive Hart',
  status: 'pending_broker',
  split_type: 'team',
  total_hours: 6,
  people_count: 4,
  created_at: hoursAgo(80),
  approval_requested_at: hoursAgo(75),
  decision: null,
  decided_at: null,
  decided_by: null,
  ...overrides,
});

const answer = (rows: unknown[], total = rows.length) => ({
  success: true,
  data: rows,
  meta: { current_page: 1, per_page: 20, total, total_pages: Math.ceil(total / 20), has_more: total > 20 },
});

describe('GroupExchangesPage (broker)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.pushState({}, '', '/test/broker/group-exchanges');
    getGroupExchanges.mockResolvedValue(answer([row()]));
  });

  it('opens on what is waiting: who organises it, how many people, what kind and how long it has waited', async () => {
    render(<GroupExchangesPage />);
    const line = (await screen.findByText('Garden day')).closest('[role="row"], tr') as HTMLElement;
    expect(getGroupExchanges).toHaveBeenCalledWith({ status: 'waiting', page: 1, per_page: 20 });
    expect(line).toHaveTextContent('Olive Hart');
    expect(line).toHaveTextContent('4');
    expect(line).toHaveTextContent('A team helping someone');
    // For a team the stored number is per helper, so it would mislead here.
    expect(line).not.toHaveTextContent('6 hours');
    expect(line).toHaveTextContent('3 days');
    expect(screen.getByRole('tab', { name: /Waiting/ })).toHaveTextContent('1');
    expect(screen.getByText(/Open one and read it before you decide/)).toBeInTheDocument();
  });

  it('becomes one card for each exchange on a narrow screen, so nothing scrolls sideways', async () => {
    const wide = window.matchMedia;
    window.matchMedia = ((query: string) => ({ ...wide(query), matches: query.includes('max-width: 1023px') })) as typeof window.matchMedia;
    try {
      const user = userEvent.setup();
      render(<GroupExchangesPage />);
      const card = await screen.findByRole('button', { name: /Garden day/ });
      expect(screen.queryByRole('grid')).not.toBeInTheDocument();
      expect(card).toHaveTextContent('3 days');
      await user.click(card);
      expect(mockNavigate).toHaveBeenCalledWith('/test/broker/group-exchanges/9');
    } finally {
      window.matchMedia = wide;
    }
  });

  it('goes to the last page there is when somebody else decided everything on this one', async () => {
    getGroupExchanges.mockImplementation(({ page }: { page?: number }) =>
      Promise.resolve(page === 2 ? answer([], 20) : answer([row()], getGroupExchanges.mock.calls.length > 1 ? 20 : 21)));
    const user = userEvent.setup();
    render(<GroupExchangesPage />);
    await screen.findByText('Garden day');
    await user.click(screen.getByRole('button', { name: /^(page )?2$/i }));
    await waitFor(() => expect(getGroupExchanges).toHaveBeenLastCalledWith({ status: 'waiting', page: 1, per_page: 20 }));
    expect(await screen.findByText('Garden day')).toBeInTheDocument();
  });

  it('says less than a day for one that has only just arrived', async () => {
    getGroupExchanges.mockResolvedValue(answer([row({ approval_requested_at: hoursAgo(2) })]));
    render(<GroupExchangesPage />);
    expect(await screen.findByText('Less than a day')).toBeInTheDocument();
  });

  it('opens an exchange from its row, and offers no Approve in the list', async () => {
    const user = userEvent.setup();
    render(<GroupExchangesPage />);
    await user.click(await screen.findByText('Garden day'));
    expect(mockNavigate).toHaveBeenCalledWith('/test/broker/group-exchanges/9');
    expect(screen.queryByRole('button', { name: /approve/i })).not.toBeInTheDocument();
  });

  it('shows the decision, who made it and when, and keeps the tab in the link to the exchange', async () => {
    getGroupExchanges.mockImplementation(({ status }: { status: string }) =>
      Promise.resolve(
        status === 'refused'
          ? answer([row({ status: 'cancelled', decision: 'refused', decided_by: 'Bo Reilly', decided_at: '2026-12-20 10:00:00' })])
          : answer([row()], 12),
      ),
    );
    const user = userEvent.setup();
    render(<GroupExchangesPage />);
    await user.click(await screen.findByRole('tab', { name: /Not approved/ }));

    const line = (await screen.findByText(/Bo Reilly/)).closest('[role="row"], tr') as HTMLElement;
    expect(within(line).getByText('Not approved')).toBeInTheDocument();
    expect(line).toHaveTextContent('2026');
    expect(window.location.search).toBe('?status=refused');
    // The number on Waiting is still known from here.
    expect(screen.getByRole('tab', { name: /Waiting/ })).toHaveTextContent('12');

    await user.click(within(line).getByText('Garden day'));
    expect(mockNavigate).toHaveBeenCalledWith('/test/broker/group-exchanges/9?queue=refused');
  });

  it('opens the tab named in the address', async () => {
    window.history.pushState({}, '', '/test/broker/group-exchanges?status=approved');
    render(<GroupExchangesPage />);
    await waitFor(() => expect(getGroupExchanges).toHaveBeenCalledWith({ status: 'approved', page: 1, per_page: 20 }));
    expect(screen.getByRole('tab', { name: /^Approved/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('turns the page', async () => {
    getGroupExchanges.mockResolvedValue(answer([row()], 45));
    const user = userEvent.setup();
    render(<GroupExchangesPage />);
    await screen.findByText('Garden day');
    await user.click(screen.getByRole('button', { name: '2' }));
    await waitFor(() => expect(getGroupExchanges).toHaveBeenCalledWith({ status: 'waiting', page: 2, per_page: 20 }));
  });

  it('says nothing is waiting when the list is empty', async () => {
    getGroupExchanges.mockResolvedValue(answer([]));
    render(<GroupExchangesPage />);
    expect(await screen.findByText('Nothing is waiting for approval')).toBeInTheDocument();
    expect(screen.queryByText(/Open one and read it/)).not.toBeInTheDocument();
  });

  it('says so when the list cannot be loaded, and tries again', async () => {
    getGroupExchanges.mockResolvedValueOnce({ success: false, code: 'NETWORK_ERROR', error: 'offline' });
    const user = userEvent.setup();
    render(<GroupExchangesPage />);
    expect(await screen.findByText("Couldn't load group exchanges")).toBeInTheDocument();
    expect(screen.queryByText('Nothing is waiting for approval')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Garden day')).toBeInTheDocument();
  });

  it('refreshes quietly after a decision anywhere in the panel, and keeps the rows if that fails', async () => {
    render(<GroupExchangesPage />);
    await screen.findByText('Garden day');
    getGroupExchanges.mockResolvedValue({ success: false, code: 'NETWORK_ERROR' });
    act(() => {
      window.dispatchEvent(
        new CustomEvent(API_WRITE_EVENT, { detail: { method: 'POST', endpoint: '/v2/admin/broker/group-exchanges/9/approve' } }),
      );
    });
    await waitFor(() => expect(getGroupExchanges).toHaveBeenCalledTimes(2), { timeout: 3000 });
    expect(screen.getByText('Garden day')).toBeInTheDocument();
  });
});
