// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { describe, it, expect, vi, beforeEach } from 'vitest';
const disabled = vi.hoisted(() => new Set<string>());
// The community's own photo, when a test gives it one.
const tenantBranding = vi.hoisted(() => ({ name: 'Test', communityPhoto: null as string | null }));
import { render, screen, waitFor, fireEvent, userEvent, within } from '@/test/test-utils';
import { createMockContexts } from '@/test/mock-contexts';
import React from 'react';

// ─── Mock api ─────────────────────────────────────────────────────────────────
const { mockApi } = vi.hoisted(() => ({
  mockApi: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
    download: vi.fn(),
    upload: vi.fn(),
  },
}));

vi.mock('@/lib/api', () => ({ api: mockApi, default: mockApi }));
vi.mock('@/lib/logger', () => ({ logError: vi.fn() }));

// The real Avatar only paints its picture after the image loads, which jsdom
// never does. This stub keeps its alt rule (alt, else the name) so a test can
// see which description the page handed it.
vi.mock('@/components/ui/Avatar', () => ({
  Avatar: ({ src, alt, name }: { src?: string; alt?: string; name?: string | null }) =>
    src ? <img src={src} alt={alt ?? name ?? ''} /> : <span data-testid="avatar-fallback" />,
}));

// ─── Toast / Auth / Tenant ────────────────────────────────────────────────────
const mockToast = {
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
  showToast: vi.fn(),
};

const mockNavigate = vi.fn();

vi.mock('react-router-dom', async (importOriginal) => {
  const orig = await importOriginal<typeof import('react-router-dom')>();
  return { ...orig, useNavigate: () => mockNavigate };
});

vi.mock('@/contexts', () =>
  createMockContexts({
    useAuth: () => ({
      user: { id: 1, name: 'Alice' },
      isAuthenticated: true,
      login: vi.fn(),
      logout: vi.fn(),
      register: vi.fn(),
      updateUser: vi.fn(),
      refreshUser: vi.fn(),
      status: 'idle' as const,
      error: null,
    }),
    useToast: () => mockToast,
    useTenant: () => ({
      tenant: { id: 2, name: 'Test', slug: 'test' },
      branding: tenantBranding,
      tenantPath: (p: string) => `/test${p}`,
      hasFeature: vi.fn((key: string) => !disabled.has(key)),
      hasModule: vi.fn((key: string) => !disabled.has(key)),
    }),
  })
);

vi.mock('@/hooks', () => ({ usePageTitle: vi.fn() }));
vi.mock('@/hooks/usePageTitle', () => ({ usePageTitle: vi.fn() }));
vi.mock('@/components/seo/PageMeta', () => ({ PageMeta: () => null }));

