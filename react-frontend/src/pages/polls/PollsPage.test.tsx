// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Tests for PollsPage
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor, within } from '@/test/test-utils';
import userEvent from '@testing-library/user-event';
import React from 'react';

const mockApiGet = vi.fn();
const mockApiPost = vi.fn();
const mockApiPut = vi.fn();
const mockApiDelete = vi.fn();

vi.mock('@/lib/api', () => ({
  api: {
    get: (...args: unknown[]) => mockApiGet(...args),
    post: (...args: unknown[]) => mockApiPost(...args),
    put: (...args: unknown[]) => mockApiPut(...args),
    delete: (...args: unknown[]) => mockApiDelete(...args),
    download: vi.fn().mockResolvedValue(new Blob()),
  },
  API_BASE: 'http://localhost:8090/api',
  tokenManager: { getTenantId: vi.fn() },
}));

vi.mock('@/lib/logger', () => ({ logError: vi.fn() }));
vi.mock(import('@/lib/helpers'), async (importOriginal) => ({
  ...(await importOriginal()),
  cn: (...classes: unknown[]) => classes.filter(Boolean).join(' '),
  resolveAvatarUrl: (url: string | null) => url || '/default-avatar.png',
  formatRelativeTime: (d: string) => d,
}));

const stableToast = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() };
const stableTenant = {
  tenant: { id: 2, name: 'Test Tenant', slug: 'test' },
  branding: { name: 'Test Community' },
  tenantPath: (p: string) => `/test${p}`,
  hasFeature: vi.fn(() => true),
  hasModule: vi.fn(() => true),
  isLoading: false,
};

vi.mock('@/contexts', () => ({
  useTenant: vi.fn(() => stableTenant),
  // TranslateButton asks whether a member is signed in (9 Nov 2026); language checks are off in tests.
  useAuthOptional: () => null,
  useAuth: vi.fn(() => ({
    user: { id: 1, first_name: 'Test', role: 'member' },
    isAuthenticated: true,
    login: vi.fn(), logout: vi.fn(), register: vi.fn(), updateUser: vi.fn(), refreshUser: vi.fn(), status: 'idle', error: null,
  })),
  useToast: vi.fn(() => stableToast),
  useTheme: () => ({ resolvedTheme: 'light', toggleTheme: vi.fn(), theme: 'system', setTheme: vi.fn() }),
  useNotifications: () => ({ unreadCount: 0, counts: {}, notifications: [], markAsRead: vi.fn(), markAllAsRead: vi.fn(), hasMore: false, loadMore: vi.fn(), isLoading: false, refresh: vi.fn() }),
  usePusher: () => ({ channel: null, isConnected: false }),
  usePusherOptional: () => null,
  useCookieConsent: () => ({ consent: null, showBanner: false, openPreferences: vi.fn(), resetConsent: vi.fn(), saveConsent: vi.fn(), hasConsent: vi.fn(() => true), updateConsent: vi.fn() }),
  readStoredConsent: () => null,
  useMenuContext: () => ({ headerMenus: [], mobileMenus: [], hasCustomMenus: false }),
  useFeature: vi.fn(() => true),
  useModule: vi.fn(() => true),
}));

vi.mock('@/hooks', () => ({ usePageTitle: vi.fn() }));
vi.mock('@/components/seo', () => ({ PageMeta: () => null }));
vi.mock('@/components/feedback', () => ({
  EmptyState: ({ title, description }: { title: string; description?: string }) => (
    <div data-testid="empty-state">
      <div>{title}</div>
      {description && <div>{description}</div>}
    </div>
  ),
}));
vi.mock('@/components/ui', async () => (await import('@/test/uiMock')).uiMock);

vi.mock('@/lib/motion', () => {
  const motionProps = new Set(['variants', 'initial', 'animate', 'layout', 'transition', 'exit', 'whileHover', 'whileTap', 'whileInView', 'viewport']);
  const filterMotion = (props: Record<string, unknown>) => {
    const filtered: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(props)) { if (!motionProps.has(k)) filtered[k] = v; }
    return filtered;
  };
  return {
    motion: {
      div: ({ children, ...props }: Record<string, unknown>) => <div {...filterMotion(props)}>{children}</div>,
    },
    AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  };
});

import { PollsPage } from './PollsPage';

