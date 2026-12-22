// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, userEvent, waitFor } from '@/test/test-utils';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

vi.mock('@/lib/api', () => ({ api: { get: mocks.get, post: mocks.post } }));
vi.mock('@/lib/logger', () => ({ logError: vi.fn() }));
vi.mock('@/contexts', () => ({
  useTenant: () => ({ tenantPath: (path: string) => `/test${path}` }),
  useToast: () => mocks.toast,
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 5 }, isAuthenticated: true }) }));
vi.mock('@/components/i18n/TranslateButton', () => ({ TranslateButton: () => null }));
vi.mock('@/components/social/SocialInteractionPanel', () => ({ SocialInteractionPanel: () => null }));

import { EventPolls } from './EventPolls';

const poll = {
  id: 9,
  question: 'Which snack?',
  description: null,
  expires_at: null,
  created_at: '2026-12-20T10:00:00+00:00',
  total_votes: 2,
  status: 'open',
  poll_type: 'standard',
  has_voted: false,
  voted_option_id: null,
  results_visible: false,
  creator: { id: 8, name: 'Bea', avatar_url: null },
  options: [
    { id: 1, label: 'Cake', vote_count: null, percentage: null },
    { id: 2, label: 'Fruit', vote_count: null, percentage: null },
  ],
};

describe('EventPolls', () => {
  beforeEach(() => vi.clearAllMocks());

  it("asks for this event's polls, open and closed, and shows the vote in words afterwards", async () => {
    mocks.get.mockResolvedValue({ success: true, data: [poll] });
    mocks.post.mockResolvedValue({ success: true, data: { ...poll, has_voted: true, voted_option_id: 2, total_votes: 3 } });
    const user = userEvent.setup();
    render(<EventPolls eventId="12" />);

    expect(await screen.findByRole('heading', { level: 3, name: 'Which snack?' })).toBeInTheDocument();
    expect(mocks.get).toHaveBeenCalledWith('/v2/polls?event_id=12&status=all&per_page=50');

    await user.click(screen.getByRole('radio', { name: 'Fruit' }));
    await user.click(screen.getByRole('button', { name: 'Vote on: Which snack?' }));

    expect(await screen.findByText('You voted for Fruit')).toBeInTheDocument();
    expect(mocks.post).toHaveBeenCalledWith('/v2/polls/9/vote', { option_id: 2 });
    expect(document.body.textContent).not.toMatch(/%|null/);
  });

  it('offers to rank a ranked poll instead of one-choice buttons', async () => {
    mocks.get.mockResolvedValue({ success: true, data: [{ ...poll, poll_type: 'ranked' }] });
    render(<EventPolls eventId="12" />);

    expect(await screen.findByRole('button', { name: 'Rank your preferences for: Which snack?' })).toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  });

  it('adds nothing to an event without polls', async () => {
    mocks.get.mockResolvedValue({ success: true, data: [] });
    render(<EventPolls eventId="12" />);

    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  });
});
