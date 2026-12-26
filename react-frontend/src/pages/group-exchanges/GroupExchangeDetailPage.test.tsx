// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Tests for GroupExchangeDetailPage
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@/test/test-utils';

vi.mock('@/lib/api', () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));
import { api } from '@/lib/api';

// Stable toast spies so a test can assert success vs error fired (the component
// stores the toast object in a ref, so each handler call uses the same instance).
const { toastSuccessSpy, toastErrorSpy } = vi.hoisted(() => ({
  toastSuccessSpy: vi.fn(),
  toastErrorSpy: vi.fn(),
}));

vi.mock('@/contexts', () => ({
  useAuth: vi.fn(() => ({
    user: { id: 1, first_name: 'Alice', name: 'Alice Organizer' },
    isAuthenticated: true,
  })),
  useTenant: vi.fn(() => ({
    tenant: { id: 2, slug: 'test' },
    tenantPath: (p: string) => `/test${p}`,
    hasFeature: vi.fn(() => true),
  })),
  useToast: vi.fn(() => ({ success: toastSuccessSpy, error: toastErrorSpy, info: vi.fn() })),
  ToastProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,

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

vi.mock('@/contexts/ToastContext', () => ({
  useToast: vi.fn(() => ({ success: toastSuccessSpy, error: toastErrorSpy, info: vi.fn() })),
  ToastProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('@/hooks', () => ({ usePageTitle: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logError: vi.fn() }));
vi.mock(import('@/lib/helpers'), async (importOriginal) => ({
  ...(await importOriginal()),
  resolveAvatarUrl: vi.fn((url) => url || '/default-avatar.png'),
  resolveThumbnailUrl: vi.fn((url) => url || null),
  cn: (...classes: unknown[]) => classes.filter(Boolean).join(' '),
}));

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useParams: () => ({ id: '1' }),
    useNavigate: () => vi.fn(),
  };
});

vi.mock('@/lib/motion', async () => {
  const { framerMotionMock } = await import('@/test/mocks');
  return framerMotionMock;
});

vi.mock('@/components/ui', async () => (await import('@/test/uiMock')).uiMock);

vi.mock('@/components/navigation', () => ({
  Breadcrumbs: ({ items }: { items: { label: string }[] }) => (
    <nav>{items.map((i) => <span key={i.label}>{i.label}</span>)}</nav>
  ),
}));

vi.mock('@/components/feedback', () => ({
  LoadingScreen: ({ message }: { message: string }) => <div data-testid="loading-screen">{message}</div>,
  EmptyState: ({ title, description }: { title: string; description?: string }) => (
    <div data-testid="empty-state">
      <h2>{title}</h2>
      {description && <p>{description}</p>}
    </div>
  ),
}));

import { GroupExchangeDetailPage } from './GroupExchangeDetailPage';

const mockGroupExchange = {
  id: 1,
  title: 'Community Skills Swap',
  description: 'A group exchange for community skills',
  status: 'pending_participants',
  organizer_id: 1,
  organizer_name: 'Alice Organizer',
  organizer_avatar: null,
  split_type: 'equal',
  total_hours: 6,
  participants: [
    { user_id: 1, user_name: 'Alice Organizer', avatar: null, role: 'provider', hours: 3, weight: 1, confirmed: false },
    { user_id: 2, user_name: 'Bob Receiver', avatar: null, role: 'receiver', hours: 3, weight: 1, confirmed: false },
  ],
  created_at: '2026-01-15T10:00:00Z',
};

describe('GroupExchangeDetailPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.get).mockResolvedValue({ success: true, data: mockGroupExchange });
    vi.mocked(api.post).mockResolvedValue({ success: true });
    vi.mocked(api.put).mockResolvedValue({ success: true });
    vi.mocked(api.delete).mockResolvedValue({ success: true });
  });

  it('sends the displayed terms and reloads a refusal without retrying consent', async () => {
    vi.mocked(api.get).mockResolvedValueOnce({ success: true, data: { ...mockGroupExchange, status: 'pending_confirmation', terms_token: 'seen' } });
    vi.mocked(api.get).mockResolvedValue({ success: true, data: { ...mockGroupExchange, status: 'pending_confirmation', total_hours: 8, terms_token: 'fresh' } });
    vi.mocked(api.post).mockResolvedValueOnce({ success: false, error: 'Terms changed' } as never);
    render(<GroupExchangeDetailPage />);
    fireEvent.click(await screen.findByRole('button', { name: /confirm my hours/i }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/v2/group-exchanges/1/confirm', { terms_token: 'seen' }));
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(toastSuccessSpy).not.toHaveBeenCalled();
  });

  it('shows an error toast (not a fake success) when an action request fails', async () => {
    // Regression: handlers did `await api.X(...)` WITHOUT capturing the response,
    // then unconditionally showed a success toast and reloaded/navigated. Since
    // api.X resolves { success: false } on a 4xx without throwing, a failed action
    // reported a fake success. Here we exercise the "Start Exchange" path.
    vi.mocked(api.post).mockResolvedValue({ success: false, error: 'Not allowed' } as never);

    render(<GroupExchangeDetailPage />);
    const startBtn = await screen.findByRole('button', { name: /start/i });
    fireEvent.click(startBtn);

    await waitFor(() => expect(toastErrorSpy).toHaveBeenCalled());
    expect(toastSuccessSpy).not.toHaveBeenCalled();
  });

  it('Start Exchange hits the dedicated /start action endpoint', async () => {
    // Regression F2: "Start" used to PUT {status}, which the update allow-list
    // silently drops — the exchange was stuck in draft forever. It must POST to the
    // dedicated /start action instead.
    render(<GroupExchangeDetailPage />);
    const startBtn = await screen.findByRole('button', { name: /start/i });
    fireEvent.click(startBtn);

    await waitFor(() => expect(api.post).toHaveBeenCalled());
    expect(vi.mocked(api.post).mock.calls[0][0]).toMatch(/\/group-exchanges\/1\/start$/);
    // status transitions never go through PUT.
    expect(api.put).not.toHaveBeenCalled();
  });

  it('renders the hour-split breakdown from a flat calculated_split list', async () => {
    // Regression F5: the page expected a nested provider→receiver map, but the
    // backend returns a flat per-participant list — the old code rendered garbage.
    vi.mocked(api.get).mockResolvedValue({
      success: true,
      data: {
        ...mockGroupExchange,
        calculated_split: [
          { user_id: 1, role: 'provider', hours: 3 },
          { user_id: 2, role: 'receiver', hours: 3 },
        ],
      },
    });

    render(<GroupExchangeDetailPage />);
    // The summary section only renders when buildSplitRows() returns rows.
    await waitFor(() => {
      expect(screen.getByText('What everyone will earn or pay')).toBeInTheDocument();
    });
  });

  it('shows loading screen initially', () => {
    vi.mocked(api.get).mockImplementation(() => new Promise(() => {}));
    render(<GroupExchangeDetailPage />);
    expect(screen.getByTestId('loading-screen')).toBeInTheDocument();
  });

  it('renders group exchange title after load', async () => {
    render(<GroupExchangeDetailPage />);
    await waitFor(() => {
      expect(screen.getAllByText('Community Skills Swap').length).toBeGreaterThanOrEqual(1);
    });
  });

  // AWID: "attractive visuals". The page opened with plain text; it now opens
  // with a cover in the exchange's own colour, the same wherever it appears.
  it("opens with a cover in the exchange's own colour", async () => {
    render(<GroupExchangeDetailPage />);
    const cover = await screen.findByTestId('group-exchange-detail-cover');
    const { colourForSeed, paletteFor } = await import('@/lib/categoryColours');
    const { coverSeed } = await import('@/lib/coverSeeds');
    expect(cover).toHaveAttribute('aria-hidden', 'true');
    expect(cover.getAttribute('data-colour')).toBe(colourForSeed(coverSeed.groupExchange(1), paletteFor(null)));
  });

  it('renders organizer name', async () => {
    render(<GroupExchangeDetailPage />);
    await waitFor(() => {
      expect(screen.getAllByText(/Alice Organizer/i).length).toBeGreaterThanOrEqual(1);
    });
  });

  it('renders participant names in participants table', async () => {
    render(<GroupExchangeDetailPage />);
    await waitFor(() => {
      expect(screen.getAllByText(/Bob Receiver/i).length).toBeGreaterThanOrEqual(1);
    });
  });

  // AWID accessibility report item 16 (30 Oct 2026): it was not explained what
  // happens once everyone has confirmed, or whether the platform makes a meeting link.
  it('explains what happens next while the exchange is in progress, and not once it is done', async () => {
    vi.mocked(api.get).mockResolvedValue({ success: true, data: { ...mockGroupExchange, status: 'pending_confirmation' } });
    const { unmount } = render(<GroupExchangeDetailPage />);
    expect(await screen.findByRole('heading', { name: 'What happens next' })).toBeInTheDocument();
    expect(screen.getByText(/does not create a meeting link/)).toBeInTheDocument();
    expect(screen.getByText(/time credits move between members/)).toBeInTheDocument();
    unmount();

    vi.mocked(api.get).mockResolvedValue({ success: true, data: { ...mockGroupExchange, status: 'completed', completed_at: '2026-10-30T10:00:00Z' } });
    render(<GroupExchangeDetailPage />);
    await screen.findAllByText('Community Skills Swap');
    expect(screen.queryByRole('heading', { name: 'What happens next' })).toBeNull();
  });

  it('shows empty state on API error', async () => {
    vi.mocked(api.get).mockRejectedValue(new Error('Not found'));
    render(<GroupExchangeDetailPage />);
    await waitFor(() => {
      expect(screen.getByTestId('empty-state')).toBeInTheDocument();
    });
  });

  it('renders split type information', async () => {
    render(<GroupExchangeDetailPage />);
    await waitFor(() => {
      // An exchange made before the new kinds existed ('equal') is shown by its name.
      expect(screen.getAllByText('Share equally').length).toBeGreaterThanOrEqual(1);
    });
  });

  it('renders total hours', async () => {
    render(<GroupExchangeDetailPage />);
    await waitFor(() => {
      expect(screen.getByText('6')).toBeInTheDocument();
    });
  });
  describe('what everyone will earn or pay', () => {
    const neutral = {
      ...mockGroupExchange,
      status: 'pending_confirmation',
      split_type: 'workshop',
      total_hours: 2,
      community_fund_hours: 6,
      participants: [
        { id: 11, user_id: 1, user_name: 'Alice Organizer', user_avatar: null, role: 'receiver', hours: 2, weight: 1, confirmed: false },
        { id: 12, user_id: 2, user_name: 'Mary Byrne', user_avatar: null, role: 'provider', hours: 2, weight: 1, confirmed: true },
        { id: 13, user_id: 3, user_name: 'Tom Archer', user_avatar: null, role: 'receiver', hours: 2, weight: 1, confirmed: true },
      ],
      calculated_split: [
        { user_id: 2, role: 'provider', hours: 2 },
        { user_id: 1, role: 'receiver', hours: 2 },
        { user_id: 3, role: 'receiver', hours: 2 },
      ],
    };

    it('tells the signed-in member what they will pay, beside the confirm button', async () => {
      vi.mocked(api.get).mockResolvedValue({ success: true, data: neutral });
      render(<GroupExchangeDetailPage />);

      expect(await screen.findByText('You will pay 2 hours')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /confirm my hours/i })).toBeInTheDocument();
    });

    it('tells a member who gives time what they will earn', async () => {
      vi.mocked(api.get).mockResolvedValue({
        success: true,
        data: {
          ...neutral,
          participants: [
            { ...neutral.participants[0], role: 'provider' },
            { ...neutral.participants[1], role: 'receiver' },
            neutral.participants[2],
          ],
          calculated_split: [
            { user_id: 1, role: 'provider', hours: 1.5 },
            { user_id: 2, role: 'receiver', hours: 2 },
            { user_id: 3, role: 'receiver', hours: 2 },
          ],
        },
      });
      render(<GroupExchangeDetailPage />);

      expect(await screen.findByText('You will earn 1.5 hours')).toBeInTheDocument();
    });

    it('lists a line for each person, the community fund and the totals', async () => {
      vi.mocked(api.get).mockResolvedValue({ success: true, data: neutral });
      render(<GroupExchangeDetailPage />);

      expect(await screen.findByText('What everyone will earn or pay')).toBeInTheDocument();
      expect(screen.getByText('Mary Byrne earns 2 hours')).toBeInTheDocument();
      expect(screen.getByText('Alice Organizer pays 2 hours')).toBeInTheDocument();
      expect(screen.getByText('Tom Archer pays 2 hours')).toBeInTheDocument();
      expect(screen.getByText('6 hours go to the community time fund')).toBeInTheDocument();
      expect(
        screen.getByText('4 hours paid · 2 hours earned · 6 hours to the community time fund'),
      ).toBeInTheDocument();
      expect(screen.getAllByText('Workshop or class').length).toBeGreaterThanOrEqual(1);
    });

    it('does not show a fund line when nothing goes to the fund', async () => {
      vi.mocked(api.get).mockResolvedValue({
        success: true,
        data: { ...neutral, split_type: 'equal', community_fund_hours: 0 },
      });
      render(<GroupExchangeDetailPage />);

      await screen.findByText('Mary Byrne earns 2 hours');
      expect(screen.queryByText(/community time fund/)).not.toBeInTheDocument();
    });

    it('never shows the words provider, receiver or transfer', async () => {
      vi.mocked(api.get).mockResolvedValue({ success: true, data: neutral });
      render(<GroupExchangeDetailPage />);

      await screen.findByText('Mary Byrne earns 2 hours');
      expect(document.body.textContent).not.toMatch(/provider|receiver|transfer/i);
      expect(screen.getAllByText('Giving time').length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText('Receiving time').length).toBeGreaterThanOrEqual(1);
    });

    it('shows no "you will" line to someone who is not taking part', async () => {
      vi.mocked(api.get).mockResolvedValue({
        success: true,
        data: { ...neutral, participants: neutral.participants.filter((p) => p.user_id !== 1) },
      });
      render(<GroupExchangeDetailPage />);

      await screen.findByText('Mary Byrne earns 2 hours');
      expect(screen.queryByText(/You will (earn|pay)/)).not.toBeInTheDocument();
    });
  });

  describe('when somebody asked for a coordinator to look over their exchanges', () => {
    const draft = { ...mockGroupExchange, status: 'draft', broker_notes: null, coordinator_decision: null };
    const waiting = { ...draft, status: 'pending_broker' };
    const refused = { ...draft, status: 'cancelled', coordinator_decision: 'refused', broker_notes: 'The hours look wrong.' };
    const forSomeoneElse = <T extends object>(exchange: T) => ({ ...exchange, organizer_id: 2, organizer_name: 'Bob Receiver' });
    const show = (data: object) => {
      vi.mocked(api.get).mockResolvedValue({ success: true, data });
      return render(<GroupExchangeDetailPage />);
    };

    it('tells the organiser it is waiting, and still lets them change or cancel it', async () => {
      show(waiting);
      expect(await screen.findByRole('heading', { name: 'Waiting for a coordinator' })).toBeInTheDocument();
      expect(screen.getByText(/^Someone in this exchange asked for a coordinator to look over their exchanges\./)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Add Participants' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Remove Bob Receiver' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Cancel Exchange' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /start exchange|confirm my hours|complete exchange/i })).toBeNull();
    });

    it('tells everyone else there is nothing to do, without saying that somebody asked', async () => {
      show(forSomeoneElse(waiting));
      expect(await screen.findByText(/There is nothing you need to do yet/)).toBeInTheDocument();
      expect(screen.queryByText(/Someone in this exchange/)).toBeNull();
      expect(screen.queryByRole('button', { name: /add participants|confirm my hours|cancel exchange/i })).toBeNull();
    });

    it('tells the organiser when it cannot be approved as it is now', async () => {
      show({ ...waiting, waiting_problem: 'Add at least one person receiving time.' });
      expect(await screen.findByText('Add at least one person receiving time.')).toBeInTheDocument();
    });

    it('always says before the start that a coordinator may read it first', async () => {
      show(draft);
      expect(await screen.findByText(/If anyone in it has asked for a coordinator/)).toBeInTheDocument();
    });

    it.each([
      ['pending_broker', /now waiting for a coordinator/],
      ['pending_confirmation', /^Exchange started$/],
    ])('says what happened when starting answers %s', async (status, message) => {
      vi.mocked(api.post).mockResolvedValue({ success: true, data: { ...draft, status } });
      show(draft);
      fireEvent.click(await screen.findByRole('button', { name: 'Start Exchange' }));
      await waitFor(() => expect(toastSuccessSpy).toHaveBeenCalledWith(expect.stringMatching(message)));
    });

    it('says so when a change sends the exchange back to a coordinator', async () => {
      vi.mocked(api.delete).mockResolvedValue({ success: true, data: waiting });
      show(draft);
      fireEvent.click(await screen.findByRole('button', { name: 'Remove Bob Receiver' }));
      await waitFor(() => expect(toastSuccessSpy).toHaveBeenCalledWith('Participant removed', expect.stringMatching(/gone back to a coordinator/)));
    });

    it('does not say so when it was already waiting', async () => {
      vi.mocked(api.delete).mockResolvedValue({ success: true, data: waiting });
      show(waiting);
      fireEvent.click(await screen.findByRole('button', { name: 'Remove Bob Receiver' }));
      await waitFor(() => expect(toastSuccessSpy).toHaveBeenCalledWith('Participant removed', undefined));
    });

    it('gives the organiser the reason when a coordinator did not approve it', async () => {
      show(refused);
      expect(await screen.findByRole('heading', { name: 'A coordinator did not approve this exchange' })).toBeInTheDocument();
      expect(screen.getByText('The hours look wrong.')).toBeInTheDocument();
    });

    it.each([
      ['somebody else', forSomeoneElse(refused)],
      ['the organiser of an approved exchange', { ...refused, coordinator_decision: 'approved' }],
      ['the organiser on a server that sends no decision', { ...refused, coordinator_decision: undefined }],
    ])('shows no refusal to %s', async (_who, data) => {
      show(data);
      expect(await screen.findByRole('heading', { name: 'Exchange Cancelled' })).toBeInTheDocument();
      expect(screen.queryByText(/did not approve/)).toBeNull();
      expect(screen.queryByText('The hours look wrong.')).toBeNull();
    });
  });
});
