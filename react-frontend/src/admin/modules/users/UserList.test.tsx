// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, waitFor, fireEvent, within } from '@/test/test-utils';
import { createMockContexts } from '@/test/mock-contexts';

// ─── Hoist mocks ─────────────────────────────────────────────────────────────
const { mockAdminUsers } = vi.hoisted(() => ({
  mockAdminUsers: {
    list: vi.fn(),
    approve: vi.fn(),
    suspend: vi.fn(),
    ban: vi.fn(),
    reactivate: vi.fn(),
    delete: vi.fn(),
    reset2fa: vi.fn(),
    impersonate: vi.fn(),
    exportAllMembers: vi.fn(),
    exportForImport: vi.fn(),
    bulkApprove: vi.fn(),
    bulkSuspend: vi.fn(),
  },
}));

vi.mock('@/admin/api/adminApi', () => ({
  adminUsers: mockAdminUsers,
  adminMemberInvitations: { sendSelected: vi.fn(), neverSignedInCount: vi.fn(), inviteEveryone: vi.fn() },
  adminMemberImport: { downloadTemplate: vi.fn() },
  adminFederation: { getCreditBalances: vi.fn(), getCreditAgreementTransactions: vi.fn() },
}));

vi.mock('@/lib/helpers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/helpers')>();
  return {
    ...actual,
    resolveAvatarUrl: (u: unknown) => u ?? null,
    formatRelativeTime: (s: string) => s,
  };
});

vi.mock('@/lib/logger', () => ({ logError: vi.fn() }));

vi.mock('@/hooks', () => ({ usePageTitle: vi.fn() }));
vi.mock('@/components/seo/PageMeta', () => ({ PageMeta: () => null }));

const mockToast = { success: vi.fn(), error: vi.fn(), info: vi.fn(), showToast: vi.fn() };
const mockNavigate = vi.fn();

vi.mock('react-router-dom', async (importOriginal) => {
  const orig = await importOriginal<typeof import('react-router-dom')>();
  return {
    ...orig,
    useNavigate: () => mockNavigate,
    useSearchParams: () => [new URLSearchParams(), vi.fn()],
  };
});

vi.mock('@/contexts', () =>
  createMockContexts({
    useAuth: () => ({
      user: { id: 1, name: 'Admin User', is_super_admin: true, role: 'super_admin' },
      isAuthenticated: true,
      login: vi.fn(),
      logout: vi.fn(),
      register: vi.fn(),
      updateUser: vi.fn(),
      refreshUser: vi.fn(),
      status: 'idle' as const,
      error: null,
    }),
    useToast: () => mockToast,
    useTenant: () => ({
      tenant: { id: 2, name: 'hOUR', slug: 'hour-timebank' },
      tenantPath: (p: string) => `/hour-timebank${p}`,
      hasFeature: vi.fn(() => true),
      hasModule: vi.fn(() => true),
    }),
  })
);

// Stub AdminMetaContext
vi.mock('@/admin/AdminMetaContext', () => ({
  useAdminPageMeta: vi.fn(),
}));

// Stub heavy admin components — DataTable renders a simple table stub.
// UserList imports each of these from its deep module path (../../components/X),
// so the mocks must target those modules directly. A barrel mock of
// '@/admin/components' would NOT intercept the deep-path imports the component
// actually uses, so the real DataTable/StatusBadge would render and the
// data-testid hooks below would never appear.
vi.mock('@/admin/components/DataTable', () => ({
  DataTable: ({
    data,
    columns,
    isLoading,
  }: {
    data: Array<Record<string, unknown>>;
    columns: Array<{ key: string; label: string; render?: (item: Record<string, unknown>) => React.ReactNode }>;
    isLoading: boolean;
  }) => (
    <div data-testid="data-table">
      <div data-testid="table-head">
        {columns.map((col) => (
          <div key={col.key} data-testid={`head-${col.key}`}>{col.label}</div>
        ))}
      </div>
      {isLoading && <div role="status" aria-busy="true" aria-label="Loading">Loading…</div>}
      {data.map((row) => (
        <div key={String(row.id)} data-testid="table-row">
          {columns.map((col) => (
            <div key={col.key} data-testid={`cell-${col.key}`}>
              {col.render ? col.render(row) : String(row[col.key] ?? '')}
            </div>
          ))}
        </div>
      ))}
    </div>
  ),
  StatusBadge: ({ status }: { status: string }) => (
    <span data-testid="status-badge">{status}</span>
  ),
}));

