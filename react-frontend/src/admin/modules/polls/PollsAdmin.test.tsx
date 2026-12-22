// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, userEvent, waitFor } from '@/test/test-utils';
import { createMockContexts } from '@/test/mock-contexts';

const { mockApi, mockToast, media } = vi.hoisted(() => ({
  mockApi: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(), download: vi.fn() },
  mockToast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
  media: { isPhone: false },
}));

vi.mock('@/lib/api', () => ({ default: mockApi, api: mockApi }));
vi.mock('@/contexts', () => createMockContexts({ useToast: () => mockToast }));
vi.mock('@/lib/logger', () => ({ logError: vi.fn() }));
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => media.isPhone }));

import { PollsAdmin } from './PollsAdmin';

/** The shape `PollService::staffList` returns. */
const openPoll = {
  id: 1,
  question: 'Which colour for the hall?',
  status: 'open',
  poll_type: 'ranked',
  is_anonymous: false,
  is_hidden: false,
  options: [{ id: 1 }, { id: 2 }, { id: 3 }],
  options_count: 3,
  total_votes: 55,
  votes_count: 55,
  group_name: 'Gardeners',
  created_at: '2026-12-10T10:00:00+00:00',
  creator: { id: 4, name: 'Jane' },
};
const hiddenClosedPoll = {
  ...openPoll, id: 2, question: 'Old question?', status: 'closed', poll_type: 'standard', is_hidden: true, group_name: null,
};

const answer = (data: unknown[], total = data.length) => ({ success: true, data, meta: { total } });
const lastUrl = () => String(mockApi.get.mock.lastCall?.[0]);

describe('PollsAdmin', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    media.isPhone = false;
    mockApi.get.mockResolvedValue(answer([openPoll, hiddenClosedPoll]));
  });

  it("shows the server's counts, group, creator and state for each poll", async () => {
    mockApi.get.mockResolvedValue(answer([openPoll, hiddenClosedPoll], 120));
    render(<PollsAdmin />);

    const row = (await screen.findByRole('link', { name: 'Which colour for the hall?' })).closest('tr');
    expect(row).toHaveTextContent('55');
    expect(row).toHaveTextContent('Jane');
    expect(row).toHaveTextContent('Gardeners');
    expect(row).toHaveTextContent('Ranked');
    expect(row).toHaveTextContent('Open');
    expect(screen.getByRole('link', { name: 'Old question?' }).closest('tr')).toHaveTextContent(/Closed.*Hidden from members/);
    expect(screen.getByText('Total: 120')).toBeInTheDocument();
    expect(lastUrl()).toBe('/v2/admin/polls?page=1&limit=50');
  });

  it('asks the server for a search once the typing stops', async () => {
    const user = userEvent.setup();
    render(<PollsAdmin />);
    await screen.findByRole('link', { name: 'Old question?' });

    await user.type(screen.getByRole('searchbox'), 'hall');

    await waitFor(() => expect(lastUrl()).toBe('/v2/admin/polls?page=1&limit=50&search=hall'));
    expect(mockApi.get).toHaveBeenCalledTimes(2);
  });

  it('ignores a slow answer to an earlier request', async () => {
    let finishFirst: (value: unknown) => void = () => {};
    mockApi.get
      .mockReturnValueOnce(new Promise((resolve) => { finishFirst = resolve; }))
      .mockResolvedValue(answer([hiddenClosedPoll]));
    const user = userEvent.setup();
    render(<PollsAdmin />);
    await user.type(screen.getByRole('searchbox'), 'old');
    await screen.findByRole('link', { name: 'Old question?' });

    await act(async () => { finishFirst(answer([openPoll])); });

    expect(screen.queryByRole('link', { name: 'Which colour for the hall?' })).not.toBeInTheDocument();
  });

  it('filters by status and goes through the pages', async () => {
    mockApi.get.mockResolvedValue(answer([openPoll], 120));
    const user = userEvent.setup();
    render(<PollsAdmin />);
    await screen.findByRole('link', { name: 'Which colour for the hall?' });

    await user.click(screen.getByText('2', { selector: '[data-slot="pagination-link"]' }));
    await waitFor(() => expect(lastUrl()).toBe('/v2/admin/polls?page=2&limit=50'));

    await user.click(screen.getByRole('button', { name: /Filter by status/ }));
    await user.click(await screen.findByRole('option', { name: 'Hidden from members' }));
    await waitFor(() => expect(lastUrl()).toBe('/v2/admin/polls?page=1&limit=50&status=hidden'));
  });

  it('says why the list could not be loaded, not that there are no polls', async () => {
    mockApi.get.mockResolvedValueOnce({ success: false, error: 'You are not allowed to see this.' });
    const user = userEvent.setup();
    render(<PollsAdmin />);

    expect(await screen.findByRole('alert')).toHaveTextContent('You are not allowed to see this.');
    expect(screen.queryByText('No polls found')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('link', { name: 'Old question?' })).toBeInTheDocument();
  });

  it('closes an open poll after a clear question, and offers that only on open polls', async () => {
    mockApi.post.mockResolvedValue({ success: true, data: { ...openPoll, status: 'closed' } });
    const user = userEvent.setup();
    render(<PollsAdmin />);
    await user.click(await screen.findByRole('button', { name: 'Close poll: Which colour for the hall?' }));
    expect(screen.queryByRole('button', { name: 'Close poll: Old question?' })).not.toBeInTheDocument();

    expect(await screen.findByRole('dialog')).toHaveTextContent(/Voting stops now.*Which colour for the hall\?/);
    await user.click(screen.getByTestId('confirm-modal-confirm'));

    await waitFor(() => expect(mockToast.success).toHaveBeenCalledWith('Poll closed.'));
    expect(mockApi.post).toHaveBeenCalledWith('/v2/admin/polls/1/close', {});
    expect(mockApi.get).toHaveBeenCalledTimes(2);
  });

  it("deletes a poll, and shows the server's reason when it refuses", async () => {
    mockApi.delete.mockResolvedValueOnce({ success: false, error: 'Another member of staff must do this.' }).mockResolvedValue({ success: true });
    const user = userEvent.setup();
    render(<PollsAdmin />);
    const button = { name: 'Delete poll: Old question?' };

    await user.click(await screen.findByRole('button', button));
    expect(await screen.findByRole('dialog')).toHaveTextContent('The poll and all its votes will be deleted. This cannot be undone.');
    await user.click(screen.getByTestId('confirm-modal-confirm'));
    await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith('Another member of staff must do this.'));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await user.click(await screen.findByRole('button', button));
    await user.click(await screen.findByTestId('confirm-modal-confirm'));
    await waitFor(() => expect(mockToast.success).toHaveBeenCalledWith('Poll deleted successfully'));
    expect(mockApi.delete).toHaveBeenCalledWith('/v2/admin/polls/2');
  });

  it('shows cards on a phone, so nothing has to be scrolled sideways', async () => {
    media.isPhone = true;
    render(<PollsAdmin />);

    expect(await screen.findByRole('link', { name: 'Old question?' })).toBeInTheDocument();
    expect(screen.getByTestId('data-table-cards')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});
