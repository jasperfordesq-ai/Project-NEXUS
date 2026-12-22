// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/** What the offers and requests page does when things fail, are slow, or the member moves around. */

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryRouter, Link, Outlet, RouterProvider } from 'react-router-dom';

const { toast, config } = vi.hoisted(() => ({ config: { 'listing.enable_favourites': true }, toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

vi.mock('@/lib/api', () => ({
  api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
  tokenManager: { getTenantId: vi.fn() },
}));
vi.mock('@/contexts/AuthContext', () => {
  const auth = { user: { id: 1, first_name: 'Test' }, isAuthenticated: true };
  return { useAuth: () => auth };
});
vi.mock('@/contexts/TenantContext', () => {
  const tenant = {
    tenant: { id: 2, name: 'Test', slug: 'test' }, tenantPath: (p: string) => p, hasFeature: () => true, hasModule: () => true,
    listingConfig: config,
  };
  return { useTenant: () => tenant };
});
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => toast }));
vi.mock('@/lib/logger', () => ({ logError: vi.fn() }));
vi.mock('@/components/seo', () => ({ PageMeta: () => null }));
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => false }));
const map = vi.hoisted(() => ({ enabled: false }));
vi.mock('@/lib/map-config', () => ({ get MAPS_ENABLED() { return map.enabled; } }));
vi.mock('@/components/location/EntityMapView', () => ({ EntityMapView: () => <div data-testid="map" /> }));

import { api } from '@/lib/api';
import { ListingsPage } from './ListingsPage';
import { forgetListings } from './listingsBrowse';

type Reply = Awaited<ReturnType<typeof api.get>>;

const items = (from: number, count: number, type = 'offer') => Array.from({ length: count }, (_, i) => ({
  id: from + i, title: `Item ${from + i}`, description: 'Words.', type, status: 'active',
  created_at: '2026-08-01T00:00:00Z', is_favorited: false, user: { id: 9, name: 'Sofia' },
}));
const page = (data: unknown[], meta = {}) => ({ success: true, data, meta }) as unknown as Reply;
const failed = { success: false, code: 'HTTP_500', error: 'no' } as unknown as Reply;

/** Answers for /v2/listings, one per request; other endpoints are empty. */
let onListings: (url: string) => Reply | Promise<Reply>;
const listingCalls = () => vi.mocked(api.get).mock.calls.map(([url]) => url).filter((url) => url.startsWith('/v2/listings?'));
const cards = () => screen.getAllByTestId('listing-card');

function open(at = '/listings') {
  const router = createMemoryRouter([{
    element: <><Link to="/listings">Menu link</Link><Outlet /></>,
    children: [{ path: '/listings', element: <ListingsPage /> }, { path: '/listings/:id', element: <p>Detail</p> }],
  }], { initialEntries: [at] });
  render(<RouterProvider router={router} />);
  return router;
}

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  forgetListings();
  map.enabled = false;
  config['listing.enable_favourites'] = true;
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  onListings = () => page(items(1, 2), { total_items: 2 });
  vi.mocked(api.get).mockImplementation(((url: string) =>
    Promise.resolve(url.startsWith('/v2/listings?') ? onListings(url) : page([]))) as typeof api.get);
});

