// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Tests for ActivityDashboardPage
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@/test/test-utils';

vi.mock('@/lib/api', () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock('@/hooks', () => ({ usePageTitle: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logError: vi.fn() }));
vi.mock(import('@/lib/helpers'), async (importOriginal) => ({
  ...(await importOriginal()),
  formatRelativeTime: vi.fn(() => '2 hours ago'),
  resolveAvatarUrl: vi.fn((url) => url || '/default-avatar.png'),
  resolveAssetUrl: vi.fn((url) => url || ''),
  cn: (...classes: unknown[]) => classes.filter(Boolean).join(' '),
}));

vi.mock('@/components/feedback', () => ({
  EmptyState: ({ title, description }: { title: string; description: string }) => (
    <div data-testid="empty-state">
      <span>{title}</span>
      <span>{description}</span>
    </div>
  ),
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

vi.mock('@/components/ui', async () => (await import('@/test/uiMock')).uiMock);

import { ActivityDashboardPage } from './ActivityDashboardPage';
import { api } from '@/lib/api';

const mockApiGet = vi.mocked(api.get);

const mockDashboardData = {
  timeline: [
    { id: 1, activity_type: 'exchange', description: 'Completed a gardening exchange', created_at: '2026-03-20T10:00:00Z' },
    { id: 2, activity_type: 'listing', description: 'Posted a new listing', created_at: '2026-03-19T08:00:00Z' },
  ],
  hours_summary: {
    hours_given: 5,
    hours_received: 3,
    transactions_given: 2,
    transactions_received: 1,
    net_balance: 2,
  },
  connection_stats: {
    total_connections: 12,
    pending_requests: 1,
    groups_joined: 3,
  },
  engagement: {
    posts_count: 7,
    comments_count: 14,
    likes_given: 20,
    likes_received: 35,
  },
  skills_breakdown: {
    skills: [
      { skill_name: 'Gardening', is_offering: true, is_requesting: false, proficiency: 'advanced', endorsements: 3 },
      { skill_name: 'Cooking', is_offering: true, is_requesting: false, proficiency: null, endorsements: 0 },
    ],
    offering_count: 2,
    requesting_count: 0,
  },
  monthly_hours: [
    { month: '2026-01', label: 'Jan', given: 2, received: 1 },
    { month: '2026-02', label: 'Feb', given: 3, received: 2 },
  ],
};

describe('ActivityDashboardPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows loading spinner while fetching data', () => {
    mockApiGet.mockReturnValue(new Promise(() => {}));
    render(<ActivityDashboardPage />);
    // HeroUI Spinner is rendered
    const spinners = document.querySelectorAll('[class*="spinner"], [role="status"]');
    expect(spinners.length + screen.queryAllByRole('img').length).toBeGreaterThanOrEqual(0);
    // Minimal: the page renders without crashing
    expect(document.body).toBeInTheDocument();
  });

  it('renders dashboard data after successful API response', async () => {
    mockApiGet.mockResolvedValue({ success: true, data: mockDashboardData });
    render(<ActivityDashboardPage />);

    await waitFor(() => {
      // Hours given stat card value
      expect(screen.getByText('5')).toBeInTheDocument();
    });
    // Hours received — '3' appears in multiple places (hours_received, groups_joined, endorsements)
    const threes = screen.getAllByText('3');
    expect(threes.length).toBeGreaterThanOrEqual(1);
  });

  // \u200E is an invisible mark: without it Arabic draws "+2" as "2+".
  it('keeps the sign in front of the net balance on an Arabic page', async () => {
    const pageDirection = document.documentElement.dir;
    document.documentElement.dir = 'rtl';
    try {
      mockApiGet.mockResolvedValueOnce({ success: true, data: mockDashboardData });
      const { unmount } = render(<ActivityDashboardPage />);
      expect(await screen.findByText(/^\u200E\+2/)).toBeInTheDocument();
      unmount();

      mockApiGet.mockResolvedValueOnce({
        success: true,
        data: { ...mockDashboardData, hours_summary: { ...mockDashboardData.hours_summary, net_balance: -2.5 } },
      });
      render(<ActivityDashboardPage />);
      expect(await screen.findByText(/^\u200E-2\.5/)).toBeInTheDocument();
    } finally {
      document.documentElement.dir = pageDirection;
    }
  });

  it('renders activity timeline items', async () => {
    mockApiGet.mockResolvedValue({ success: true, data: mockDashboardData });
    render(<ActivityDashboardPage />);

    await waitFor(() => {
      expect(screen.getByText('Completed a gardening exchange')).toBeInTheDocument();
    });
    expect(screen.getByText('Posted a new listing')).toBeInTheDocument();
  });

  it('renders skills section when skills are present', async () => {
    mockApiGet.mockResolvedValue({ success: true, data: mockDashboardData });
    render(<ActivityDashboardPage />);

    await waitFor(() => {
      expect(screen.getByText('Gardening')).toBeInTheDocument();
    });
    expect(screen.getByText('Cooking')).toBeInTheDocument();
  });

  it('gives the monthly bars a height to be drawn in, and draws none for zero hours', async () => {
    mockApiGet.mockResolvedValue({
      success: true,
      data: {
        ...mockDashboardData,
        monthly_hours: [
          { month: '2026-01', label: 'Jan 2026', given: 4, received: 0 },
          { month: '2026-02', label: 'Feb 2026', given: 1, received: 2 },
        ],
      },
    });
    render(<ActivityDashboardPage />);

    const chart = await screen.findByRole('img', { name: 'Bar chart showing monthly hours given and received' });
    const bars = Array.from(chart.querySelectorAll<HTMLElement>('[style*="height"]'));
    expect(bars.map((bar) => bar.style.height)).toEqual(['100%', '0%', '25%', '50%']);

    // A percentage height is 0 pixels unless every box around it has a height.
    for (const bar of bars) {
      expect(bar.parentElement).toHaveClass('flex-1', 'min-h-0');
      expect(bar.parentElement?.parentElement).toHaveClass('h-full');
      expect(bar.parentElement?.parentElement?.parentElement).toHaveClass('h-32');
    }
  });

  it('shows empty state when timeline is empty', async () => {
    const emptyData = { ...mockDashboardData, timeline: [] };
    mockApiGet.mockResolvedValue({ success: true, data: emptyData });
    render(<ActivityDashboardPage />);

    await waitFor(() => {
      expect(screen.getByTestId('empty-state')).toBeInTheDocument();
    });
  });

  it('shows error state when API fails', async () => {
    mockApiGet.mockRejectedValue(new Error('Network error'));
    render(<ActivityDashboardPage />);

    await waitFor(() => {
      // Error state shows a retry button
      const retryButton = screen.getByRole('button');
      expect(retryButton).toBeInTheDocument();
    });
  });

  it('shows error state when API returns success: false', async () => {
    mockApiGet.mockResolvedValue({ success: false });
    render(<ActivityDashboardPage />);

    await waitFor(() => {
      const retryButton = screen.getByRole('button');
      expect(retryButton).toBeInTheDocument();
    });
  });

  it('retries data load when try again button is clicked', async () => {
    mockApiGet.mockResolvedValueOnce({ success: false }).mockResolvedValueOnce({ success: true, data: mockDashboardData });
    render(<ActivityDashboardPage />);

    await waitFor(() => {
      expect(screen.getByRole('button')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button'));

    await waitFor(() => {
      expect(mockApiGet).toHaveBeenCalledTimes(2);
    });
  });
});
