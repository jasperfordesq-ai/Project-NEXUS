// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Tests for FeedCard component
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen } from '@/test/test-utils';
import userEvent from '@testing-library/user-event';

vi.mock('@/lib/api', () => ({
  api: {
    get: vi.fn().mockResolvedValue({ success: true, data: { comments: [] } }),
    post: vi.fn().mockResolvedValue({ success: true }),
  },
}));

vi.mock('@/contexts', () => ({
  useTenant: vi.fn(() => ({
    tenant: { id: 2, name: 'Test Tenant', slug: 'test' },
    tenantPath: (p: string) => `/test${p}`,
    hasFeature: vi.fn(() => true),
    hasModule: vi.fn(() => true),
  })),

  useTheme: () => ({ resolvedTheme: 'light', toggleTheme: vi.fn(), theme: 'system', setTheme: vi.fn() }),
  useNotifications: () => ({ unreadCount: 0, counts: {}, notifications: [], markAsRead: vi.fn(), markAllAsRead: vi.fn(), hasMore: false, loadMore: vi.fn(), isLoading: false, refresh: vi.fn() }),
  usePusher: () => ({ channel: null, isConnected: false }),
  usePusherOptional: () => null,
  useCookieConsent: () => ({ consent: null, showBanner: false, openPreferences: vi.fn(), resetConsent: vi.fn(), saveConsent: vi.fn(), hasConsent: vi.fn(() => true), updateConsent: vi.fn() }),
  readStoredConsent: () => null,
  useMenuContext: () => ({ headerMenus: [], mobileMenus: [], hasCustomMenus: false }),
  useFeature: vi.fn(() => true),
  useModule: vi.fn(() => true),
  // TranslateButton asks whether a member is signed in (9 Nov 2026); language checks are off in tests.
  useAuthOptional: () => null,
  useAuth: () => ({ user: null, isAuthenticated: false, login: vi.fn(), logout: vi.fn(), register: vi.fn(), updateUser: vi.fn(), refreshUser: vi.fn(), status: 'idle', error: null }),
  useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }),
}));

vi.mock('@/lib/logger', () => ({
  logError: vi.fn(),
}));

vi.mock(import('@/lib/helpers'), async (importOriginal) => ({
  ...(await importOriginal()),
  resolveAvatarUrl: vi.fn((url) => url || '/default-avatar.png'),
  resolveThumbnailUrl: vi.fn((url) => url || ''),
  resolveAssetUrl: vi.fn((url) => url || ''),
  formatRelativeTime: vi.fn(() => '2 hours ago'),
  formatDate: vi.fn(() => '21 Feb 2026'),
  formatTime: vi.fn(() => '12:00'),
  getFormattingLocale: vi.fn(() => 'en'),
  cn: (...classes: unknown[]) => classes.filter(Boolean).join(' '),
}));

