// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * StoriesBar — the row of story cards at the top of the feed, like Facebook's.
 *
 * - First card: "Create story", with your own photo and a "+" button.
 * - Then your own story (if you have one), then everyone else's: a tall card
 *   showing their newest story (photo, or the text on its colour), their photo
 *   in a ring (coloured while there is something you have not seen) and their
 *   first name.
 * - Clicking a card opens the StoryViewer at that person.
 */

import { useState, useEffect, useRef, useCallback } from 'react';

import Plus from 'lucide-react/icons/plus';
import ChevronLeft from 'lucide-react/icons/chevron-left';
import ChevronRight from 'lucide-react/icons/chevron-right';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/contexts';
import { api } from '@/lib/api';
import { logError } from '@/lib/logger';
import { resolveAvatarUrl, resolveThumbnailUrl } from '@/lib/helpers';
import { safeLocalStorageGet, safeLocalStorageSet } from '@/lib/safeStorage';
import { StoryViewer } from '@/components/stories/StoryViewer';
import { StoryCreator } from '@/components/stories/StoryCreator';
import { resolveStoryGradient } from '@/components/stories/storyBackground';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { OverlayActionButton } from '@/components/ui/OverlayActionButton';
import { Skeleton } from '@/components/ui/Skeleton';

/** What a person's card shows: their newest story the viewer may see. */
export interface StoryPreview {
  media_type: 'image' | 'text' | 'poll' | 'video';
  image_url?: string | null;
  text_content?: string | null;
  background_color?: string | null;
  background_gradient?: string | null;
}

export interface StoryUser {
  user_id: number;
  name: string;
  first_name: string;
  avatar_url?: string | null;
  story_count: number;
  has_unseen: boolean;
  is_own: boolean;
  is_connected: boolean;
  latest_at: string;
  preview?: StoryPreview | null;
}

interface StoriesBarProps {
  /** Legacy friends prop — ignored when API stories are loaded */
  friends?: Array<{ id: number; name: string; avatar_url?: string; is_online?: boolean }>;
  /** Draw nothing when nobody has a story; the page offers "Create story" itself. */
  collapseWhenEmpty?: boolean;
  /** Told whether there is any story to show, each time the row has loaded. */
  onHasStoriesChange?: (hasStories: boolean) => void;
  /** Lets the page open the story creator from its own button. */
  isCreatorOpen?: boolean;
  onCreatorOpenChange?: (isOpen: boolean) => void;
}

const HAD_STORIES_KEY = 'nexus_feed_had_stories';

/** Whether the last visit had stories: decides if their space is held while loading. */
export function hadStoriesLastVisit(): boolean {
  return safeLocalStorageGet(HAD_STORIES_KEY) === '1';
}

const SCROLL_DISTANCE = 360;
const MAX_STORY_NAME_LENGTH = 12;
const CARD_CLASSES =
  'group/card relative h-40 w-[104px] shrink-0 overflow-hidden rounded-xl p-0 sm:w-[112px] ' +
  'border border-[var(--border-default)] bg-[var(--surface-elevated)] shadow-sm';

const truncateName = (name: string, max = MAX_STORY_NAME_LENGTH): string =>
  name.length > max ? `${name.slice(0, max)}...` : name;

/** The card's picture: the story's photo, else the colour and words of a text story. */
function StoryCardBackground({ storyUser }: { storyUser: StoryUser }) {
  const preview = storyUser.preview;
  if (preview?.image_url) {
    return (
      <img
        src={resolveThumbnailUrl(preview.image_url, { width: 240, height: 420 })}
        alt=""
        loading="lazy"
        decoding="async"
        draggable={false}
        onError={(e) => { e.currentTarget.hidden = true; }}
        className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 group-hover/card:scale-105"
      />
    );
  }
  if (preview && (preview.media_type === 'text' || preview.media_type === 'poll')) {
    return (
      <div
        className="absolute inset-0 flex items-center justify-center p-3 transition-transform duration-300 group-hover/card:scale-105"
        style={{
          background: resolveStoryGradient(preview.background_gradient),
          backgroundColor: preview.background_color || undefined,
        }}
      >
        {preview.text_content && (
          <span className="line-clamp-4 whitespace-normal break-words text-center text-xs font-semibold leading-snug text-white drop-shadow">
            {preview.text_content}
          </span>
        )}
      </div>
    );
  }
  // No picture to show (an older server, or a video without a poster): the
  // person's own photo, softened, so the card is never empty.
  return (
    <div className="absolute inset-0 bg-linear-to-b from-[var(--surface-hover)] to-[var(--surface-elevated)]">
      {storyUser.avatar_url && (
        <img
          src={resolveAvatarUrl(storyUser.avatar_url)}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={(e) => { e.currentTarget.hidden = true; }}
          className="h-full w-full object-cover opacity-60 blur-[2px] transition-transform duration-300 group-hover/card:scale-105"
        />
      )}
    </div>
  );
}

