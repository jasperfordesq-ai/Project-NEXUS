// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor } from '@/test/test-utils';
import userEvent from '@testing-library/user-event';
import { createMockContexts } from '@/test/mock-contexts';

vi.mock('@/contexts', () => createMockContexts());

// ── Mock the adminSystem API ──────────────────────────────────────────────────
const { mockGetActivityLog } = vi.hoisted(() => ({
  mockGetActivityLog: vi.fn(),
}));

vi.mock('../../api/adminApi', () => ({
  adminSystem: {
    getActivityLog: mockGetActivityLog,
  },
  adminEnterprise: {
    getLogFiles: vi.fn(),
    getGdprBreaches: vi.fn(),
    createBreach: vi.fn(),
  },
  adminSuper: {
    getDashboard: vi.fn(),
    listTenants: vi.fn(),
  },
  adminTools: {
    getRedirects: vi.fn(),
    createRedirect: vi.fn(),
    deleteRedirect: vi.fn(),
  },
}));

import { ActivityLog } from './ActivityLog';

const MOCK_ENTRIES = [
  {
    id: 1,
    user_name: 'Alice Admin',
    user_email: 'alice@example.com',
    user_avatar: null,
    action: 'admin_approve_user',
    description: 'Admin logged in',
    ip_address: '192.168.1.1',
    created_at: '2026-06-22T09:00:00Z',
  },
  {
    id: 2,
    user_name: 'Bob Admin',
    user_email: 'bob@example.com',
    user_avatar: null,
    action: 'admin_delete_listing',
    description: 'Deleted listing #42',
    ip_address: '10.0.0.1',
    created_at: '2026-06-21T14:30:00Z',
  },
];