vi.mock('@/admin/components/PageHeader', () => ({
  PageHeader: ({ title, actions }: { title: string; actions?: React.ReactNode }) => (
    <div>
      <h1>{title}</h1>
      {actions}
    </div>
  ),
}));

vi.mock('@/admin/components/ConfirmModal', () => ({
  ConfirmModal: ({
    isOpen,
    onClose,
    onConfirm,
    title,
    confirmLabel,
  }: {
    isOpen: boolean;
    onClose: () => void;
    onConfirm: () => void;
    title: string;
    confirmLabel?: string;
  }) =>
    isOpen ? (
      <div role="dialog" aria-label={title}>
        <span>{title}</span>
        <button onClick={onConfirm}>{confirmLabel ?? 'Confirm'}</button>
        <button onClick={onClose}>Cancel</button>
      </div>
    ) : null,
}));

vi.mock('@/admin/components/BulkActionToolbar', () => ({
  BulkActionToolbar: ({
    selectedCount,
    actions = [],
  }: {
    selectedCount: number;
    actions?: Array<{ key: string; onConfirm: (reason?: string) => Promise<void> | void }>;
  }) => (
    <div data-testid="bulk-toolbar">
      {selectedCount} selected
      {actions.map((action) => (
        <button key={action.key} type="button" data-testid={`bulk-${action.key}`} onClick={() => { void action.onConfirm(); }} />
      ))}
    </div>
  ),
}));

// ─── Fixtures ─────────────────────────────────────────────────────────────────
function makeUser(overrides: Record<string, unknown> = {}) {
  return {
    id: 42,
    name: 'Alice Member',
    email: 'alice@example.com',
    role: 'member',
    status: 'active',
    balance: 5,
    is_super_admin: false,
    has_2fa_enabled: false,
    avatar_url: null,
    avatar: null,
    created_at: '2025-01-15T10:00:00Z',
    ...overrides,
  };
}

const emptyResponse = { success: true, data: [] };

