// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * StoryViewer — Fullscreen story viewer, laid out like Facebook's.
 *
 * - Large screens: an "All stories" list on the left, the story in the middle,
 *   with the previous and next person's cards and arrow buttons either side.
 * - Progress bars at the top, one per story. Pause/play button, and a sound
 *   button on videos.
 * - Pauses while the mouse is over the story, while a finger is held on it,
 *   while the reply box or a menu is open, and while the tab is hidden. Each
 *   of those is tracked separately, so one ending never resumes a story that
 *   another is still holding.
 * - Tap left/right to move between stories, swipe sideways between people,
 *   swipe down to close, double-tap the middle to send a heart.
 * - Keyboard: arrows move, Space pauses, Escape closes. Ignored while typing.
 */

import { useState, useEffect, useRef, useCallback } from 'react';
import { FocusScope } from '@react-aria/focus';
import { motion, AnimatePresence } from '@/lib/motion';

import X from 'lucide-react/icons/x';
import Eye from 'lucide-react/icons/eye';
import MoreHorizontal from 'lucide-react/icons/ellipsis';
import Trash2 from 'lucide-react/icons/trash-2';
import Play from 'lucide-react/icons/play';
import Pause from 'lucide-react/icons/pause';
import Volume2 from 'lucide-react/icons/volume-2';
import VolumeX from 'lucide-react/icons/volume-x';
import Plus from 'lucide-react/icons/plus';
import ChevronLeft from 'lucide-react/icons/chevron-left';
import ChevronRight from 'lucide-react/icons/chevron-right';
import Send from 'lucide-react/icons/send';
import Check from 'lucide-react/icons/check';
import Bookmark from 'lucide-react/icons/bookmark';
import { useTranslation } from 'react-i18next';
import { useAuth, useToast } from '@/contexts';
import { api } from '@/lib/api';
import { logError } from '@/lib/logger';
import { resolveAvatarUrl, resolveAssetUrl, resolveThumbnailUrl } from '@/lib/helpers';
import type { StoryUser } from '@/components/feed/StoriesBar';
import { Button, Avatar, Modal, ModalBody, ModalContent } from '@/components/ui';
import { resolveStoryGradient as resolveGradient } from './storyBackground';

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export interface Story {
  id: number;
  user_id: number;
  media_type: 'image' | 'text' | 'poll' | 'video';
  media_url?: string | null;
  /** The photo's description, written by its author; null when none. */
  media_alt?: string | null;
  thumbnail_url?: string | null;
  text_content?: string | null;
  text_style?: { fontFamily?: string; fontSize?: string } | null;
  background_color?: string | null;
  background_gradient?: string | null;
  duration: number;
  video_duration?: number | null;
  view_count: number;
  is_viewed: boolean;
  /** The signed-in member's own reaction to this story, if any. */
  my_reaction?: ReactionType | null;
  /** The option the signed-in member voted for on a poll story, if any. */
  my_poll_vote?: number | null;
  expires_at: string;
  created_at: string;
  user?: {
    id: number;
    name: string;
    first_name: string;
    avatar_url?: string | null;
  };
  poll_question?: string;
  poll_options?: string[];
  poll_results?: { votes: Record<number, number>; total_votes: number };
  stickers?: Array<{
    id: number;
    sticker_type: 'mention' | 'location' | 'link' | 'emoji' | 'text_tag';
    content: string;
    metadata?: Record<string, unknown> | null;
    position_x: number;
    position_y: number;
    rotation: number;
    scale: number;
  }>;
}

interface StoryViewerProps {
  storyUsers: StoryUser[];
  initialUserIndex: number;
  onClose: () => void;
  /** When given, the "All stories" panel offers a "Create a story" button. */
  onCreateStory?: () => void;
  /**
   * A highlight's saved stories. When given, the viewer plays exactly these
   * instead of fetching the person's live 24-hour stories, and hides the
   * live-story controls (All stories list, delete, add to highlight).
   */
  presetStories?: Story[];
}

interface OwnHighlight {
  id: number;
  title: string;
}

type PollResults = { votes: Record<number, number>; total_votes: number };

/** Round icon buttons over a story: white icon on a soft dark disc that reads on any photo. */
const OVERLAY_ICON_BUTTON =
  'size-11 min-h-11 min-w-0 rounded-full bg-black/35 p-0 text-white backdrop-blur-sm transition-colors hover:bg-black/60 data-[hovered=true]:bg-black/60';
const OVERLAY_ICON = 'h-5 w-5 text-white drop-shadow';

interface StoryViewerListItem {
  id: number;
  name: string;
  avatar_url?: string | null;
  viewed_at: string;
  /** This viewer's reaction to the story, if they reacted. */
  reaction?: ReactionType | null;
}

/**
 * Why a story is paused. Kept as a set so that, for example, moving the mouse
 * off the story does not restart it while the reply box still has focus.
 */
type PauseReason = 'manual' | 'hover' | 'hold' | 'hidden' | 'reply' | 'menu' | 'viewers' | 'sending';

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

const HEART_EMOJI = String.fromCodePoint(0x2764, 0xfe0f);

const REACTIONS = [
  { emoji: HEART_EMOJI, type: 'heart' },
  { emoji: '😂', type: 'laugh' },
  { emoji: '😮', type: 'wow' },
  { emoji: '🔥', type: 'fire' },
  { emoji: '👏', type: 'clap' },
  { emoji: '😢', type: 'sad' },
] as const;

type ReactionType = (typeof REACTIONS)[number]['type'];

const reactionEmoji = (type: string | null | undefined): string | null =>
  REACTIONS.find((r) => r.type === type)?.emoji ?? null;

/** Holding a finger or mouse button down this long pauses instead of tapping. */
const HOLD_MS = 200;
/** Movement beyond this many pixels makes a press a swipe, not a tap. */
const MOVE_THRESHOLD_PX = 10;
const SWIPE_MIN_PX = 80;
const SWIPE_MAX_MS = 500;
const DOUBLE_TAP_MS = 300;

function timeAgo(dateStr: string, t: (key: string, opts?: Record<string, unknown>) => string): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return t('viewer.time_just_now');
  if (mins < 60) return t('viewer.time_minutes_ago', { count: mins });
  const hours = Math.floor(mins / 60);
  if (hours < 24) return t('viewer.time_hours_ago', { count: hours });
  return t('viewer.time_days_ago', { count: Math.floor(hours / 24) });
}

/** True when a key press is going into a text field and must be left alone. */
function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

// ─────────────────────────────────────────────────────────────────────────────
// Stickers (shared by image, video and text stories)
// ─────────────────────────────────────────────────────────────────────────────

function StoryStickers({ stickers }: { stickers: Story['stickers'] }) {
  if (!stickers?.length) return null;
  return (
    <>
      {stickers.map((sticker) => (
        <div
          key={sticker.id}
          className="absolute pointer-events-none z-10"
          style={{
            left: `${sticker.position_x}%`,
            top: `${sticker.position_y}%`,
            transform: `translate(-50%, -50%) rotate(${sticker.rotation}deg) scale(${sticker.scale})`,
          }}
        >
          {sticker.sticker_type === 'mention' && (
            <span className="bg-white/20 backdrop-blur rounded-full px-3 py-1 text-white text-sm font-semibold">
              @{sticker.content}
            </span>
          )}
          {sticker.sticker_type === 'location' && (
            <span className="bg-white/20 backdrop-blur rounded-lg px-3 py-1.5 text-white text-sm flex items-center gap-1">
              {sticker.content}
            </span>
          )}
          {sticker.sticker_type === 'link' && (
            <span className="bg-white/20 backdrop-blur rounded-lg px-3 py-1.5 text-white text-sm underline">
              {sticker.content}
            </span>
          )}
          {sticker.sticker_type === 'emoji' && <span className="text-4xl">{sticker.content}</span>}
          {sticker.sticker_type === 'text_tag' && (
            <span className="bg-black/40 backdrop-blur rounded-lg px-3 py-1.5 text-white text-sm font-bold">
              {sticker.content}
            </span>
          )}
        </div>
      ))}
    </>
  );
}

