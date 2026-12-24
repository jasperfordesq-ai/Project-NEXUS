// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, waitFor, fireEvent, within } from '@/test/test-utils';
import { createMockContexts } from '@/test/mock-contexts';
import userEvent from '@testing-library/user-event';
import { formatServerDate } from '@/lib/serverTime';
import adminUsers from '../../../../public/locales/en/admin_users.json';
import broker from '../../../../public/locales/en/broker.json';

// ─── Hoisted mocks ───────────────────────────────────────────────────────────
const { mockAdminUsers, mockAdminTimebanking, mockAdminVetting, mockAdminInsurance, mockApi } =
  vi.hoisted(() => ({
    mockAdminUsers: {
      get: vi.fn(),
      update: vi.fn(),
      getConsents: vi.fn(),
      sendVerificationEmail: vi.fn(),
      sendPasswordReset: vi.fn(),
      sendWelcomeEmail: vi.fn(),
      confirmEmail: vi.fn(),
      recheckUserBadges: vi.fn(),
    },
    mockAdminTimebanking: { adjustBalance: vi.fn() },
    mockAdminVetting: { getUserRecords: vi.fn() },
    mockAdminInsurance: { getUserCertificates: vi.fn() },
    mockApi: {
      get: vi.fn(),
      post: vi.fn(),
      put: vi.fn(),
      patch: vi.fn(),
      delete: vi.fn(),
    },
  }));

vi.mock('@/admin/api/adminApi', () => ({
  adminUsers: mockAdminUsers,
  adminTimebanking: mockAdminTimebanking,
  adminVetting: mockAdminVetting,
  adminInsurance: mockAdminInsurance,
  adminCrm: { getFunnel: vi.fn() },
  adminMenus: { list: vi.fn() },
}));

vi.mock('@/lib/api', () => ({
  api: mockApi,
  default: mockApi,
}));

vi.mock('@/lib/logger', () => ({ logError: vi.fn() }));

// ─── Router ──────────────────────────────────────────────────────────────────
const mockNavigate = vi.fn();

vi.mock('react-router-dom', async (importOriginal) => {
  const orig = await importOriginal<typeof import('react-router-dom')>();
  return {
    ...orig,
    useNavigate: () => mockNavigate,
    useParams: () => ({ id: '42' }),
  };
});

// ─── Contexts ────────────────────────────────────────────────────────────────
const mockToast = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() };

vi.mock('@/contexts', () =>
  createMockContexts({
    useAuth: () => ({
      user: { id: 1, name: 'Admin', is_super_admin: true, is_tenant_super_admin: true, is_god: false },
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
      tenant: { id: 2, name: 'Test', slug: 'test' },
      tenantPath: (p: string) => `/test${p}`,
      hasFeature: vi.fn(() => true),
      hasModule: vi.fn(() => true),
    }),
  })
);

vi.mock('@/hooks', () => ({ usePageTitle: vi.fn() }));