describe('PollsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockApiPost.mockResolvedValue({ success: true });
    mockApiPut.mockResolvedValue({ success: true });
    mockApiDelete.mockResolvedValue({ success: true });
  });

  it('renders without crashing', () => {
    mockApiGet.mockResolvedValue({ success: true, data: [], meta: { per_page: 20, has_more: false, cursor: null } });
    const { container } = render(<PollsPage />);
    expect(container.querySelector('div')).toBeTruthy();
  });

  it('renders page heading', async () => {
    mockApiGet.mockResolvedValue({ success: true, data: [], meta: { per_page: 20, has_more: false, cursor: null } });
    render(<PollsPage />);
    await waitFor(() => {
      // The heading renders as "Polls" from the i18n locale file
      expect(screen.getAllByText('Polls').length).toBeGreaterThan(0);
    });
  });

  it('renders empty state when no polls', async () => {
    mockApiGet.mockResolvedValue({ success: true, data: [], meta: { per_page: 20, has_more: false, cursor: null } });
    render(<PollsPage />);
    await waitFor(() => {
      expect(screen.getByTestId('empty-state')).toBeInTheDocument();
    });
  });

  it('renders tabs', async () => {
    mockApiGet.mockResolvedValue({ success: true, data: [], meta: { per_page: 20, has_more: false, cursor: null } });
    render(<PollsPage />);
    await waitFor(() => {
      expect(screen.getByText('My Polls')).toBeInTheDocument();
    });
  });

  /**
   * 🔴 The Create menu (header "+" and the tab-bar sheet) links here as
   * `/polls?create=1`, because there is no `/polls/create` route — the form is a
   * collapsed section on this page. Without the flag the menu item would land a
   * member on a list of other people's polls with no visible way to start one,
   * which is the "the feature does not exist" failure the menu exists to fix.
   */
  describe('?create=1', () => {
    afterEach(() => {
      window.history.pushState({}, '', '/polls');
    });

    it('opens the create form on arrival and clears the flag from the URL', async () => {
      mockApiGet.mockResolvedValue({ success: true, data: [], meta: { per_page: 20, has_more: false, cursor: null } });
      window.history.pushState({}, '', '/polls?create=1');

      render(<PollsPage />);

      await waitFor(() => {
        expect(screen.getByRole('textbox', { name: 'Option 1' })).toBeInTheDocument();
      });
      // Consumed, so closing the form and reloading does not silently reopen it.
      expect(window.location.search).not.toContain('create=1');
    });

    it('leaves the form collapsed without the flag', async () => {
      mockApiGet.mockResolvedValue({ success: true, data: [], meta: { per_page: 20, has_more: false, cursor: null } });
      window.history.pushState({}, '', '/polls');

      render(<PollsPage />);

      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Create a poll' })).toBeInTheDocument();
      });
      expect(screen.queryByRole('textbox', { name: 'Option 1' })).not.toBeInTheDocument();
    });
  });

  // HELP-10: a member wrote a description in paragraphs with a numbered list,
  // and the poll card ran it all together into one paragraph.
  it('keeps the line breaks the author typed in a poll description', async () => {
    const description = 'Hi everyone!\n\nThese sessions will cover:\n\n1. Tool tutorials\n2. Live matching\n\nWould you attend?';
    const poll = {
      id: 40,
      question: 'Friday office hours?',
      description,
      expires_at: null,
      created_at: '2026-10-03T17:20:04Z',
      total_votes: 0,
      status: 'open',
      has_voted: false,
      voted_option_id: null,
      options: [
        { id: 140, label: 'Yes', vote_count: null, percentage: null },
        { id: 141, label: 'No', vote_count: null, percentage: null },
      ],
      creator: { id: 218, name: 'Poll Author', avatar_url: null },
    };
    mockApiGet.mockImplementation((url: string) => Promise.resolve(
      url.startsWith('/v2/polls?') ? { success: true, data: [poll] } : { success: true, data: [] },
    ));
    render(<PollsPage />);

    const shown = await screen.findByText(/1\. Tool tutorials/);

    expect(shown.textContent).toBe(description);
    expect(shown.className).toContain('whitespace-pre-wrap');
  });

  // Warmth phase 5: the category chip was a fixed blue.
  it("shows a poll's category in the community colour", async () => {
    const poll = {
      id: 41,
      question: 'Garden day?',
      description: null,
      category: 'Outdoors',
      expires_at: null,
      created_at: '2026-10-03T17:20:04Z',
      total_votes: 0,
      status: 'open',
      has_voted: false,
      voted_option_id: null,
      options: [
        { id: 150, label: 'Yes', vote_count: null, percentage: null },
        { id: 151, label: 'No', vote_count: null, percentage: null },
      ],
      creator: { id: 218, name: 'Poll Author', avatar_url: null },
    };
    mockApiGet.mockImplementation((url: string) => Promise.resolve(
      url.startsWith('/v2/polls?') ? { success: true, data: [poll] } : { success: true, data: [] },
    ));
    render(<PollsPage />);

    const chip = await screen.findByTestId('poll-category-chip');
    expect(chip.className).toContain('bg-accent-soft');
    expect(chip.className).not.toMatch(/blue-/);
  });

  it("exports the owner's poll results through the authenticated client", async () => {
    const { api } = await import('@/lib/api');
    const poll = {
      id: 41, question: 'Own poll?', description: null, expires_at: null,
      created_at: '2026-10-03T17:20:04Z', total_votes: 2, status: 'open',
      has_voted: false, voted_option_id: null,
      options: [{ id: 150, label: 'Yes', vote_count: 2, percentage: 100 }],
      creator: { id: 1, name: 'Test', avatar_url: null },
    };
    mockApiGet.mockImplementation((url: string) => Promise.resolve(
      url.startsWith('/v2/polls?') ? { success: true, data: [poll] } : { success: true, data: [] },
    ));
    render(<PollsPage />);
    await screen.findByRole('heading', { name: 'Own poll?' });

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'More actions for: Own poll?' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Export results as CSV' }));

    await waitFor(() => expect(api.download).toHaveBeenCalledWith('/v2/polls/41/export', { filename: 'poll-41-results.csv' }));
  });

  /** An open pick-one poll as a member who did not create it receives it. */
  const makePoll = (overrides: Record<string, unknown> = {}) => ({
    id: 4,
    question: 'Which day suits you?',
    description: null,
    expires_at: null,
    created_at: '2026-12-01T20:00:46+00:00',
    total_votes: 12,
    status: 'open',
    has_voted: false,
    voted_option_id: null,
    options: [
      { id: 7, label: 'Friday', text: 'Friday', vote_count: null, percentage: null },
      { id: 8, label: 'Sunday', text: 'Sunday', vote_count: null, percentage: null },
    ],
    creator: { id: 14, name: 'Maeve', avatar_url: null },
    category: null,
    poll_type: 'standard',
    group_id: null,
    event_id: null,
    is_anonymous: false,
    results_visible: false,
    user_rankings: [],
    is_creator: false,
    can_edit: false,
    can_edit_options: false,
    can_close: false,
    closed_early: false,
    closed_at: null,
    eligible_voters: 40,
    turnout_percentage: 30,
    comments_count: 0,
    likes_count: 0,
    is_liked: false,
    ...overrides,
  });
  const votedFriday = { has_voted: true, voted_option_id: 7, total_votes: 13 };
  const mine = { is_creator: true, creator: { id: 1, name: 'Test', avatar_url: null }, results_visible: true };
  const counted = [
    { id: 7, label: 'Friday', vote_count: 9, percentage: 75 },
    { id: 8, label: 'Sunday', vote_count: 3, percentage: 25 },
  ];
  const listCalls = () => mockApiGet.mock.calls.map(([url]) => String(url)).filter((url) => url.startsWith('/v2/polls?'));
  const lastList = () => listCalls().slice(-1)[0];
  const serve = (...polls: Record<string, unknown>[]) => mockApiGet.mockImplementation((url: string) => {
    if (url.startsWith('/v2/polls?')) {
      return Promise.resolve({ success: true, data: polls, meta: { per_page: 20, has_more: false, cursor: null } });
    }
    const single = /^\/v2\/polls\/(\d+)$/.exec(url);
    if (single) return Promise.resolve({ success: true, data: polls.find((poll) => poll.id === Number(single[1])) });
    return Promise.resolve({ success: true, data: [] });
  });
  const openMenu = async (user: ReturnType<typeof userEvent.setup>, item: string) => {
    await user.click(await screen.findByRole('button', { name: /^More actions for/ }));
    await user.click(await screen.findByRole('menuitem', { name: item }));
  };

  describe('voting on a pick-one poll', () => {
    it('groups the options under the question and says the vote is final', async () => {
      serve(makePoll());
      render(<PollsPage />);

      const group = await screen.findByRole('radiogroup', { name: 'Which day suits you?' });
      expect(within(group).getAllByRole('radio')).toHaveLength(2);
      expect(screen.getByText('Your vote is final. You cannot change it later.')).toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 2, name: 'Which day suits you?' })).toBeInTheDocument();
    });

    it('sends nothing until Vote is pressed, then shows the choice in words and keeps the list', async () => {
      const user = userEvent.setup();
      serve(makePoll(), makePoll({ id: 5, question: 'Another poll' }));
      mockApiPost.mockResolvedValue({ success: true, data: makePoll(votedFriday) });
      render(<PollsPage />);

      const group = await screen.findByRole('radiogroup', { name: 'Which day suits you?' });
      await user.click(within(group).getByRole('radio', { name: 'Friday' }));
      expect(mockApiPost).not.toHaveBeenCalled();
      await user.click(screen.getByRole('button', { name: 'Vote on: Which day suits you?' }));

      const own = await screen.findByText('You voted for Friday');
      expect(mockApiPost).toHaveBeenCalledWith('/v2/polls/4/vote', { option_id: 7 });
      expect(screen.getByText('Results revealed when poll closes')).toBeInTheDocument();
      expect(screen.getByText('13 of 40 members voted')).toBeInTheDocument();
      expect(screen.queryByText(/%/)).not.toBeInTheDocument();
      // The buttons are gone: focus is on the line that replaced them.
      await waitFor(() => expect(own.closest('p')).toHaveFocus());
      // The rest of the list stayed where it was.
      expect(screen.getByRole('radiogroup', { name: 'Another poll' })).toBeInTheDocument();
      expect(listCalls()).toHaveLength(1);
    });

    // Regression: since April the card fell back to vote buttons whenever the
    // counts were hidden, so a member who had voted was invited to vote again.
    it('offers no ballot to a member who has voted', async () => {
      serve(makePoll(votedFriday));
      render(<PollsPage />);

      expect(await screen.findByText('Results revealed when poll closes')).toBeInTheDocument();
      expect(screen.queryByRole('radio')).not.toBeInTheDocument();
      expect(screen.getByText('Friday', { selector: 'li' })).toHaveAttribute('data-voted-option');
    });

    // Since 12 Sept a repeat of the same choice is answered 200 with
    // idempotent_replay; the page then said "Vote recorded!".
    it('is told they have already voted when the server reports a repeat', async () => {
      const user = userEvent.setup();
      serve(makePoll());
      mockApiPost.mockResolvedValue({ success: true, data: { ...makePoll(votedFriday), idempotent_replay: true } });
      render(<PollsPage />);

      await user.click(await screen.findByRole('radio', { name: 'Friday' }));
      await user.click(screen.getByRole('button', { name: /^Vote on/ }));

      await waitFor(() => expect(stableToast.info).toHaveBeenCalledWith("You've already voted on this poll."));
      expect(stableToast.success).not.toHaveBeenCalled();
    });

    it("shows the server's own reason for a refusal and brings only that poll up to date", async () => {
      const user = userEvent.setup();
      serve(makePoll());
      mockApiPost.mockImplementation(() => {
        serve(makePoll({ status: 'closed', results_visible: true, options: counted, total_votes: 12 }));
        return Promise.resolve({ success: false, code: 'POLL_CLOSED', error: 'This poll has closed.' });
      });
      render(<PollsPage />);

      await user.click(await screen.findByRole('radio', { name: 'Friday' }));
      await user.click(screen.getByRole('button', { name: /^Vote on/ }));

      await waitFor(() => expect(stableToast.error).toHaveBeenCalledWith('This poll has closed.'));
      expect(await screen.findByText('9 votes (75%)')).toBeInTheDocument();
      expect(listCalls()).toHaveLength(1);
    });

    it('lets the creator see the running results and still vote', async () => {
      serve(makePoll({ ...mine, options: counted }));
      render(<PollsPage />);

      expect(await screen.findByRole('radiogroup')).toBeInTheDocument();
      expect(screen.getByText('9 votes (75%)')).toBeInTheDocument();
      expect(screen.getByText('Results so far. Only you can see them until the poll closes.')).toBeInTheDocument();
    });
  });

  describe('a ranked poll', () => {
    const ranked = (overrides: Record<string, unknown> = {}) => makePoll({
      poll_type: 'ranked',
      options: [
        { id: 7, label: 'Friday', vote_count: null, percentage: null },
        { id: 8, label: 'Sunday', vote_count: null, percentage: null },
        { id: 9, label: 'Monday', vote_count: null, percentage: null },
      ],
      ...overrides,
    });
    const rankings = [{ option_id: 8, rank: 1 }, { option_id: 7, rank: 2 }, { option_id: 9, rank: 3 }];

    // The page sent a plain list of ids, which the server always refused: no
    // ranked vote could be cast from the website.
    it('sends each option with its rank, announces a move and then shows the order', async () => {
      const user = userEvent.setup();
      serve(ranked());
      mockApiPost.mockResolvedValue({
        success: true,
        data: { poll: ranked({ has_voted: true, user_rankings: rankings }), ranked_results: null, results_visible: false },
      });
      render(<PollsPage />);

      expect(await screen.findByText('Monday')).toBeInTheDocument();
      expect(screen.queryByRole('radio')).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /^Rank your preferences for/ }));
      const dialog = await screen.findByRole('dialog');
      expect(dialog).not.toHaveTextContent(/drag/i);

      await user.click(within(dialog).getByRole('button', { name: 'Move Sunday up' }));
      expect(within(dialog).getByText('Sunday is now number 1 of 3')).toBeInTheDocument();
      // "Up" is now switched off for it, so focus is on its other button.
      expect(within(dialog).getByRole('button', { name: 'Move Sunday down' })).toHaveFocus();
      await user.click(within(dialog).getByRole('button', { name: 'Submit Rankings' }));

      await waitFor(() => expect(mockApiPost).toHaveBeenCalledWith('/v2/polls/4/rank', { rankings }));
      const own = await screen.findByText('You voted. Your order:');
      const order = within(own.closest('div')!).getAllByRole('listitem').map((item) => item.textContent);
      expect(order).toEqual(['Sunday', 'Friday', 'Monday']);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      await waitFor(() => expect(own.closest('p')).toHaveFocus());
    });

    const count = (option_id: number, text: string, votes: number, percentage: number) => ({ option_id, text, votes, percentage });
    const result = {
      total_voters: 5,
      results: [count(7, 'Friday', 2, 40), count(8, 'Sunday', 2, 40), count(9, 'Monday', 1, 20)],
      rounds: [
        { number: 1, counts: [count(7, 'Friday', 2, 40), count(8, 'Sunday', 2, 40), count(9, 'Monday', 1, 20)], eliminated: [{ option_id: 9, text: 'Monday' }], exhausted: 0 },
        { number: 2, counts: [count(8, 'Sunday', 3, 60), count(7, 'Friday', 2, 40)], eliminated: [], exhausted: 0 },
      ],
      winner: { option_id: 8, text: 'Sunday' },
      tied: [],
      is_tie: false,
    };
    const closed = (overrides: Record<string, unknown> = {}) => ranked({
      status: 'closed', results_visible: true, total_votes: 5, eligible_voters: 1, closed_at: '2026-12-20T23:59:59+00:00',
      ranked_result: result, ...overrides,
    });

    it('shows the winner, the final round and, on request, every round once closed', async () => {
      const user = userEvent.setup();
      serve(closed());
      render(<PollsPage />);

      expect(await screen.findByText('Winner: Sunday')).toBeInTheDocument();
      expect(screen.getByRole('list', { name: 'Final round' })).toHaveTextContent('Sunday3 votes (60%)');
      expect(screen.queryByText('Eliminated: Monday')).not.toBeVisible();
      await user.click(screen.getByRole('button', { name: 'Show each round' }));
      expect(screen.getByText('Eliminated: Monday')).toBeVisible();
    });

    it('says so when it is a tie, and when nobody voted', async () => {
      serve(
        closed({ ranked_result: { ...result, winner: null, is_tie: true, tied: [{ option_id: 7, text: 'Friday' }, { option_id: 8, text: 'Sunday' }] } }),
        closed({ id: 6, total_votes: 0, ranked_result: { total_voters: 0, results: [], rounds: [], winner: null, tied: [], is_tie: false } }),
      );
      render(<PollsPage />);

      expect(await screen.findByText('A tie between Friday and Sunday')).toBeInTheDocument();
      expect(screen.getByText('Nobody voted')).toBeInTheDocument();
    });

    it('asks for the result when the poll arrived without it', async () => {
      const poll = closed({ ranked_result: undefined });
      mockApiGet.mockImplementation((url: string) => Promise.resolve(
        url.startsWith('/v2/polls?') ? { success: true, data: [poll] }
          : url === '/v2/polls/4/ranked-results' ? { success: true, data: { poll, ranked_results: result, my_rankings: [], results_visible: true } }
            : { success: true, data: [] },
      ));
      render(<PollsPage />);
      expect(await screen.findByText('Winner: Sunday')).toBeInTheDocument();
    });
  });

  describe('when a poll closes', () => {
    it('gives the date, says when it was closed early, and says when there is no end', async () => {
      serve(
        makePoll({ id: 1, expires_at: new Date(Date.now() + 3 * 86_400_000 + 60_000).toISOString() }),
        makePoll({ id: 2, status: 'closed', closed_early: true, closed_at: '2026-12-20T10:00:00+00:00', results_visible: true, options: counted }),
        makePoll({ id: 3 }),
      );
      render(<PollsPage />);

      expect(await screen.findByText(/^Closes on .+ \(3 days left\)$/)).toBeInTheDocument();
      expect(screen.getByText(/^Closed early on .*2026/)).toBeInTheDocument();
      expect(screen.getByText('No end date')).toBeInTheDocument();
    });
  });

  describe('the list', () => {
    it('asks for closed polls too on My Polls', async () => {
      const user = userEvent.setup();
      serve(makePoll());
      render(<PollsPage />);
      await user.click(await screen.findByRole('tab', { name: 'My Polls' }));
      await waitFor(() => expect(lastList()).toContain('mine=1'));
      expect(lastList()).toContain('status=all');
    });

    // The cancelled request's `finally` cleared the new tab's loading state, and
    // its answer could land under the wrong tab.
    it('ignores a slow answer for a tab the member has left', async () => {
      const user = userEvent.setup();
      let answerOpen: (value: unknown) => void = () => {};
      let answerClosed: (value: unknown) => void = () => {};
      const signals: AbortSignal[] = [];
      mockApiGet.mockImplementation((url: string, options?: { signal?: AbortSignal }) => {
        if (!url.startsWith('/v2/polls?')) return Promise.resolve({ success: true, data: [] });
        signals.push(options!.signal!);
        return new Promise((resolve) => {
          if (url.includes('status=open')) answerOpen = resolve;
          else answerClosed = resolve;
        });
      });
      render(<PollsPage />);
      await user.click(screen.getByRole('tab', { name: 'Closed' }));
      await waitFor(() => expect(signals).toHaveLength(2));
      expect(signals[0]!.aborted).toBe(true);

      await act(async () => { answerOpen({ success: true, data: [makePoll({ question: 'From the open tab' })] }); });
      expect(screen.queryByText('From the open tab')).not.toBeInTheDocument();
      expect(screen.getByRole('status', { name: 'Loading polls...' })).toBeInTheDocument();

      await act(async () => { answerClosed({ success: true, data: [makePoll({ question: 'From the closed tab', status: 'closed' })] }); });
      expect(screen.getByText('From the closed tab')).toBeInTheDocument();
    });

    it('says so when more cannot be loaded, keeps the list, and lets the member try again', async () => {
      const user = userEvent.setup();
      let fail = true;
      mockApiGet.mockImplementation((url: string) => {
        if (!url.startsWith('/v2/polls?')) return Promise.resolve({ success: true, data: [] });
        if (!url.includes('cursor=')) return Promise.resolve({ success: true, data: [makePoll()], meta: { has_more: true, cursor: 'abc' } });
        if (fail) return Promise.resolve({ success: false, code: 'SERVER_ERROR', error: 'x' });
        return Promise.resolve({ success: true, data: [makePoll({ id: 3, question: 'Page two' })], meta: { has_more: false, cursor: null } });
      });
      render(<PollsPage />);
      const more = await screen.findByRole('button', { name: 'Load More' });
      await user.click(more);
      await waitFor(() => expect(stableToast.error).toHaveBeenCalledWith("We couldn't load more. Try again in a moment."));
      expect(screen.getByRole('heading', { name: 'Which day suits you?' })).toBeInTheDocument();
      fail = false;
      await user.click(screen.getByRole('button', { name: 'Load More' }));
      expect(await screen.findByRole('heading', { name: 'Page two' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Which day suits you?' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Load More' })).not.toBeInTheDocument();
    });
  });

  describe('a poll hidden by moderation', () => {
    const hiddenNote = /^This poll is hidden\./;

    it('says so to its creator and offers no ballot, because the server takes no votes on it', async () => {
      serve(makePoll({ ...mine, options: counted, is_hidden: true }));
      render(<PollsPage />);
      expect(await screen.findByText(hiddenNote)).toBeInTheDocument();
      expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Vote/ })).not.toBeInTheDocument();
    });

    it('still lists the options to staff who cannot see the results', async () => {
      serve(makePoll({ is_hidden: true }));
      render(<PollsPage />);
      expect(await screen.findByText(hiddenNote)).toBeInTheDocument();
      expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
      expect(screen.getByText('Friday')).toBeInTheDocument();
    });

    it('is not mentioned on an ordinary poll', async () => {
      serve(makePoll({ is_hidden: false }));
      render(<PollsPage />);
      expect(await screen.findByRole('radiogroup')).toBeInTheDocument();
      expect(screen.queryByText(hiddenNote)).not.toBeInTheDocument();
    });
  });

  it('fetches the next polls when the last one on screen is deleted and more are waiting', async () => {
    const user = userEvent.setup();
    let deleted = false;
    mockApiDelete.mockImplementation(() => { deleted = true; return Promise.resolve({ success: true }); });
    mockApiGet.mockImplementation((url: string) => Promise.resolve(url.startsWith('/v2/polls?')
      ? {
        success: true,
        data: [deleted ? makePoll({ id: 3, question: 'The next poll' }) : makePoll({ ...mine, options: counted })],
        meta: { has_more: !deleted, cursor: deleted ? null : 'abc' },
      }
      : { success: true, data: [] }));
    render(<PollsPage />);
    await openMenu(user, 'Delete Poll');
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByRole('heading', { name: 'The next poll' })).toBeInTheDocument();
  });

  describe('managing and reporting', () => {
    it('sends a report about a poll to the moderators, and needs a reason', async () => {
      const user = userEvent.setup();
      serve(makePoll());
      mockApiPost.mockResolvedValue({ success: true });
    mockApiPut.mockResolvedValue({ success: true });
    mockApiDelete.mockResolvedValue({ success: true });
      render(<PollsPage />);
      await openMenu(user, 'Report poll');
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: 'Send report' }));
      expect(within(dialog).getByText('Please give a reason.')).toBeInTheDocument();
      expect(mockApiPost).not.toHaveBeenCalled();

      await user.type(within(dialog).getByRole('textbox'), 'Names a member');
      await user.click(within(dialog).getByRole('button', { name: 'Send report' }));
      await waitFor(() => expect(mockApiPost).toHaveBeenCalledWith('/v2/feed/items/poll/4/report', { reason: 'Names a member' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it('offers the creator managing, not reporting', async () => {
      const user = userEvent.setup();
      serve(makePoll({ ...mine, options: counted, can_edit: true, can_close: true }));
      render(<PollsPage />);
      await user.click(await screen.findByRole('button', { name: /^More actions for/ }));
      const items = (await screen.findAllByRole('menuitem')).map((item) => item.textContent);
      expect(items).toEqual(['Copy link', 'Edit poll', 'Close now', 'Export results as CSV', 'Delete Poll']);
    });

    it('closes a poll early after asking', async () => {
      const user = userEvent.setup();
      serve(makePoll({ ...mine, options: counted, can_close: true }));
      mockApiPost.mockResolvedValue({ success: true, data: makePoll({ ...mine, options: counted, status: 'closed', closed_early: true, closed_at: '2026-12-22T10:00:00+00:00' }) });
      render(<PollsPage />);
      await openMenu(user, 'Close now');
      const dialog = await screen.findByRole('dialog');
      expect(mockApiPost).not.toHaveBeenCalled();
      await user.click(within(dialog).getByRole('button', { name: 'Close now' }));
      expect(await screen.findByText(/^Closed early on/)).toBeInTheDocument();
      expect(mockApiPost).toHaveBeenCalledWith('/v2/polls/4/close', {});
    });

    it("keeps the poll and gives the server's reason when it cannot be deleted", async () => {
      const user = userEvent.setup();
      serve(makePoll({ ...mine, options: counted }));
      mockApiDelete.mockResolvedValue({ success: false, code: 'FORBIDDEN', error: 'You cannot delete this poll.' });
      render(<PollsPage />);
      await openMenu(user, 'Delete Poll');
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));
      await waitFor(() => expect(stableToast.error).toHaveBeenCalledWith('You cannot delete this poll.'));
      expect(screen.getAllByText(/Which day suits you/).length).toBeGreaterThan(0);
    });

    it('edits the words while nobody has voted', async () => {
      const user = userEvent.setup();
      serve(makePoll({ ...mine, total_votes: 0, can_edit: true, can_edit_options: true }));
      mockApiPut.mockResolvedValue({ success: true, data: makePoll({ ...mine, question: 'Which evening?', total_votes: 0 }) });
      render(<PollsPage />);
      await openMenu(user, 'Edit poll');
      const dialog = await screen.findByRole('dialog');
      const question = within(dialog).getByRole('textbox', { name: 'Question' });
      await user.clear(question);
      await user.type(question, 'Which evening?');
      await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
      await waitFor(() => expect(mockApiPut).toHaveBeenCalledWith('/v2/polls/4', {
        question: 'Which evening?', description: null, category: null, options: ['Friday', 'Sunday'],
      }));
      expect(await screen.findByRole('heading', { name: 'Which evening?' })).toBeInTheDocument();
    });

    it('offers only a later end date once people have voted', async () => {
      const user = userEvent.setup();
      serve(makePoll({ ...mine, options: counted, can_edit: true, can_edit_options: false, expires_at: '2027-01-10T23:59:59+00:00' }));
      render(<PollsPage />);
      await openMenu(user, 'Edit poll');
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText(/only the end date can change/)).toBeInTheDocument();
      expect(within(dialog).queryByRole('textbox', { name: 'Question' })).not.toBeInTheDocument();
      expect(within(dialog).queryByRole('button', { name: 'Remove the end date' })).not.toBeInTheDocument();
    });
  });

  describe('creating a poll', () => {
    const fill = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(screen.getByRole('button', { name: 'Create a poll' }));
      await user.type(screen.getByRole('textbox', { name: 'Question' }), 'Tea or coffee?');
      await user.type(screen.getByRole('textbox', { name: 'Option 1' }), 'Tea');
      await user.type(screen.getByRole('textbox', { name: 'Option 2' }), 'Coffee');
    };
    const submit = () => screen.getAllByRole('button', { name: 'Create Poll' }).slice(-1)[0]!;
    const keyOf = (call: number) => (mockApiPost.mock.calls[call]![2] as { headers: Record<string, string> }).headers['Idempotency-Key'];

    it('ends in 14 days unless changed, and repeats the same key only for the same poll', async () => {
      const user = userEvent.setup();
      serve();
      mockApiPost.mockResolvedValue({ success: false, code: 'NETWORK_ERROR', error: 'No connection' });
      render(<PollsPage />);
      await fill(user);
      await user.click(submit());
      expect(await screen.findByText('No connection')).toBeInTheDocument();
      const { today, getLocalTimeZone } = await import('@internationalized/date');
      expect(mockApiPost.mock.calls[0]![1]).toMatchObject({
        question: 'Tea or coffee?', options: ['Tea', 'Coffee'], poll_type: 'standard',
        expires_at: today(getLocalTimeZone()).add({ days: 14 }).toString(),
      });

      await user.click(submit());
      await waitFor(() => expect(mockApiPost).toHaveBeenCalledTimes(2));
      expect(keyOf(0)).toBeTruthy();
      expect(keyOf(1)).toBe(keyOf(0));

      await user.click(screen.getByRole('button', { name: 'Remove the end date' }));
      await user.click(submit());
      await waitFor(() => expect(mockApiPost).toHaveBeenCalledTimes(3));
      expect(keyOf(2)).not.toBe(keyOf(0));
      expect((mockApiPost.mock.calls[2]![1] as { expires_at?: string }).expires_at).toBeUndefined();
    });

    it('tells the member when the new poll was held for review', async () => {
      const user = userEvent.setup();
      serve();
      mockApiPost.mockResolvedValue({ success: true, data: makePoll({ ...mine, is_hidden: true }) });
      render(<PollsPage />);
      await fill(user);
      await user.click(submit());
      await waitFor(() => expect(stableToast.info).toHaveBeenCalledWith(expect.stringMatching(/^This poll is hidden\./)));
      expect(stableToast.success).not.toHaveBeenCalled();
    });

    it("puts the server's reason beside the field it is about", async () => {
      const user = userEvent.setup();
      serve();
      mockApiPost.mockResolvedValue({
        success: false, code: 'VALIDATION_ERROR', error: 'Check the options.',
        errors: [{ code: 'VALIDATION_ERROR', message: 'Check the options.', field: 'options' }],
      });
      render(<PollsPage />);
      await fill(user);
      await user.click(submit());
      const reason = await screen.findByText('Check the options.');
      expect(screen.getByRole('group', { name: 'Options' })).toHaveAttribute('aria-describedby', reason.id);
      expect(screen.getByRole('textbox', { name: 'Question' })).toHaveValue('Tea or coffee?');
    });

    it('stops a missing question and repeated options before sending, and limits the length', async () => {
      const user = userEvent.setup();
      serve();
      render(<PollsPage />);
      await user.click(screen.getByRole('button', { name: 'Create a poll' }));
      await user.type(screen.getByRole('textbox', { name: 'Option 1' }), 'Tea');
      await user.type(screen.getByRole('textbox', { name: 'Option 2' }), 'tea');
      await user.click(submit());
      expect(screen.getByText('Please enter a question for your poll.')).toBeInTheDocument();
      expect(screen.getByText('Each option must be different.')).toBeInTheDocument();
      expect(mockApiPost).not.toHaveBeenCalled();
      expect(screen.getByRole('textbox', { name: 'Question' })).toHaveAttribute('maxlength', '255');
      expect(screen.getByRole('textbox', { name: 'Option 1' })).toHaveAttribute('maxlength', '255');
      expect(screen.getByText('0 of 255 characters')).toBeInTheDocument();
    });

    it('stops at ten options', async () => {
      const user = userEvent.setup();
      serve();
      render(<PollsPage />);
      await user.click(screen.getByRole('button', { name: 'Create a poll' }));
      for (let count = 3; count <= 10; count += 1) {
        await user.click(screen.getByRole('button', { name: 'Add Option' }));
        expect(screen.getByRole('textbox', { name: `Option ${count}` })).toHaveFocus();
      }
      expect(screen.queryByRole('button', { name: 'Add Option' })).not.toBeInTheDocument();
      expect(screen.getByText('A poll can have up to 10 options.')).toBeInTheDocument();
    });
  });

  it('keeps an option input mounted and focused while typing', async () => {
    const user = userEvent.setup();
    mockApiGet.mockResolvedValue({ success: true, data: [], meta: { per_page: 20, has_more: false, cursor: null } });
    render(<PollsPage />);

    await user.click(screen.getByRole('button', { name: 'Create a poll' }));
    const optionInput = screen.getByRole('textbox', { name: 'Option 1' });

    await user.type(optionInput, 'Community garden');

    expect(screen.getByRole('textbox', { name: 'Option 1' })).toBe(optionInput);
    expect(optionInput).toHaveValue('Community garden');
    expect(optionInput).toHaveFocus();
  });
});
