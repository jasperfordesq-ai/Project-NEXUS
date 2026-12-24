// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * The activity log on a phone, with the real table. "Who changed who can join"
 * is recorded here, and what it was before used to sit off the right-hand edge.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@/test/test-utils';
import { createMockContexts } from '@/test/mock-contexts';

const { getActivityLog } = vi.hoisted(() => ({ getActivityLog: vi.fn() }));

vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => true }));
vi.mock('@/contexts', () => createMockContexts());
vi.mock('@/admin/api/adminApi', () => ({ adminSystem: { getActivityLog } }));

import { ActivityLog } from './ActivityLog';

describe('ActivityLog on a phone', () => {
  beforeEach(() => {
    getActivityLog.mockResolvedValue({
      success: true,
      data: [{
        id: 1, user_id: 1, user_name: 'Ada Admin', user_email: 'ada@example.org',
        action: 'registration_mode_changed', description: null,
        description_code: 'registration_mode_changed',
        description_params: { old_mode: 'open', new_mode: 'invite_only' },
        created_at: '2026-12-19T12:20:00Z',
      }],
      meta: { total: 1 },
    });
  });

  it('shows each entry as a card instead of a table wider than the screen', async () => {
    render(<ActivityLog />);

    const cards = await screen.findByTestId('data-table-cards');
    expect(await within(cards).findByText('Ada Admin')).toBeInTheDocument();
    expect(within(cards).getByText('Changed “Who can join” from “Open” to “Invite only”.')).toBeInTheDocument();
    expect(screen.queryByRole('grid')).not.toBeInTheDocument();
  });

  it('lets a long action label run on to a second line, between words, instead of off the edge', async () => {
    render(<ActivityLog />);

    const label = await screen.findByText('Change Who Can Join');
    const chip = label.closest('[data-slot="chip"]');
    expect(chip).not.toHaveClass('whitespace-nowrap');
    expect(chip).toHaveClass('break-normal');
  });
});
