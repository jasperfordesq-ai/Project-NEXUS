// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * The members list on a phone, with the real table: one card a member instead
 * of a table that has to be pushed sideways, and the tick boxes still there so
 * several members can be invited at once.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@/test/test-utils';
import userEvent from '@testing-library/user-event';
import { createMockContexts } from '@/test/mock-contexts';

const { list, sendSelected } = vi.hoisted(() => ({ list: vi.fn(), sendSelected: vi.fn() }));

vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => true }));
vi.mock('@/contexts', () => createMockContexts());
vi.mock('@/admin/AdminMetaContext', () => ({ useAdminPageMeta: vi.fn() }));
vi.mock('@/admin/api/adminApi', () => ({
  adminUsers: { list },
  adminMemberInvitations: { sendSelected, neverSignedInCount: vi.fn(), inviteEveryone: vi.fn() },
  adminMemberImport: { downloadTemplate: vi.fn() },
}));

import { UserList } from './UserList';

const member = (id: number, name: string, state: string) => ({
  id, name, email: `${id}@example.org`, role: 'member', status: 'active', balance: 0,
  is_super_admin: false, has_2fa_enabled: false, avatar_url: null,
  created_at: '2026-11-12T10:00:00Z', email_verified_at: null,
  invitation: { state, works_until: null },
});

describe('UserList on a phone', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    list.mockResolvedValue({ success: true, data: [member(1, 'Nora Invited', 'ran_out'), member(2, 'Sam Waiting', 'none')] });
    sendSelected.mockResolvedValue({ success: true, data: { queued: 1, skipped: {}, eta_minutes: 1 } });
  });

  it('shows each member as a card that says where their invitation stands', async () => {
    render(<UserList />);

    const cards = await screen.findByTestId('data-table-cards');
    const nora = (await within(cards).findByText('Nora Invited')).closest('li') as HTMLElement;
    expect(within(nora).getByText('Invitation ran out')).toBeInTheDocument();
    expect(screen.queryByRole('grid')).not.toBeInTheDocument();
  });

  it('lets several members be ticked and invited, then shows the new state', async () => {
    const user = userEvent.setup();
    render(<UserList />);

    const cards = await screen.findByTestId('data-table-cards');
    const nora = (await within(cards).findByText('Nora Invited')).closest('li') as HTMLElement;
    await user.click(within(nora).getByRole('checkbox'));
    expect(within(nora).getByRole('checkbox')).toBeChecked();

    list.mockResolvedValue({ success: true, data: [member(1, 'Nora Invited', 'waiting'), member(2, 'Sam Waiting', 'none')] });
    await user.click(await screen.findByRole('button', { name: 'Send invitation' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Send invitation' }));

    expect(sendSelected).toHaveBeenCalledWith([1]);
    expect(await screen.findByText('Invitation waiting to be sent')).toBeInTheDocument();
    expect(screen.queryByText('Invitation ran out')).not.toBeInTheDocument();
  });
});
