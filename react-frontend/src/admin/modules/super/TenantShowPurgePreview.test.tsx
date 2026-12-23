// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import userEvent from '@testing-library/user-event';
import { render, screen, within } from '@/test/test-utils';
import { createMockContexts } from '@/test/mock-contexts';
import { TenantShow } from './TenantShow';

const { mockAdminSuper, toast, auth } = vi.hoisted(() => ({
  mockAdminSuper: { getTenant: vi.fn(), listTenants: vi.fn(), purgeTenantPreview: vi.fn() },
  // One object each, as the real contexts give: a new one per render reloads the page for ever.
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
  auth: {
    user: { id: 1, tenant_id: 1, is_super_admin: true, is_god: true } as never,
    isAuthenticated: true, login: vi.fn(), logout: vi.fn(), register: vi.fn(), updateUser: vi.fn(), refreshUser: vi.fn(),
    status: 'idle' as const, error: null,
  },
}));

vi.mock('@/contexts', () => createMockContexts({ useAuth: () => auth, useToast: () => toast }));
vi.mock('@/hooks', () => ({ usePageTitle: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logError: vi.fn() }));
vi.mock('react-router-dom', async (importOriginal) => {
  const orig = await importOriginal<typeof import('react-router-dom')>();
  return { ...orig, useParams: () => ({ id: '5' }) };
});
vi.mock('../../api/adminApi', () => ({ adminSuper: mockAdminSuper }));

const tenant = {
  id: 5, name: 'Test Community', slug: 'test-community', is_active: false, allows_subtenants: false, parent_id: 1,
  depth: 1, max_depth: 0, user_count: 4, listing_count: 1, created_at: '2024-01-01T00:00:00Z', updated_at: '2024-06-01T00:00:00Z',
  admins: [], children: [], features: {}, breadcrumb: [], configuration: { default_language: 'en', supported_languages: ['en'] },
};

const preview = (overrides: Record<string, unknown> = {}) => ({
  success: true, dry_run: true, tenant: { id: 5, name: 'Test Community', slug: 'test-community' }, tables: { events: 12 },
  totals: { tables_touched: 3, rows: 12 }, members_to_delete: 4, superadmins_reassigned: 0,
  external: { uploads: 'no uploaded files found', files: { count: 0, bytes: 0, places: {}, kept: 0 } },
  warnings: [], manual_followups: [], ...overrides,
});

async function openDialog() {
  render(<TenantShow />);
  await userEvent.click(await screen.findByRole('button', { name: 'Permanently Delete Tenant' }));
  const dialog = await screen.findByRole('dialog');
  await within(dialog).findByText('4 member accounts');
  return within(dialog);
}

describe('the preview of a permanent deletion', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAdminSuper.getTenant.mockResolvedValue({ success: true, data: tenant });
    mockAdminSuper.listTenants.mockResolvedValue({ success: true, data: [] });
  });

  it('says how many uploaded files will go and what has to be checked first', async () => {
    const warning = 'Files will be left in httpdocs/uploads/tenants/test-community: another community uses or has used this web name.';
    mockAdminSuper.purgeTenantPreview.mockResolvedValue({
      success: true,
      data: preview({ external: { files: { count: 126, bytes: 5, places: {}, kept: 0 } }, warnings: [warning] }),
    });

    const dialog = await openDialog();

    expect(dialog.getByText('126 uploaded files, such as photos, voice notes and documents')).toBeInTheDocument();
    expect(dialog.getByText('Please check before you go on:')).toBeInTheDocument();
    expect(dialog.getByText(warning)).toBeInTheDocument();
  });

  it('leaves both out when there is nothing to say', async () => {
    mockAdminSuper.purgeTenantPreview.mockResolvedValue({ success: true, data: preview() });

    const dialog = await openDialog();

    expect(dialog.queryByText(/uploaded files/)).not.toBeInTheDocument();
    expect(dialog.queryByText('Please check before you go on:')).not.toBeInTheDocument();
  });
});