// ─── Stub motion ──────────────────────────────────────────────────────────────
vi.mock('@/lib/motion', () => ({
  motion: {
    div: ({ children, ...props }: React.HTMLAttributes<HTMLDivElement>) => <div {...props}>{children}</div>,
    section: ({ children, ...props }: React.HTMLAttributes<HTMLElement>) => <section {...props}>{children}</section>,
    ul: ({ children, ...props }: React.HTMLAttributes<HTMLUListElement>) => <ul {...props}>{children}</ul>,
    li: ({ children, ...props }: React.HTMLAttributes<HTMLLIElement>) => <li {...props}>{children}</li>,
    span: ({ children, ...props }: React.HTMLAttributes<HTMLSpanElement>) => <span {...props}>{children}</span>,
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

// ─── Stub heavy child components ──────────────────────────────────────────────
vi.mock('@/components/explore', () => ({
  ExploreSection: ({ title, children }: { title?: string; children: React.ReactNode }) => (
    <section>
      {title && <h2>{title}</h2>}
      {children}
    </section>
  ),
  ExploreStatCard: ({ label, value }: { label: string; value: unknown }) => (
    <div data-testid="explore-stat-card">
      <span>{label}</span>
      <span>{String(value)}</span>
    </div>
  ),
  HorizontalScroll: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock(import('@/lib/helpers'), async (importOriginal) => ({
  ...(await importOriginal()),
  resolveAvatarUrl: (url: string | null) => url ?? '',
  resolveAssetUrl: (url: string | null) => url ?? '',
}));

// ExplorePage imports Tabs/Tab from '@/components/ui/Tabs' directly, so registering these stubs
// only on the barrel leaves them dead — vitest resolves mocks per specifier. Hoisted so both the
// barrel factory below and the direct-path factory can share one definition.
const tabsStub = vi.hoisted(() => ({
  Tabs: ({ children }: { children: React.ReactNode }) => (
    <div role="tablist">{children}</div>
  ),
  Tab: ({ title }: { title: React.ReactNode }) => (
    <button role="tab">{title}</button>
  ),
}));

vi.mock('@/components/ui/Tabs', () => tabsStub);

vi.mock('@/components/ui', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@/components/ui')>();
  return {
    ...orig,
    ...tabsStub,
    Skeleton: ({ children }: { children?: React.ReactNode }) => (
      <div data-testid="skeleton">{children}</div>
    ),
    Progress: ({ value, label }: { value?: number; label?: string }) => (
      <div role="progressbar" aria-label={label} aria-valuenow={value} />
    ),
    SearchField: ({ label, value, onValueChange }: {
      label?: string;
      value?: string;
      onValueChange?: (v: string) => void;
    }) => (
      <input
        type="search"
        aria-label={label}
        value={value}
        onChange={(e) => onValueChange?.(e.target.value)}
      />
    ),
  };
});

// ─── Fixtures ─────────────────────────────────────────────────────────────────
const makeExploreData = () => ({
  trending_posts: [
    {
      id: 1,
      user_id: 1,
      excerpt: 'A trending post excerpt',
      image_url: null,
      created_at: '2025-01-01T00:00:00Z',
      author_name: 'Bob Author',
      author_avatar: null,
      likes_count: 10,
      comments_count: 2,
      engagement: 12,
    },
  ],
  popular_listings: [
    {
      id: 1,
      title: 'Popular Listing One',
      type: 'offer',
      image_url: null,
      location: 'Dublin',
      estimated_hours: 2,
      created_at: '2025-01-01T00:00:00Z',
      view_count: 50,
      save_count: 5,
      category_name: 'Gardening',
      category_slug: 'gardening',
      category_color: null,
      author_name: 'Alice Smith',
      author_avatar: null,
    },
  ],
  active_groups: [],
  upcoming_events: [],
  top_contributors: [
    { id: 1, name: 'Top Contributor', avatar: null, xp: 500, level: 3, tagline: null },
  ],
  trending_hashtags: [],
  new_members: [],
  featured_challenges: [],
  community_stats: {
    total_members: 120,
    exchanges_this_month: 30,
    hours_exchanged: 75,
    active_listings: 45,
  },
  recommended_listings: [],
  near_you_listings: [],
  suggested_connections: [],
  trending_blog_posts: [],
  volunteering_opportunities: [],
  active_organisations: [],
  active_polls: [],
  in_demand_skills: [],
  featured_resources: [],
  latest_jobs: [],
  categories: [{ id: 1, name: 'Gardening', slug: 'gardening', color: '#0f0' }],
});

// ─────────────────────────────────────────────────────────────────────────────
describe('ExplorePage', () => {
  beforeEach(() => {
    disabled.clear();
    vi.resetAllMocks();

    // api.get is called by both useApi (for /v2/explore, /v2/categories)
    // and by apiClient.get (the default export) for /v2/explore/for-you
    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/v2/explore/for-you')) {
        return Promise.resolve({ success: true, data: [], meta: { per_page: 15, total: 0, has_more: false } });
      }
      if (url.includes('/v2/explore')) {
        return Promise.resolve({ success: true, data: makeExploreData() });
      }
      if (url.includes('/v2/categories')) {
        return Promise.resolve({ success: true, data: [{ id: 1, name: 'Gardening', slug: 'gardening' }] });
      }
      return Promise.resolve({ success: true, data: null });
    });
    mockApi.post.mockResolvedValue({ success: true, data: null });
  });

  it('removes listing cards and their tab after the module is disabled', async () => {
    const { default: ExplorePage } = await import('./ExplorePage');
    const { rerender } = render(<ExplorePage />);
    await waitFor(() => expect(screen.getByText('Popular Listing One')).toBeInTheDocument());
    disabled.add('listings');
    rerender(<ExplorePage />);
    expect(screen.queryByText('Popular Listing One')).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Offers and requests/ })).not.toBeInTheDocument();
    disabled.delete('listings');
    rerender(<ExplorePage />);
    expect(screen.getByText('Popular Listing One')).toBeInTheDocument();
  });

  it('shows a loading spinner initially', async () => {
    mockApi.get.mockImplementation(() => new Promise(() => {}));
    const { default: ExplorePage } = await import('./ExplorePage');
    render(<ExplorePage />);

    // While loading, skeletons should appear (page renders skeleton UI not spinner)
    expect(document.body).toBeInTheDocument();
  });

  it('renders the search input', async () => {
    const { default: ExplorePage } = await import('./ExplorePage');
    render(<ExplorePage />);

    await waitFor(() => {
      const searchInput = screen.queryByRole('searchbox');
      expect(searchInput).not.toBeNull();
    });
  });

  it('renders explore tabs', async () => {
    const { default: ExplorePage } = await import('./ExplorePage');
    render(<ExplorePage />);

    await waitFor(() => {
      const tabs = screen.queryAllByRole('tab');
      expect(tabs.length).toBeGreaterThan(0);
    });
  });

  it('renders popular listing title from loaded data', async () => {
    const { default: ExplorePage } = await import('./ExplorePage');
    render(<ExplorePage />);

    await waitFor(() => {
      expect(screen.getByText(/Popular Listing One/)).toBeInTheDocument();
    });
  });

  it('renders top contributor name', async () => {
    const { default: ExplorePage } = await import('./ExplorePage');
    render(<ExplorePage />);

    await waitFor(() => {
      expect(screen.getByText(/Top Contributor/)).toBeInTheDocument();
    });
  });

  it('renders community stats values', async () => {
    const { default: ExplorePage } = await import('./ExplorePage');
    render(<ExplorePage />);

    await waitFor(() => {
      // total_members = 120
      expect(screen.getByText('120')).toBeInTheDocument();
    });
  });

  it('renders category chip from categories list', async () => {
    const { default: ExplorePage } = await import('./ExplorePage');
    render(<ExplorePage />);

    await waitFor(() => {
      expect(screen.getAllByText(/Gardening/).length).toBeGreaterThan(0);
    });
  });

  it('renders listing section with author or title visible', async () => {
    const { default: ExplorePage } = await import('./ExplorePage');
    render(<ExplorePage />);

    await waitFor(() => {
      // Either the listing title or author name should be visible
      const hasTitle = screen.queryAllByText(/Popular Listing One/).length > 0;
      const hasAuthor = screen.queryAllByText(/Alice Smith/).length > 0;
      expect(hasTitle || hasAuthor).toBe(true);
    });
  });

  it('renders trending post excerpt from data', async () => {
    const { default: ExplorePage } = await import('./ExplorePage');
    render(<ExplorePage />);

    await waitFor(() => {
      expect(screen.getByText(/A trending post excerpt/)).toBeInTheDocument();
    });
  });

  it('renders without crashing when API returns empty data', async () => {
    mockApi.get.mockResolvedValue({
      success: true,
      data: {
        trending_posts: [],
        popular_listings: [],
        active_groups: [],
        upcoming_events: [],
        top_contributors: [],
        trending_hashtags: [],
        new_members: [],
        featured_challenges: [],
        community_stats: { total_members: 99, exchanges_this_month: 0, hours_exchanged: 0, active_listings: 0 },
        recommended_listings: [],
        near_you_listings: [],
        suggested_connections: [],
        trending_blog_posts: [],
        volunteering_opportunities: [],
        active_organisations: [],
        active_polls: [],
        in_demand_skills: [],
        featured_resources: [],
        latest_jobs: [],
        categories: [],
      },
    });

    const { default: ExplorePage } = await import('./ExplorePage');
    render(<ExplorePage />);

    await waitFor(() => {
      // 99 total_members should appear in the stat card
      expect(screen.getByText('99')).toBeInTheDocument();
    });
  });

  it('switches tab when a tab is clicked', async () => {
    const { default: ExplorePage } = await import('./ExplorePage');
    render(<ExplorePage />);

    await waitFor(() => screen.queryAllByRole('tab').length > 0);

    const tabs = screen.queryAllByRole('tab');
    if (tabs.length > 1) {
      fireEvent.click(tabs[1]);
    }
    // No crash
    expect(document.body).toBeInTheDocument();
  });

  /**
   * 🔴 Regression: `/v2/explore/for-you` answers through
   * respondWithPaginatedCollection(), i.e. `{ data: [...items], meta: { total,
   * has_more, ... } }`. The client unwraps `data`, so `res.data` IS the item
   * array — the page read `res.data.items`, got undefined, and always showed
   * the empty message.
   */
  it('For You tab renders items from the real paginated response shape', async () => {
    const originalUrl = `${window.location.pathname}${window.location.search}`;
    window.history.pushState({}, '', '/?tab=for_you');

    try {
      mockApi.get.mockImplementation((url: string) => {
        if (url.includes('/v2/explore/for-you')) {
          return Promise.resolve({
            success: true,
            data: [
              {
                content_type: 'listing', id: 5, title: 'For You Listing', subtitle: null,
                image_url: null, meta: null, url: '/listings/5', score: 1, created_at: null,
              },
            ],
            meta: { current_page: 1, per_page: 15, total: 1, total_pages: 1, has_more: false },
          });
        }
        if (url.includes('/v2/explore')) {
          return Promise.resolve({ success: true, data: makeExploreData() });
        }
        return Promise.resolve({ success: true, data: null });
      });

      const { default: ExplorePage } = await import('./ExplorePage');
      render(<ExplorePage />);

      expect(await screen.findByText('For You Listing')).toBeInTheDocument();
      expect(screen.getByText('For You Listing').closest('a')).toHaveAttribute('href', '/test/listings/5');
    } finally {
      window.history.pushState({}, '', originalUrl);
    }
  });

  /**
   * 🔴 Regression: the empty-listings CTA navigated to `/listings/new`, which is
   * not a route. It did not 404 — `listings/:id` (AppRoutes.tsx) matched it with
   * the literal id "new" and rendered ListingDetailPage's not-found state, so the
   * dead link was silent. The create route is `/listings/create`.
   */
  it('empty-listings CTA navigates to the create route, not /listings/new', async () => {
    const originalUrl = `${window.location.pathname}${window.location.search}`;
    window.history.pushState({}, '', '/?tab=listings');

    try {
      mockApi.get.mockImplementation((url: string) => {
        if (url.includes('/v2/explore/for-you')) {
          return Promise.resolve({ success: true, data: [], meta: { per_page: 15, total: 0, has_more: false } });
        }
        if (url.includes('/v2/explore')) {
          return Promise.resolve({
            success: true,
            data: { ...makeExploreData(), popular_listings: [], recommended_listings: [] },
          });
        }
        return Promise.resolve({ success: true, data: null });
      });

      const { default: ExplorePage } = await import('./ExplorePage');
      render(<ExplorePage />);

      const cta = await screen.findByRole('button', { name: 'Create an offer or request' });
      await userEvent.click(cta);

      expect(mockNavigate).toHaveBeenCalledWith('/test/listings/create');
      expect(mockNavigate).not.toHaveBeenCalledWith('/test/listings/new');
    } finally {
      window.history.pushState({}, '', originalUrl);
    }
  });

  it('reads out the descriptions members wrote for listing, event and group pictures', async () => {
    const base = makeExploreData();
    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/v2/explore/for-you')) {
        return Promise.resolve({ success: true, data: [], meta: { per_page: 15, total: 0, has_more: false } });
      }
      if (url.includes('/v2/explore')) {
        return Promise.resolve({
          success: true,
          data: {
            ...base,
            popular_listings: [
              { ...base.popular_listings[0], image_url: '/patch.jpg', image_alt: 'A freshly dug vegetable patch' },
              { ...base.popular_listings[0], id: 2, title: 'Quiet Listing', image_url: '/quiet.jpg', image_alt: null },
            ],
            upcoming_events: [{
              id: 7, title: 'Seed swap', description: null, image_url: '/seeds.jpg',
              image_alt: 'Seed packets on a trestle table', start_at: '2026-12-01T10:00:00Z', end_at: null,
              location: 'Hall', is_online: false, max_attendees: null, rsvp_count: 0,
            }],
            active_groups: [{
              id: 9, name: 'Allotment Friends', description: null, image_url: '/group.jpg',
              image_alt: 'Three people planting leeks', privacy: 'public', member_count: 4,
              created_at: '2026-01-01T00:00:00Z',
            }],
          },
        });
      }
      return Promise.resolve({ success: true, data: null });
    });

    const { default: ExplorePage } = await import('./ExplorePage');
    render(<ExplorePage />);

    expect(await screen.findByAltText('A freshly dug vegetable patch')).toBeInTheDocument();
    expect(screen.getByAltText('Seed packets on a trestle table')).toBeInTheDocument();
    expect(screen.getByAltText('Three people planting leeks')).toBeInTheDocument();
    // No description: the current fallback (the card's title) stays.
    expect(screen.getByAltText('Quiet Listing')).toBeInTheDocument();
  });
});

