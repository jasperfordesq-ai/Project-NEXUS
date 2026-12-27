// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Tests for ConnectionsPage
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, userEvent, waitFor, within } from '@/test/test-utils';
import { ConfirmDialogProvider } from '@/components/ui';

vi.mock('@/lib/api', () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

const { toast, off } = vi.hoisted(() => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  /** Features and modules this community has switched off. */
  off: new Set<string>(),
}));

vi.mock('@/contexts', () => ({
  useTenant: vi.fn(() => ({
    tenantPath: (p: string) => `/test${p}`,
    hasFeature: (name: string) => !off.has(name),
    hasModule: (name: string) => !off.has(name),
  })),
  useToast: vi.fn(() => toast),

  useTheme: () => ({ resolvedTheme: 'light', toggleTheme: vi.fn(), theme: 'system', setTheme: vi.fn() }),
  useNotifications: () => ({ unreadCount: 0, counts: {}, notifications: [], markAsRead: vi.fn(), markAllAsRead: vi.fn(), hasMore: false, loadMore: vi.fn(), isLoading: false, refresh: vi.fn() }),
  usePusher: () => ({ channel: null, isConnected: false }),
  usePusherOptional: () => null,
  useCookieConsent: () => ({ consent: null, showBanner: false, openPreferences: vi.fn(), resetConsent: vi.fn(), saveConsent: vi.fn(), hasConsent: vi.fn(() => true), updateConsent: vi.fn() }),
  readStoredConsent: () => null,
  useMenuContext: () => ({ headerMenus: [], mobileMenus: [], hasCustomMenus: false }),
  useFeature: vi.fn(() => true),
  useModule: vi.fn(() => true),
  useAuth: () => ({ user: null, isAuthenticated: false, login: vi.fn(), logout: vi.fn(), register: vi.fn(), updateUser: vi.fn(), refreshUser: vi.fn(), status: 'idle', error: null }),
}));

vi.mock('@/hooks', () => ({ usePageTitle: vi.fn() }));
vi.mock(import('@/lib/helpers'), async (importOriginal) => ({
  ...(await importOriginal()),
  resolveAvatarUrl: vi.fn((url) => url || '/default-avatar.png'),
}));

vi.mock('@/lib/motion', () => ({
  motion: {
    div: ({ children, ...props }: Record<string, unknown>) => {
      const motionKeys = new Set(['variants', 'initial', 'animate', 'transition', 'exit', 'whileHover', 'whileTap', 'whileInView', 'viewport', 'layout']);
      const rest: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(props)) { if (!motionKeys.has(k)) rest[k] = v; }
      return <div {...rest}>{children}</div>;
    },
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import ConnectionsPage from './ConnectionsPage';
import { api } from '@/lib/api';

const get = vi.mocked(api.get);
const post = vi.mocked(api.post);
const remove = vi.mocked(api.delete);

type Row = ReturnType<typeof row>;
type Answer = { success: boolean; data?: unknown; meta?: unknown };

function row(id: number, name: string, status = 'pending') {
  return {
    connection_id: id,
    user: { id: id + 100, name, avatar_url: null, location: 'Cork', bio: null },
    status,
    created_at: '2026-01-15T12:00:00Z',
    updated_at: '2026-06-15T12:00:00Z',
  };
}
const page = (data: Row[], cursor: string | null = null): Answer => ({ success: true, data, meta: { cursor, has_more: cursor !== null } });

let counts = { received: 1, sent: 1, total_friends: 1 };
let answer: (query: URLSearchParams) => Answer | Promise<Answer>;

const listsAsked = () => get.mock.calls
  .map(([url]) => String(url))
  .filter((url) => url.startsWith('/v2/connections?'))
  .map((url) => Object.fromEntries(new URLSearchParams(url.split('?')[1])));

function open(address = '/connections') {
  window.history.replaceState({}, '', address);
  return render(<ConfirmDialogProvider><ConnectionsPage /></ConfirmDialogProvider>);
}
const press = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }));
const pressInDialog = async (name: string) => {
  const dialog = await screen.findByRole('alertdialog');
  await userEvent.click(within(dialog).getByRole('button', { name }));
};