// ─── Stub heavy child components ─────────────────────────────────────────────
vi.mock('../../components/PageHeader', () => ({
  default: ({ title }: { title: string }) => <h1>{title}</h1>,
  PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));

// A minimal stand-in that still lets a test confirm the dialog it opened.
const { ConfirmStub } = vi.hoisted(() => ({
  ConfirmStub: ({ isOpen, onConfirm, title, confirmLabel }: {
    isOpen: boolean; onConfirm: () => void; title: string; confirmLabel?: string;
  }) =>
    isOpen ? (
      <div role="dialog" aria-label={title}>
        <button type="button" onClick={onConfirm}>{confirmLabel}</button>
      </div>
    ) : null,
}));

vi.mock('../../components/ConfirmModal', () => ({
  default: ConfirmStub,
  ConfirmModal: ConfirmStub,
}));

vi.mock('../../components', () => ({
  PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
  ConfirmModal: () => null,
  StatCard: ({ label }: { label: string }) => <div>{label}</div>,
  Abbr: ({ children }: { children: React.ReactNode }) => <abbr>{children}</abbr>,
  DataTable: () => <div data-testid="data-table" />,
  EmptyState: ({ title }: { title: string }) => <div>{title}</div>,
}));

vi.mock('@/components/seo/PageMeta', () => ({ PageMeta: () => null }));

// ─── Fixtures ─────────────────────────────────────────────────────────────────
const makeUser = (overrides = {}) => ({
  id: 42,
  first_name: 'Alice',
  last_name: 'Smith',
  email: 'alice@example.com',
  role: 'member',
  status: 'active',
  is_super_admin: false,
  is_tenant_super_admin: false,
  balance: 10,
  xp: 100,
  created_at: '2025-01-01T00:00:00Z',
  last_active_at: '2025-06-01T00:00:00Z',
  avatar_url: null,
  badges: [],
  tenant_id: 2,
  ...overrides,
});

// ─────────────────────────────────────────────────────────────────────────────
describe('UserEdit', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockAdminUsers.get.mockResolvedValue({ success: true, data: makeUser() });
    mockAdminUsers.update.mockResolvedValue({ success: true, data: makeUser() });
    mockAdminUsers.getConsents.mockResolvedValue({ success: true, data: [] });
    mockAdminUsers.sendVerificationEmail.mockResolvedValue({ success: true, data: { sent: true } });
    mockAdminVetting.getUserRecords.mockResolvedValue({ success: true, data: [] });
    mockAdminInsurance.getUserCertificates.mockResolvedValue({ success: true, data: [] });
  });

  // E-145 data-02: POST /v2/admin/users/{id}/badges/recheck answers
  // { rechecked, user_id, badges } with badges in the same shape as the user
  // record (AdminUserBadgeRecheckTest pins the server side). The page must
  // report success and replace its badge list with the refreshed one.
  it('reports a successful badge recheck and refreshes the badge list', async () => {
    mockAdminUsers.recheckUserBadges.mockResolvedValue({
      success: true,
      data: {
        rechecked: true,
        user_id: 42,
        badges: [
          { id: 7, name: 'Early Bird', slug: 'early_bird', description: '', icon: null, awarded_at: '2026-12-21 10:00:00' },
        ],
      },
    });
    const { UserEdit } = await import('./UserEdit');
    render(<UserEdit />);

    const recheckBtn = await screen.findByRole('button', { name: /recheck badges/i });
    expect(screen.queryByText('Early Bird')).not.toBeInTheDocument();
    await userEvent.click(recheckBtn);

    expect(await screen.findByText('Early Bird')).toBeInTheDocument();
    expect(mockAdminUsers.recheckUserBadges).toHaveBeenCalledWith(42);
    expect(mockToast.success).toHaveBeenCalledWith('Recheck Complete');
    expect(mockToast.error).not.toHaveBeenCalled();
  });

  it('reports a failed badge recheck', async () => {
    mockAdminUsers.recheckUserBadges.mockResolvedValue({ success: false, error: 'Server error' });
    const { UserEdit } = await import('./UserEdit');
    render(<UserEdit />);

    await userEvent.click(await screen.findByRole('button', { name: /recheck badges/i }));

    await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith('Recheck Failed'));
    expect(mockToast.success).not.toHaveBeenCalled();
  });

  it('shows loading spinner while user data is fetching', async () => {
    mockAdminUsers.get.mockImplementationOnce(() => new Promise(() => {}));
    const { UserEdit } = await import('./UserEdit');
    render(<UserEdit />);

    const statuses = screen.getAllByRole('status');
    const busy = statuses.find((el) => el.getAttribute('aria-busy') === 'true');
    expect(busy).toBeDefined();
  });

  it('loads and displays user name fields', async () => {
    const { UserEdit } = await import('./UserEdit');
    render(<UserEdit />);

    await waitFor(() => {
      const inputs = screen.getAllByRole('textbox');
      const firstNameInput = inputs.find(
        (el) => (el as HTMLInputElement).value === 'Alice' || el.getAttribute('value') === 'Alice'
      );
      expect(firstNameInput).toBeDefined();
    });
  });

  it('calls adminUsers.get with correct id on mount', async () => {
    const { UserEdit } = await import('./UserEdit');
    render(<UserEdit />);

    await waitFor(() => {
      expect(mockAdminUsers.get).toHaveBeenCalledWith(42);
    });
  });

  it('shows error message when user load fails', async () => {
    mockAdminUsers.get.mockRejectedValueOnce(new Error('Not found'));
    const { UserEdit } = await import('./UserEdit');
    render(<UserEdit />);

    await waitFor(() => {
      // Error displayed or toast fired
      const hasErrorText = document.body.textContent?.toLowerCase().includes('error') ||
        document.body.textContent?.toLowerCase().includes('failed') ||
        document.body.textContent?.toLowerCase().includes('not found');
      expect(hasErrorText || mockToast.error.mock.calls.length > 0).toBe(true);
    });
  });

  it('updates a text field value', async () => {
    const { UserEdit } = await import('./UserEdit');
    render(<UserEdit />);

    await waitFor(() => screen.getAllByRole('textbox').length > 0);

    const inputs = screen.getAllByRole('textbox');
    const firstInput = inputs[0];
    fireEvent.change(firstInput, { target: { value: 'Updated' } });
    expect((firstInput as HTMLInputElement).value).toBe('Updated');
  });

  it('calls adminUsers.update on save', async () => {
    const { UserEdit } = await import('./UserEdit');
    render(<UserEdit />);

    await waitFor(() => screen.getAllByRole('button').length > 0);

    const saveBtn = screen.getAllByRole('button').find(
      (b) => b.textContent?.toLowerCase().includes('save')
    );
    expect(saveBtn).toBeDefined();
    if (saveBtn) {
      await userEvent.click(saveBtn);
      await waitFor(() => {
        expect(mockAdminUsers.update).toHaveBeenCalledWith(42, expect.any(Object));
      });
    }
  });

  it('shows success toast after successful save', async () => {
    const { UserEdit } = await import('./UserEdit');
    render(<UserEdit />);

    await waitFor(() => screen.getAllByRole('button').length > 0);

    const saveBtn = screen.getAllByRole('button').find(
      (b) => b.textContent?.toLowerCase().includes('save')
    );
    if (saveBtn) {
      await userEvent.click(saveBtn);
      await waitFor(() => {
        expect(mockToast.success).toHaveBeenCalled();
      });
    }
  });

  it('shows error toast on save failure', async () => {
    mockAdminUsers.update.mockRejectedValueOnce(new Error('Server error'));
    const { UserEdit } = await import('./UserEdit');
    render(<UserEdit />);

    await waitFor(() => screen.getAllByRole('button').length > 0);

    const saveBtn = screen.getAllByRole('button').find(
      (b) => b.textContent?.toLowerCase().includes('save')
    );
    if (saveBtn) {
      await userEvent.click(saveBtn);
      await waitFor(() => {
        expect(mockToast.error).toHaveBeenCalled();
      });
    }
  });

  it("says why the server refused a save, not only that it failed", async () => {
    mockAdminUsers.update.mockResolvedValueOnce({
      success: false,
      error: 'A user with this email already exists',
      code: 'VALIDATION_ERROR',
    });
    const { UserEdit } = await import('./UserEdit');
    render(<UserEdit />);

    await userEvent.click(await screen.findByRole('button', { name: /^save/i }));

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalledWith('A user with this email already exists');
    });
  });

  it('renders user email in the form', async () => {
    const { UserEdit } = await import('./UserEdit');
    render(<UserEdit />);

    await waitFor(() => {
      const inputs = screen.getAllByRole('textbox');
      const emailInput = inputs.find(
        (el) => (el as HTMLInputElement).value === 'alice@example.com' ||
          el.getAttribute('value') === 'alice@example.com' ||
          el.getAttribute('type') === 'email'
      );
      expect(emailInput).toBeDefined();
    });
  });

  it('fetches consents and vetting records on mount', async () => {
    const { UserEdit } = await import('./UserEdit');
    render(<UserEdit />);

    await waitFor(() => {
      expect(mockAdminUsers.getConsents).toHaveBeenCalled();
      expect(mockAdminVetting.getUserRecords).toHaveBeenCalled();
    });
  });

  // The line ended in " - Expires", with no date after it, until 24 Dec 2026.
  it('says on which day an insurance certificate runs out', async () => {
    mockAdminInsurance.getUserCertificates.mockResolvedValue({
      success: true,
      data: [
        { id: 1, user_id: 42, insurance_type: 'professional_indemnity', provider_name: 'Brambleford Mutual', status: 'verified', expiry_date: '2027-02-27' },
        { id: 2, user_id: 42, insurance_type: 'public_liability', provider_name: 'Harrow Cover', status: 'submitted', expiry_date: null },
      ],
    });
    const { UserEdit } = await import('./UserEdit');
    render(<UserEdit />);

    const withDate = await screen.findByText(/^Brambleford Mutual/);
    expect(withDate.textContent).toBe(`Brambleford Mutual · Expiry date: ${formatServerDate('2027-02-27')}`);
    expect(screen.getByText(/^Harrow Cover/).textContent).toBe('Harrow Cover');
  });

  it('names the UK-wide safeguarding check instead of calling it "Safeguarding confirmation"', async () => {
    mockAdminVetting.getUserRecords.mockResolvedValue({
      success: true,
      data: [{ id: 1, user_id: 42, attestation_code: 'uk_safeguarding_clearance', decision: 'confirmed', confirmed_at: '2026-02-27T09:00:00Z' }],
    });
    const { UserEdit } = await import('./UserEdit');
    render(<UserEdit />);

    expect(await screen.findByText('UK safeguarding clearance')).toBeInTheDocument();
    expect(screen.queryByText('Safeguarding confirmation')).not.toBeInTheDocument();
  });

  // The coordinators' page got the UK-wide check's name and this page did not.
  it('has a name for every check the coordinators\' vetting page can name', () => {
    const codes = (wording: Record<string, string>) =>
      Object.keys(wording).filter((key) => key.startsWith('attestation_') && key !== 'attestation_other').sort();

    expect(codes(broker.vetting)).toContain('attestation_uk_safeguarding_clearance');
    expect(codes(adminUsers.user_edit.values)).toEqual(codes(broker.vetting));
  });

  it('shows resend verification email action for an unverified user', async () => {
    mockAdminUsers.get.mockResolvedValueOnce({
      success: true,
      data: makeUser({ email_verified_at: null }),
    });
    const { UserEdit } = await import('./UserEdit');
    render(<UserEdit />);

    const resendButton = await screen.findByRole('button', { name: /resend verification email/i });
    await userEvent.click(resendButton);

    await waitFor(() => {
      expect(mockAdminUsers.sendVerificationEmail).toHaveBeenCalledWith(42);
      expect(mockToast.success).toHaveBeenCalled();
    });
  });

  it('shows activated email status instead of resend action for a verified user', async () => {
    mockAdminUsers.get.mockResolvedValueOnce({
      success: true,
      data: makeUser({ email_verified_at: '2026-06-01T10:00:00Z' }),
    });
    const { UserEdit } = await import('./UserEdit');
    render(<UserEdit />);

    await waitFor(() => {
      expect(screen.getByText('Email activated')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /resend verification email/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /mark as confirmed/i })).not.toBeInTheDocument();
    });
  });

  it('lets an admin mark an unverified email as confirmed after confirming the dialog', async () => {
    mockAdminUsers.get
      .mockResolvedValueOnce({ success: true, data: makeUser({ email_verified_at: null }) })
      .mockResolvedValue({ success: true, data: makeUser({ email_verified_at: '2026-10-08T10:00:00Z' }) });
    mockAdminUsers.confirmEmail.mockResolvedValue({ success: true, data: makeUser({ email_verified_at: '2026-10-08T10:00:00Z' }) });
    const { UserEdit } = await import('./UserEdit');
    render(<UserEdit />);

    await userEvent.click(await screen.findByRole('button', { name: /mark as confirmed/i }));
    expect(mockAdminUsers.confirmEmail).not.toHaveBeenCalled();

    const dialog = await screen.findByRole('dialog', { name: /mark this email as confirmed/i });
    await userEvent.click(within(dialog).getByRole('button', { name: /mark as confirmed/i }));

    await waitFor(() => {
      expect(mockAdminUsers.confirmEmail).toHaveBeenCalledWith(42);
      expect(mockToast.success).toHaveBeenCalled();
      expect(screen.getByText('Email activated')).toBeInTheDocument();
    });
  });

  it('reports a failure to mark the email confirmed', async () => {
    mockAdminUsers.get.mockResolvedValue({ success: true, data: makeUser({ email_verified_at: null }) });
    mockAdminUsers.confirmEmail.mockResolvedValue({ success: false, error: 'nope' });
    const { UserEdit } = await import('./UserEdit');
    render(<UserEdit />);

    await userEvent.click(await screen.findByRole('button', { name: /mark as confirmed/i }));
    const dialog = await screen.findByRole('dialog', { name: /mark this email as confirmed/i });
    await userEvent.click(within(dialog).getByRole('button', { name: /mark as confirmed/i }));

    await waitFor(() => expect(mockToast.error).toHaveBeenCalled());
  });

  // A member who has never chosen a password has none to reset: the server sends
  // them a new 7-day invitation instead, and the screen says so.
  it.each([
    [{ invitation: true }, 'This member has never signed in, so they were sent a new invitation to choose a password. It works for 7 days.'],
    [{ invitation: false }, 'Password reset email sent'],
  ])('says which email "Send Password Reset" really sent (%j)', async (data, message) => {
    mockAdminUsers.sendPasswordReset.mockResolvedValue({ success: true, data });
    const { UserEdit } = await import('./UserEdit');
    render(<UserEdit />);

    await userEvent.click(await screen.findByRole('button', { name: /send password reset/i }));
    await waitFor(() => expect(mockToast.success).toHaveBeenCalledWith(message));
  });

  it.each([
    [{ invitation: true }, 'Welcome email sent. Its button for choosing a password works for 7 days.'],
    [{ invitation: false }, 'Welcome email sent'],
  ])('says whether the welcome email had a "Set your password" button (%j)', async (data, message) => {
    mockAdminUsers.sendWelcomeEmail.mockResolvedValue({ success: true, data });
    const { UserEdit } = await import('./UserEdit');
    render(<UserEdit />);

    await userEvent.click(await screen.findByRole('button', { name: /resend welcome email/i }));
    await waitFor(() => expect(mockToast.success).toHaveBeenCalledWith(message));
  });

  it.each([
    [{ state: 'invited', works_until: '2026-12-30T12:00:00+00:00' }, /has been invited but hasn't signed in yet\. The button in their email works until .*2026/],
    [{ state: 'waiting', works_until: null }, /invitation is waiting to be sent/],
    [{ state: 'has_password', works_until: null }, /has a password but hasn't signed in yet/],
    [{ state: 'ran_out', works_until: null }, /invitation ran out.*“Resend Welcome Email” sends a new one that works for 7 days/],
    [{ state: 'none', works_until: null }, /has never signed in\. “Resend Welcome Email” sends them a button to choose a password/],
  ])('says beside those buttons where the invitation stands (%j)', async (invitation, line) => {
    mockAdminUsers.get.mockResolvedValue({ success: true, data: makeUser({ invitation }) });
    const { UserEdit } = await import('./UserEdit');
    render(<UserEdit />);

    expect(await screen.findByText(line)).toBeInTheDocument();
  });

  it('says nothing about an invitation to someone who has signed in', async () => {
    mockAdminUsers.get.mockResolvedValue({ success: true, data: makeUser({ invitation: null }) });
    const { UserEdit } = await import('./UserEdit');
    render(<UserEdit />);

    await screen.findByRole('button', { name: /resend welcome email/i });
    expect(screen.queryByText(/signed in yet|never signed in|invitation/i)).not.toBeInTheDocument();
  });

  it('updates that line after sending a new invitation, without losing what is being typed', async () => {
    mockAdminUsers.get.mockResolvedValue({ success: true, data: makeUser({ invitation: { state: 'ran_out', works_until: null } }) });
    mockAdminUsers.sendWelcomeEmail.mockResolvedValue({ success: true, data: { invitation: true } });
    const { UserEdit } = await import('./UserEdit');
    render(<UserEdit />);

    await screen.findByText(/invitation ran out/);
    const firstName = screen.getByLabelText(/first name/i);
    await userEvent.clear(firstName);
    await userEvent.type(firstName, 'Nora');
    mockAdminUsers.get.mockResolvedValue({ success: true, data: makeUser({ invitation: { state: 'invited', works_until: '2026-12-30T12:00:00+00:00' } }) });
    await userEvent.click(screen.getByRole('button', { name: /resend welcome email/i }));

    expect(await screen.findByText(/works until .*2026/)).toBeInTheDocument();
    expect(screen.queryByText(/invitation ran out/)).not.toBeInTheDocument();
    expect(firstName).toHaveValue('Nora');
  });

  // Members an administrator added get no second email to confirm their address
  // (owner decision, 8 Oct 2026). This box used to ask for one to be sent.
  it.each(['invited', 'waiting', 'ran_out'])('does not suggest a verification email while an invitation does the job (%s)', async (state) => {
    mockAdminUsers.get.mockResolvedValue({ success: true, data: makeUser({ email_verified_at: null, invitation: { state, works_until: null } }) });
    const { UserEdit } = await import('./UserEdit');
    render(<UserEdit />);

    expect(await screen.findByText(/Choosing a password from their invitation also confirms this address/)).toBeInTheDocument();
    expect(screen.queryByText(/Resend the verification email so they can finish/)).not.toBeInTheDocument();
  });

  it('still suggests a verification email for someone who signed up by themselves', async () => {
    mockAdminUsers.get.mockResolvedValue({ success: true, data: makeUser({ email_verified_at: null, invitation: { state: 'none', works_until: null } }) });
    const { UserEdit } = await import('./UserEdit');
    render(<UserEdit />);

    expect(await screen.findByText(/Resend the verification email so they can finish/)).toBeInTheDocument();
  });
});