export function StoriesBar({
  friends: _friends,
  collapseWhenEmpty = false,
  onHasStoriesChange,
  isCreatorOpen,
  onCreatorOpenChange,
}: StoriesBarProps) {
  // 'stories' is the viewer's wording. Loading it with the row matters: if it
  // is first fetched when a card is clicked, the page suspends while it loads,
  // the row reloads, and the just-opened viewer is lost (Dec 2026: the first
  // story clicked in a visit never opened).
  const { t } = useTranslation(['feed', 'stories']);
  const { user, isAuthenticated } = useAuth();
  const [storyUsers, setStoryUsers] = useState<StoryUser[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerStartIndex, setViewerStartIndex] = useState(0);
  const [ownCreatorOpen, setOwnCreatorOpen] = useState(false);
  const creatorOpen = isCreatorOpen ?? ownCreatorOpen;
  const setCreatorOpen = (open: boolean) => {
    setOwnCreatorOpen(open);
    onCreatorOpenChange?.(open);
  };
  const [showLeftArrow, setShowLeftArrow] = useState(false);
  const [showRightArrow, setShowRightArrow] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  const loadStories = useCallback(async () => {
    if (!isAuthenticated) return;
    try {
      setIsLoading(true);
      setLoadError(false);
      const response = await api.get<StoryUser[]>('/v2/stories');
      if (response.success && response.data) {
        const users = Array.isArray(response.data) ? response.data : [];
        setStoryUsers(users);
        safeLocalStorageSet(HAD_STORIES_KEY, users.length > 0 ? '1' : '0');
        onHasStoriesChange?.(users.length > 0);
      } else {
        setLoadError(true);
      }
    } catch (err) {
      logError('Failed to load stories', err);
      setLoadError(true);
    } finally {
      setIsLoading(false);
    }
  }, [isAuthenticated, onHasStoriesChange]);

  const loadStoriesRef = useRef(loadStories);
  useEffect(() => { loadStoriesRef.current = loadStories; }, [loadStories]);

  useEffect(() => {
    loadStoriesRef.current();
  }, []);

  // Scroll arrow visibility
  const updateArrows = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setShowLeftArrow(el.scrollLeft > 10);
    setShowRightArrow(el.scrollLeft + el.clientWidth < el.scrollWidth - 10);
  }, []);

  // The row only exists once loading ends (a skeleton shows first), so this
  // must re-run then. Running once on mount left the arrows off for good
  // (Dec 2026 audit: twelve stories, no way to reach the later ones by mouse).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    updateArrows();
    el.addEventListener('scroll', updateArrows, { passive: true });
    window.addEventListener('resize', updateArrows);
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateArrows) : null;
    observer?.observe(el);
    if (el.firstElementChild) observer?.observe(el.firstElementChild);
    return () => {
      el.removeEventListener('scroll', updateArrows);
      window.removeEventListener('resize', updateArrows);
      observer?.disconnect();
    };
  }, [updateArrows, isLoading, storyUsers.length]);

  const scroll = useCallback((direction: 'left' | 'right') => {
    const el = scrollRef.current;
    if (!el) return;
    const amount = direction === 'left' ? -SCROLL_DISTANCE : SCROLL_DISTANCE;
    el.scrollBy({ left: amount, behavior: 'smooth' });
  }, []);

  const handleStoryClick = (index: number) => {
    setViewerStartIndex(index);
    setViewerOpen(true);
  };

  const handleCreateClick = () => {
    setCreatorOpen(true);
  };

  const handleStoryCreated = () => {
    setCreatorOpen(false);
    loadStories();
  };

  const handleViewerClose = () => {
    setViewerOpen(false);
    // Refresh to update seen/unseen state
    loadStories();
  };

  if (!isAuthenticated) return null;

  // Show skeleton while loading
  // Placeholders only for the very first load. A later reload (after closing
  // the viewer, or a remount) keeps the cards, and with them any open viewer.
  if (isLoading && storyUsers.length === 0 && !creatorOpen) {
    if (collapseWhenEmpty && !hadStoriesLastVisit()) return null;
    return (
      <div className="w-full overflow-hidden">
        <div className="flex items-start gap-2 px-1 py-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-40 w-[104px] shrink-0 rounded-xl sm:w-[112px]" />
          ))}
        </div>
      </div>
    );
  }

  // Quiet inline error state with retry
  if (loadError && storyUsers.length === 0 && !creatorOpen) {
    return (
      <div className="flex items-center gap-2 px-1 py-2">
        <span className="text-xs text-[var(--text-muted)]">{t('stories.load_failed')}</span>
        <Button
          variant="ghost"
          size="sm"
          onPress={() => loadStories()}
          className="h-6 min-w-0 px-2 text-xs text-[var(--text-muted)] underline underline-offset-2"
        >
          {t('stories.retry')}
        </Button>
      </div>
    );
  }

  const creator = creatorOpen && (
    <StoryCreator
      onClose={() => setCreatorOpen(false)}
      onCreated={handleStoryCreated}
    />
  );

  if (collapseWhenEmpty && storyUsers.length === 0) return <>{creator}</>;

  const ownStoryIndex = storyUsers.findIndex((su) => su.is_own);
  const ownAvatar = resolveAvatarUrl(user?.avatar ?? null);

  const renderStoryCard = (storyUser: StoryUser, index: number) => {
    const label = storyUser.is_own
      ? t('stories.your_story')
      : truncateName((storyUser.first_name || storyUser.name || '').split(' ')[0] ?? '');
    return (
      <Button
        key={storyUser.user_id}
        variant="ghost"
        onPress={() => handleStoryClick(index)}
        className={CARD_CLASSES}
        aria-label={storyUser.is_own
          ? t('stories.view_your_story')
          : t('stories.view_story_from', { name: storyUser.first_name || storyUser.name })}
      >
        <StoryCardBackground storyUser={storyUser} />
        {/* Shade top and bottom so the photo ring and name always read */}
        <span className="pointer-events-none absolute inset-0 bg-linear-to-b from-black/45 via-transparent to-black/70" />
        <span className="pointer-events-none absolute inset-0 bg-black/0 transition-colors group-hover/card:bg-black/10" />
        {/* Ring: coloured while there is something unseen, grey once seen */}
        <span
          className={`absolute left-2 top-2 rounded-full p-[2px] ${
            storyUser.has_unseen
              ? 'bg-linear-to-tr from-companion via-accent to-accent-strong'
              : 'bg-white/60'
          }`}
        >
          <span className="block rounded-full bg-[var(--surface-elevated)] p-[1.5px]">
            <Avatar
              src={resolveAvatarUrl(storyUser.avatar_url ?? null)}
              name={storyUser.first_name || storyUser.name}
              className="h-9 w-9"
              size="sm"
            />
          </span>
        </span>
        <span className="absolute inset-x-2 bottom-2 truncate text-left text-xs font-semibold text-white drop-shadow">
          {label}
        </span>
      </Button>
    );
  };

  return (
    <>
      <div className="relative w-full group">
        {/* Left scroll arrow */}
        {showLeftArrow && (
          <OverlayActionButton
            variant="tertiary"
            onPress={() => scroll('left')}
            className="absolute left-1 top-1/2 -translate-y-1/2 z-10 rounded-full bg-[var(--surface-elevated)] shadow-md transition-opacity duration-200 border border-[var(--border-default)]"
            aria-label={t('stories.scroll_left')}
          >
            <ChevronLeft className="size-4 text-[var(--text-primary)]" aria-hidden="true" />
          </OverlayActionButton>
        )}

        {/* Right scroll arrow */}
        {showRightArrow && (
          <OverlayActionButton
            variant="tertiary"
            onPress={() => scroll('right')}
            className="absolute right-1 top-1/2 -translate-y-1/2 z-10 rounded-full bg-[var(--surface-elevated)] shadow-md transition-opacity duration-200 border border-[var(--border-default)]"
            aria-label={t('stories.scroll_right')}
          >
            <ChevronRight className="size-4 text-[var(--text-primary)]" aria-hidden="true" />
          </OverlayActionButton>
        )}

        <div ref={scrollRef} className="w-full overflow-x-auto scrollbar-hide">
          <div className="flex items-stretch gap-2 px-1 py-1 min-w-min">
            {/* Create story: your photo on top, a "+" on the seam, the label below */}
            <Button
              variant="ghost"
              onPress={handleCreateClick}
              className={`${CARD_CLASSES} flex flex-col items-stretch justify-start`}
              aria-label={t('stories.create_your_story')}
            >
              <span className="relative block h-[72%] w-full overflow-hidden bg-[var(--surface-hover)]">
                {/* Avatar falls back to initials when there is no photo or it fails to load */}
                <Avatar
                  src={ownAvatar}
                  name={user?.first_name || t('you')}
                  radius="none"
                  // Crop, never stretch: the photo box is taller than it is wide.
                  classNames={{ img: 'h-full w-full object-cover' }}
                  className="h-full w-full text-2xl transition-transform duration-300 group-hover/card:scale-105"
                />
              </span>
              <span className="absolute left-1/2 top-[72%] flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-4 border-[var(--surface-elevated)] bg-accent">
                <Plus className="h-4 w-4 text-white" aria-hidden="true" />
              </span>
              <span className="flex flex-1 items-end justify-center px-1 pb-2 text-center text-xs font-semibold text-[var(--text-primary)]">
                {t('stories.create_story')}
              </span>
            </Button>

            {ownStoryIndex >= 0 && renderStoryCard(storyUsers[ownStoryIndex]!, ownStoryIndex)}

            {storyUsers.map((storyUser, index) => (storyUser.is_own ? null : renderStoryCard(storyUser, index)))}
          </div>
        </div>
      </div>

      {/* Story Viewer Overlay */}
      {viewerOpen && storyUsers.length > 0 && (
        <StoryViewer
          storyUsers={storyUsers}
          initialUserIndex={viewerStartIndex}
          onClose={handleViewerClose}
          onCreateStory={() => {
            handleViewerClose();
            handleCreateClick();
          }}
        />
      )}

      {/* Story Creator Overlay */}
      {creator}
    </>
  );
}

export default StoriesBar;
