// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Route, Routes } from 'react-router-dom';
import { render, screen, waitFor, within } from '@/test/test-utils';
import userEvent from '@testing-library/user-event';
import { createMockContexts } from '@/test/mock-contexts';

const { api, toast } = vi.hoisted(() => ({
  api: {
    getGroupExchanges: vi.fn(),
    showGroupExchange: vi.fn(),
    approveGroupExchange: vi.fn(),
    rejectGroupExchange: vi.fn(),
  },
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

vi.mock('@/admin/api/adminApi', () => ({ adminBroker: api }));
vi.mock('@/lib/logger', () => ({ logError: vi.fn() }));
vi.mock('@/contexts', () =>
  createMockContexts({
    useToast: () => toast,
    useTenant: () => ({
      tenant: { id: 2, name: 'Test', slug: 'test' },
      tenantPath: (p: string) => `/test${p}`,
      hasFeature: vi.fn(() => true),
      hasModule: vi.fn(() => true),
    }),
  }),
);

import GroupExchangeDetailPage from './GroupExchangeDetailPage';

const person = (overrides = {}) => ({
  user_id: 4, name: 'Ann Lee', avatar_url: null, role: 'provider', confirmed: false, asked_for_checks: false, ...overrides,
});

const exchange = (overrides = {}) => ({
  id: 9,
  title: 'Garden day',
  description: 'Clearing the path at the hall.',
  organizer_id: 3,
  organizer_name: 'Olive Hart',
  organizer_avatar: null,
  organizer_asked_for_checks: false,
  status: 'pending_broker',
  split_type: 'team',
  total_hours: 3,
  community_fund_hours: 0,
  // Ann gives and receives, so the side has to be part of the match.
  calculated_split: [
    { user_id: 4, role: 'provider', hours: 1 },
    { user_id: 5, role: 'provider', hours: 2 },
    { user_id: 4, role: 'receiver', hours: 3 },
  ],
  people: [
    person(),
    person({ user_id: 5, name: 'Ben Moy', asked_for_checks: true }),
    person({ role: 'receiver' }),
  ],
  created_at: '2026-12-20 09:00:00',
  approval_requested_at: '2026-12-21 09:00:00',
  decision: null,
  decided_at: null,
  decided_by: null,
  notes: null,
  approval_token: 'token-1',
  ...overrides,
});

const ok = <T,>(data: T, meta?: object) => ({ success: true, data, meta });
const refusedBy = (code: string, error: string) => ({ success: false, code, error });

const open = (path = '/test/broker/group-exchanges/9') => {
  window.history.pushState({}, '', path);
  return render(
    <Routes>
      <Route path="/test/broker/group-exchanges/:id" element={<GroupExchangeDetailPage />} />
      <Route path="/test/broker/group-exchanges" element={<p>the list</p>} />
    </Routes>,
  );
};

const openDialog = async (user: ReturnType<typeof userEvent.setup>, name: 'Approve' | 'Do not approve') => {
  await user.click(await screen.findByRole('button', { name }));
  return screen.findByRole('dialog');
};

describe('GroupExchangeDetailPage (broker)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.getGroupExchanges.mockResolvedValue(ok([{ id: 9 }], { total: 1 }));
    api.showGroupExchange.mockResolvedValue(ok(exchange()));
  });

  it('shows what a coordinator needs to read before deciding', async () => {
    open();
    expect(await screen.findByRole('heading', { name: 'Garden day' })).toBeInTheDocument();
    expect(api.showGroupExchange).toHaveBeenCalledWith(9);
    expect(screen.getByText('Clearing the path at the hall.')).toBeInTheDocument();
    expect(screen.getByText('A team helping someone')).toBeInTheDocument();
    expect(screen.getByText('Waiting since')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Olive Hart/ })).toBeInTheDocument();

    const giving = screen.getByRole('region', { name: 'Giving time' });
    expect(within(giving).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      expect.stringContaining('Earns 1 hour'),
      expect.stringContaining('Earns 2 hours'),
    ]);
    const receiving = screen.getByRole('region', { name: 'Receiving time' });
    expect(within(receiving).getByRole('listitem')).toHaveTextContent('Pays 3 hours');
  });

  it('marks only the people who asked for checks, and the organiser when it was them', async () => {
    open();
    const giving = await screen.findByRole('region', { name: 'Giving time' });
    const [ann, ben] = within(giving).getAllByRole('listitem');
    expect(within(ann!).queryByText('Asked for checks')).not.toBeInTheDocument();
    expect(within(ben!).getByText('Asked for checks')).toBeInTheDocument();
    expect(screen.getAllByText('Asked for checks')).toHaveLength(1);
    expect(screen.getByText(/are not told who asked/)).toBeInTheDocument();
  });

  it('marks the organiser when they are the one who asked', async () => {
    api.showGroupExchange.mockResolvedValue(ok(exchange({ organizer_asked_for_checks: true, people: [person()] })));
    open();
    const organiser = (await screen.findByText('Organiser')).parentElement as HTMLElement;
    expect(within(organiser).getByText('Asked for checks')).toBeInTheDocument();
  });

  it('says where hours left over from a workshop go', async () => {
    api.showGroupExchange.mockResolvedValue(ok(exchange({ split_type: 'workshop', community_fund_hours: 6 })));
    open();
    expect(await screen.findByText('6 hours left over go to the community time fund.')).toBeInTheDocument();
  });

  describe('deciding', () => {
    it('approves the version that was read, with a note only staff see, then shows the decision', async () => {
      const user = userEvent.setup();
      open();
      const dialog = await openDialog(user, 'Approve');
      expect(within(dialog).getByText('Only brokers and admins can see this note.')).toBeInTheDocument();
      await user.type(within(dialog).getByRole('textbox'), 'Spoke to both');

      api.approveGroupExchange.mockResolvedValue(ok({ id: 9, status: 'pending_confirmation' }));
      api.showGroupExchange.mockResolvedValue(ok(exchange({
        status: 'pending_confirmation', decision: 'approved', decided_by: 'Bo Reilly', decided_at: '2026-12-26 10:00:00', notes: 'Spoke to both',
      })));
      await user.click(within(dialog).getByRole('button', { name: 'Approve' }));

      await waitFor(() => expect(api.approveGroupExchange).toHaveBeenCalledWith(9, 'token-1', 'Spoke to both'));
      expect(await screen.findByText('Bo Reilly')).toBeInTheDocument();
      expect(screen.getByText('Note for staff')).toBeInTheDocument();
      expect(screen.getByText('Spoke to both')).toBeInTheDocument();
      expect(toast.success).toHaveBeenCalledWith('Group exchange approved.');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    });

    it('sends no note when none was written', async () => {
      const user = userEvent.setup();
      api.approveGroupExchange.mockResolvedValue(ok({ id: 9, status: 'pending_confirmation' }));
      open();
      const dialog = await openDialog(user, 'Approve');
      await user.click(within(dialog).getByRole('button', { name: 'Approve' }));
      await waitFor(() => expect(api.approveGroupExchange).toHaveBeenCalledWith(9, 'token-1', undefined));
    });

    it('needs a reason to refuse, and says the organiser will see it', async () => {
      const user = userEvent.setup();
      open();
      const dialog = await openDialog(user, 'Do not approve');
      expect(within(dialog).getByText('The organiser will see this reason. Do not say who asked for checks.')).toBeInTheDocument();

      await user.type(within(dialog).getByRole('textbox'), '   ');
      await user.click(within(dialog).getByRole('button', { name: 'Do not approve' }));
      expect(within(dialog).getByRole('alert')).toHaveTextContent('Write a reason first.');
      expect(api.rejectGroupExchange).not.toHaveBeenCalled();

      api.rejectGroupExchange.mockResolvedValue(ok({ id: 9, status: 'cancelled' }));
      await user.type(within(dialog).getByRole('textbox'), 'Use a public place');
      await user.click(within(dialog).getByRole('button', { name: 'Do not approve' }));
      await waitFor(() => expect(api.rejectGroupExchange).toHaveBeenCalledWith(9, 'Use a public place'));
    });

    it('sends a decision once however often the button is pressed, and stays open until it is answered', async () => {
      const user = userEvent.setup();
      let finish: (value: unknown) => void = () => {};
      api.approveGroupExchange.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
      open();
      const dialog = await openDialog(user, 'Approve');
      const send = within(dialog).getByRole('button', { name: 'Approve' });
      await user.dblClick(send);
      await user.keyboard('{Escape}');
      expect(api.approveGroupExchange).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      finish(ok({ id: 9, status: 'pending_confirmation' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it('reads the exchange again when it has changed, says why, and keeps what was typed', async () => {
      const user = userEvent.setup();
      api.approveGroupExchange.mockResolvedValueOnce(refusedBy('EXCHANGE_CHANGED', 'This exchange has changed. Read it again.'));
      open();
      const dialog = await openDialog(user, 'Approve');
      await user.type(within(dialog).getByRole('textbox'), 'Spoke to both');
      api.showGroupExchange.mockResolvedValue(ok(exchange({ description: 'Now at my house.', approval_token: 'token-2' })));
      await user.click(within(dialog).getByRole('button', { name: 'Approve' }));

      expect(await screen.findByText('Now at my house.')).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent('This exchange has changed. Read it again.');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

      const again = await openDialog(user, 'Approve');
      expect(within(again).getByRole('textbox')).toHaveValue('Spoke to both');
      api.approveGroupExchange.mockResolvedValueOnce(ok({ id: 9, status: 'pending_confirmation' }));
      await user.click(within(again).getByRole('button', { name: 'Approve' }));
      await waitFor(() => expect(api.approveGroupExchange).toHaveBeenLastCalledWith(9, 'token-2', 'Spoke to both'));
    });

    it.each(['CONTACT_NOT_ALLOWED', 'INVALID_STATUS'])('shows the server message and reads it again on %s', async (code) => {
      const user = userEvent.setup();
      api.approveGroupExchange.mockResolvedValue(refusedBy(code, 'The server says why.'));
      open();
      const dialog = await openDialog(user, 'Approve');
      await user.click(within(dialog).getByRole('button', { name: 'Approve' }));
      expect(await screen.findByText('The server says why.')).toBeInTheDocument();
      await waitFor(() => expect(api.showGroupExchange).toHaveBeenCalledTimes(2));
    });

    it('still says why when the exchange is gone by the time it is read again', async () => {
      const user = userEvent.setup();
      api.approveGroupExchange.mockResolvedValue(refusedBy('INVALID_STATUS', 'It is no longer waiting.'));
      open();
      const dialog = await openDialog(user, 'Approve');
      api.showGroupExchange.mockResolvedValue(refusedBy('NOT_FOUND', 'x'));
      await user.click(within(dialog).getByRole('button', { name: 'Approve' }));
      expect(await screen.findByText(/may not need a decision any more/)).toBeInTheDocument();
      expect(screen.getByText('It is no longer waiting.')).toBeInTheDocument();
    });

    it('keeps the dialog and the text when there is no connection, so it can be tried again', async () => {
      const user = userEvent.setup();
      api.rejectGroupExchange.mockResolvedValueOnce(refusedBy('NETWORK_ERROR', 'You appear to be offline.'));
      open();
      const dialog = await openDialog(user, 'Do not approve');
      await user.type(within(dialog).getByRole('textbox'), 'Use a public place');
      await user.click(within(dialog).getByRole('button', { name: 'Do not approve' }));
      expect(await within(dialog).findByRole('alert')).toHaveTextContent('You appear to be offline.');
      expect(within(dialog).getByRole('textbox')).toHaveValue('Use a public place');
      expect(api.showGroupExchange).toHaveBeenCalledTimes(1);

      api.rejectGroupExchange.mockResolvedValueOnce(ok({ id: 9, status: 'cancelled' }));
      await user.click(within(dialog).getByRole('button', { name: 'Do not approve' }));
      await waitFor(() => expect(api.rejectGroupExchange).toHaveBeenCalledTimes(2));
    });
  });

  it('shows a refusal read-only, with the reason the organiser sees', async () => {
    api.showGroupExchange.mockResolvedValue(ok(exchange({
      status: 'cancelled', decision: 'refused', decided_by: 'Bo Reilly', decided_at: '2026-12-26 10:00:00', notes: 'Use a public place',
    })));
    open('/test/broker/group-exchanges/9?queue=refused');
    expect(await screen.findByText('Reason the organiser sees')).toBeInTheDocument();
    expect(screen.getByText('Use a public place')).toBeInTheDocument();
    expect(screen.getByText('Not approved')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /approve/i })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to group exchanges' })).toHaveAttribute('href', '/test/broker/group-exchanges?status=refused');
  });

  describe('when there is nothing to show', () => {
    it.each([
      ['FORBIDDEN', 'You are in this group exchange'],
      ['NOT_FOUND', 'Exchange not found.'],
    ])('explains %s and offers the way back, without a retry', async (code, title) => {
      api.showGroupExchange.mockResolvedValue(refusedBy(code, 'x'));
      open();
      expect(await screen.findByText(title)).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Back to group exchanges' })).toHaveAttribute('href', '/test/broker/group-exchanges');
      expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    });

    it('offers a retry when it could not be loaded', async () => {
      const user = userEvent.setup();
      api.showGroupExchange.mockResolvedValueOnce(refusedBy('NETWORK_ERROR', 'offline'));
      open();
      await user.click(await screen.findByRole('button', { name: 'Retry' }));
      expect(await screen.findByRole('heading', { name: 'Garden day' })).toBeInTheDocument();
    });

    it('does not ask the server about an address that is not a number', async () => {
      open('/test/broker/group-exchanges/abc');
      expect(await screen.findByRole('link', { name: 'Back to group exchanges' })).toBeInTheDocument();
      expect(api.showGroupExchange).not.toHaveBeenCalled();
    });
  });

  it('moves to the next one waiting without carrying over typed text', async () => {
    api.getGroupExchanges.mockResolvedValue(ok([{ id: 9 }, { id: 10 }], { total: 2 }));
    api.showGroupExchange.mockImplementation((id: number) => Promise.resolve(ok(exchange({ id, title: `Exchange ${id}` }))));
    const user = userEvent.setup();
    open();
    const dialog = await openDialog(user, 'Approve');
    await user.type(within(dialog).getByRole('textbox'), 'About nine');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await user.click(screen.getByRole('button', { name: /next/i }));
    expect(await screen.findByRole('heading', { name: 'Exchange 10' })).toBeInTheDocument();
    const next = await openDialog(user, 'Approve');
    expect(within(next).getByRole('textbox')).toHaveValue('');
  });
});