vi.mock('@/lib/motion', () => ({
  motion: {
    div: ({ children, ...props }: Record<string, unknown>) => {
      const { variants, initial, animate, exit, layout, ...rest } = props; void variants; void initial; void animate; void exit; void layout;
      return <div {...rest}>{children}</div>;
    },
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import { FeedCard } from './FeedCard';
import type { FeedItem } from './types';

const baseFeedItem: FeedItem = {
  id: 1,
  content: 'Hello world!',
  title: 'Test Post Title',
  author_name: 'Jane Doe',
  author_avatar: '/jane.png',
  author_id: 10,
  created_at: '2026-02-21T12:00:00Z',
  type: 'post',
  likes_count: 5,
  comments_count: 3,
  is_liked: false,
};

const defaultProps = {
  item: baseFeedItem,
  onToggleLike: vi.fn(),
  onHidePost: vi.fn(),
  onMuteUser: vi.fn(),
  onReportPost: vi.fn(),
  onDeletePost: vi.fn(),
  onVotePoll: vi.fn(),
  isAuthenticated: true,
  currentUserId: 99,
};

describe('FeedCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders author name and content', () => {
    render(<FeedCard {...defaultProps} />);
    expect(screen.getByText('Jane Doe')).toBeInTheDocument();
    expect(screen.getByText('Hello world!')).toBeInTheDocument();
  });

  it('renders title when different from content', () => {
    render(<FeedCard {...defaultProps} />);
    expect(screen.getByText('Test Post Title')).toBeInTheDocument();
  });

  it('does not render title when same as content', () => {
    const item = { ...baseFeedItem, title: 'Hello world!' };
    render(<FeedCard {...defaultProps} item={item} />);
    // Content appears once, not duplicated
    const matches = screen.getAllByText('Hello world!');
    expect(matches.length).toBe(1);
  });

  it('shows relative time', () => {
    render(<FeedCard {...defaultProps} />);
    expect(screen.getByText('2 hours ago')).toBeInTheDocument();
  });

  it('shows like count as a control that opens who reacted', () => {
    // An item with a count but no reactions summary used to render plain text
    // that could not be opened; likes and reactions are one store now.
    render(<FeedCard {...defaultProps} />);
    expect(screen.getByRole('button', { name: /view reactions: 5 reactions/i })).toBeInTheDocument();
  });

  it('shows comment count', () => {
    render(<FeedCard {...defaultProps} />);
    expect(screen.getByText(/3 comments/)).toBeInTheDocument();
  });

  it('shows type chip for non-post types', () => {
    const item = { ...baseFeedItem, type: 'event' as const };
    render(<FeedCard {...defaultProps} item={item} />);
    expect(screen.getByText('Event')).toBeInTheDocument();
  });

  it.each([
    ['offer', 'Offer'],
    ['request', 'Request'],
  ] as const)('says what a listing is (%s), not just "Listing"', (listingType, label) => {
    const item: FeedItem = { ...baseFeedItem, type: 'listing', listing_type: listingType };
    render(<FeedCard {...defaultProps} item={item} />);
    expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.queryByText('Offer or request')).not.toBeInTheDocument();
  });

  it('colours the label to match its kind of post, at a readable size', () => {
    const item = { ...baseFeedItem, type: 'event' as const };
    render(<FeedCard {...defaultProps} item={item} />);
    const chip = screen.getByText('Event').closest('[data-feed-type]');
    expect(chip).toHaveAttribute('data-feed-type', 'event');
    expect(chip?.className).toContain('bg-emerald-100');
    expect(chip?.className).toContain('text-xs');
    expect(chip?.className).not.toContain('text-[10px]');
  });

  it.each([
    ['podcast_show', 'Podcast show'],
    ['podcast_episode', 'Podcast episode'],
  ] as const)('renders %s activity without crashing', (type, label) => {
    const item: FeedItem = {
      ...baseFeedItem,
      type,
      slug: type === 'podcast_show' ? 'community-voices' : 'welcome',
      show_slug: type === 'podcast_episode' ? 'community-voices' : undefined,
    };

    render(<FeedCard {...defaultProps} item={item} />);

    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it('does not render historical remote artwork from cached podcast activity', () => {
    const item: FeedItem = {
      ...baseFeedItem,
      type: 'podcast_episode',
      slug: 'welcome',
      show_slug: 'community-voices',
      image_url: 'https://tracking.example.test/pixel.png',
    };

    render(<FeedCard {...defaultProps} item={item} />);

    expect(screen.queryByRole('img', { name: /podcast episode image/i })).not.toBeInTheDocument();
    expect(document.querySelector('img[src*="tracking.example.test"]')).not.toBeInTheDocument();
  });

  describe('the deadline of a challenge', () => {
    // 20:00 on a July evening in London, as the server sends it.
    const item: FeedItem = { ...baseFeedItem, type: 'challenge', submission_deadline: '2027-07-15T20:00:00+01:00' };
    const showAt = (now: string) => {
      vi.useFakeTimers({ now: new Date(now), toFake: ['Date'] });
      vi.stubEnv('TZ', 'Europe/London');
      render(<FeedCard {...defaultProps} item={item} />);
    };

    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    });

    it('gives the day and the time ideas close', () => {
      showAt('2027-07-01T09:00:00Z');
      expect(screen.getByText(/^Closes .*15.*\b0?8:00\sPM$/)).toBeInTheDocument();
    });

    it('warns until the moment it closes, and then stops saying it will', () => {
      showAt('2027-07-15T18:59:59Z');
      expect(screen.getByText('Closing soon')).toBeInTheDocument();
      cleanup();
      showAt('2027-07-15T19:00:00Z');
      expect(screen.queryByText(/Clos/)).not.toBeInTheDocument();
    });
  });

  it('does not show type chip for posts', () => {
    render(<FeedCard {...defaultProps} />);
    // Post type has typeLabel = null
    expect(screen.queryByText('Post')).not.toBeInTheDocument();
  });

  it('renders image with proper alt text', () => {
    const item = { ...baseFeedItem, image_url: '/test-image.jpg' };
    render(<FeedCard {...defaultProps} item={item} />);
    const img = screen.getByAltText('Post image by Jane Doe');
    expect(img).toBeInTheDocument();
    expect(img).toHaveAttribute('loading', 'lazy');
  });

  it('reads out the description the member wrote for a listing photo', () => {
    const item: FeedItem = {
      ...baseFeedItem,
      id: 41,
      type: 'listing',
      image_url: '/listing.jpg',
      image_alt: 'A freshly dug vegetable patch',
    };
    render(<FeedCard {...defaultProps} item={item} />);
    expect(screen.getByAltText('A freshly dug vegetable patch')).toBeInTheDocument();
    expect(screen.queryByAltText(/image by Jane Doe/)).not.toBeInTheDocument();
  });

  it('reads out the description the organiser wrote for an event cover', () => {
    const item: FeedItem = {
      ...baseFeedItem,
      id: 42,
      type: 'event',
      image_url: '/event.jpg',
      image_alt: 'Seed packets on a trestle table',
    };
    render(<FeedCard {...defaultProps} item={item} />);
    expect(screen.getByAltText('Seed packets on a trestle table')).toBeInTheDocument();
  });

  it('keeps the generic label when no description was written', () => {
    const item: FeedItem = { ...baseFeedItem, image_url: '/test-image.jpg', image_alt: '  ' };
    render(<FeedCard {...defaultProps} item={item} />);
    expect(screen.getByAltText('Post image by Jane Doe')).toBeInTheDocument();
  });

  it('calls onToggleLike when Like button pressed', async () => {
    const user = userEvent.setup();
    render(<FeedCard {...defaultProps} />);
    const likeBtn = screen.getByText('Like');
    await user.click(likeBtn);
    expect(defaultProps.onToggleLike).toHaveBeenCalledOnce();
  });

  it('disables like button when not authenticated', () => {
    render(<FeedCard {...defaultProps} isAuthenticated={false} />);
    const likeBtn = screen.getByText('Like').closest('button');
    expect(likeBtn).toBeDisabled();
  });

  it('shows moderation menu for authenticated users', () => {
    render(<FeedCard {...defaultProps} />);
    // Two buttons exist (desktop dropdown + mobile bottom sheet trigger) — JSDOM renders both
    const buttons = screen.getAllByLabelText('Post options');
    expect(buttons.length).toBeGreaterThanOrEqual(1);
    expect(buttons[0]).toBeInTheDocument();
  });

  it('does not show moderation menu for unauthenticated users', () => {
    render(<FeedCard {...defaultProps} isAuthenticated={false} />);
    expect(screen.queryByLabelText('Post options')).not.toBeInTheDocument();
  });

  it('shows post options button for own posts', () => {
    // Set currentUserId to match author_id — dropdown items render on open,
    // but the trigger button should always be present
    render(<FeedCard {...defaultProps} currentUserId={10} />);
    const buttons = screen.getAllByLabelText('Post options');
    expect(buttons.length).toBeGreaterThanOrEqual(1);
  });

  it('shows post options button for other users posts', () => {
    render(<FeedCard {...defaultProps} currentUserId={99} />);
    const buttons = screen.getAllByLabelText('Post options');
    expect(buttons.length).toBeGreaterThanOrEqual(1);
  });

  // Regression: on your OWN card the menu only ever offered edit/delete, and
  // both exist only for ordinary posts. A podcast, listing or event you
  // published opened an empty dropdown (desktop) or an empty sheet (phone).
  it.each(['podcast_episode', 'podcast_show', 'listing', 'event'] as const)(
    'shows no options button on your own %s card, because it has no options',
    (type) => {
      const item: FeedItem = {
        ...baseFeedItem,
        type,
        slug: 'welcome',
        show_slug: type === 'podcast_episode' ? 'community-voices' : undefined,
      };
      render(<FeedCard {...defaultProps} item={item} currentUserId={10} />);
      expect(screen.queryAllByLabelText('Post options')).toHaveLength(0);
    },
  );

  it('still offers options on someone else\'s podcast episode', async () => {
    const user = userEvent.setup();
    const item: FeedItem = {
      ...baseFeedItem,
      type: 'podcast_episode',
      slug: 'welcome',
      show_slug: 'community-voices',
    };
    render(<FeedCard {...defaultProps} item={item} currentUserId={99} />);
    const [desktopTrigger] = screen.getAllByLabelText('Post options');
    await user.click(desktopTrigger!);
    expect(await screen.findByText("Report post")).toBeInTheDocument();
  });

  it('still offers delete on your own ordinary post', async () => {
    const user = userEvent.setup();
    render(<FeedCard {...defaultProps} currentUserId={10} />);
    const [desktopTrigger] = screen.getAllByLabelText('Post options');
    await user.click(desktopTrigger!);
    expect(await screen.findByText("Delete post")).toBeInTheDocument();
  });

  it('renders review with rating stars', () => {
    const item: FeedItem = {
      ...baseFeedItem,
      type: 'review',
      rating: 4,
      receiver: { id: 20, name: 'John Smith' },
    };
    render(<FeedCard {...defaultProps} item={item} />);
    expect(screen.getByText('Reviewed')).toBeInTheDocument();
    expect(screen.getByText('John Smith')).toBeInTheDocument();
    // The review's words used to be printed twice: above the panel and in it.
    expect(screen.getAllByText(baseFeedItem.content)).toHaveLength(1);
  });

  it.each([
    ['offer', 'View offer'],
    ['request', 'View request'],
  ] as const)('names the button after what the post is (%s)', (listing_type, label) => {
    render(<FeedCard {...defaultProps} item={{ ...baseFeedItem, type: 'listing', listing_type }} />);
    expect(screen.getByRole('link', { name: label })).toBeInTheDocument();
  });

  it('keeps the comment button named when a chosen reaction takes its room on a phone', () => {
    const item: FeedItem = { ...baseFeedItem, reactions: { counts: { celebrate: 1 }, total: 1, user_reaction: 'celebrate' } };
    render(<FeedCard {...defaultProps} item={item} />);
    expect(screen.getByRole('button', { name: 'Comment' })).toBeInTheDocument();
  });

  it('renders a ballot when the member has not voted', async () => {
    const item: FeedItem = {
      ...baseFeedItem,
      type: 'poll',
      poll_data: {
        id: 1,
        question: 'Favorite color?',
        options: [
          { id: 10, text: 'Red', vote_count: null, percentage: null },
          { id: 11, text: 'Blue', vote_count: null, percentage: null },
        ],
        total_votes: 5,
        user_vote_option_id: null,
        is_active: true,
      },
    };
    const onVotePoll = vi.fn();
    render(<FeedCard {...defaultProps} item={item} isAuthenticated onVotePoll={onVotePoll} />);
    await userEvent.click(await screen.findByRole('radio', { name: 'Blue' }));
    await userEvent.click(screen.getByRole('button', { name: 'Vote on: Favorite color?' }));
    expect(onVotePoll).toHaveBeenCalledWith(1, 11);
    expect(screen.getByText('5 votes')).toBeInTheDocument();
  });

  // HELP-10: the feed showed only a poll's question, so a description written
  // in paragraphs with a numbered list never reached anyone reading the feed.
  it('shows a poll description with the line breaks the author typed', async () => {
    const description = 'Hi everyone!\n\nThese sessions will cover:\n\n1. Tool tutorials\n2. Live matching';
    const item: FeedItem = {
      ...baseFeedItem,
      type: 'poll',
      poll_data: {
        id: 1,
        question: 'Friday office hours?',
        description,
        options: [
          { id: 10, text: 'Yes', vote_count: null, percentage: null },
          { id: 11, text: 'No', vote_count: null, percentage: null },
        ],
        total_votes: null,
        user_vote_option_id: null,
        is_active: true,
      },
    };
    render(<FeedCard {...defaultProps} item={item} />);

    const shown = await screen.findByText(/1\. Tool tutorials/);
    expect(shown.textContent).toBe(description);
    expect(shown.className).toContain('whitespace-pre-wrap');
  });

  it('renders poll results when user has voted', async () => {
    const item: FeedItem = {
      ...baseFeedItem,
      type: 'poll',
      poll_data: {
        id: 1,
        question: 'Favorite color?',
        options: [
          { id: 10, text: 'Red', vote_count: 3, percentage: 60 },
          { id: 11, text: 'Blue', vote_count: 2, percentage: 40 },
        ],
        total_votes: 5,
        user_vote_option_id: 10,
        is_active: true,
      },
    };
    render(<FeedCard {...defaultProps} item={item} />);
    expect(await screen.findByText('3 votes (60%)')).toBeInTheDocument();
    expect(screen.getByText('2 votes (40%)')).toBeInTheDocument();
  });

  it('shows singular "1 like" and "1 comment"', () => {
    const item = { ...baseFeedItem, likes_count: 1, comments_count: 1 };
    render(<FeedCard {...defaultProps} item={item} />);
    expect(screen.getByText(/1 reaction$/)).toBeInTheDocument();
    expect(screen.getByText(/1 comment$/)).toBeInTheDocument();
  });

  it('hides stats row when both counts are zero', () => {
    const item = { ...baseFeedItem, likes_count: 0, comments_count: 0 };
    render(<FeedCard {...defaultProps} item={item} />);
    expect(screen.queryByText(/likes?$/)).not.toBeInTheDocument();
    expect(screen.queryByText(/comments?$/)).not.toBeInTheDocument();
  });

  /*
   * Gamification milestones were removed from the feed on the owner's
   * instruction (2026-08-27). They used to render as a full-width celebratory
   * card with an oversized icon and a confetti burst, and they crowded out
   * member content.
   *
   * The API no longer serves them and the feed lists filter them out, so this
   * asserts the last line of defence: handed one directly (a cached payload, a
   * stale service-worker response), the card renders NOTHING — not a smaller
   * card, not an empty shell.
   */
  describe('gamification milestones are not rendered', () => {
    it.each(['badge_earned', 'level_up'] as const)('renders nothing for a %s item', (type) => {
      const item = {
        ...baseFeedItem,
        type,
        title: type === 'level_up' ? 'Level 3' : 'Gift Giver',
        badge_name: 'Gift Giver',
        new_level: 3,
      } as unknown as FeedItem;

      const { container } = render(<FeedCard {...defaultProps} item={item} />);

      expect(container).toBeEmptyDOMElement();
    });
  });
});