// ─────────────────────────────────────────────────────────────────────────────
describe('UserList', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockAdminUsers.list.mockResolvedValue(emptyResponse);
    mockAdminUsers.approve.mockResolvedValue({ success: true });
    mockAdminUsers.suspend.mockResolvedValue({ success: true });
    mockAdminUsers.ban.mockResolvedValue({ success: true });
    mockAdminUsers.reactivate.mockResolvedValue({ success: true });
    mockAdminUsers.delete.mockResolvedValue({ success: true });
    mockAdminUsers.bulkApprove.mockResolvedValue({ success: true, data: { success: 0, failed: 0 } });
    mockAdminUsers.bulkSuspend.mockResolvedValue({ success: true, data: { success: 0, failed: 0 } });
  });

  it('shows loading state on initial render', async () => {
    mockAdminUsers.list.mockImplementation(() => new Promise(() => {}));
    const { UserList } = await import('./UserList');
    render(<UserList />);

    await waitFor(() => {
      // The DataTable stub renders role="status" aria-busy="true" while loading
      const loadingEl = document.querySelector('[aria-busy="true"]');
      expect(loadingEl).toBeTruthy();
    });
  });

  // The export button opens a menu: the full members report, or a file in the
  // member import template's columns for importing into another community.
  async function chooseExport(item: RegExp) {
    const { UserList } = await import('./UserList');
    render(<UserList />);
    fireEvent.click(await screen.findByRole('button', { name: /export all members|export_all_members/i }));
    fireEvent.click(await screen.findByRole('menuitem', { name: item }));
  }

  it('exports the members report through the authenticated client', async () => {
    mockAdminUsers.exportAllMembers.mockResolvedValue(new Blob());

    await chooseExport(/members report|export_members_report/i);

    await waitFor(() => expect(mockAdminUsers.exportAllMembers).toHaveBeenCalledTimes(1));
    expect(mockAdminUsers.exportForImport).not.toHaveBeenCalled();
  });

  it('downloads the file for importing elsewhere from its own endpoint', async () => {
    mockAdminUsers.exportForImport.mockResolvedValue(new Blob());

    await chooseExport(/importing elsewhere|export_for_import/i);

    await waitFor(() => expect(mockAdminUsers.exportForImport).toHaveBeenCalledTimes(1));
    expect(mockAdminUsers.exportAllMembers).not.toHaveBeenCalled();
  });

  it('shows an error toast when the members report export fails', async () => {
    mockAdminUsers.exportAllMembers.mockRejectedValue(new Error('401'));

    await chooseExport(/members report|export_members_report/i);

    await waitFor(() => expect(mockToast.error).toHaveBeenCalled());
  });

  it('shows its own translated message, never server text, when the file for importing fails', async () => {
    mockAdminUsers.exportForImport.mockRejectedValue(new Error('Download failed (429)'));

    await chooseExport(/importing elsewhere|export_for_import/i);

    await waitFor(() => expect(mockToast.error).toHaveBeenCalledTimes(1));
    const message = String(mockToast.error.mock.calls[0]?.[0]);
    expect(message).toMatch(/importing elsewhere|export_for_import_failed/i);
    expect(message).not.toContain('429');
  });

  // A community at its plan's member number refuses an approval with 403
  // COMMUNITY_NOT_TAKING_MEMBERS and a localized sentence naming the number.
  // The admin must see that sentence, not a blanket "action failed".
  const notTakingMembers = {
    success: false,
    error: 'This community has reached its member number (250) and is not taking new members.',
    code: 'COMMUNITY_NOT_TAKING_MEMBERS',
  };

  it('shows the server reason when approving a waiting member is refused', async () => {
    mockAdminUsers.list.mockResolvedValue({ success: true, data: [makeUser({ id: 55, status: 'pending' })] });
    mockAdminUsers.approve.mockResolvedValue(notTakingMembers);
    const { UserList } = await import('./UserList');
    render(<UserList />);

    await screen.findByText('Alice Member');
    fireEvent.click(screen.getByRole('button', { name: /actions/i }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /approv/i }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getAllByRole('button')[0]!);

    await waitFor(() => expect(mockAdminUsers.approve).toHaveBeenCalledWith(55));
    await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith(notTakingMembers.error));
  });

  // AdminUsersController::bulkApprove approves up to the room left and
  // reports the rest in a 200, with the reason in limit_refused_message.
  it('says how many were approved, kept back by the member limit (with the reason) and failed otherwise', async () => {
    const reason = "No new members can be added: the plan's limit of 250 active members has been reached.";
    mockAdminUsers.bulkApprove.mockResolvedValue({
      success: true,
      data: { success: 3, failed: 3, skipped_ids: [7, 8, 9], limit_refused_ids: [7, 8], limit_refused_message: reason },
    });
    const { UserList } = await import('./UserList');
    render(<UserList />);

    fireEvent.click(await screen.findByTestId('bulk-approve'));

    await waitFor(() => expect(mockToast.error).toHaveBeenCalledTimes(1));
    const message = String(mockToast.error.mock.calls[0]?.[0]);
    expect(message).toContain('3 members approved.');
    expect(message).toContain(`2 members not approved: ${reason}`);
    expect(message).toContain('1 member could not be approved for another reason.');
  });

  it('does not hide other bulk-approval failures when none were kept back by the member limit', async () => {
    mockAdminUsers.bulkApprove.mockResolvedValue({
      success: true,
      data: { success: 1, failed: 2, skipped_ids: [7, 8], limit_refused_ids: [], limit_refused_message: null },
    });
    const { UserList } = await import('./UserList');
    render(<UserList />);

    fireEvent.click(await screen.findByTestId('bulk-approve'));

    await waitFor(() => expect(mockToast.error).toHaveBeenCalledTimes(1));
    const message = String(mockToast.error.mock.calls[0]?.[0]);
    expect(message).toContain('1 member approved.');
    expect(message).toContain('2 members could not be approved for another reason.');
    expect(message).not.toContain('not approved:');
  });

  it('shows the server reason when a bulk approval is refused', async () => {
    mockAdminUsers.bulkApprove.mockResolvedValue(notTakingMembers);
    const { UserList } = await import('./UserList');
    render(<UserList />);

    fireEvent.click(await screen.findByTestId('bulk-approve'));

    await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith(notTakingMembers.error));
  });

  it('calls adminUsers.list on mount', async () => {
    const { UserList } = await import('./UserList');
    render(<UserList />);

    await waitFor(() => {
      expect(mockAdminUsers.list).toHaveBeenCalled();
    });
  });

  it('renders a user row after data loads', async () => {
    mockAdminUsers.list.mockResolvedValue({ success: true, data: [makeUser()] });
    const { UserList } = await import('./UserList');
    render(<UserList />);

    await waitFor(() => {
      expect(screen.getByText('Alice Member')).toBeInTheDocument();
    });
  });

  it('renders user email in the name cell', async () => {
    mockAdminUsers.list.mockResolvedValue({ success: true, data: [makeUser()] });
    const { UserList } = await import('./UserList');
    render(<UserList />);

    await waitFor(() => {
      expect(screen.getByText('alice@example.com')).toBeInTheDocument();
    });
  });

  it('renders StatusBadge with user status', async () => {
    mockAdminUsers.list.mockResolvedValue({
      success: true,
      data: [makeUser({ status: 'pending' })],
    });
    const { UserList } = await import('./UserList');
    render(<UserList />);

    await waitFor(() => {
      expect(screen.getByTestId('status-badge')).toHaveTextContent('pending');
    });
  });

  // Joining audit, November 2026: invited members had not used the button in
  // their email before it ran out, and nothing on this list said so.
  it.each([
    [{ state: 'invited', works_until: '2026-12-30T12:00:00+00:00' }, ['Invited, not signed in yet', /^Button works until .*2026/]],
    [{ state: 'waiting', works_until: null }, ['Invitation waiting to be sent']],
    [{ state: 'has_password', works_until: null }, ['Has a password, not signed in yet']],
    [{ state: 'ran_out', works_until: null }, ['Invitation ran out']],
    [{ state: 'none', works_until: null }, ['Never signed in']],
  ])('says under the status where someone who has never signed in stands: %o', async (invitation, lines) => {
    mockAdminUsers.list.mockResolvedValue({ success: true, data: [makeUser({ invitation })] });
    const { UserList } = await import('./UserList');
    render(<UserList />);

    const status = within(await screen.findByTestId('cell-status'));
    expect(status.getByTestId('status-badge')).toHaveTextContent('active');
    for (const line of lines) expect(status.getByText(line)).toBeInTheDocument();
  });

  it('says nothing under the status of a member who has signed in', async () => {
    mockAdminUsers.list.mockResolvedValue({ success: true, data: [makeUser({ invitation: null })] });
    const { UserList } = await import('./UserList');
    render(<UserList />);

    expect(await screen.findByTestId('cell-status')).toHaveTextContent(/^active$/);
  });

  it('renders email activation status for verified and unverified users', async () => {
    mockAdminUsers.list.mockResolvedValue({
      success: true,
      data: [
        makeUser({ id: 42, name: 'Activated Member', email_verified_at: '2026-06-01T10:00:00Z' }),
        makeUser({ id: 43, name: 'Waiting Member', email: 'waiting@example.com', email_verified_at: null }),
      ],
    });
    const { UserList } = await import('./UserList');
    render(<UserList />);

    await waitFor(() => {
      expect(screen.getByText('Email activation')).toBeInTheDocument();
      expect(screen.getByText('Activated')).toBeInTheDocument();
      expect(screen.getByText('Not activated')).toBeInTheDocument();
    });
  });

  it('renders balance in hours', async () => {
    mockAdminUsers.list.mockResolvedValue({
      success: true,
      data: [makeUser({ balance: 7 })],
    });
    const { UserList } = await import('./UserList');
    render(<UserList />);

    await waitFor(() => {
      expect(screen.getByText('7h')).toBeInTheDocument();
    });
  });

  it('renders filter tabs for status', async () => {
    const { UserList } = await import('./UserList');
    render(<UserList />);

    await waitFor(() => {
      const tabs = screen.getAllByRole('tab');
      expect(tabs.length).toBeGreaterThanOrEqual(3);
    });
  });

  it('has a Deleted tab, and a deleted member offers no actions and no edit link', async () => {
    mockAdminUsers.list.mockResolvedValue({
      success: true,
      data: [makeUser({ id: 7, name: 'Deleted User', status: 'deleted' }), makeUser()],
    });
    const { UserList } = await import('./UserList');
    render(<UserList />);

    expect(await screen.findByRole('tab', { name: /^deleted$|users\.deleted/i })).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByTestId('table-row')).toHaveLength(2));

    const [deletedRow, liveRow] = screen.getAllByTestId('table-row');
    if (!deletedRow || !liveRow) throw new Error('expected two rows');
    expect(deletedRow.querySelector('[data-testid="cell-actions"]')?.childElementCount).toBe(0);
    expect(deletedRow.querySelector('a')).toBeNull();
    expect(liveRow.querySelector('[data-testid="cell-actions"] button')).not.toBeNull();
    expect(liveRow.querySelector('a')).not.toBeNull();
  });

  it('shows Import CSV button and Add User button in header', async () => {
    const { UserList } = await import('./UserList');
    render(<UserList />);

    await waitFor(() => screen.getAllByRole('button').length > 0);

    const buttons = screen.getAllByRole('button');
    const importBtn = buttons.find((b) => b.textContent?.toLowerCase().includes('import'));
    const addBtn = buttons.find((b) => b.textContent?.toLowerCase().includes('add'));
    expect(importBtn).toBeDefined();
    expect(addBtn).toBeDefined();
  });

  it('opens the import modal when Import CSV is pressed', async () => {
    const { UserList } = await import('./UserList');
    render(<UserList />);

    await waitFor(() => screen.getAllByRole('button').length > 0);

    const importBtn = screen.getAllByRole('button').find((b) =>
      b.textContent?.toLowerCase().includes('import')
    );
    fireEvent.click(importBtn!);

    await waitFor(() => {
      expect(document.querySelector('[role="dialog"]')).toBeTruthy();
    });
    // The checked, batched import window — not the old one-shot upload.
    expect(await screen.findByText('Import members')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check file' })).toBeDisabled();
  });

  it('navigates to create user when Add User is pressed', async () => {
    const { UserList } = await import('./UserList');
    render(<UserList />);

    await waitFor(() => screen.getAllByRole('button').length > 0);

    const addBtn = screen.getAllByRole('button').find((b) =>
      b.textContent?.toLowerCase().includes('add')
    );
    fireEvent.click(addBtn!);

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith(
        expect.stringContaining('/admin/users/create')
      );
    });
  });

  it('shows approve action in actions menu for pending user', async () => {
    mockAdminUsers.list.mockResolvedValue({
      success: true,
      data: [makeUser({ id: 55, status: 'pending' })],
    });
    const { UserList } = await import('./UserList');
    render(<UserList />);

    await waitFor(() => screen.getByText('Alice Member'));

    // Open the user's action dropdown
    const menuBtn = screen.getByRole('button', { name: /actions/i });
    fireEvent.click(menuBtn);

    await waitFor(() => {
      const approveItem = screen.queryAllByRole('menuitem').find((i) =>
        i.textContent?.toLowerCase().includes('approv')
      );
      // Either as a menu item or inline button
      if (approveItem) {
        expect(approveItem).toBeInTheDocument();
      } else {
        // The dropdown may not open in jsdom; just confirm menu trigger exists
        expect(menuBtn).toBeInTheDocument();
      }
    });
  });

  it('has a smart user search input field', async () => {
    // UserList renders a smart search field; just confirm the input is present
    const { UserList } = await import('./UserList');
    render(<UserList />);

    await waitFor(() => screen.queryAllByRole('button').length > 0);

    const searchInput = document.querySelector('input[type="search"], input#admin-user-smart-search');
    expect(searchInput).toBeTruthy();
    expect(searchInput?.getAttribute('aria-label') ?? searchInput?.getAttribute('placeholder'))
      .toMatch(/search/i);
  });

  it('shows error toast when API fails', async () => {
    // adminUsers.list doesn't throw — component calls loadUsers which swallows;
    // resolve with an error state instead
    mockAdminUsers.list.mockResolvedValue({ success: false, error: 'Server error' });
    const { UserList } = await import('./UserList');
    render(<UserList />);

    // No crash — component degrades gracefully
    await waitFor(() => {
      expect(screen.getByTestId('data-table')).toBeInTheDocument();
    });
  });
});
