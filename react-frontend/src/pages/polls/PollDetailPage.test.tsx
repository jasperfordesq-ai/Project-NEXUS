// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Link, Route, Routes } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import { act, fireEvent, render, screen, waitFor, within } from '@/test/test-utils';

const { get, post, del, panel, toast, tenantPath } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  del: vi.fn(),
  panel: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
  tenantPath: (path: string) => `/test${path}`,
}));

vi.mock('@/lib/api', () => ({ api: { get, delete: del, post, put: vi.fn(), download: vi.fn() } }));
vi.mock('@/lib/logger', () => ({ logError: vi.fn() }));
vi.mock('@/contexts', () => ({
  useTenant: () => ({ tenantPath }),
  useAuth: () => ({ user: { id: 1 }, isAuthenticated: true }),
  useToast: () => toast,
}));
vi.mock('@/hooks', () => ({ usePageTitle: vi.fn() }));
vi.mock('@/components/seo', () => ({ PageMeta: () => null }));
vi.mock('@/components/i18n/TranslateButton', () => ({ TranslateButton: () => null }));
vi.mock('@/components/social/SocialInteractionPanel', () => ({
  SocialInteractionPanel: (props: Record<string, unknown>) => { panel(props); return null; },
}));

import { PollDetailPage } from './PollDetailPage';

const poll = {
  id: 9,
  question: 'Which day suits you?',
  description: null,
  expires_at: null,
  created_at: '2026-12-01T20:00:46+00:00',
  total_votes: 0,
  status: 'open',
  has_voted: false,
  voted_option_id: null,
  options: [
    { id: 7, label: 'Friday', vote_count: 0, percentage: 0 },
    { id: 8, label: 'Sunday', vote_count: 0, percentage: 0 },
  ],
  creator: { id: 1, name: 'Test', avatar_url: null },
  is_creator: true,
  results_visible: true,
  comments_count: 3,
};

function open(path: string) {
  window.history.pushState({}, '', path);
  return render(
    <Routes>
      <Route path="/test/polls/:id" element={<PollDetailPage />} />
      <Route path="/test/polls" element={<p>the list</p>} />
    </Routes>,
  );
}

describe('PollDetailPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows the poll under a page heading, with comments open and a working share button', async () => {
    get.mockResolvedValue({ success: true, data: poll });
    open('/test/polls/9');
    expect(await screen.findByRole('heading', { level: 1, name: 'Which day suits you?' })).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith('/v2/polls/9', expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(screen.getByRole('link', { name: 'All polls' })).toHaveAttribute('href', '/test/polls');
    expect(panel).toHaveBeenLastCalledWith(expect.objectContaining({
      targetType: 'poll', targetId: 9, showShare: true, defaultShowComments: true, initialCommentsCount: 3,
    }));
  });

  it('says a poll is gone only when the server says so', async () => {
    get.mockResolvedValue({ success: false, code: 'RESOURCE_NOT_FOUND', error: 'Poll not found' });
    open('/test/polls/9');
    expect(await screen.findByText("We couldn't find this poll")).toBeInTheDocument();
  });

  it('offers another try after a failure', async () => {
    const user = userEvent.setup();
    get.mockResolvedValueOnce({ success: false, code: 'HTTP_500', error: 'x' });
    open('/test/polls/9');
    expect(await screen.findByText("We couldn't load this poll.")).toBeInTheDocument();
    get.mockResolvedValue({ success: true, data: poll });
    await user.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
  });

  it('asks for nothing when the address holds no poll number', async () => {
    open('/test/polls/abc');
    expect(await screen.findByText("We couldn't find this poll")).toBeInTheDocument();
    expect(get).not.toHaveBeenCalled();
  });

  it('returns to the list after the creator deletes the poll', async () => {
    const user = userEvent.setup();
    get.mockResolvedValue({ success: true, data: poll });
    del.mockResolvedValue({ success: true });
    open('/test/polls/9');
    await user.click(await screen.findByRole('button', { name: /^More actions for/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Delete Poll' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.getByText('the list')).toBeInTheDocument());
  });

  it('ignores an answer about the poll that was on screen before', async () => {
    const user = userEvent.setup();
    let answer: (value: unknown) => void = () => {};
    get.mockImplementation((url: string) => Promise.resolve({
      success: true,
      data: url.endsWith('/9') ? { ...poll, can_close: true } : { ...poll, id: 10, question: 'Second poll?' },
    }));
    post.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    window.history.pushState({}, '', '/test/polls/9');
    render(
      <>
        <Link to="/test/polls/10">next</Link>
        <Routes><Route path="/test/polls/:id" element={<PollDetailPage />} /></Routes>
      </>,
    );
    await user.click(await screen.findByRole('button', { name: /^More actions for/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Close now' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Close now' }));
    fireEvent.click(screen.getByText('next'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Second poll?' })).toBeInTheDocument();
    await act(async () => { answer({ success: true, data: { ...poll, status: 'closed' } }); });
    expect(screen.getByRole('heading', { level: 1, name: 'Second poll?' })).toBeInTheDocument();
  });
});
