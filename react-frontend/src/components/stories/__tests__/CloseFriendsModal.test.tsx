// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Tests for the close friends list editor.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@/test/test-utils';
import { api } from '@/lib/api';

vi.mock('@/lib/api', () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
    upload: vi.fn(),
  },
}));

const mockToast = {
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
};

vi.mock('@/contexts', () => ({
  useToast: vi.fn(() => mockToast),
  useTheme: () => ({ resolvedTheme: 'light', toggleTheme: vi.fn(), theme: 'system', setTheme: vi.fn() }),
  useNotifications: () => ({ unreadCount: 0, counts: {}, notifications: [], markAsRead: vi.fn(), markAllAsRead: vi.fn(), hasMore: false, loadMore: vi.fn(), isLoading: false, refresh: vi.fn() }),
  usePusher: () => ({ channel: null, isConnected: false }),
  usePusherOptional: () => null,
  useCookieConsent: () => ({ consent: null, showBanner: false, openPreferences: vi.fn(), resetConsent: vi.fn(), saveConsent: vi.fn(), hasConsent: vi.fn(() => true), updateConsent: vi.fn() }),
  readStoredConsent: () => null,
  useMenuContext: () => ({ headerMenus: [], mobileMenus: [], hasCustomMenus: false }),
  useFeature: vi.fn(() => true),
  useModule: vi.fn(() => true),
  useAuth: () => ({ user: { id: 1, name: 'Test User' }, isAuthenticated: true, login: vi.fn(), logout: vi.fn(), register: vi.fn(), updateUser: vi.fn(), refreshUser: vi.fn(), status: 'idle', error: null }),
  useTenant: () => ({ tenant: { id: 2, name: 'Test', slug: 'test', tagline: null }, branding: { name: 'Test', logo_url: null }, tenantSlug: 'test', tenantPath: (p: string) => '/test' + p, isLoading: false, hasFeature: vi.fn(() => true), hasModule: vi.fn(() => true) }),
}));

vi.mock('@/lib/logger', () => ({
  logError: vi.fn(),
}));

vi.mock('@/lib/compress-image', () => ({
  compressImage: vi.fn(async (file: File) => file),
}));

vi.mock('@/lib/motion', async () => {
  const actual = await vi.importActual<typeof import('@/lib/motion')>('@/lib/motion');
  return {
    ...actual,
    motion: {
      ...actual.motion,
      div: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => {
        const htmlProps: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(props)) {
          if (!['initial', 'animate', 'exit', 'transition', 'variants', 'whileHover', 'whileTap', 'layout'].includes(k)) {
            htmlProps[k] = v;
          }
        }
        return <div {...htmlProps}>{children}</div>;
      },
    },
    AnimatePresence: ({ children }: React.PropsWithChildren) => <>{children}</>,
  };
});

import { CloseFriendsModal } from '../CloseFriendsModal';

const friendsPayload = [
  { friend_id: 11, first_name: 'Aoife', last_name: 'Byrne', name: 'Aoife', avatar_url: null },
];
const connectionsPayload = [
  { connection_id: 1, user: { id: 11, name: 'Aoife', first_name: 'Aoife', avatar_url: null } },
  { connection_id: 2, user: { id: 12, name: 'Brian', first_name: 'Brian', avatar_url: null } },
  { connection_id: 3, user: { id: 13, name: 'Ciara', first_name: 'Ciara', avatar_url: null } },
];

function mockLoad() {
  vi.mocked(api.get).mockImplementation((async (url: string) => {
    if (url.startsWith('/v2/stories/close-friends')) return { success: true, data: friendsPayload };
    return { success: true, data: connectionsPayload, meta: { has_more: false } };
  }) as unknown as typeof api.get);
}

describe('CloseFriendsModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockLoad();
  });

  it('shows who is on the list and which connections can be added, first names only', async () => {
    const onCountChange = vi.fn();
    render(<CloseFriendsModal isOpen onClose={vi.fn()} onCountChange={onCountChange} />);

    expect(await screen.findByText('On your list (1)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove Aoife from close friends' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add Brian to close friends' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add Ciara to close friends' })).toBeInTheDocument();
    // Someone already on the list is not offered again, and no surname is shown.
    expect(screen.queryByRole('button', { name: 'Add Aoife to close friends' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Byrne/)).not.toBeInTheDocument();
    expect(onCountChange).toHaveBeenLastCalledWith(1);
    expect(api.get).toHaveBeenCalledWith(expect.stringContaining('/v2/connections?status=accepted&per_page=100'));
  });

  it('adds a connection to the list', async () => {
    vi.mocked(api.post).mockResolvedValue({ success: true });
    const onCountChange = vi.fn();
    render(<CloseFriendsModal isOpen onClose={vi.fn()} onCountChange={onCountChange} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Add Brian to close friends' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/v2/stories/close-friends', { friend_id: 12 }));
    expect(await screen.findByText('On your list (2)')).toBeInTheDocument();
    expect(onCountChange).toHaveBeenLastCalledWith(2);
  });

  it('removes someone from the list', async () => {
    vi.mocked(api.delete).mockResolvedValue({ success: true });
    const onCountChange = vi.fn();
    render(<CloseFriendsModal isOpen onClose={vi.fn()} onCountChange={onCountChange} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Remove Aoife from close friends' }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/v2/stories/close-friends/11'));
    expect(await screen.findByText('Nobody is on your list yet.')).toBeInTheDocument();
    expect(onCountChange).toHaveBeenLastCalledWith(0);
  });

  it('says so when a change could not be saved', async () => {
    vi.mocked(api.post).mockResolvedValue({ success: false, error: 'nope' });
    render(<CloseFriendsModal isOpen onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add Brian to close friends' }));
    expect(await screen.findByText("We couldn't update your list. Please try again.")).toBeInTheDocument();
    expect(screen.getByText('On your list (1)')).toBeInTheDocument();
  });

  it('filters by name', async () => {
    render(<CloseFriendsModal isOpen onClose={vi.fn()} />);
    const search = await screen.findByRole('searchbox', { name: 'Search by name' });
    fireEvent.change(search, { target: { value: 'cia' } });
    expect(screen.getByRole('button', { name: 'Add Ciara to close friends' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add Brian to close friends' })).not.toBeInTheDocument();
  });

  it('offers a retry when the list cannot load', async () => {
    vi.mocked(api.get).mockResolvedValueOnce({ success: false, error: 'down' });
    render(<CloseFriendsModal isOpen onClose={vi.fn()} />);
    expect(await screen.findByText("We couldn't load your list. Please try again.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('On your list (1)')).toBeInTheDocument();
  });

  it('Done closes it', async () => {
    const onClose = vi.fn();
    render(<CloseFriendsModal isOpen onClose={onClose} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Done' }));
    expect(onClose).toHaveBeenCalled();
  });
});
