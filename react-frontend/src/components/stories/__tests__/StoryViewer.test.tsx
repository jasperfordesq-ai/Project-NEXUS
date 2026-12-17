// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Tests for StoryViewer component
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, createEvent, act } from '@/test/test-utils';
import { api } from '@/lib/api';

vi.mock('@/lib/api', () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

const mockAuthUser = { id: 1, name: 'Current User' };

vi.mock('@/contexts', () => ({
  useToast: vi.fn(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() })),
  useTheme: () => ({ resolvedTheme: 'light', toggleTheme: vi.fn(), theme: 'system', setTheme: vi.fn() }),
  useNotifications: () => ({ unreadCount: 0, counts: {}, notifications: [], markAsRead: vi.fn(), markAllAsRead: vi.fn(), hasMore: false, loadMore: vi.fn(), isLoading: false, refresh: vi.fn() }),
  usePusher: () => ({ channel: null, isConnected: false }),
  usePusherOptional: () => null,
  useCookieConsent: () => ({ consent: null, showBanner: false, openPreferences: vi.fn(), resetConsent: vi.fn(), saveConsent: vi.fn(), hasConsent: vi.fn(() => true), updateConsent: vi.fn() }),
  readStoredConsent: () => null,
  useMenuContext: () => ({ headerMenus: [], mobileMenus: [], hasCustomMenus: false }),
  useFeature: vi.fn(() => true),
  useModule: vi.fn(() => true),
  useAuth: () => ({ user: mockAuthUser, isAuthenticated: true, login: vi.fn(), logout: vi.fn(), register: vi.fn(), updateUser: vi.fn(), refreshUser: vi.fn(), status: 'idle', error: null }),
  useTenant: () => ({ tenant: { id: 2, name: 'Test', slug: 'test', tagline: null }, branding: { name: 'Test', logo_url: null }, tenantSlug: 'test', tenantPath: (p: string) => '/test' + p, isLoading: false, hasFeature: vi.fn(() => true), hasModule: vi.fn(() => true) }),
}));

vi.mock('@/lib/logger', () => ({
  logError: vi.fn(),
}));

vi.mock('@/components/ui', async () => (await import('@/test/uiMock')).uiMock);