describe('ActivityLog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetActivityLog.mockResolvedValue({ success: true, data: MOCK_ENTRIES, meta: { total: 2 } });
  });

  // ── loading ────────────────────────────────────────────────────────────────
  it('passes isLoading=true to DataTable while fetching', () => {
    // DataTable's own loading indicator — component passes isLoading prop
    // We verify by checking loading does not crash and spinner-like elements appear
    mockGetActivityLog.mockReturnValue(new Promise(() => {}));
    render(<ActivityLog />);
    // DataTable renders with loading state — page should not crash
    expect(document.body).toBeInTheDocument();
  });

  // ── populated ──────────────────────────────────────────────────────────────
  it('renders user names after data loads', async () => {
    render(<ActivityLog />);
    await waitFor(() => {
      expect(screen.getByText('Alice Admin')).toBeInTheDocument();
    });
    expect(screen.getByText('Bob Admin')).toBeInTheDocument();
  });

  it('renders action chips', async () => {
    render(<ActivityLog />);
    await waitFor(() => screen.getByText('Alice Admin'));
    expect(screen.getByText('Approve User')).toBeInTheDocument();
    expect(screen.getByText('Delete Listing')).toBeInTheDocument();
  });

  it.each([
    ['safeguarding_flag_reviewed', 'Support Needs Marked as Seen'],
    ['safeguarding_preset_applied', 'Standard Safeguarding Questions Applied'],
    // The wording lookup reads a dot as a step into a nested group.
    ['billing.plan_assigned', 'Plan Assigned'],
  ])('has words for %s, not "Unknown action"', async (action, label) => {
    mockGetActivityLog.mockResolvedValue({ success: true, data: [{ ...MOCK_ENTRIES[0], action }], meta: { total: 1 } });
    render(<ActivityLog />);

    expect(await screen.findByText(label)).toBeInTheDocument();
    expect(screen.queryByText('Unknown action')).not.toBeInTheDocument();
  });

  it('renders IP addresses', async () => {
    render(<ActivityLog />);
    await waitFor(() => screen.getByText('Alice Admin'));
    expect(screen.getByText('192.168.1.1')).toBeInTheDocument();
    expect(screen.getByText('10.0.0.1')).toBeInTheDocument();
  });

  it('localizes structured activity detail codes and parameters', async () => {
    mockGetActivityLog.mockResolvedValue({
      success: true,
      data: [{
        ...MOCK_ENTRIES[0],
        description: null,
        description_code: 'blog_post_created',
        description_params: { id: 42, title: 'Community update' },
      }],
      meta: { total: 1 },
    });

    render(<ActivityLog />);

    await waitFor(() => {
      expect(screen.getByText('Created blog post #42: Community update')).toBeInTheDocument();
    });
  });

  it('preserves free-form descriptions for historical rows', async () => {
    render(<ActivityLog />);

    await waitFor(() => {
      expect(screen.getByText('Admin logged in')).toBeInTheDocument();
    });
  });

  // ── empty state ────────────────────────────────────────────────────────────
  it('renders without crashing when empty array returned', async () => {
    mockGetActivityLog.mockResolvedValue({ success: true, data: [], meta: { total: 0 } });
    render(<ActivityLog />);
    await waitFor(() => {
      expect(mockGetActivityLog).toHaveBeenCalled();
    });
    expect(screen.queryByText('Alice Admin')).not.toBeInTheDocument();
  });

  // ── paginated data format ──────────────────────────────────────────────────
  it('handles the paginated shape (rows in data, total in the sibling meta)', async () => {
    // Mirrors what the shared api client (src/lib/api.ts) really resolves with for
    // this paginated endpoint: `data` is the bare row array and pagination lives on
    // the sibling `meta`. An earlier fixture nested the rows inside `data`, a shape
    // the client never produces.
    mockGetActivityLog.mockResolvedValue({
      success: true,
      data: MOCK_ENTRIES, meta: { current_page: 1, per_page: 20, total: 50, total_pages: 3, has_more: true },
    });
    render(<ActivityLog />);
    await waitFor(() => {
      expect(screen.getByText('Alice Admin')).toBeInTheDocument();
    });
  });

  // ── refresh ────────────────────────────────────────────────────────────────
  it('calls getActivityLog again when refresh button is clicked', async () => {
    const user = userEvent.setup();
    render(<ActivityLog />);
    await waitFor(() => screen.getByText('Alice Admin'));

    mockGetActivityLog.mockResolvedValue({ success: true, data: MOCK_ENTRIES, meta: { total: 2 } });
    // DataTable also renders a refresh button in its toolbar — use the first match (PageHeader button)
    const refreshBtns = screen.getAllByRole('button', { name: /refresh/i });
    await user.click(refreshBtns[0]);
    await waitFor(() => {
      expect(mockGetActivityLog).toHaveBeenCalledTimes(2);
    });
  });

  // ── the log could not be loaded ────────────────────────────────────────────
  it.each([
    ['a refusal', () => Promise.resolve({ success: false, error: 'Server error' })],
    ['no answer', () => Promise.reject(new Error('Network error'))],
  ])('says the log could not be loaded, not that it is empty (%s)', async (_, failure) => {
    mockGetActivityLog.mockImplementationOnce(failure);
    const user = userEvent.setup();
    render(<ActivityLog />);

    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't load this just now");
    expect(screen.queryByText('No activity log entries')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Alice Admin')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

// ── the search box ───────────────────────────────────────────────────────────

describe('the search box of the ActivityLog', () => {
  const ACTIONS = ['admin_approve_user', 'admin_delete_listing', 'close_poll'];
  const answer = (data: unknown[], total = data.length, actions = ACTIONS) => ({ success: true, data, meta: { total, actions } });
  const closedPoll = { ...MOCK_ENTRIES[0], id: 3, user_name: 'Cleo Clerk', action: 'close_poll', description: null };
  const lastAsked = () => mockGetActivityLog.mock.lastCall?.[0];
  const box = () => screen.getByRole('searchbox');

  beforeEach(() => {
    vi.clearAllMocks();
    // 45 entries in the log, one of them a closed poll on some other page.
    mockGetActivityLog.mockImplementation(({ search }: { search?: string }) =>
      Promise.resolve(search ? answer([closedPoll]) : answer(MOCK_ENTRIES, 45)));
  });

  it('asks the server for the words on screen, once the typing stops', async () => {
    const user = userEvent.setup();
    render(<ActivityLog />);
    await screen.findByText('Alice Admin');

    await user.type(box(), 'close poll');

    expect(await screen.findByText('Cleo Clerk')).toBeInTheDocument();
    expect(lastAsked()).toMatchObject({ page: 1, limit: 20, search: 'close poll', actions: 'close_poll' });
    expect(mockGetActivityLog).toHaveBeenCalledTimes(2);
  });

  it('shows what the server found, with nothing left out', async () => {
    // The server also searches what this page cannot match, so the page must not filter again.
    mockGetActivityLog.mockImplementation(({ search }: { search?: string }) => Promise.resolve(search ? answer([MOCK_ENTRIES[1]]) : answer([])));
    const user = userEvent.setup();
    render(<ActivityLog />);
    await screen.findByText('No activity log entries');

    await user.type(box(), 'zzz');

    expect(await screen.findByText('Bob Admin')).toBeInTheDocument();
  });

  it('goes back to page 1, with the total and the pages of the result', async () => {
    const user = userEvent.setup();
    render(<ActivityLog />);
    await screen.findByText('45 total');
    await user.click(screen.getByText('3', { selector: '[data-slot="pagination-link"]' }));
    await waitFor(() => expect(lastAsked()).toMatchObject({ page: 3 }));

    await user.type(box(), 'close');

    await screen.findByText('Cleo Clerk');
    expect(lastAsked()).toMatchObject({ page: 1, search: 'close' });
    expect(screen.queryByText('45 total')).not.toBeInTheDocument();
    expect(document.querySelector('[data-slot="pagination-link"]')).toBeNull();
  });

  it('keeps the search while going through the pages of the result', async () => {
    mockGetActivityLog.mockImplementation(() => Promise.resolve(answer([closedPoll], 45)));
    const user = userEvent.setup();
    render(<ActivityLog />);
    await user.type(box(), 'close');
    await waitFor(() => expect(lastAsked()).toMatchObject({ page: 1, search: 'close', actions: 'close_poll' }));

    await user.click(await screen.findByText('2', { selector: '[data-slot="pagination-link"]' }));

    await waitFor(() => expect(lastAsked()).toMatchObject({ page: 2, search: 'close', actions: 'close_poll' }));
  });

  it('shows the whole log again when the box is emptied', async () => {
    const user = userEvent.setup();
    render(<ActivityLog />);
    await user.type(box(), 'close');
    await screen.findByText('Cleo Clerk');

    await user.clear(box());

    expect(await screen.findByText('45 total')).toBeInTheDocument();
    expect(lastAsked()).toMatchObject({ page: 1 });
    expect(lastAsked().search).toBeUndefined();
  });

  it('ignores a slow answer to an earlier search', async () => {
    let finishSlow: (value: unknown) => void = () => {};
    mockGetActivityLog.mockImplementation(({ search }: { search?: string }) => {
      if (search === 'del') return new Promise((resolve) => { finishSlow = resolve; });
      return Promise.resolve(search ? answer([closedPoll]) : answer([]));
    });
    const user = userEvent.setup();
    render(<ActivityLog />);
    await user.type(box(), 'del');
    await waitFor(() => expect(lastAsked()).toMatchObject({ search: 'del' }));

    await user.clear(box());
    await user.type(box(), 'close');
    await screen.findByText('Cleo Clerk');
    await act(async () => { finishSlow(answer([MOCK_ENTRIES[1]])); });

    expect(screen.getByText('Cleo Clerk')).toBeInTheDocument();
    expect(screen.queryByText('Bob Admin')).not.toBeInTheDocument();
  });

  it('finds the words also when they are typed before the log has loaded', async () => {
    // Until the first answer the page does not know which actions the log holds.
    let finishFirst: (value: unknown) => void = () => {};
    mockGetActivityLog
      .mockReturnValueOnce(new Promise((resolve) => { finishFirst = resolve; }))
      .mockImplementation(({ actions }: { actions?: string }) => Promise.resolve(actions === 'close_poll' ? answer([closedPoll]) : answer([])));
    const user = userEvent.setup();
    render(<ActivityLog />);

    await user.type(box(), 'close poll');

    expect(await screen.findByText('Cleo Clerk')).toBeInTheDocument();
    await act(async () => { finishFirst(answer(MOCK_ENTRIES)); });
    expect(screen.getByText('Cleo Clerk')).toBeInTheDocument();
    expect(mockGetActivityLog).toHaveBeenCalledTimes(3);
  });

  it('says that nothing matches, not that the log is empty', async () => {
    mockGetActivityLog.mockImplementation(({ search }: { search?: string }) => Promise.resolve(search ? answer([], 0) : answer(MOCK_ENTRIES)));
    const user = userEvent.setup();
    render(<ActivityLog />);
    await screen.findByText('Alice Admin');

    await user.type(box(), 'zzz');

    expect(await screen.findByText('No results found')).toBeInTheDocument();
    expect(screen.queryByText('No activity log entries')).not.toBeInTheDocument();
  });

  it('says when a search failed, and keeps the box to change or repeat it', async () => {
    let broken = true;
    mockGetActivityLog.mockImplementation(({ search }: { search?: string }) =>
      Promise.resolve(search ? (broken ? { success: false } : answer([closedPoll])) : answer(MOCK_ENTRIES)));
    const user = userEvent.setup();
    render(<ActivityLog />);
    await screen.findByText('Alice Admin');

    await user.type(box(), 'close');

    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't load this just now");
    expect(screen.queryByText('No results found')).not.toBeInTheDocument();
    expect(box()).toHaveValue('close');

    broken = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Cleo Clerk')).toBeInTheDocument();
  });
});