function TextOverlay({ text }: { text?: string | null }) {
  if (!text) return null;
  return (
    <div className="absolute inset-0 flex items-center justify-center p-8">
      <p className="text-white text-xl font-semibold text-center drop-shadow-lg max-w-sm">{text}</p>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────────────────

export function StoryViewer({ storyUsers, initialUserIndex, onClose, onCreateStory, presetStories }: StoryViewerProps) {
  const { t } = useTranslation(['stories', 'common']);
  const { user: currentUser } = useAuth();
  const toast = useToast();
  const [currentUserIdx, setCurrentUserIdx] = useState(initialUserIndex);
  const [currentStoryIdx, setCurrentStoryIdx] = useState(0);
  const [stories, setStories] = useState<Story[]>([]);
  const [isLoadingStories, setIsLoadingStories] = useState(true);
  const [pauseReasons, setPauseReasons] = useState<ReadonlySet<PauseReason>>(() => new Set());
  const [isMuted, setIsMuted] = useState(false);
  const [showViewers, setShowViewers] = useState(false);
  const [viewers, setViewers] = useState<StoryViewerListItem[]>([]);
  const [showMenu, setShowMenu] = useState(false);
  /** The owner menu's own "Delete this story?" step (see handleDeleteStory). */
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  /** The option voted for in this visit; the server's my_poll_vote covers earlier visits. */
  const [myVoteLocal, setMyVoteLocal] = useState<number | null>(null);
  const [pollResults, setPollResults] = useState<PollResults | null>(null);
  /** The owner menu's "Add to highlight" step. */
  const [pickingHighlight, setPickingHighlight] = useState(false);
  const [ownHighlights, setOwnHighlights] = useState<OwnHighlight[] | null>(null);
  const [newHighlightTitle, setNewHighlightTitle] = useState('');
  const [isSavingHighlight, setIsSavingHighlight] = useState(false);
  /** A short "Sent" burst after reacting, and what a screen reader hears. */
  const [reactionBurst, setReactionBurst] = useState<{ emoji: string; key: number } | null>(null);
  const [reactionAnnouncement, setReactionAnnouncement] = useState('');
  const reactionInFlightRef = useRef(false);
  const burstTimerRef = useRef<number | null>(null);
  const [replyText, setReplyText] = useState('');
  const [isSendingReply, setIsSendingReply] = useState(false);

  const isPaused = pauseReasons.size > 0;
  const isManuallyPaused = pauseReasons.has('manual');

  // Progress lives in refs and is painted straight onto the bar, so the whole
  // viewer is not redrawn sixty times a second while a story plays.
  const elapsedMsRef = useRef(0);
  const activeBarRef = useRef<HTMLDivElement | null>(null);
  const activeTrackRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  /**
   * The mounted <video>, as state. The new story's video mounts a moment after
   * the story changes (the old one fades out first), so playback must start
   * when the element arrives, not when the story id changes. Keying playback
   * on the id alone left every second video in a row paused at 0:00
   * (Dec 2026: "it stops at the end of the first one").
   */
  const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null);
  const attachVideo = useCallback((el: HTMLVideoElement | null) => {
    videoRef.current = el;
    setVideoEl(el);
  }, []);
  const pausedRef = useRef(isPaused);
  const waitingForVoteRef = useRef(false);
  const advancedRef = useRef(false);

  const preloadedImages = useRef<Set<string>>(new Set());
  const lastTapRef = useRef(0);
  const holdTimerRef = useRef<number | null>(null);
  const holdActiveRef = useRef(false);
  const pressRef = useRef<{ x: number; y: number; time: number; moved: boolean } | null>(null);
  const storyViewStartRef = useRef(0);

  const currentUserStory = storyUsers[currentUserIdx];
  const currentStory = stories[currentStoryIdx];
  const isOwner = !!(currentUserStory && currentUser && currentUserStory.user_id === currentUser.id);
  const isVideo = currentStory?.media_type === 'video';
  const isHighlightMode = presetStories !== undefined;
  const myPollVote = myVoteLocal ?? currentStory?.my_poll_vote ?? null;
  const hasVoted = myPollVote !== null;

  const isWaitingForVote = currentStory?.media_type === 'poll' && !hasVoted;
  useEffect(() => {
    pausedRef.current = isPaused;
    waitingForVoteRef.current = isWaitingForVote;
  }, [isPaused, isWaitingForVote]);

  const addPause = useCallback((reason: PauseReason) => {
    setPauseReasons((prev) => (prev.has(reason) ? prev : new Set(prev).add(reason)));
  }, []);

  const removePause = useCallback((reason: PauseReason) => {
    setPauseReasons((prev) => {
      if (!prev.has(reason)) return prev;
      const next = new Set(prev);
      next.delete(reason);
      return next;
    });
  }, []);

  const toggleManualPause = useCallback(() => {
    setPauseReasons((prev) => {
      const next = new Set(prev);
      if (next.has('manual')) next.delete('manual');
      else next.add('manual');
      return next;
    });
  }, []);

  /** Moving to another story drops the pauses that belonged to the old one. */
  const resetForNewStory = useCallback(() => {
    elapsedMsRef.current = 0;
    advancedRef.current = false;
    setMyVoteLocal(null);
    setPollResults(null);
    setReactionBurst(null);
    setReactionAnnouncement('');
    setPauseReasons((prev) => {
      if (!prev.has('manual') && !prev.has('hold')) return prev;
      const next = new Set(prev);
      next.delete('manual');
      next.delete('hold');
      return next;
    });
  }, []);

  // ── Loading ────────────────────────────────────────────────────────────────

  const loadUserStories = useCallback(async (userId: number) => {
    setIsLoadingStories(true);
    setCurrentStoryIdx(0);
    resetForNewStory();

    if (presetStories) {
      setStories(presetStories);
      setIsLoadingStories(false);
      return;
    }

    try {
      const response = await api.get<Story[]>(`/v2/stories/user/${userId}`);
      if (response.success && response.data) {
        const storyList = Array.isArray(response.data) ? response.data : [];
        setStories(storyList);
        const firstUnseenIdx = storyList.findIndex((s) => !s.is_viewed);
        if (firstUnseenIdx > 0) setCurrentStoryIdx(firstUnseenIdx);
      } else {
        setStories([]);
      }
    } catch (err) {
      logError('Failed to load user stories', err);
      setStories([]);
    } finally {
      setIsLoadingStories(false);
    }
  }, [resetForNewStory, presetStories]);

  const currentStoryUserId = currentUserStory?.user_id;
  useEffect(() => {
    if (currentStoryUserId != null) loadUserStories(currentStoryUserId);
  }, [currentStoryUserId, loadUserStories]);

  // Mark as viewed + analytics
  const currentStoryId = currentStory?.id;
  useEffect(() => {
    if (currentStoryId == null) return;
    storyViewStartRef.current = Date.now();
    // A highlight replays old stories: it does not count as a new view.
    if (isHighlightMode) return;
    if (!isOwner) api.post(`/v2/stories/${currentStoryId}/view`).catch(() => {});
    api.post(`/v2/stories/${currentStoryId}/analytics`, { event_type: 'view_start' }).catch(() => {});
  }, [currentStoryId, isOwner, isHighlightMode]);

  // Preload the next person's avatar and the next story's image
  useEffect(() => {
    const nextUser = storyUsers[currentUserIdx + 1];
    if (nextUser?.avatar_url) {
      const img = new Image();
      img.src = resolveAvatarUrl(nextUser.avatar_url);
    }
  }, [currentUserIdx, storyUsers]);

  useEffect(() => {
    const nextStory = stories[currentStoryIdx + 1];
    if (nextStory?.media_type === 'image' && nextStory.media_url && !preloadedImages.current.has(nextStory.media_url)) {
      const img = new Image();
      img.src = resolveThumbnailUrl(nextStory.media_url, { width: 1080, height: 1920 });
      preloadedImages.current.add(nextStory.media_url);
    }
  }, [currentStoryIdx, stories]);

  // ── Navigation ─────────────────────────────────────────────────────────────

  const trackEvent = useCallback((eventType: string) => {
    if (currentStoryId == null || isHighlightMode) return;
    const watchMs = storyViewStartRef.current ? Date.now() - storyViewStartRef.current : undefined;
    api.post(`/v2/stories/${currentStoryId}/analytics`, {
      event_type: eventType,
      watch_duration_ms: watchMs,
    }).catch(() => {});
  }, [currentStoryId, isHighlightMode]);

  const goToUser = useCallback((idx: number) => {
    if (idx < 0 || idx >= storyUsers.length) return;
    setCurrentUserIdx(idx);
  }, [storyUsers.length]);

  const goNext = useCallback((how: 'complete' | 'tap' = 'tap') => {
    trackEvent(how === 'complete' ? 'view_complete' : 'tap_forward');
    if (currentStoryIdx < stories.length - 1) {
      resetForNewStory();
      setCurrentStoryIdx((prev) => prev + 1);
    } else if (currentUserIdx < storyUsers.length - 1) {
      setCurrentUserIdx((prev) => prev + 1);
    } else {
      onClose();
    }
  }, [currentStoryIdx, stories.length, currentUserIdx, storyUsers.length, onClose, trackEvent, resetForNewStory]);

  const goPrev = useCallback(() => {
    trackEvent('tap_back');
    if (currentStoryIdx > 0) {
      resetForNewStory();
      setCurrentStoryIdx((prev) => prev - 1);
    } else if (currentUserIdx > 0) {
      setCurrentUserIdx((prev) => prev - 1);
    } else {
      // First story of the first person: start it again, as Facebook does.
      elapsedMsRef.current = 0;
      if (videoRef.current) videoRef.current.currentTime = 0;
    }
  }, [currentStoryIdx, currentUserIdx, trackEvent, resetForNewStory]);

  // The animation loop must always call the newest version, never one captured
  // when the story started (that is how "watched to the end" was being lost).
  const goNextRef = useRef(goNext);
  useEffect(() => { goNextRef.current = goNext; }, [goNext]);

  // ── Progress loop ──────────────────────────────────────────────────────────

  useEffect(() => {
    if (!currentStory || isLoadingStories) return;

    const durationMs = Math.max(1, currentStory.duration || 5) * 1000;
    let frame = 0;
    let last = performance.now();

    const paint = (pct: number) => {
      const clamped = Math.min(Math.max(pct, 0), 1);
      if (activeBarRef.current) activeBarRef.current.style.width = `${clamped * 100}%`;
      activeTrackRef.current?.setAttribute('aria-valuenow', String(Math.round(clamped * 100)));
    };

    const tick = (now: number) => {
      const dt = now - last;
      last = now;

      const video = videoRef.current;
      const videoPlayable = currentStory.media_type === 'video' && !!video && !video.error;
      if (videoPlayable) {
        // A video's own clock drives the bar, so the bar matches its real length.
        if (video && Number.isFinite(video.duration) && video.duration > 0) {
          paint(video.currentTime / video.duration);
        }
      } else {
        // Everything else, including a video that failed to load, runs on a timer.
        if (!pausedRef.current && !waitingForVoteRef.current) {
          elapsedMsRef.current += dt;
        }
        const pct = elapsedMsRef.current / durationMs;
        paint(pct);
        if (pct >= 1 && !advancedRef.current) {
          advancedRef.current = true;
          goNextRef.current('complete');
          return;
        }
      }
      frame = requestAnimationFrame(tick);
    };

    paint(elapsedMsRef.current / durationMs);
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [currentStory, isLoadingStories]);

  // ── Video playback follows the pause state ────────────────────────────────

  useEffect(() => {
    const video = videoEl;
    // Only ever drive the current story's video, never one still fading out.
    if (!video || !isVideo || video.dataset.storyId !== String(currentStoryId)) return;
    if (isPaused) {
      video.pause();
      return;
    }
    const attempt = video.play();
    if (attempt && typeof attempt.catch === 'function') {
      attempt.catch(() => {
        // Browsers refuse to start a video with sound unless the person has
        // just interacted. Fall back to silent playback; the sound button
        // lets them turn it back on.
        if (!video.muted) {
          video.muted = true;
          setIsMuted(true);
          video.play().catch(() => {});
        }
      });
    }
  }, [isPaused, isVideo, currentStoryId, videoEl]);

  useEffect(() => {
    if (videoEl) videoEl.muted = isMuted;
  }, [isMuted, videoEl]);

  // ── Keyboard ───────────────────────────────────────────────────────────────

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showViewers) {
          setShowViewers(false);
          removePause('viewers');
          return;
        }
        if (showMenu) {
          setShowMenu(false);
          removePause('menu');
          return;
        }
        onClose();
        return;
      }
      // Leave typing alone: Space and the arrows belong to the reply box.
      if (isTypingTarget(e.target) || showViewers) return;

      switch (e.key) {
        case 'ArrowRight':
          goNext();
          break;
        case 'ArrowLeft':
          goPrev();
          break;
        case ' ':
          e.preventDefault();
          toggleManualPause();
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, goNext, goPrev, toggleManualPause, removePause, showViewers, showMenu]);

  // Pause while the tab is hidden, without undoing any other pause.
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.hidden) addPause('hidden');
      else removePause('hidden');
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [addPause, removePause]);

  useEffect(() => () => {
    if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
  }, []);

  // ── Reactions ──────────────────────────────────────────────────────────────

  // The member's reaction lives on the story itself, loaded from the server
  // (`my_reaction`), so reopening a story shows the reaction already given.
  const myReaction: ReactionType | null = currentStory?.my_reaction ?? null;

  const setStoryReaction = useCallback((storyId: number, reaction: ReactionType | null) => {
    setStories((prev) => prev.map((s) => (s.id === storyId ? { ...s, my_reaction: reaction } : s)));
  }, []);

  const showBurst = useCallback((type: ReactionType) => {
    const emoji = reactionEmoji(type);
    if (!emoji) return;
    if (burstTimerRef.current) window.clearTimeout(burstTimerRef.current);
    setReactionBurst({ emoji, key: Date.now() });
    burstTimerRef.current = window.setTimeout(() => setReactionBurst(null), 1100);
  }, []);

  useEffect(() => () => {
    if (burstTimerRef.current) window.clearTimeout(burstTimerRef.current);
  }, []);

  /**
   * Tap an emoji to react, a different one to change your reaction, and your
   * highlighted one to take it back: the server toggles the same way. A
   * double-tap only ever adds a heart; it never takes one back.
   */
  const handleReaction = useCallback(async (type: ReactionType, opts: { fromDoubleTap?: boolean } = {}) => {
    if (!currentStory || reactionInFlightRef.current) return;
    const storyId = currentStory.id;
    const previous: ReactionType | null = currentStory.my_reaction ?? null;

    if (opts.fromDoubleTap && previous === type) {
      showBurst(type);
      return;
    }

    const next: ReactionType | null = previous === type ? null : type;
    reactionInFlightRef.current = true;
    setStoryReaction(storyId, next);
    if (next) showBurst(next);
    try {
      const res = await api.post<{ outcome?: string; reaction_type?: ReactionType | null }>(
        `/v2/stories/${storyId}/react`,
        { reaction_type: type },
      );
      // api.post resolves { success:false } on a 4xx WITHOUT throwing.
      if (!res.success) {
        setStoryReaction(storyId, previous);
        setReactionBurst(null);
        return;
      }
      const saved = res.data && 'reaction_type' in res.data ? (res.data.reaction_type ?? null) : next;
      setStoryReaction(storyId, saved);
      setReactionAnnouncement(saved ? t('viewer.reaction_sent') : t('viewer.reaction_removed'));
    } catch (err) {
      logError('Failed to react to story', err);
      setStoryReaction(storyId, previous);
      setReactionBurst(null);
    } finally {
      reactionInFlightRef.current = false;
    }
  }, [currentStory, setStoryReaction, showBurst, t]);

  const handleDoubleTap = useCallback(() => {
    if (!currentStory || isOwner) return;
    void handleReaction('heart', { fromDoubleTap: true });
  }, [currentStory, isOwner, handleReaction]);

  // ── Pointer: tap, hold, swipe ─────────────────────────────────────────────

  const clearHoldTimer = () => {
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    pressRef.current = { x: e.clientX, y: e.clientY, time: Date.now(), moved: false };
    holdActiveRef.current = false;
    clearHoldTimer();
    holdTimerRef.current = window.setTimeout(() => {
      holdActiveRef.current = true;
      addPause('hold');
    }, HOLD_MS);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const press = pressRef.current;
    if (!press || press.moved) return;
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > MOVE_THRESHOLD_PX) {
      press.moved = true;
      if (!holdActiveRef.current) clearHoldTimer();
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const press = pressRef.current;
    pressRef.current = null;
    clearHoldTimer();
    if (!press) return;

    if (holdActiveRef.current) {
      holdActiveRef.current = false;
      removePause('hold');
      return;
    }

    const dx = e.clientX - press.x;
    const dy = e.clientY - press.y;

    if (press.moved) {
      if (Date.now() - press.time > SWIPE_MAX_MS) return;
      if (dy > SWIPE_MIN_PX && Math.abs(dx) < Math.abs(dy)) {
        onClose();
      } else if (Math.abs(dx) > SWIPE_MIN_PX && Math.abs(dy) < Math.abs(dx)) {
        goToUser(dx < 0 ? currentUserIdx + 1 : currentUserIdx - 1);
      }
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0.5;
    if (ratio < 1 / 3) {
      goPrev();
    } else if (ratio > 2 / 3) {
      goNext();
    } else {
      const now = Date.now();
      if (now - lastTapRef.current < DOUBLE_TAP_MS) {
        lastTapRef.current = 0;
        handleDoubleTap();
      } else {
        lastTapRef.current = now;
      }
    }
  };

  const handlePointerCancel = () => {
    pressRef.current = null;
    clearHoldTimer();
    if (holdActiveRef.current) {
      holdActiveRef.current = false;
      removePause('hold');
    }
  };

  // ── Poll, viewers, delete, reply ──────────────────────────────────────────

  const handlePollVote = async (optionIndex: number) => {
    if (!currentStory || hasVoted) return;
    const storyId = currentStory.id;
    setMyVoteLocal(optionIndex);
    try {
      const response = await api.post<PollResults & { my_poll_vote?: number | null }>(
        `/v2/stories/${storyId}/poll/vote`,
        { option_index: optionIndex }
      );
      if (response.success && response.data) {
        setPollResults({ votes: response.data.votes, total_votes: response.data.total_votes });
        return;
      }
      if (response.code === 'ALREADY_VOTED') {
        // Voted before on another device: show the results rather than an error.
        const data = response.data as (PollResults & { my_poll_vote?: number | null }) | undefined;
        if (data?.votes) setPollResults({ votes: data.votes, total_votes: data.total_votes });
        if (typeof data?.my_poll_vote === 'number') setMyVoteLocal(data.my_poll_vote);
        return;
      }
      setMyVoteLocal(null);
      toast.error(t('viewer.poll_vote_error'));
    } catch (err) {
      logError('Failed to vote on poll', err);
      setMyVoteLocal(null);
      toast.error(t('viewer.poll_vote_error'));
    }
  };

  const closeViewers = () => {
    setShowViewers(false);
    removePause('viewers');
  };

  const handleViewViewers = async () => {
    if (!currentStory || !isOwner) return;
    try {
      const response = await api.get<StoryViewerListItem[]>(`/v2/stories/${currentStory.id}/viewers`);
      if (response.success && response.data) {
        setViewers(Array.isArray(response.data) ? response.data : []);
        closeMenu(); // never leave the story menu open behind the list
        setShowViewers(true);
        addPause('viewers');
      }
    } catch (err) {
      logError('Failed to load viewers', err);
    }
  };

  const closeMenu = () => {
    setShowMenu(false);
    setConfirmingDelete(false);
    setPickingHighlight(false);
    setNewHighlightTitle('');
    removePause('menu');
  };

  const openHighlightPicker = async () => {
    setPickingHighlight(true);
    if (!currentUser) return;
    try {
      const res = await api.get<OwnHighlight[]>(`/v2/stories/highlights/${currentUser.id}`);
      setOwnHighlights(res.success && Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      logError('Failed to load highlights', err);
      setOwnHighlights([]);
    }
  };

  const addToHighlight = async (highlight: OwnHighlight) => {
    if (!currentStory || isSavingHighlight) return;
    setIsSavingHighlight(true);
    try {
      const res = await api.post(`/v2/stories/highlights/${highlight.id}/items`, { story_id: currentStory.id });
      if (res.success) {
        toast.success(t('viewer.added_to_highlight', { title: highlight.title }));
        closeMenu();
      } else {
        toast.error(res.error || t('viewer.highlight_add_error'));
      }
    } catch (err) {
      logError('Failed to add story to highlight', err);
      toast.error(t('viewer.highlight_add_error'));
    } finally {
      setIsSavingHighlight(false);
    }
  };

  const createHighlightWithStory = async () => {
    const title = newHighlightTitle.trim();
    if (!currentStory || !title || isSavingHighlight) return;
    setIsSavingHighlight(true);
    try {
      const res = await api.post('/v2/stories/highlights', { title, story_ids: [currentStory.id] });
      if (res.success) {
        toast.success(t('viewer.added_to_highlight', { title }));
        setOwnHighlights(null);
        closeMenu();
      } else {
        toast.error(res.error || t('viewer.highlight_add_error'));
      }
    } catch (err) {
      logError('Failed to create highlight', err);
      toast.error(t('viewer.highlight_add_error'));
    } finally {
      setIsSavingHighlight(false);
    }
  };

  /**
   * Deleting asks first, inside the owner menu. It used the app-wide confirm
   * box until Dec 2026, but that box opens underneath this full-screen viewer:
   * the member saw nothing, and the hidden box blocked every click, so the
   * page looked frozen and the story could not be deleted.
   */
  const handleDeleteStory = async () => {
    if (!currentStory || !isOwner || isDeleting) return;
    setIsDeleting(true);
    try {
      const deletedId = currentStory.id;
      const res = await api.delete(`/v2/stories/${deletedId}`);
      // Only treat the story as gone once the server confirms: api.delete
      // resolves { success:false } on a 4xx WITHOUT throwing.
      if (!res.success) {
        toast.error(t('viewer.delete_error'));
        return;
      }
      closeMenu();
      const remaining = stories.filter((s) => s.id !== deletedId);
      if (remaining.length === 0) {
        if (currentUserIdx < storyUsers.length - 1) setCurrentUserIdx((prev) => prev + 1);
        else onClose();
        return;
      }
      resetForNewStory();
      setStories(remaining);
      setCurrentStoryIdx((prev) => Math.min(prev, remaining.length - 1));
    } catch (err) {
      logError('Failed to delete story', err);
      toast.error(t('viewer.delete_error'));
    } finally {
      setIsDeleting(false);
    }
  };

  const handleReply = async () => {
    if (!currentStory || !replyText.trim() || isSendingReply) return;
    setIsSendingReply(true);
    addPause('sending');
    try {
      const res = await api.post(`/v2/stories/${currentStory.id}/reply`, { body: replyText.trim() });
      // api.post resolves { success:false } on a 4xx WITHOUT throwing: keep the
      // text on failure so they can retry, and never show a fake success.
      if (res.success) {
        toast.success(t('viewer.reply_sent'));
        setReplyText('');
      } else {
        toast.error(t('viewer.reply_error'));
      }
    } catch (err) {
      logError('Failed to send story reply', err);
      toast.error(t('viewer.reply_error'));
    } finally {
      setIsSendingReply(false);
      removePause('sending');
    }
  };

  if (!currentUserStory) return null;

  const prevUser = storyUsers[currentUserIdx - 1];
  const nextUser = storyUsers[currentUserIdx + 1];
  const ownStoryUsers = storyUsers.filter((su) => su.is_own);
  const otherStoryUsers = storyUsers.filter((su) => !su.is_own);
  const canGoBack = currentStoryIdx > 0 || currentUserIdx > 0;

  const renderPanelItem = (su: StoryUser) => {
    const idx = storyUsers.indexOf(su);
    const isActive = idx === currentUserIdx;
    return (
      <li key={su.user_id}>
        <Button
          variant="ghost"
          onPress={() => goToUser(idx)}
          aria-current={isActive ? 'true' : undefined}
          aria-label={t('viewer.story_from', { name: su.first_name || su.name })}
          className={`flex h-auto min-h-[64px] w-full items-center justify-start gap-3 rounded-xl px-2 py-2 text-left ${
            isActive ? 'bg-white/10' : 'hover:bg-white/5'
          }`}
        >
          <span
            className={`shrink-0 rounded-full p-[2px] ${
              su.has_unseen ? 'bg-linear-to-tr from-companion via-accent to-accent-strong' : 'bg-white/20'
            }`}
          >
            <span className="block rounded-full bg-neutral-900 p-[2px]">
              <Avatar
                src={resolveAvatarUrl(su.avatar_url ?? null)}
                name={su.first_name || su.name}
                size="md"
                className="h-12 w-12"
              />
            </span>
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-white">
              {su.is_own ? t('viewer.your_story') : su.first_name || su.name}
            </span>
            <span className="block text-xs text-white/60">{timeAgo(su.latest_at, (key, opts) => t(key, opts))}</span>
          </span>
        </Button>
      </li>
    );
  };

  const renderPeekCard = (su: StoryUser | undefined, direction: 'previous' | 'next') => {
    if (!su) return <div className="hidden lg:block w-40 shrink-0" aria-hidden="true" />;
    const idx = direction === 'previous' ? currentUserIdx - 1 : currentUserIdx + 1;
    return (
      <Button
        variant="ghost"
        onPress={() => goToUser(idx)}
        aria-label={t(direction === 'previous' ? 'viewer.previous_user' : 'viewer.next_user')}
        className="hidden lg:flex h-[min(280px,40vh)] w-40 shrink-0 flex-col items-center justify-center gap-3 rounded-2xl bg-white/5 p-3 opacity-70 transition-opacity hover:opacity-100"
      >
        <Avatar
          src={resolveAvatarUrl(su.avatar_url ?? null)}
          name={su.first_name || su.name}
          size="lg"
          className="h-16 w-16 ring-2 ring-white/40"
        />
        <span className="w-full truncate text-center text-sm font-semibold text-white">
          {su.is_own ? t('viewer.your_story') : su.first_name || su.name}
        </span>
      </Button>
    );
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      size="full"
      backdrop="opaque"
      hideCloseButton
      // The viewer fills the screen, so there is no "outside" to click.
      isDismissable={false}
      // Escape is handled below, so it closes the viewers list or menu first.
      isKeyboardDismissDisabled
      classNames={{
        base: 'h-dvh max-h-dvh border-0 bg-black p-0 text-white shadow-none',
        backdrop: 'bg-black',
        body: 'p-0',
        wrapper: 'p-0',
      }}
    >
      <ModalContent aria-label={t('viewer.story_from', { name: currentUserStory.name })}>
        <ModalBody
          className="relative flex h-dvh flex-row overflow-hidden p-0"
          aria-label={t('viewer.story_from', { name: currentUserStory.name })}
        >
          {/* All stories — large screens only */}
          {!isHighlightMode && <aside
            className="hidden lg:flex w-80 shrink-0 flex-col border-r border-white/10 bg-neutral-900"
            aria-label={t('viewer.all_stories')}
          >
            <h2 className="px-4 pb-2 pt-5 text-xl font-bold text-white">{t('viewer.all_stories')}</h2>
            <div className="flex-1 overflow-y-auto px-2 pb-4">
              {onCreateStory && (
                <Button
                  variant="ghost"
                  onPress={onCreateStory}
                  className="mb-2 flex h-auto min-h-[64px] w-full items-center justify-start gap-3 rounded-xl px-2 py-2 text-left hover:bg-white/5"
                >
                  <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-white/10">
                    <Plus className="h-6 w-6 text-accent" aria-hidden="true" />
                  </span>
                  <span className="text-sm font-semibold text-white">{t('viewer.create_story')}</span>
                </Button>
              )}
              {ownStoryUsers.length > 0 && <ul className="mb-2">{ownStoryUsers.map(renderPanelItem)}</ul>}
              <ul>{otherStoryUsers.map(renderPanelItem)}</ul>
            </div>
          </aside>}

          {/* Stage: previous card, arrow, story, arrow, next card */}
          <div className="relative flex flex-1 items-center justify-center gap-4 md:gap-6">
            {renderPeekCard(prevUser, 'previous')}

            <Button
              isIconOnly
              variant="ghost"
              onPress={goPrev}
              isDisabled={!canGoBack}
              aria-label={t('viewer.previous_story')}
              className="max-md:sr-only z-40 h-11 w-11 min-w-0 shrink-0 rounded-full bg-white/20 text-white transition-colors hover:bg-white/30 data-[hovered=true]:bg-white/30 disabled:opacity-30"
            >
              <ChevronLeft className="h-6 w-6 text-white" aria-hidden="true" />
            </Button>

            {/* Story card — 9:16 on larger screens, full screen on phones */}
            <div
              className="relative h-full w-full overflow-hidden bg-black md:h-[min(780px,92vh)] md:w-auto md:aspect-[9/16] md:rounded-2xl"
              onPointerEnter={(e) => { if (e.pointerType === 'mouse') addPause('hover'); }}
              onPointerLeave={(e) => { if (e.pointerType === 'mouse') removePause('hover'); }}
              data-testid="story-card"
              data-paused={isPaused ? 'true' : 'false'}
            >
              <AnimatePresence mode="wait">
                <motion.div
                  key={`${currentUserIdx}-${currentStoryIdx}`}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.15 }}
                  className="absolute inset-0"
                >
                  {isLoadingStories ? (
                    <div className="w-full h-full bg-gray-900 flex items-center justify-center">
                      <div className="w-8 h-8 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    </div>
                  ) : currentStory ? (
                    <>
                      {currentStory.media_type === 'image' && currentStory.media_url && (
                        <div className="relative w-full h-full overflow-hidden bg-black">
                          {/* A blurred copy fills the frame, so a wide photo shows whole, as on Facebook. */}
                          <img
                            src={resolveThumbnailUrl(currentStory.media_url, { width: 1080, height: 1920 })}
                            alt=""
                            aria-hidden="true"
                            className="absolute inset-0 h-full w-full scale-110 object-cover opacity-60 blur-2xl"
                            draggable={false}
                          />
                          <img
                            src={resolveThumbnailUrl(currentStory.media_url, { width: 1080, height: 1920 })}
                            // The author's own description, else "Story from {name}" (AWID report, point 6).
                            alt={currentStory.media_alt?.trim() || t('viewer.story_from', { name: currentUserStory.name })}
                            className="relative w-full h-full object-contain"
                            loading="eager"
                            decoding="async"
                            draggable={false}
                          />
                          <TextOverlay text={currentStory.text_content} />
                          <StoryStickers stickers={currentStory.stickers} />
                        </div>
                      )}

                      {currentStory.media_type === 'video' && currentStory.media_url && (
                        <div className="w-full h-full bg-black">
                          <video
                            ref={attachVideo}
                            key={currentStory.id}
                            data-story-id={currentStory.id}
                            src={resolveAssetUrl(currentStory.media_url)}
                            poster={currentStory.thumbnail_url ? resolveAssetUrl(currentStory.thumbnail_url) : undefined}
                            className="w-full h-full object-contain"
                            playsInline
                            preload="auto"
                            muted={isMuted}
                            onEnded={() => goNextRef.current('complete')}
                          />
                          <TextOverlay text={currentStory.text_content} />
                          <StoryStickers stickers={currentStory.stickers} />
                        </div>
                      )}

                      {currentStory.media_type === 'text' && (
                        <div
                          className="w-full h-full flex items-center justify-center p-8"
                          style={{
                            background: resolveGradient(currentStory.background_gradient),
                            backgroundColor: currentStory.background_color || 'var(--surface-solid)',
                          }}
                        >
                          <p
                            className="max-w-sm text-center text-2xl leading-[1.4] text-white drop-shadow-lg"
                            style={{
                              fontSize: currentStory.text_style?.fontSize,
                              fontFamily: currentStory.text_style?.fontFamily || 'sans-serif',
                            }}
                          >
                            {currentStory.text_content}
                          </p>
                          <StoryStickers stickers={currentStory.stickers} />
                        </div>
                      )}

                      {currentStory.media_type === 'poll' && (
                        <div
                          className="w-full h-full flex flex-col items-center justify-center p-8 gap-6"
                          style={{
                            background: resolveGradient(currentStory.background_gradient),
                            backgroundColor: currentStory.background_color || 'var(--surface-solid)',
                          }}
                        >
                          <h3 className="text-white text-xl font-bold text-center drop-shadow-lg max-w-sm">
                            {currentStory.poll_question}
                          </h3>
                          {/* Above the tap layer, so votes are not taken as taps */}
                          <div className="relative z-20 w-full max-w-sm flex flex-col gap-3">
                            {(currentStory.poll_options || []).map((option, idx) => {
                              const results = pollResults || currentStory.poll_results;
                              const totalVotes = results?.total_votes || 0;
                              const thisVotes = results?.votes?.[idx] || 0;
                              const pct = totalVotes > 0 ? Math.round((thisVotes / totalVotes) * 100) : 0;
                              const isMyVote = myPollVote === idx;

                              if (hasVoted) {
                                // Results: plain, fully readable rows (no faded disabled buttons).
                                return (
                                  <div
                                    key={idx}
                                    className={`relative min-h-[48px] w-full overflow-hidden rounded-xl bg-black/25 px-4 py-3 ${isMyVote ? 'ring-2 ring-white' : ''}`}
                                  >
                                    <motion.div
                                      initial={{ width: 0 }}
                                      animate={{ width: `${pct}%` }}
                                      transition={{ duration: 0.5, ease: 'easeOut' }}
                                      className={`absolute inset-y-0 left-0 rounded-xl ${isMyVote ? 'bg-white/40' : 'bg-white/25'}`}
                                    />
                                    <span className="relative z-10 flex items-center justify-between gap-3 text-sm font-semibold text-white">
                                      <span className="flex min-w-0 items-center gap-2">
                                        {isMyVote && <Check className="h-4 w-4 shrink-0" aria-hidden="true" />}
                                        <span className="truncate">{option}</span>
                                        {isMyVote && <span className="sr-only">{t('viewer.poll_your_vote')}</span>}
                                      </span>
                                      <span>{pct}%</span>
                                    </span>
                                  </div>
                                );
                              }

                              return (
                                <Button
                                  key={idx}
                                  variant="ghost"
                                  onPress={() => handlePollVote(idx)}
                                  className="relative min-h-[48px] w-full justify-start overflow-hidden rounded-xl bg-white/30 px-4 py-3 text-left text-sm font-semibold text-white transition-all hover:bg-white/40 data-[hovered=true]:bg-white/40 active:scale-[0.98]"
                                  aria-label={t('viewer.vote_for', { option })}
                                >
                                  {option}
                                </Button>
                              );
                            })}
                            {hasVoted && (
                              <p className="text-white/85 text-xs text-center mt-1 drop-shadow">
                                {t('viewer.poll_votes', { count: (pollResults || currentStory.poll_results)?.total_votes || 0 })}
                              </p>
                            )}
                          </div>
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="w-full h-full bg-gray-900 flex items-center justify-center">
                      <p className="text-white/75 text-sm">{t('empty.no_stories')}</p>
                    </div>
                  )}
                </motion.div>
              </AnimatePresence>

              {/* Reaction burst: the emoji, then "Sent", like Facebook. */}
              <AnimatePresence>
                {reactionBurst && (
                  <motion.div
                    key={reactionBurst.key}
                    data-testid="reaction-burst"
                    initial={{ opacity: 0, scale: 0.3 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 1.5 }}
                    transition={{ duration: 0.4 }}
                    className="absolute inset-0 flex flex-col items-center justify-center gap-3 z-40 pointer-events-none"
                  >
                    <span className="text-7xl drop-shadow-lg" aria-hidden="true">{reactionBurst.emoji}</span>
                    <span className="rounded-full bg-black/60 px-3 py-1 text-sm font-semibold text-white" aria-hidden="true">
                      {t('viewer.reaction_sent')}
                    </span>
                  </motion.div>
                )}
              </AnimatePresence>
              <span className="sr-only" role="status" aria-live="polite">{reactionAnnouncement}</span>

              {/* Tap, hold and swipe layer. Pointer-only: keyboard and screen
                  reader users have the arrow buttons and the pause button. */}
              <div
                aria-hidden="true"
                data-testid="story-tap-layer"
                className={`absolute inset-0 z-10 touch-none select-none ${currentStory?.media_type === 'poll' ? 'pointer-events-none' : ''}`}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerCancel}
              />

              {/* Top: progress bars and header */}
              <div className="pointer-events-none absolute inset-x-0 top-0 z-30 bg-gradient-to-b from-black/60 to-transparent px-3 pb-8 pt-2">
                {stories.length > 0 && (
                  <div className="flex gap-1">
                    {stories.map((s, idx) => (
                      <div
                        key={s.id}
                        ref={idx === currentStoryIdx ? activeTrackRef : undefined}
                        className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/35"
                        role="progressbar"
                        aria-label={t('viewer.progress_label', { current: idx + 1, total: stories.length })}
                        aria-valuenow={idx < currentStoryIdx ? 100 : 0}
                        aria-valuemin={0}
                        aria-valuemax={100}
                      >
                        <div
                          ref={idx === currentStoryIdx ? activeBarRef : undefined}
                          className="h-full rounded-full bg-white"
                          style={{ width: idx < currentStoryIdx ? '100%' : '0%' }}
                        />
                      </div>
                    ))}
                  </div>
                )}

                <div className="mt-3 flex items-center gap-2">
                  <Avatar
                    src={resolveAvatarUrl(currentUserStory.avatar_url ?? null)}
                    name={currentUserStory.name}
                    size="sm"
                    className="w-9 h-9 flex-shrink-0 ring-1 ring-white/30"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-white text-sm font-semibold truncate">{currentUserStory.name}</p>
                    {currentStory && (
                      <p className="text-white/70 text-xs">
                        {timeAgo(currentStory.created_at, (key, opts) => t(key, opts))}
                      </p>
                    )}
                  </div>

                  <div className="pointer-events-auto flex items-center gap-1">
                    <Button
                      isIconOnly
                      variant="ghost"
                      className={OVERLAY_ICON_BUTTON}
                      onPress={toggleManualPause}
                      aria-label={t(isManuallyPaused ? 'viewer.resume_story' : 'viewer.pause_story')}
                      aria-pressed={isManuallyPaused}
                    >
                      {isManuallyPaused
                        ? <Play className={OVERLAY_ICON} aria-hidden="true" />
                        : <Pause className={OVERLAY_ICON} aria-hidden="true" />}
                    </Button>

                    {isVideo && (
                      <Button
                        isIconOnly
                        variant="ghost"
                        className={OVERLAY_ICON_BUTTON}
                        onPress={() => setIsMuted((m) => !m)}
                        aria-label={t(isMuted ? 'viewer.unmute_story' : 'viewer.mute_story')}
                        aria-pressed={isMuted}
                      >
                        {isMuted
                          ? <VolumeX className={OVERLAY_ICON} aria-hidden="true" />
                          : <Volume2 className={OVERLAY_ICON} aria-hidden="true" />}
                      </Button>
                    )}

                    {isOwner && !isHighlightMode && (
                      <div className="relative">
                        <Button
                          isIconOnly
                          variant="ghost"
                          className={OVERLAY_ICON_BUTTON}
                          onPress={() => {
                            if (showMenu) closeMenu();
                            else { setShowMenu(true); addPause('menu'); }
                          }}
                          aria-label={t('viewer.story_options')}
                          aria-expanded={showMenu}
                        >
                          <MoreHorizontal className={OVERLAY_ICON} aria-hidden="true" />
                        </Button>
                        {showMenu && (
                          <div className="absolute right-0 top-12 z-50 min-w-[220px] overflow-hidden rounded-xl border border-white/10 bg-neutral-900 shadow-2xl">
                            {confirmingDelete ? (
                              <div role="group" aria-labelledby="story-delete-question" className="flex w-64 flex-col gap-3 p-3">
                                <p id="story-delete-question" className="text-sm text-white">
                                  {t('viewer.delete_story_confirm')}
                                </p>
                                <div className="flex justify-end gap-2">
                                  <Button
                                    variant="ghost"
                                    className="min-h-11 rounded-full bg-white/10 px-4 text-white hover:bg-white/20 data-[hovered=true]:bg-white/20"
                                    onPress={() => setConfirmingDelete(false)}
                                    isDisabled={isDeleting}
                                  >
                                    {t('common:cancel')}
                                  </Button>
                                  <Button
                                    variant="danger"
                                    className="min-h-11 rounded-full px-4"
                                    onPress={handleDeleteStory}
                                    isPending={isDeleting}
                                  >
                                    {t('common:delete')}
                                  </Button>
                                </div>
                              </div>
                            ) : pickingHighlight ? (
                              <div role="group" aria-labelledby="story-highlight-question" className="flex w-72 flex-col gap-2 p-3">
                                <p id="story-highlight-question" className="text-sm font-semibold text-white">
                                  {t('viewer.add_to_highlight')}
                                </p>
                                {ownHighlights === null ? (
                                  <p className="text-sm text-white/75">{t('viewer.loading')}</p>
                                ) : (
                                  ownHighlights.length > 0 && (
                                    <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto">
                                      {ownHighlights.map((h) => (
                                        <li key={h.id}>
                                          <Button
                                            variant="ghost"
                                            className="min-h-11 w-full justify-start rounded-lg px-3 text-sm text-white hover:bg-white/10 data-[hovered=true]:bg-white/10"
                                            onPress={() => addToHighlight(h)}
                                            isDisabled={isSavingHighlight}
                                          >
                                            {h.title}
                                          </Button>
                                        </li>
                                      ))}
                                    </ul>
                                  )
                                )}
                                <label htmlFor="story-new-highlight" className="pt-1 text-xs text-white/75">
                                  {t('viewer.new_highlight_label')}
                                </label>
                                <div className="flex gap-2">
                                  <input
                                    id="story-new-highlight"
                                    type="text"
                                    value={newHighlightTitle}
                                    onChange={(e) => setNewHighlightTitle(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') createHighlightWithStory();
                                    }}
                                    maxLength={50}
                                    placeholder={t('viewer.new_highlight_placeholder')}
                                    className="min-h-11 min-w-0 flex-1 rounded-lg border border-white/30 bg-black/30 px-3 text-sm text-white outline-none placeholder:text-white/60 focus-visible:ring-2 focus-visible:ring-white/60"
                                  />
                                  <Button
                                    variant="primary"
                                    className="min-h-11 rounded-lg px-3"
                                    onPress={createHighlightWithStory}
                                    isDisabled={!newHighlightTitle.trim()}
                                    isPending={isSavingHighlight}
                                  >
                                    {t('viewer.create_highlight')}
                                  </Button>
                                </div>
                                <Button
                                  variant="ghost"
                                  className="min-h-11 self-end rounded-full px-4 text-sm text-white hover:bg-white/10 data-[hovered=true]:bg-white/10"
                                  onPress={closeMenu}
                                >
                                  {t('common:cancel')}
                                </Button>
                              </div>
                            ) : (
                              <div className="flex flex-col py-1">
                                <Button
                                  variant="ghost"
                                  className="flex min-h-11 w-full items-center justify-start gap-3 rounded-none px-4 text-sm text-white hover:bg-white/10 data-[hovered=true]:bg-white/10"
                                  onPress={openHighlightPicker}
                                >
                                  <Bookmark className="h-4 w-4" aria-hidden="true" />
                                  {t('viewer.add_to_highlight')}
                                </Button>
                                <Button
                                  variant="ghost"
                                  className="flex min-h-11 w-full items-center justify-start gap-3 rounded-none px-4 text-sm text-red-400 hover:bg-white/10 data-[hovered=true]:bg-white/10"
                                  onPress={() => setConfirmingDelete(true)}
                                >
                                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                                  {t('viewer.delete_story')}
                                </Button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    <Button
                      isIconOnly
                      variant="ghost"
                      className={OVERLAY_ICON_BUTTON}
                      onPress={onClose}
                      aria-label={t('viewer.close')}
                    >
                      <X className={OVERLAY_ICON} aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              </div>

              {/* Bottom: viewers (owner) or reply + reactions. Outside the
                  per-story animation, so the reply box keeps its focus and text. */}
              <div className="absolute bottom-0 left-0 right-0 z-30 bg-gradient-to-t from-black/85 via-black/50 to-transparent px-4 pb-5 pt-20">
                {isOwner && currentStory && (
                  <Button
                    variant="ghost"
                    className="flex min-h-[32px] items-center gap-1.5 px-0 py-0 text-white/80 transition-colors hover:text-white"
                    onPress={handleViewViewers}
                    aria-label={t('viewer.view_count', { count: currentStory.view_count })}
                  >
                    <Eye className="w-4 h-4" aria-hidden="true" />
                    <span className="text-sm">{currentStory.view_count}</span>
                  </Button>
                )}

                {!isOwner && currentStory && currentStory.media_type !== 'poll' && (
                  <div className="flex flex-col gap-3">
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={replyText}
                        onChange={(e) => setReplyText(e.target.value)}
                        placeholder={t('viewer.reply_placeholder_generic')}
                        aria-label={t('viewer.reply_placeholder_generic')}
                        className="flex-1 rounded-full border border-white/40 bg-black/20 px-4 py-2.5 text-sm text-white outline-none placeholder:text-white/70 focus:border-white focus-visible:ring-2 focus-visible:ring-white/60"
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && replyText.trim()) handleReply();
                        }}
                        onFocus={() => addPause('reply')}
                        onBlur={() => { if (!replyText.trim()) removePause('reply'); }}
                        maxLength={500}
                      />
                      {replyText.trim() ? (
                        <Button
                          isIconOnly
                          variant="ghost"
                          className="size-11 min-h-11 min-w-0 rounded-full bg-white/20 p-0 text-white transition-colors hover:bg-white/30 data-[hovered=true]:bg-white/30"
                          onPress={handleReply}
                          isDisabled={isSendingReply}
                          aria-label={t('viewer.send_reply')}
                        >
                          <Send className="w-4 h-4 text-white" aria-hidden="true" />
                        </Button>
                      ) : null}
                    </div>
                    <div className="flex items-center justify-between gap-1">
                      {REACTIONS.map(({ emoji, type }) => {
                        const isMine = myReaction === type;
                        const name = t(`viewer.reaction_names.${type}`);
                        const label = isMine
                          ? t('viewer.remove_reaction', { reaction: name })
                          : t('viewer.react_with', { type: name });
                        return (
                          <Button
                            key={type}
                            isIconOnly
                            variant="ghost"
                            onPress={() => handleReaction(type)}
                            className={`h-10 w-10 min-w-0 rounded-full transition-all ${
                              isMine
                                ? 'bg-white/30 ring-2 ring-white scale-110'
                                : 'bg-transparent hover:bg-white/15 hover:scale-110 active:scale-95'
                            }`}
                            aria-pressed={isMine}
                            aria-label={label}
                            title={label}
                          >
                            <span className="text-2xl" aria-hidden="true">{emoji}</span>
                          </Button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Close the owner menu on an outside click. A click-catching
                  scrim, not a control: Escape is the keyboard path. */}
              {showMenu && (
                <div aria-hidden="true" className="absolute inset-0 z-20" onClick={closeMenu} />
              )}
            </div>

            <Button
              isIconOnly
              variant="ghost"
              onPress={() => goNext()}
              aria-label={t('viewer.next_story')}
              className="max-md:sr-only z-40 h-11 w-11 min-w-0 shrink-0 rounded-full bg-white/20 text-white transition-colors hover:bg-white/30 data-[hovered=true]:bg-white/30"
            >
              <ChevronRight className="h-6 w-6 text-white" aria-hidden="true" />
            </Button>

            {renderPeekCard(nextUser, 'next')}

            {/* Viewers list (owner) */}
            {showViewers && (
              <FocusScope contain restoreFocus autoFocus>
                <div className="absolute inset-0 z-50 flex items-end md:items-center justify-center">
                  <button
                    type="button"
                    className="absolute inset-0 w-full h-full cursor-default bg-black/40"
                    onClick={closeViewers}
                    aria-label={t('viewer.viewers_close')}
                  />
                  <motion.div
                    role="dialog"
                    aria-modal="true"
                    aria-label={t('viewer.viewers_title_count', { count: viewers.length })}
                    initial={{ y: 100, opacity: 0 }}
                    animate={{ y: 0, opacity: 1 }}
                    exit={{ y: 100, opacity: 0 }}
                    className="relative w-full md:w-[400px] max-h-[60vh] bg-gray-900 rounded-t-2xl md:rounded-2xl overflow-hidden"
                    onClick={(e: React.MouseEvent) => e.stopPropagation()}
                  >
                    <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
                      <h3 className="text-white font-semibold">{t('viewer.viewers_title_count', { count: viewers.length })}</h3>
                      <Button
                        isIconOnly
                        variant="ghost"
                        className="size-11 min-h-11 min-w-0 rounded-full p-0 text-white transition-colors hover:bg-white/10 data-[hovered=true]:bg-white/10"
                        onPress={closeViewers}
                        aria-label={t('viewer.viewers_close')}
                      >
                        <X className="w-4 h-4 text-white" aria-hidden="true" />
                      </Button>
                    </div>
                    <div className="overflow-y-auto max-h-[calc(60vh-50px)]">
                      {viewers.length === 0 ? (
                        <p className="text-white/75 text-sm text-center py-6">{t('viewer.viewers_empty')}</p>
                      ) : (
                        viewers.map((v) => (
                          <div key={v.id} className="flex items-center gap-3 px-4 py-3 hover:bg-white/5">
                            <Avatar src={resolveAvatarUrl(v.avatar_url ?? null)} name={v.name} size="sm" className="w-8 h-8" />
                            <div className="flex-1 min-w-0">
                              <p className="text-white text-sm font-medium truncate">{v.name}</p>
                              <p className="text-white/70 text-xs">{timeAgo(v.viewed_at, (key, opts) => t(key, opts))}</p>
                            </div>
                            {reactionEmoji(v.reaction) && (
                              <span
                                className="text-xl"
                                role="img"
                                aria-label={t('viewer.viewer_reacted', { reaction: t(`viewer.reaction_names.${v.reaction}`) })}
                              >
                                {reactionEmoji(v.reaction)}
                              </span>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  </motion.div>
                </div>
              </FocusScope>
            )}
          </div>
        </ModalBody>
      </ModalContent>
    </Modal>
  );
}

export default StoryViewer;