vi.mock(import('@/lib/helpers'), async (importOriginal) => ({
  ...(await importOriginal()),
  resolveAssetUrl: (url: string) => url || '/default.png',
  resolveThumbnailUrl: (url: string) => url || '/default.png',
  cn: (...classes: unknown[]) => classes.filter(Boolean).join(' '),
  resolveAvatarUrl: (url: string | null) => url || '/default-avatar.png',
  tenantPath: (p: string) => '/test' + p,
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

import { StoryViewer } from '../StoryViewer';
import type { StoryUser } from '@/components/feed/StoriesBar';

const makeStoryUser = (overrides?: Partial<StoryUser>): StoryUser => ({
  user_id: 10,
  name: 'Story Author',
  first_name: 'Story',
  avatar_url: null,
  story_count: 2,
  has_unseen: true,
  is_own: false,
  is_connected: true,
  latest_at: '2026-03-23T12:00:00Z',
  ...overrides,
});

const mockTextStory = {
  id: 101,
  user_id: 10,
  media_type: 'text' as const,
  media_url: null,
  text_content: 'Hello from my story!',
  background_gradient: 'from-accent to-blue-500',
  background_color: null,
  duration: 5,
  view_count: 12,
  is_viewed: false,
  expires_at: '2026-03-24T12:00:00Z',
  created_at: '2026-03-23T12:00:00Z',
};

const mockImageStory = {
  id: 102,
  user_id: 10,
  media_type: 'image' as const,
  media_url: 'https://example.com/photo.jpg',
  text_content: null,
  background_gradient: null,
  background_color: null,
  duration: 5,
  view_count: 8,
  is_viewed: true,
  expires_at: '2026-03-24T12:00:00Z',
  created_at: '2026-03-23T11:00:00Z',
};

const mockPollStory = {
  id: 103,
  user_id: 10,
  media_type: 'poll' as const,
  media_url: null,
  text_content: null,
  background_gradient: 'from-blue-600 to-accent-gradient-end',
  background_color: null,
  duration: 10,
  view_count: 20,
  is_viewed: false,
  expires_at: '2026-03-24T12:00:00Z',
  created_at: '2026-03-23T10:00:00Z',
  poll_question: 'Cats or dogs?',
  poll_options: ['Cats', 'Dogs'],
  poll_results: { votes: { 0: 5, 1: 3 }, total_votes: 8 },
};

describe('StoryViewer', () => {
  const defaultProps = {
    storyUsers: [makeStoryUser()],
    initialUserIndex: 0,
    onClose: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    // Default: return text stories
    vi.mocked(api.get).mockResolvedValue({
      success: true,
      data: [mockTextStory],
    });
    // Ignore view marking
    vi.mocked(api.post).mockResolvedValue({ success: true });
  });

  it('renders without crashing', async () => {
    render(<StoryViewer {...defaultProps} />);
    // The modal mock does not emit role="dialog"; the viewer's labelled region
    // (ModalBody aria-label) stands in for the dialog presence assertion.
    await waitFor(() => {
      expect(screen.getAllByLabelText('Story from Story Author')[0]).toBeInTheDocument();
    });
  });

  it('has accessible dialog label with user name', async () => {
    render(<StoryViewer {...defaultProps} />);
    // React Aria's Modal puts the accessible label on the ModalBody region;
    // assert that labelled region carries the user-specific story label.
    await waitFor(() => {
      expect(screen.getAllByLabelText('Story from Story Author')[0]).toBeInTheDocument();
    });
  });

  it('renders the close button', async () => {
    render(<StoryViewer {...defaultProps} />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Close story viewer' })).toBeInTheDocument();
    });
  });

  it('calls onClose when close button is clicked', async () => {
    render(<StoryViewer {...defaultProps} />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Close story viewer' })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Close story viewer' }));
    expect(defaultProps.onClose).toHaveBeenCalled();
  });

  it('calls onClose when Escape key is pressed', async () => {
    render(<StoryViewer {...defaultProps} />);
    // Wait for the viewer to mount (modal mock emits no role="dialog"; use the
    // labelled region) before dispatching the Escape key handled on window.
    await waitFor(() => {
      expect(screen.getAllByLabelText('Story from Story Author')[0]).toBeInTheDocument();
    });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(defaultProps.onClose).toHaveBeenCalled();
  });

  it('displays the story author name', async () => {
    render(<StoryViewer {...defaultProps} />);
    await waitFor(() => {
      expect(screen.getByText('Story Author')).toBeInTheDocument();
    });
  });

  it('loads stories from the API on mount', async () => {
    render(<StoryViewer {...defaultProps} />);
    await waitFor(() => {
      expect(api.get).toHaveBeenCalledWith('/v2/stories/user/10');
    });
  });

  it('displays text story content', async () => {
    render(<StoryViewer {...defaultProps} />);
    await waitFor(() => {
      expect(screen.getByText('Hello from my story!')).toBeInTheDocument();
    });
  });

  it('renders image story with img element', async () => {
    vi.mocked(api.get).mockResolvedValueOnce({
      success: true,
      data: [mockImageStory],
    });

    render(<StoryViewer {...defaultProps} />);

    await waitFor(() => {
      const img = screen.getByAltText('Story from Story Author');
      expect(img).toBeInTheDocument();
      expect(img).toHaveAttribute('src', 'https://example.com/photo.jpg');
    });
  });

  it('renders poll story with question and options', async () => {
    vi.mocked(api.get).mockResolvedValueOnce({
      success: true,
      data: [mockPollStory],
    });

    render(<StoryViewer {...defaultProps} />);

    await waitFor(() => {
      expect(screen.getByText('Cats or dogs?')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Vote for Cats' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Vote for Dogs' })).toBeInTheDocument();
    });
  });

  it('renders tap zones for navigation', async () => {
    render(<StoryViewer {...defaultProps} />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Previous story' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Next story' })).toBeInTheDocument();
    });
  });

  it('renders progress bars when stories are loaded', async () => {
    vi.mocked(api.get).mockResolvedValueOnce({
      success: true,
      data: [mockTextStory, mockImageStory],
    });

    render(<StoryViewer {...defaultProps} />);

    await waitFor(() => {
      const progressBars = screen.getAllByRole('progressbar');
      expect(progressBars).toHaveLength(2);
    });
  });

  it('marks story as viewed via API for non-owner stories', async () => {
    render(<StoryViewer {...defaultProps} />);
    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/v2/stories/101/view');
    });
  });

  it('shows reaction buttons for non-owner text stories', async () => {
    render(<StoryViewer {...defaultProps} />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'React with Love' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'React with Haha' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'React with Fire' })).toBeInTheDocument();
    });
  });

  it('sends reaction via API when reaction button is clicked', async () => {
    vi.mocked(api.post).mockResolvedValue({ success: true });

    render(<StoryViewer {...defaultProps} />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'React with Love' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'React with Love' }));

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/v2/stories/101/react', { reaction_type: 'heart' });
    });
  });

  it('shows "No stories available" when API returns empty list', async () => {
    vi.mocked(api.get).mockResolvedValueOnce({
      success: true,
      data: [],
    });

    render(<StoryViewer {...defaultProps} />);

    await waitFor(() => {
      expect(screen.getByText('No stories available')).toBeInTheDocument();
    });
  });

  it('shows view count and menu for owner stories', async () => {
    const ownerUser = makeStoryUser({ user_id: 1 }); // matches mockAuthUser.id
    vi.mocked(api.get).mockResolvedValueOnce({
      success: true,
      data: [{ ...mockTextStory, user_id: 1, view_count: 42 }],
    });

    render(
      <StoryViewer
        storyUsers={[ownerUser]}
        initialUserIndex={0}
        onClose={vi.fn()}
      />
    );

    await waitFor(() => {
      // View count label
      expect(screen.getByRole('button', { name: 'Views: 42' })).toBeInTheDocument();
      // More options menu
      expect(screen.getByRole('button', { name: 'Story options' })).toBeInTheDocument();
    });
  });

  it('does not show reactions for owner stories', async () => {
    const ownerUser = makeStoryUser({ user_id: 1 });
    vi.mocked(api.get).mockResolvedValueOnce({
      success: true,
      data: [{ ...mockTextStory, user_id: 1 }],
    });

    render(
      <StoryViewer
        storyUsers={[ownerUser]}
        initialUserIndex={0}
        onClose={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('Hello from my story!')).toBeInTheDocument();
    });

    expect(screen.queryByRole('button', { name: 'React with Love' })).not.toBeInTheDocument();
  });

  it('renders previous/next user arrows when multiple users exist', async () => {
    const users = [
      makeStoryUser({ user_id: 10, name: 'User A' }),
      makeStoryUser({ user_id: 20, name: 'User B' }),
      makeStoryUser({ user_id: 30, name: 'User C' }),
    ];

    render(
      <StoryViewer
        storyUsers={users}
        initialUserIndex={1}
        onClose={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Previous user' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Next user' })).toBeInTheDocument();
    });
  });

  it('returns null when storyUsers is empty', () => {
    render(
      <StoryViewer storyUsers={[]} initialUserIndex={0} onClose={vi.fn()} />
    );
    // Component returns null when currentUserStory is undefined, so no dialog is rendered
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  // ── Pausing (Dec 2026: hovering did not pause; pauses undid each other) ──

  /** jsdom has no PointerEvent, so give the event its pointer type by hand. */
  const firePointer = (el: Element, type: 'pointerOver' | 'pointerOut', pointerType: string) => {
    const ev = createEvent[type](el);
    Object.defineProperty(ev, 'pointerType', { value: pointerType });
    fireEvent(el, ev);
  };

  it('pauses while the mouse is over the story and resumes when it leaves', async () => {
    render(<StoryViewer {...defaultProps} />);
    const card = await screen.findByTestId('story-card');
    await screen.findByText('Hello from my story!');
    expect(card).toHaveAttribute('data-paused', 'false');

    firePointer(card, 'pointerOver', 'mouse');
    expect(card).toHaveAttribute('data-paused', 'true');

    firePointer(card, 'pointerOut', 'mouse');
    expect(card).toHaveAttribute('data-paused', 'false');
  });

  it('does not treat a touch as a hover', async () => {
    render(<StoryViewer {...defaultProps} />);
    const card = await screen.findByTestId('story-card');
    await screen.findByText('Hello from my story!');

    firePointer(card, 'pointerOver', 'touch');
    expect(card).toHaveAttribute('data-paused', 'false');
  });

  it('has a pause button that becomes a play button', async () => {
    render(<StoryViewer {...defaultProps} />);
    const pause = await screen.findByRole('button', { name: 'Pause story' });
    fireEvent.click(pause);
    expect(screen.getByRole('button', { name: 'Resume story' })).toBeInTheDocument();
    expect(screen.getByTestId('story-card')).toHaveAttribute('data-paused', 'true');
  });

  it('stays paused when the person switches tabs and comes back', async () => {
    render(<StoryViewer {...defaultProps} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Pause story' }));

    const setHidden = (hidden: boolean) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    };
    setHidden(true);
    setHidden(false);

    expect(screen.getByTestId('story-card')).toHaveAttribute('data-paused', 'true');
    expect(screen.getByRole('button', { name: 'Resume story' })).toBeInTheDocument();
  });

  it('lets the person type spaces and use the arrow keys in the reply box', async () => {
    vi.mocked(api.get).mockResolvedValue({
      success: true,
      data: [mockTextStory, { ...mockTextStory, id: 104, text_content: 'Second story' }],
    });
    render(<StoryViewer {...defaultProps} />);
    await screen.findByText('Hello from my story!');
    const input = screen.getByRole('textbox', { name: 'Reply to story...' });
    input.focus();

    const space = createEvent.keyDown(input, { key: ' ' });
    fireEvent(input, space);
    expect(space.defaultPrevented).toBe(false);

    fireEvent.keyDown(input, { key: 'ArrowRight' });
    expect(screen.getByText('Hello from my story!')).toBeInTheDocument();
    expect(screen.queryByText('Second story')).not.toBeInTheDocument();
  });

  it('moves to the next story with the next-story button', async () => {
    vi.mocked(api.get).mockResolvedValue({
      success: true,
      data: [mockTextStory, { ...mockTextStory, id: 104, text_content: 'Second story' }],
    });
    render(<StoryViewer {...defaultProps} />);
    await screen.findByText('Hello from my story!');
    fireEvent.click(screen.getByRole('button', { name: 'Next story' }));
    expect(await screen.findByText('Second story')).toBeInTheDocument();
  });

  it('keeps the reply text when moving to the next story', async () => {
    vi.mocked(api.get).mockResolvedValue({
      success: true,
      data: [mockTextStory, { ...mockTextStory, id: 104, text_content: 'Second story' }],
    });
    render(<StoryViewer {...defaultProps} />);
    await screen.findByText('Hello from my story!');
    const input = screen.getByRole('textbox', { name: 'Reply to story...' });
    fireEvent.change(input, { target: { value: 'Lovely' } });
    fireEvent.click(screen.getByRole('button', { name: 'Next story' }));
    await screen.findByText('Second story');
    expect(screen.getByRole('textbox', { name: 'Reply to story...' })).toHaveValue('Lovely');
  });

  it('shows a sound button only on video stories', async () => {
    // jsdom cannot play media.
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    vi.mocked(api.get).mockResolvedValue({
      success: true,
      data: [{ ...mockImageStory, id: 105, media_type: 'video', media_url: '/clip.mp4' }],
    });
    render(<StoryViewer {...defaultProps} />);
    expect(await screen.findByRole('button', { name: 'Turn sound off' })).toBeInTheDocument();
  });

  it('plays the next video when one video story follows another', async () => {
    // Dec 2026: a second video never started, so the viewer stopped after the first.
    const played: HTMLMediaElement[] = [];
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
      played.push(this);
      return Promise.resolve();
    });
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    vi.mocked(api.get).mockResolvedValue({
      success: true,
      data: [
        { ...mockImageStory, id: 106, media_type: 'video', media_url: '/one.mp4' },
        { ...mockImageStory, id: 107, media_type: 'video', media_url: '/two.mp4' },
      ],
    });
    const { container } = render(<StoryViewer {...defaultProps} />);
    await waitFor(() => expect(container.querySelector('video[src$="/one.mp4"]')).not.toBeNull());
    fireEvent.ended(container.querySelector('video') as HTMLVideoElement);
    await waitFor(() => {
      const second = container.querySelector('video[src$="/two.mp4"]');
      expect(second).not.toBeNull();
      expect(played).toContain(second);
    });
  });

  it('lists everyone with a story in the All stories panel', async () => {
    const onCreateStory = vi.fn();
    render(
      <StoryViewer
        storyUsers={[makeStoryUser(), makeStoryUser({ user_id: 11, name: 'Bea Neighbour', first_name: 'Bea' })]}
        initialUserIndex={0}
        onClose={vi.fn()}
        onCreateStory={onCreateStory}
      />
    );
    const panel = await screen.findByRole('complementary', { name: 'All stories' });
    expect(panel).toHaveTextContent('Bea');
    fireEvent.click(screen.getByRole('button', { name: 'Create a story' }));
    expect(onCreateStory).toHaveBeenCalled();
  });

  describe('reactions', () => {
    it('shows the reaction already given when a story is opened again', async () => {
      vi.mocked(api.get).mockResolvedValue({ success: true, data: [{ ...mockTextStory, my_reaction: 'fire' }] });
      render(<StoryViewer {...defaultProps} />);
      // The highlighted emoji is labelled as the one to tap to take it back.
      expect(await screen.findByRole('button', { name: 'Remove your Fire reaction' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'React with Fire' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'React with Love' })).toBeInTheDocument();
    });

    it('confirms a reaction with a Sent burst and keeps the other emojis usable', async () => {
      vi.mocked(api.post).mockResolvedValue({ success: true, data: { outcome: 'added', reaction_type: 'wow' } });
      render(<StoryViewer {...defaultProps} />);
      fireEvent.click(await screen.findByRole('button', { name: 'React with Wow' }));

      expect(await screen.findByTestId('reaction-burst')).toHaveTextContent('Sent');
      expect(await screen.findByRole('button', { name: 'Remove your Wow reaction' })).toBeInTheDocument();
      // Nothing is locked after one tap: the member can still change their mind.
      expect(screen.getByRole('button', { name: 'React with Love' })).not.toBeDisabled();
    });

    it('changes to a different reaction', async () => {
      vi.mocked(api.get).mockResolvedValue({ success: true, data: [{ ...mockTextStory, my_reaction: 'heart' }] });
      vi.mocked(api.post).mockResolvedValue({ success: true, data: { outcome: 'changed', reaction_type: 'clap' } });
      render(<StoryViewer {...defaultProps} />);
      fireEvent.click(await screen.findByRole('button', { name: 'React with Applause' }));

      expect(await screen.findByRole('button', { name: 'Remove your Applause reaction' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Remove your Love reaction' })).not.toBeInTheDocument();
    });

    it('takes a reaction back when the highlighted emoji is tapped again', async () => {
      vi.mocked(api.get).mockResolvedValue({ success: true, data: [{ ...mockTextStory, my_reaction: 'heart' }] });
      vi.mocked(api.post).mockResolvedValue({ success: true, data: { outcome: 'removed', reaction_type: null } });
      render(<StoryViewer {...defaultProps} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Remove your Love reaction' }));

      expect(await screen.findByRole('button', { name: 'React with Love' })).toBeInTheDocument();
      expect(api.post).toHaveBeenCalledWith('/v2/stories/101/react', { reaction_type: 'heart' });
      expect(screen.queryByTestId('reaction-burst')).not.toBeInTheDocument();
      expect(await screen.findByText('Reaction removed')).toBeInTheDocument();
    });

    it('puts the reaction back as it was when the server refuses', async () => {
      vi.mocked(api.post).mockImplementation(async (url: string) =>
        (url.endsWith('/react') ? { success: false } : { success: true }) as never);
      render(<StoryViewer {...defaultProps} />);
      fireEvent.click(await screen.findByRole('button', { name: 'React with Sad' }));

      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'React with Sad' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Remove your Sad reaction' })).not.toBeInTheDocument();
      });
    });

    it('shows each viewer\'s reaction in the owner\'s viewers list', async () => {
      const ownerUser = makeStoryUser({ user_id: 1 });
      vi.mocked(api.get).mockImplementation(async (url: string) => {
        if (url.includes('/viewers')) {
          return {
            success: true,
            data: [
              { id: 7, name: 'Aoife', avatar_url: null, viewed_at: '2026-03-23T12:30:00Z', reaction: 'heart' },
              { id: 8, name: 'Brendan', avatar_url: null, viewed_at: '2026-03-23T12:20:00Z', reaction: null },
            ],
          } as never;
        }
        return { success: true, data: [{ ...mockTextStory, user_id: 1, view_count: 2 }] } as never;
      });
      render(<StoryViewer storyUsers={[ownerUser]} initialUserIndex={0} onClose={vi.fn()} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Views: 2' }));

      expect(await screen.findByRole('img', { name: 'Reacted with Love' })).toBeInTheDocument();
      expect(screen.getAllByRole('img', { name: /Reacted with/ })).toHaveLength(1);
    });
  });

  describe('polls', () => {
    const poll = {
      ...mockTextStory,
      id: 301,
      media_type: 'poll' as const,
      poll_question: 'Tea or coffee?',
      poll_options: ['Tea', 'Coffee'],
      poll_results: { votes: { 0: 3, 1: 1 }, total_votes: 4 },
    };

    it('labels each option in the reader\'s language and records the vote', async () => {
      vi.mocked(api.get).mockResolvedValue({ success: true, data: [{ ...poll, my_poll_vote: null }] });
      vi.mocked(api.post).mockResolvedValue({ success: true, data: { votes: { 0: 4, 1: 1 }, total_votes: 5 } });
      render(<StoryViewer {...defaultProps} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Vote for Tea' }));
      await waitFor(() => expect(api.post).toHaveBeenCalledWith('/v2/stories/301/poll/vote', { option_index: 0 }));
      expect(await screen.findByText('80%')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Vote for Coffee' })).not.toBeInTheDocument();
    });

    it('shows the results straight away when the poll was voted on before', async () => {
      // It used to look open again, refuse the vote and never move on.
      vi.mocked(api.get).mockResolvedValue({ success: true, data: [{ ...poll, my_poll_vote: 1 }] });
      render(<StoryViewer {...defaultProps} />);
      expect(await screen.findByText('75%')).toBeInTheDocument();
      expect(screen.getByText('(your vote)')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Vote for Tea' })).not.toBeInTheDocument();
    });
  });

  describe('highlights', () => {
    it('plays the given saved stories and does not count them as new views', async () => {
      const saved = [{ ...mockTextStory, id: 401, text_content: 'Saved one' }];
      render(<StoryViewer {...defaultProps} presetStories={saved} />);
      expect(await screen.findByText('Saved one')).toBeInTheDocument();
      expect(api.get).not.toHaveBeenCalledWith(expect.stringContaining('/v2/stories/user/'));
      expect(api.post).not.toHaveBeenCalledWith('/v2/stories/401/view');
    });

    it('lets the owner add the story to a highlight from the menu', async () => {
      const ownerUser = makeStoryUser({ user_id: 1 });
      vi.mocked(api.get).mockImplementation((url: string) =>
        Promise.resolve(
          url === '/v2/stories/highlights/1'
            ? { success: true, data: [{ id: 9, title: 'Garden' }] }
            : { success: true, data: [{ ...mockTextStory, id: 501, user_id: 1 }] }
        )
      );
      vi.mocked(api.post).mockResolvedValue({ success: true, data: { added: true } });
      render(<StoryViewer storyUsers={[ownerUser]} initialUserIndex={0} onClose={vi.fn()} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Story options' }));
      fireEvent.click(screen.getByRole('button', { name: 'Add to highlight' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Garden' }));
      await waitFor(() => expect(api.post).toHaveBeenCalledWith('/v2/stories/highlights/9/items', { story_id: 501 }));
    });
  });

  describe('deleting your own story', () => {
    const ownerUser = makeStoryUser({ user_id: 1 });
    const twoOwnStories = [
      { ...mockTextStory, id: 201, user_id: 1, text_content: 'First of mine' },
      { ...mockTextStory, id: 202, user_id: 1, text_content: 'Second of mine' },
    ];

    it('asks inside the viewer, then deletes and moves on', async () => {
      vi.mocked(api.get).mockResolvedValue({ success: true, data: twoOwnStories });
      vi.mocked(api.delete).mockResolvedValue({ success: true, data: { deleted: true } });
      render(<StoryViewer storyUsers={[ownerUser]} initialUserIndex={0} onClose={vi.fn()} />);

      fireEvent.click(await screen.findByRole('button', { name: 'Story options' }));
      fireEvent.click(screen.getByRole('button', { name: 'Delete story' }));

      // The question is part of the viewer itself (the app-wide confirm box
      // opened underneath the viewer and froze the page).
      expect(screen.getByText('Delete this story? This cannot be undone.')).toBeInTheDocument();
      expect(api.delete).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
      await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/v2/stories/201'));
      expect(await screen.findByText('Second of mine')).toBeInTheDocument();
      expect(screen.queryByText('Delete this story? This cannot be undone.')).not.toBeInTheDocument();
    });

    it('Cancel keeps the story', async () => {
      vi.mocked(api.get).mockResolvedValue({ success: true, data: twoOwnStories });
      render(<StoryViewer storyUsers={[ownerUser]} initialUserIndex={0} onClose={vi.fn()} />);

      fireEvent.click(await screen.findByRole('button', { name: 'Story options' }));
      fireEvent.click(screen.getByRole('button', { name: 'Delete story' }));
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

      expect(screen.queryByText('Delete this story? This cannot be undone.')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Delete story' })).toBeInTheDocument();
      expect(api.delete).not.toHaveBeenCalled();
      expect(screen.getByText('First of mine')).toBeInTheDocument();
    });

    it('keeps the story when the server refuses', async () => {
      vi.mocked(api.get).mockResolvedValue({ success: true, data: twoOwnStories });
      vi.mocked(api.delete).mockResolvedValue({ success: false });
      render(<StoryViewer storyUsers={[ownerUser]} initialUserIndex={0} onClose={vi.fn()} />);

      fireEvent.click(await screen.findByRole('button', { name: 'Story options' }));
      fireEvent.click(screen.getByRole('button', { name: 'Delete story' }));
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

      await waitFor(() => expect(api.delete).toHaveBeenCalled());
      expect(screen.getByText('First of mine')).toBeInTheDocument();
    });
  });
});