describe('saving', () => {
  it('takes the heart back and says so when the server refuses, without claiming it was saved', async () => {
    vi.mocked(api.post).mockResolvedValue(failed);
    open();
    const card = (await screen.findAllByTestId('listing-card'))[0]!;
    fireEvent.click(within(card).getByRole('button', { name: 'Save for later' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toast.success).not.toHaveBeenCalled();
    expect(within(card).getByRole('button', { name: 'Save for later' })).toBeInTheDocument();
  });
});

describe('saving turned off by the community', () => {
  it('shows no heart', async () => {
    config['listing.enable_favourites'] = false;
    open();
    await screen.findAllByTestId('listing-card');
    expect(screen.queryByRole('button', { name: 'Save for later' })).toBeNull();
  });
});

describe('load more', () => {
  it('keeps the button, explains, and works on the next try', async () => {
    let fail = true;
    onListings = (url) => !url.includes('cursor=') ? page(items(1, 2), { has_more: true, cursor: 'c1', total_items: 4 })
      : fail ? failed : page(items(2, 3), { has_more: false, total_items: 4 });
    open();
    fireEvent.click(await screen.findByRole('button', { name: /Load more/ }));

    expect(await screen.findByText("We couldn't load more offers and requests. Please try again.")).toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: /Load more/ }));

    // Item 2 came back twice: it is shown once.
    await waitFor(() => expect(cards()).toHaveLength(4));
    expect(screen.queryByText(/couldn't load more/)).toBeNull();
  });

  it('does not ask again and again by itself when the map cannot load the rest', async () => {
    map.enabled = true;
    onListings = (url) => url.includes('cursor=') ? failed : page(items(1, 2), { has_more: true, cursor: 'c1' });
    open('/listings?view=map');
    await waitFor(() => expect(listingCalls().some((url) => url.includes('cursor='))).toBe(true));
    await act(() => new Promise((done) => setTimeout(done, 100)));
    expect(listingCalls().filter((url) => url.includes('cursor='))).toHaveLength(1);
  });
});

describe('the address and the filters', () => {
  it('clears the filters when the menu link to the page is used', async () => {
    const router = open('/listings?type=offer&q=bread&sort=newest');
    await screen.findAllByTestId('listing-card');
    fireEvent.click(screen.getByText('Menu link'));

    await waitFor(() => expect(listingCalls().slice(-1)[0]).not.toMatch(/type=|q=|sort=/));
    expect(router.state.location.search).toBe('');
    expect(screen.getByPlaceholderText(/Search by title/)).toHaveValue('');
  });

  it('puts the filters back when the member goes back after that', async () => {
    const router = open('/listings?type=offer');
    await screen.findAllByTestId('listing-card');
    fireEvent.click(screen.getByText('Menu link'));
    await waitFor(() => expect(router.state.location.search).toBe(''));
    await act(() => router.navigate(-1));
    await waitFor(() => expect(listingCalls().slice(-1)[0]).toContain('type=offer'));
    expect(router.state.location.search).toBe('?type=offer');
  });

  it('keeps every letter typed in the search box', async () => {
    const router = open();
    await screen.findAllByTestId('listing-card');
    const box = screen.getByPlaceholderText(/Search by title/);
    for (const value of ['b', 'br', 'bre', 'brea', 'bread']) fireEvent.change(box, { target: { value } });
    await waitFor(() => expect(listingCalls().slice(-1)[0]).toContain('q=bread'));
    expect(box).toHaveValue('bread');
    expect(router.state.location.search).toBe('?q=bread');
  });
});

describe('waiting for new results', () => {
  it('shows it is working and marks the old results as out of date', async () => {
    let answer: (reply: Reply) => void = () => {};
    onListings = (url) => url.includes('q=slow') ? new Promise<Reply>((resolve) => { answer = resolve; }) : page(items(1, 2));
    open();
    await screen.findAllByTestId('listing-card');
    fireEvent.change(screen.getByPlaceholderText(/Search by title/), { target: { value: 'slow' } });

    const grid = document.querySelector('[data-listings-grid]')!;
    await waitFor(() => expect(grid).toHaveAttribute('aria-busy', 'true'));
    expect(screen.getByTestId('listings-refreshing')).toHaveTextContent('Finding offers and requests');

    await act(async () => answer(page(items(50, 1))));
    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(screen.queryByTestId('listings-refreshing')).toBeNull();
  });
});

describe('coming back from an offer', () => {
  it('shows everything that was loaded, at the same place, without asking again', async () => {
    onListings = (url) => url.includes('cursor=') ? page(items(3, 2), { total_items: 4 })
      : page(items(1, 2), { has_more: true, cursor: 'c1', total_items: 4 });
    const router = open('/listings?type=offer');
    fireEvent.click(await screen.findByRole('button', { name: /Load more/ }));
    await waitFor(() => expect(cards()).toHaveLength(4));
    Object.defineProperty(window, 'scrollY', { value: 1234, configurable: true });
    const asked = listingCalls().length;

    fireEvent.click(screen.getByRole('link', { name: 'Details for Item 4' }));
    await screen.findByText('Detail');
    await act(() => router.navigate(-1));

    expect(cards()).toHaveLength(4);
    await waitFor(() => expect(window.scrollTo).toHaveBeenCalledWith(0, 1234));
    expect(listingCalls()).toHaveLength(asked);
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
  });

  it('loads afresh when the page is opened from a link instead', async () => {
    open();
    await screen.findAllByTestId('listing-card');
    fireEvent.click(screen.getByRole('link', { name: 'Details for Item 1' }));
    await screen.findByText('Detail');
    const asked = listingCalls().length;
    fireEvent.click(screen.getByText('Menu link'));
    await waitFor(() => expect(listingCalls().length).toBeGreaterThan(asked));
  });
});
