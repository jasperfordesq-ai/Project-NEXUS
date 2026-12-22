// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, userEvent, within } from '@/test/test-utils';
import { useState } from 'react';

vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('@/contexts', () => ({ useTenant: () => ({ tenantPath: (path: string) => `/test${path}` }) }));

import { FeedPoll } from './FeedPoll';
import type { PollData } from './types';

const IN_THREE_DAYS = new Date(Date.now() + 3 * 86_400_000 + 60_000).toISOString();

const open: PollData = {
  id: 7,
  question: 'Which evening?',
  options: [
    { id: 1, text: 'Tuesday', vote_count: null, percentage: null },
    { id: 2, text: 'Friday', vote_count: null, percentage: null },
  ],
  total_votes: 4,
  user_vote_option_id: null,
  has_voted: false,
  results_visible: false,
  status: 'open',
  poll_type: 'standard',
  is_active: true,
  expires_at: IN_THREE_DAYS,
  eligible_voters: 20,
};
const closed: PollData = {
  ...open,
  status: 'closed',
  is_active: false,
  results_visible: true,
  expires_at: '2026-12-01T23:59:59+00:00',
  closed_at: '2026-12-01T23:59:59+00:00',
  options: [
    { id: 1, text: 'Tuesday', vote_count: 3, percentage: 75 },
    { id: 2, text: 'Friday', vote_count: 1, percentage: 25 },
  ],
};

function show(poll: PollData, { isAuthenticated = true, onVote = vi.fn() } = {}) {
  render(<FeedPoll poll={poll} isAuthenticated={isAuthenticated} onVote={onVote} />);
  return onVote;
}

describe('FeedPoll', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lets a member choose and then vote, and says how many have voted', async () => {
    const user = userEvent.setup();
    const onVote = show(open);

    await user.click(screen.getByRole('radio', { name: 'Friday' }));
    expect(onVote).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Vote on: Which evening?' }));

    expect(onVote).toHaveBeenCalledWith(2);
    expect(screen.getByText('4 of 20 members voted')).toBeInTheDocument();
    expect(screen.getByText(/^Closes on .*3 days left/)).toBeInTheDocument();
  });

  it('names the vote and keeps focus with it, without a percentage that is not known', async () => {
    const user = userEvent.setup();
    function Host() {
      const [poll, setPoll] = useState(open);
      return (
        <FeedPoll poll={poll} isAuthenticated onVote={(id) => setPoll({ ...open, has_voted: true, user_vote_option_id: id })} />
      );
    }
    render(<Host />);

    await user.click(screen.getByRole('radio', { name: 'Friday' }));
    await user.click(screen.getByRole('button', { name: /^Vote on/ }));

    const ownVote = screen.getByText('You voted for Friday');
    expect(ownVote.closest('p')).toHaveFocus();
    expect(screen.getByText('Results revealed when poll closes')).toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/%|null/);
  });

  it('never offers one-choice buttons on a ranked poll: it links to the page where it is ranked', () => {
    show({ ...open, poll_type: 'ranked' });

    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Which evening?' })).getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByRole('link', { name: 'Rank your preferences for: Which evening?' })).toHaveAttribute('href', '/test/polls/7');
  });

  it('shows the winner of a closed ranked poll', () => {
    show({
      ...closed,
      poll_type: 'ranked',
      ranked_result: {
        total_voters: 4,
        results: [{ option_id: 1, text: 'Tuesday', votes: 3, percentage: 75 }, { option_id: 2, text: 'Friday', votes: 1, percentage: 25 }],
        rounds: [],
        winner: { option_id: 1, text: 'Tuesday' },
      },
    });

    expect(screen.getByText('Winner: Tuesday')).toBeInTheDocument();
  });

  it('shows the count behind each percentage once closed, and the reader their own choice', () => {
    show({ ...closed, has_voted: true, user_vote_option_id: 2 });

    expect(screen.getByText('3 votes (75%)')).toBeInTheDocument();
    expect(screen.getByText('1 vote (25%)')).toBeInTheDocument();
    expect(screen.getByText('Your choice')).toBeInTheDocument();
    expect(screen.getByText(/^Closed on/)).toBeInTheDocument();
  });

  it('gives the creator running results and a ballot', () => {
    show({ ...open, is_creator: true, results_visible: true, options: closed.options });

    expect(screen.getAllByRole('radio')).toHaveLength(2);
    expect(screen.getByText('3 votes (75%)')).toBeInTheDocument();
    expect(screen.getByText('Results so far. Only you can see them until the poll closes.')).toBeInTheDocument();
  });

  it('shows a visitor the options without a ballot', () => {
    show(open, { isAuthenticated: false });

    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.getByText('Tuesday')).toBeInTheDocument();
  });

  it("links to the poll's own page", () => {
    show(open);
    expect(screen.getByRole('link', { name: 'View full poll' })).toHaveAttribute('href', '/test/polls/7');
  });
});