describe('ConnectionsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    off.clear();
    counts = { received: 1, sent: 1, total_friends: 1 };
    answer = (query) => page({
      accepted: [row(1, 'Alice', 'accepted')],
      pending_received: [row(2, 'Bob')],
      pending_sent: [row(3, 'Carol')],
    }[query.get('status') ?? ''] ?? []);
    get.mockImplementation((async (url: string) => (url === '/v2/connections/pending'
      ? { success: true, data: counts }
      : answer(new URLSearchParams(url.split('?')[1])))) as never);
    post.mockResolvedValue({ success: true });
    remove.mockResolvedValue({ success: true });
  });

  it('opens on the connections, with the day the two connected and not the day one asked', async () => {
    open();

    expect(await screen.findByRole('link', { name: 'Alice' })).toHaveAttribute('href', '/test/profile/101');
    expect(screen.getByText(/Jun 2026/)).toBeInTheDocument();
    expect(screen.queryByText(/Jan 2026/)).not.toBeInTheDocument();
  });

  it('opens the list a notice points at, and falls back when the address names none', async () => {
    const { unmount } = open('/connections?tab=pending_received');
    expect(await screen.findByRole('link', { name: 'Bob' })).toBeInTheDocument();
    expect(listsAsked()).toEqual([{ status: 'pending_received', per_page: '20' }]);
    unmount();

    open('/connections?tab=nonsense');
    expect(await screen.findByRole('link', { name: 'Alice' })).toBeInTheDocument();
  });

  it('keeps the open list in the address', async () => {
    open();
    await userEvent.click(await screen.findByRole('tab', { name: /Sent/ }));

    expect(await screen.findByRole('link', { name: 'Carol' })).toBeInTheDocument();
    expect(window.location.search).toBe('?tab=pending_sent');
  });

  it('counts everybody, not the rows loaded so far', async () => {
    counts = { received: 34, sent: 0, total_friends: 57 };
    open();

    expect(await screen.findByRole('tab', { name: /57/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /34/ })).toBeInTheDocument();
  });

  it('searches the whole list on the server and can still load more', async () => {
    answer = (query) => {
      if (query.get('cursor')) return page([row(8, 'Corkery', 'accepted')]);
      return query.get('search') ? page([row(7, 'Cormac', 'accepted')], 'next') : page([row(1, 'Alice', 'accepted')]);
    };
    open();
    await screen.findByRole('link', { name: 'Alice' });
    await userEvent.type(screen.getByRole('searchbox'), 'cor');

    expect(await screen.findByRole('link', { name: 'Cormac' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Alice' })).not.toBeInTheDocument();
    await press('Load more');

    expect(await screen.findByRole('link', { name: 'Corkery' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Cormac' })).toBeInTheDocument();
    expect(listsAsked().at(-1)).toEqual({ status: 'accepted', per_page: '20', search: 'cor', cursor: 'next' });
  });

  it('ignores a slow answer for a list that was left', async () => {
    let late: (value: Answer) => void = () => {};
    answer = (query) => (query.get('status') === 'accepted'
      ? new Promise<Answer>((resolve) => { late = resolve; })
      : page([row(3, 'Carol')]));
    open();
    await userEvent.click(await screen.findByRole('tab', { name: /Sent/ }));
    await screen.findByRole('link', { name: 'Carol' });
    await act(async () => late(page([row(1, 'Alice', 'accepted')])));

    expect(screen.getByRole('link', { name: 'Carol' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Alice' })).not.toBeInTheDocument();
  });

  it('shows the last search even when an earlier one answers after it', async () => {
    let late: (value: Answer) => void = () => {};
    answer = (query) => {
      if (query.get('search') === 'co') return new Promise<Answer>((resolve) => { late = resolve; });
      return query.get('search') === 'cork' ? page([row(8, 'Corkery', 'accepted')]) : page([row(1, 'Alice', 'accepted')]);
    };
    open();
    await screen.findByRole('link', { name: 'Alice' });
    await userEvent.type(screen.getByRole('searchbox'), 'co');
    await waitFor(() => expect(listsAsked().at(-1)?.search).toBe('co'));
    await userEvent.type(screen.getByRole('searchbox'), 'rk');
    await screen.findByRole('link', { name: 'Corkery' });
    await act(async () => late(page([row(7, 'Cormac', 'accepted')])));

    expect(screen.getByRole('link', { name: 'Corkery' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Cormac' })).not.toBeInTheDocument();
  });

  it('does not bring back somebody just answered, and moves the keyboard on to the next person', async () => {
    let next: (value: Answer) => void = () => {};
    answer = (query) => (query.get('cursor')
      ? new Promise<Answer>((resolve) => { next = resolve; })
      : page([row(2, 'Bob'), row(5, 'Dara')], 'next'));
    open('/connections?tab=pending_received');
    await screen.findByRole('link', { name: 'Bob' });
    await press('Load more');
    await press('Accept Bob');
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Bob' })).not.toBeInTheDocument());
    expect(screen.getByRole('link', { name: 'Dara' })).toHaveFocus();
    await act(async () => next(page([row(2, 'Bob'), row(6, 'Dora')])));

    expect(await screen.findByRole('link', { name: 'Dora' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Bob' })).not.toBeInTheDocument();
  });

  it('declines through the call that tells the person who asked, once confirmed', async () => {
    open('/connections?tab=pending_received');
    await screen.findByRole('link', { name: 'Bob' });
    await press('Decline Bob');
    expect(await screen.findByText(/Bob will be told that you declined/)).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
    await pressInDialog('Decline');

    await waitFor(() => expect(post).toHaveBeenCalledWith('/v2/connections/2/decline', {}));
    expect(remove).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Bob' })).not.toBeInTheDocument());
  });

  it('asks before disconnecting, and does nothing when the member thinks better of it', async () => {
    open();
    await screen.findByRole('link', { name: 'Alice' });
    await press('Disconnect Alice');
    await pressInDialog('Cancel');
    expect(remove).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'Alice' })).toBeInTheDocument();

    await press('Disconnect Alice');
    await pressInDialog('Remove connection');
    await waitFor(() => expect(remove).toHaveBeenCalledWith('/v2/connections/1?expected_status=accepted'));
  });

  it('accepts a request, and cancels one only while it is still a request', async () => {
    const { unmount } = open('/connections?tab=pending_received');
    await screen.findByRole('link', { name: 'Bob' });
    await press('Accept Bob');
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(post).toHaveBeenCalledWith('/v2/connections/2/accept', {});
    expect(get.mock.calls.filter(([url]) => url === '/v2/connections/pending')).toHaveLength(2);
    unmount();

    open('/connections?tab=pending_sent');
    await screen.findByRole('link', { name: 'Carol' });
    await press('Cancel Request Carol');
    await waitFor(() => expect(remove).toHaveBeenCalledWith('/v2/connections/3?expected_status=pending'));
  });

  it('shows how things stand now when the other person got there first', async () => {
    remove.mockResolvedValue({ success: false, error: 'It was answered already.', code: 'CONNECTION_STATE_CHANGED' });
    open('/connections?tab=pending_sent');
    await screen.findByRole('link', { name: 'Carol' });
    answer = () => page([]);
    await press('Cancel Request Carol');

    expect(await screen.findByText('No sent requests')).toBeInTheDocument();
    expect(toast.error).toHaveBeenCalledWith('It was answered already.');
  });

  it('brings the next requests when all the ones on screen are answered', async () => {
    answer = (query) => (query.get('cursor') ? page([row(9, 'Dara')]) : page([row(2, 'Bob')], 'next'));
    open('/connections?tab=pending_received');
    await screen.findByRole('link', { name: 'Bob' });
    await press('Accept Bob');

    expect(await screen.findByRole('link', { name: 'Dara' })).toBeInTheDocument();
    expect(screen.queryByText('No pending requests')).not.toBeInTheDocument();
  });

  it('offers a message only where members can message each other', async () => {
    const { unmount } = open();
    expect(await screen.findByRole('link', { name: 'Message Alice' })).toHaveAttribute('href', '/test/messages/new/101');
    unmount();

    off.add('direct_messaging');
    open();
    await screen.findByRole('link', { name: 'Alice' });
    expect(screen.queryByRole('link', { name: 'Message Alice' })).not.toBeInTheDocument();
  });

  it('says a list could not be loaded instead of saying it is empty, and tries again', async () => {
    const working = answer;
    answer = () => { throw new Error('Network error'); };
    open();
    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't load your connections.");
    expect(screen.queryByText('No connections yet')).not.toBeInTheDocument();

    answer = working;
    await press(/Try again/i);
    expect(await screen.findByRole('link', { name: 'Alice' })).toBeInTheDocument();
  });

  it('keeps the rows, and the button, when the next page fails', async () => {
    answer = (query) => (query.get('cursor') ? { success: false } : page([row(1, 'Alice', 'accepted')], 'next'));
    open();
    await screen.findByRole('link', { name: 'Alice' });
    await press('Load more');

    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't load your connections.");
    expect(screen.getByRole('link', { name: 'Alice' })).toBeInTheDocument();
    answer = () => page([row(4, 'Dora', 'accepted')]);
    await press('Load more');
    expect(await screen.findByRole('link', { name: 'Dora' })).toBeInTheDocument();
  });

  it('sends a member with no connections to the member list', async () => {
    answer = () => page([]);
    open();
    expect(await screen.findByText('No connections yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Find Members/i })).toHaveAttribute('href', '/test/members');
  });
});