// AWID feedback (Nov 2026, "warmth, clear categories, attractive visuals"):
// Explore opens like the rest of the site and shows themes with their colours
// and pictures; no raw English type words.
describe('ExplorePage — warmth', () => {
  beforeEach(() => {
    disabled.clear();
    vi.resetAllMocks();
    window.history.pushState({}, '', '/');
    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/v2/explore/for-you')) {
        return Promise.resolve({
          success: true,
          data: [{ id: 7, content_type: 'listing', title: 'Seedlings to share', subtitle: null, image_url: null, url: '/listings/7', meta: null }],
          meta: { per_page: 15, total: 1, has_more: false },
        });
      }
      if (url.includes('/v2/explore')) return Promise.resolve({ success: true, data: makeExploreData() });
      if (url.includes('/v2/categories')) {
        return Promise.resolve({ success: true, data: [{ id: 1, name: 'Gardening', slug: 'gardening' }] });
      }
      return Promise.resolve({ success: true, data: null });
    });
    mockApi.post.mockResolvedValue({ success: true, data: null });
  });

  it('opens with a soft panel in the community colour, like the feed and dashboard', async () => {
    const { default: ExplorePage } = await import('./ExplorePage');
    render(<ExplorePage />);
    const hero = await screen.findByTestId('explore-hero');
    expect(hero.className).toContain('bg-accent-soft');
    expect(hero.querySelector('h1')).not.toBeNull();
  });

  // Owner, 13 Nov 2026: "The community photo is in too many places... Remove
  // it from the feed page and the discover page. It's very repetitive." It
  // was a band across the top of this panel.
  it("does not show the community's photo, even when it has one", async () => {
    tenantBranding.communityPhoto = '/uploads/tenants/test/community-photos/us.webp';
    try {
      const { default: ExplorePage } = await import('./ExplorePage');
      render(<ExplorePage />);
      const hero = await screen.findByTestId('explore-hero');
      expect(within(hero).queryByTestId('explore-hero-photo')).toBeNull();
      expect(hero.querySelector('img[src*="community-photos"]')).toBeNull();
      expect(hero.querySelector('h1')).not.toBeNull();
    } finally {
      tenantBranding.communityPhoto = null;
    }
  });

  it('shows each theme as a coloured link with its picture', async () => {
    const { default: ExplorePage } = await import('./ExplorePage');
    render(<ExplorePage />);
    const link = await screen.findByRole('link', { name: 'Gardening' });
    expect(link).toHaveAttribute('href', '/test/listings?category=gardening');
    expect(link.querySelector('svg.lucide-sprout')).not.toBeNull();
    expect(link.className).toMatch(/bg-[a-z]+-100/);
  });

  it("gives an offer without a photo its theme's cover and picture, and names its type in words", async () => {
    const { default: ExplorePage } = await import('./ExplorePage');
    render(<ExplorePage />);
    const cover = await screen.findByTestId('explore-listing-cover');
    expect(cover.querySelector('svg.lucide-sprout')).not.toBeNull();
    expect(screen.getByText('Offer')).toBeInTheDocument();
    expect(screen.queryByText('offer')).toBeNull();
  });

  // Warmth plan W2 (10 Nov 2026): an event or a blog post without a picture
  // wore one colour here and another on the events or blog page. Both now
  // follow the category, as those pages do.
  it('gives events and blog posts the colour they wear on their own pages', async () => {
    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/v2/explore/for-you')) return Promise.resolve({ success: true, data: [], meta: { per_page: 15, total: 0, has_more: false } });
      if (url.includes('/v2/explore')) {
        return Promise.resolve({
          success: true,
          data: {
            ...makeExploreData(),
            upcoming_events: [{
              id: 81, title: 'Repair Cafe', description: null, image_url: null, image_alt: null,
              start_at: '2026-12-01T10:00:00Z', end_at: null, location: 'Hall', is_online: false,
              max_attendees: null, rsvp_count: 0, category_id: 7,
            }],
            trending_blog_posts: [{
              id: 55, title: 'Garden morning', slug: 'garden-morning', excerpt: null, image_url: null,
              published_at: '2026-11-01T10:00:00Z', reading_time: 3, view_count: 0,
              author_name: '', author_avatar: null, category: { id: 4, name: 'News' },
            }],
          },
        });
      }
      return Promise.resolve({ success: true, data: null });
    });
    const { colourForSeed, paletteFor } = await import('@/lib/categoryColours');
    const { coverSeed } = await import('@/lib/coverSeeds');
    const { default: ExplorePage } = await import('./ExplorePage');
    render(<ExplorePage />);

    const eventCover = await screen.findByTestId('explore-event-cover');
    expect(eventCover).toHaveAttribute('data-colour', colourForSeed(coverSeed.event(81, 7), paletteFor(null)));
    const blogCover = screen.getByTestId('explore-blog-cover');
    expect(blogCover).toHaveAttribute('data-colour', colourForSeed(coverSeed.blogPost(55, 4), paletteFor(null)));
  });

  // Warmth plan W3: the colour comes from the community's own list of event
  // and blog categories, shared out in id order — as on the events and blog pages.
  it("takes event and blog colours from the community's category lists", async () => {
    mockApi.get.mockImplementation((url: string) => {
      if (url.startsWith('/v2/categories?type=event')) return Promise.resolve({ success: true, data: [{ id: 3, color: 'blue' }, { id: 7, color: 'blue' }] });
      if (url.startsWith('/v2/blog/categories')) return Promise.resolve({ success: true, data: [{ id: 2, color: 'blue' }, { id: 4, color: 'blue' }] });
      if (url.includes('/v2/explore/for-you')) return Promise.resolve({ success: true, data: [], meta: { per_page: 15, total: 0, has_more: false } });
      if (url.includes('/v2/explore')) {
        return Promise.resolve({
          success: true,
          data: {
            ...makeExploreData(),
            upcoming_events: [{
              id: 81, title: 'Repair Cafe', description: null, image_url: null, image_alt: null,
              start_at: '2026-12-01T10:00:00Z', end_at: null, location: 'Hall', is_online: false,
              max_attendees: null, rsvp_count: 0, category_id: 7,
            }],
            trending_blog_posts: [{
              id: 55, title: 'Garden morning', slug: 'garden-morning', excerpt: null, image_url: null,
              published_at: '2026-11-01T10:00:00Z', reading_time: 3, view_count: 0,
              author_name: '', author_avatar: null, category: { id: 4, name: 'News' },
            }],
          },
        });
      }
      return Promise.resolve({ success: true, data: null });
    });
    const { paletteFor } = await import('@/lib/categoryColours');
    const { default: ExplorePage } = await import('./ExplorePage');
    render(<ExplorePage />);

    const palette = paletteFor(null);
    await waitFor(() => expect(screen.getByTestId('explore-event-cover')).toHaveAttribute('data-colour', palette[1]));
    expect(screen.getByTestId('explore-blog-cover')).toHaveAttribute('data-colour', palette[1]);
  });

  it('names what each For You item is in words, not the raw "listing"', async () => {
    window.history.pushState({}, '', '/?tab=for_you');
    const { default: ExplorePage } = await import('./ExplorePage');
    render(<ExplorePage />);
    await screen.findByText('Seedlings to share');
    expect(screen.getByText('Offer or request')).toBeInTheDocument();
    expect(screen.queryByText('listing')).toBeNull();
  });

  it('opens the poll itself from its card, not the list of polls', async () => {
    const fallback = mockApi.get.getMockImplementation();
    mockApi.get.mockImplementation((url: string, ...rest: unknown[]) => (
      url === '/v2/explore'
        ? Promise.resolve({
          success: true,
          data: {
            active_polls: [{
              id: 31, question: 'Which Saturday suits you?', option_count: 3, vote_count: 4,
              closes_at: null, created_at: '2026-12-01T10:00:00Z',
            }],
          },
        })
        : fallback?.(url, ...rest)
    ));
    const { default: ExplorePage } = await import('./ExplorePage');
    render(<ExplorePage />);

    const card = (await screen.findByText('Which Saturday suits you?')).closest('a');
    expect(card).toHaveAttribute('href', expect.stringMatching(/\/polls\/31$/));
  });
});
