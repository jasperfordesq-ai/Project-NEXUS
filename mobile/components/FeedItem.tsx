// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import ContentTranslation from '@/components/ContentTranslation';
import { buildWebUrl } from '@/lib/utils/webUrl';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Linking, Platform, Pressable, Share, Text, useWindowDimensions, View } from 'react-native';
import RemoteImage from '@/components/ui/RemoteImage';
import { Ionicons } from '@/components/ui/Icon';
import { router } from 'expo-router';
import { Card as HeroCard, Separator, Surface } from 'heroui-native';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { Chip } from '@/components/ui/StatusChip';
import * as Haptics from '@/lib/haptics';

import { useTranslation } from 'react-i18next';

import { getFeedAuthor, isGamificationMilestone, toggleBookmark, toggleLike, toggleReaction, type FeedItem as FeedItemType, type PollData, type ReactionsSummary, type ReactionType } from '@/lib/api/feed';
import {
  canModerateFeedType,
  hideFeedItem,
  markFeedItemNotInterested,
  muteFeedAuthor,
  reportFeedItem,
} from '@/lib/api/feedModeration';
import { describeApiError } from '@/lib/api/describeApiError';
import { toPlainText } from '@/lib/utils/plainText';
import { ApiResponseError } from '@/lib/api/client';
import BottomSheet from '@/components/ui/BottomSheet';
import MemberLink from '@/components/MemberLink';
import NativePressable from '@/components/ui/NativePressable';
import type { CommentTargetType } from '@/lib/api/comments';
import { announceListingSaved } from '@/lib/listings/listingChanges';
import { useAuth } from '@/lib/hooks/useAuth';
import { useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';
import { imageDescription } from '@/lib/utils/imageDescription';
import Avatar from '@/components/ui/Avatar';
import ImageCarousel from '@/components/ui/ImageCarousel';
import ActionSheet from '@/components/ui/ActionSheet';
import { useAppToast } from '@/components/ui/AppToast';
import CommentSheet from '@/components/comments/CommentSheet';
import ReactionBar, { REACTION_EMOJI_MAP } from '@/components/reactions/ReactionBar';
import ReactionSummaryRow from '@/components/reactions/ReactionSummaryRow';
import PollCard from '@/components/PollCard';
import { formatRelativeTime } from '@/lib/utils/formatRelativeTime';
import { useReducedMotion } from '@/lib/hooks/useReducedMotion';
import { withAlpha } from '@/lib/utils/color';
import { formatDecimal } from '@/lib/utils/decimal';
import { feedStartLabel, needsReadMore, webPathForFeedItem } from '@/lib/feed/feedCard';
import { announceFeedChange, announceFeedRemoval } from '@/lib/feed/feedListEdits';
import { useReadableAccent } from '@/lib/theme/accentForeground';

interface FeedItemProps {
  item: FeedItemType;
  disableDetailNavigation?: boolean;
  initialCommentsOpen?: boolean;
  initialCommentId?: number | null;
  onOpenComments?: (target: FeedCommentTarget) => void;
  /** Screen-level handler that opens the shared reactors sheet. Sheets cannot
   *  render from inside a FlatList row (portal never becomes visible), so the
   *  host screen owns the sheet — same architecture as onOpenComments. */
  onOpenReactors?: (target: FeedReactorsTarget) => void;
}

export interface FeedReactorsTarget {
  targetType: string;
  targetId: number;
  reactions: ReactionsSummary | null;
}

export interface FeedCommentTarget {
  targetType: CommentTargetType;
  targetId: number;
  initialCount: number;
}

type ChipColor = 'accent' | 'default' | 'success' | 'warning' | 'danger';

/**
 * The report reasons, deliberately the same closed list the listing report flow uses
 * (`app/(modals)/exchange-detail.tsx`). Chips rather than a text box: the server requires a
 * non-empty reason, and a member reporting something unpleasant should not have to compose a
 * sentence for the report to be accepted.
 */
const REPORT_REASONS = ['safety_concern', 'inappropriate', 'misleading', 'spam', 'other'] as const;
type ReportReason = (typeof REPORT_REASONS)[number];

/**
 * Feed types that are drawn as a card.
 *
 * `badge_earned` / `level_up` are excluded: gamification milestones are no longer
 * feed content (owner instruction, 2026-08-27) and never reach a card. Keeping
 * this as an exhaustive Record means a NEW feed type still has to be given a
 * presentation here rather than silently falling back.
 */
type FeedCardVisualType = Exclude<FeedItemType['type'], 'badge_earned' | 'level_up'>;

const TYPE_CONFIG: Record<
  FeedCardVisualType,
  {
    chipColor: ChipColor;
    icon: keyof typeof Ionicons.glyphMap;
    strip: readonly [string, string, string];
  }
> = {
  post: {
    chipColor: 'default',
    icon: 'chatbox-ellipses-outline',
    strip: ['#D4D4D8', '#E4E4E7', '#D4D4D8'],
  },
  listing: {
    chipColor: 'accent',
    icon: 'swap-horizontal-outline',
    strip: ['#6366F1', '#3B82F6', '#6366F1'],
  },
  event: {
    chipColor: 'success',
    icon: 'calendar-outline',
    strip: ['#10B981', '#22C55E', '#10B981'],
  },
  poll: {
    chipColor: 'warning',
    icon: 'stats-chart-outline',
    strip: ['#F59E0B', '#F97316', '#F59E0B'],
  },
  goal: {
    chipColor: 'accent',
    icon: 'flag-outline',
    strip: ['#A855F7', '#EC4899', '#A855F7'],
  },
  review: {
    chipColor: 'warning',
    icon: 'star-outline',
    strip: ['#F59E0B', '#EAB308', '#F59E0B'],
  },
  job: {
    chipColor: 'accent',
    icon: 'briefcase-outline',
    strip: ['#3B82F6', '#06B6D4', '#3B82F6'],
  },
  challenge: {
    chipColor: 'accent',
    icon: 'trophy-outline',
    strip: ['#8B5CF6', '#A855F7', '#8B5CF6'],
  },
  volunteer: {
    chipColor: 'success',
    icon: 'heart-outline',
    strip: ['#22C55E', '#10B981', '#22C55E'],
  },
  blog: {
    chipColor: 'accent',
    icon: 'book-outline',
    strip: ['#0EA5E9', '#3B82F6', '#0EA5E9'],
  },
  discussion: {
    chipColor: 'accent',
    icon: 'people-outline',
    strip: ['#D946EF', '#A855F7', '#D946EF'],
  },
  // Colours follow the web card's podcast gradients (fuchsia/violet, violet/blue).
  podcast_show: {
    chipColor: 'accent',
    icon: 'mic-outline',
    strip: ['#D946EF', '#8B5CF6', '#D946EF'],
  },
  podcast_episode: {
    chipColor: 'accent',
    icon: 'headset-outline',
    strip: ['#8B5CF6', '#3B82F6', '#8B5CF6'],
  },
  resource: {
    chipColor: 'accent',
    icon: 'library-outline',
    strip: ['#14B8A6', '#06B6D4', '#14B8A6'],
  },
  volunteer_hours: {
    chipColor: 'success',
    icon: 'hourglass-outline',
    strip: ['#22C55E', '#10B981', '#22C55E'],
  },
  course: {
    chipColor: 'accent',
    icon: 'school-outline',
    strip: ['#0EA5E9', '#3B82F6', '#0EA5E9'],
  },
};

const DEFAULT_TYPE_CONFIG = TYPE_CONFIG.post;

/** Lines of a post shown in a list before "Read more". */
const PREVIEW_LINES = 5;

const COMMENTABLE_TYPES = new Set<FeedItemType['type']>([
  'post',
  'listing',
  'event',
  'poll',
  'goal',
  'job',
  'challenge',
  'volunteer',
  'review',
  'blog',
  'discussion',
  'resource',
]);

const BOOKMARKABLE_TYPES = new Set<FeedItemType['type']>([
  'post',
  'listing',
  'event',
  'job',
  'blog',
  'discussion',
]);

/**
 * Feed item types the LIKE endpoint accepts — MUST stay in sync with
 * App\Http\Controllers\Api\SocialController::VALID_LIKE_TARGETS.
 *
 * 🔴 This set existed on the web and not here, and its absence was a live bug. The
 * heart in the card footer was rendered for EVERY feed item. On a milestone card
 * (`level_up`, `badge_earned`) there is no entity to like or react to, and both
 * endpoints refuse it — measured 2026-08-20 against the local API:
 *
 *   POST /api/v2/reactions  {target_type: "level_up"}     -> 400 Invalid target_type
 *   POST /api/v2/feed/like  {target_type: "badge_earned"} -> 400 Invalid target_type
 *
 * So tapping that heart could only ever fail: the optimistic update flipped the icon,
 * the request 400'd, the state reverted and a "reaction failed" toast appeared. On a
 * gamification-heavy feed that is most of the cards — 3 of the first 4 in the test
 * fixture. It reads as "the app cannot save my reactions", which is exactly how it was
 * reported.
 *
 * `react-frontend/src/components/feed/FeedCard.tsx` fixed this by rendering NO
 * like/react control on milestone cards, citing Sentry NEXUS-PHP-1Y. Mobile never got
 * that fix. This is that fix.
 */
const LIKEABLE_TYPES = new Set<FeedItemType['type']>([
  'post',
  'listing',
  'event',
  'poll',
  'goal',
  'resource',
  'volunteer',
  'review',
  'challenge',
  'job',
  'blog',
  'discussion',
]);

/**
 * Feed item types that support emoji reactions — MUST stay in sync with
 * App\Services\ReactionService::VALID_TARGET_TYPES (mirrors the web
 * REACTABLE_FEED_TYPES in FeedCard.tsx).
 */
const REACTABLE_TYPES = new Set<FeedItemType['type']>([
  'post',
  'listing',
  'event',
  'goal',
  'poll',
  'review',
  'volunteer',
  'challenge',
  'resource',
  'job',
  'blog',
  'discussion',
]);

function getTypeConfig(type: FeedItemType['type'] | string) {
  return TYPE_CONFIG[type as FeedCardVisualType] ?? DEFAULT_TYPE_CONFIG;
}

function getTypeColor(type: FeedItemType['type'] | string): ChipColor {
  return getTypeConfig(type).chipColor;
}

function getTypeIcon(type: FeedItemType['type'] | string): keyof typeof Ionicons.glyphMap {
  return getTypeConfig(type).icon;
}

function getDetailTarget(item: FeedItemType) {
  switch (item.type) {
    case 'listing':
      return { pathname: '/(modals)/exchange-detail', params: { id: String(item.id) }, labelKey: 'detail.listing' };
    case 'event':
      return { pathname: '/(modals)/event-detail', params: { id: String(item.id) }, labelKey: 'detail.event' };
    case 'job':
      return { pathname: '/(modals)/job-detail', params: { id: String(item.id) }, labelKey: 'detail.job' };
    case 'volunteer':
      return { pathname: '/(modals)/volunteering-detail', params: { id: String(item.id) }, labelKey: 'detail.volunteer' };
    case 'goal':
      return { pathname: '/(modals)/goal-detail', params: { id: String(item.id) }, labelKey: 'detail.goal' };
    case 'review':
      return item.receiver ? { pathname: '/(modals)/member-profile', params: { id: String(item.receiver.id) }, labelKey: 'detail.profile' } : null;
    case 'blog':
      return item.slug ? { pathname: '/(modals)/blog-post', params: { id: item.slug }, labelKey: 'detail.blog' } : null;
    /*
     * 🔴 Podcast cards had no case here until 2026-10-24, so tapping one did nothing on
     * either phone. The routes take slugs, not ids — mirror the web's getItemDetailPath.
     */
    case 'podcast_show':
      return item.slug
        ? { pathname: '/(modals)/podcast-show', params: { slug: item.slug }, labelKey: 'detail.podcastShow' }
        : null;
    case 'podcast_episode':
      return item.slug && item.show_slug
        ? {
            pathname: '/(modals)/podcast-episode',
            params: { showSlug: item.show_slug, episodeSlug: item.slug },
            labelKey: 'detail.podcastEpisode',
          }
        : null;
    case 'course':
      return { pathname: '/(modals)/course-detail', params: { id: String(item.id) }, labelKey: 'detail.course' };
    case 'poll':
      return { pathname: '/(modals)/poll-detail', params: { id: String(item.id) }, labelKey: 'pollsScreen.viewPoll' };
    case 'challenge':
      return { pathname: '/(modals)/ideation-detail', params: { id: String(item.id) }, labelKey: 'detail.challenge' };
    case 'post':
    case 'discussion':
    case 'resource':
      return { pathname: '/(modals)/feed-item-detail', params: { id: String(item.id), type: item.type }, labelKey: 'detail.post' };
    /*
     * 🔴 `badge_earned` and `level_up` were in the list above, and the link they produced
     * ALWAYS dead-ended. Found by walking the app on 2026-08-20: tapping "View post" on a
     * badge card opens a screen reading "Not found. Something went wrong. Please try
     * again." with a Retry button that fails identically for ever.
     *
     * Why it cannot work: the detail screen calls `getFeedItem(type, id)`, and
     * `POLYMORPHIC_FEED_TYPES` in lib/api/feed.ts does not include these two — so
     * `safeType` silently falls back to `'post'` and it fetches
     * `GET /api/v2/feed/posts/<id>` with a GAMIFICATION event id. Measured:
     *
     *   GET /api/v2/feed/posts/674            -> 404 {"code":"NOT_FOUND","message":"Post not found"}
     *   GET /api/v2/feed/items/listing/515    -> 200 (real content, for contrast)
     *
     * There is no post behind a milestone, so there is nothing to link to. Same family as
     * the react/like control being rendered on these cards: an action offered on a card
     * that has nothing behind it. Returning null removes the link rather than leaving a
     * button whose only outcome is an error screen.
     */
    case 'badge_earned':
    case 'level_up':
      return null;
    default:
      return null;
  }
}

function FeedItemInner({
  item,
  disableDetailNavigation = false,
  initialCommentsOpen = false,
  initialCommentId = null,
  onOpenComments,
  onOpenReactors,
}: FeedItemProps) {
  const { t } = useTranslation(['home', 'exchanges', 'common']);
  const { show: showToast } = useAppToast();
  // Muting yourself is meaningless, so the option is hidden on your own content.
  const currentUserId = useAuth().user?.id ?? null;

  /**
   * 🔴 Getting content off your own feed, and telling someone about it.
   *
   * Until 2026-08-22 the card's "…" menu offered Share, Save and View post — nothing about
   * the content itself. The website has had hide, not-interested and mute since the V2 feed
   * was built, and the server's report endpoint alerts the community's moderators. On the
   * phone there was no way to do any of it, which is a safeguarding gap and not a
   * convenience one.
   *
   * `dismissed` hides the card locally the moment the server accepts a hide or a mute. The
   * feed is not re-fetched for one action, so without this the member taps "Hide this" and
   * the post stays exactly where it was, which reads as a dead control.
   */
  const [dismissed, setDismissed] = useState(false);
  const [reportSheetVisible, setReportSheetVisible] = useState(false);
  const [reportReason, setReportReason] = useState<ReportReason>('safety_concern');
  const [isReporting, setIsReporting] = useState(false);
  const primary = useReadableAccent();
  const { tenant } = useTenant();
  const theme = useTheme();
  const reduceMotion = useReducedMotion();

  const { width: screenWidth, fontScale } = useWindowDimensions();

  const [liked, setLiked] = useState(item.is_liked ?? false);
  const [likesCount, setLikesCount] = useState(item.likes_count ?? 0);
  const [reactions, setReactions] = useState<ReactionsSummary | null>(item.reactions ?? null);
  const [reactionBarVisible, setReactionBarVisible] = useState(false);
  const isReactingRef = useRef(false);
  const [commentsCount, setCommentsCount] = useState(item.comments_count ?? 0);
  const [pollData, setPollData] = useState<PollData | null | undefined>(item.poll_data);
  const [bookmarked, setBookmarked] = useState(item.is_bookmarked ?? false);
  const [actionSheetVisible, setActionSheetVisible] = useState(false);
  const [commentsVisible, setCommentsVisible] = useState(initialCommentsOpen);

  useEffect(() => {
    if (initialCommentsOpen) setCommentsVisible(true);
  }, [initialCommentsOpen, item.id, item.type]);

  const publish = useCallback((patch: Partial<FeedItemType>) => {
    announceFeedChange({ type: item.type, id: item.id }, patch);
  }, [item.id, item.type]);

  // Server truth wins after a refresh: when the parent hands us a NEW item
  // object (refetch), reseed the interaction state. 🔴 `publish` also makes a new
  // object, so EVERY change of this state must be published with it, optimistic ones
  // and roll-backs included — otherwise this puts the old value back on screen.
  useEffect(() => {
    setLiked(item.is_liked ?? false);
    setLikesCount(item.likes_count ?? 0);
    setReactions(item.reactions ?? null);
    setBookmarked(item.is_bookmarked ?? false);
    setPollData(item.poll_data);
    setCommentsCount(item.comments_count ?? 0);
  }, [item]);

  // FlatList recycles rows — never let a pending tap/hold timer fire against
  // a different item after this row unmounts.
  useEffect(() => {
    return () => {
      if (singleTapTimerRef.current) {
        clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      if (holdTimerRef.current) {
        clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
    };
  }, []);

  const lastTapRef = useRef<number>(0);
  const singleTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const overlayOpacity = useRef(new Animated.Value(0)).current;
  const overlayScale = useRef(new Animated.Value(0.5)).current;
  const heartBtnScale = useRef(new Animated.Value(1)).current;

  const performLike = useCallback(async () => {
    const apply = (isLiked: boolean, count: number) => {
      setLiked(isLiked);
      setLikesCount(count);
      publish({ is_liked: isLiked, likes_count: count });
    };
    apply(!liked, likesCount + (liked ? -1 : 1));

    try {
      const result = await toggleLike(item.type, item.id);
      apply(result.data.action === 'liked', result.data.likes_count);
    } catch (err) {
      apply(liked, likesCount);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('reaction.failed')), variant: 'danger' });
    }
  }, [liked, likesCount, item.id, item.type, publish, showToast, t]);

  const isReactable = REACTABLE_TYPES.has(item.type);
  /**
   * Whether a heart/emoji control can do anything at all for this item. A milestone
   * card is neither reactable nor likeable, so showing one guarantees a 400 — see the
   * LIKEABLE_TYPES note above.
   */
  const canRespond = isReactable || LIKEABLE_TYPES.has(item.type);
  const userReaction = reactions?.user_reaction ?? null;

  /**
   * Toggle an emoji reaction (web parity). Tapping the current reaction
   * removes it; selecting a different one switches to it. Optimistic update
   * reconciled from the server's authoritative summary.
   */
  const performReact = useCallback(async (type: ReactionType) => {
    if (isReactingRef.current) return;
    isReactingRef.current = true;
    setReactionBarVisible(false);

    const previous = reactions ?? { counts: {}, total: 0, user_reaction: null };
    const apply = (next: ReactionsSummary) => {
      setReactions(next);
      publish({ reactions: next, is_liked: next.user_reaction !== null, likes_count: next.total });
    };
    const counts = { ...previous.counts };
    let newUserReaction: string | null;
    if (previous.user_reaction === type) {
      counts[type] = Math.max(0, (counts[type] ?? 1) - 1);
      newUserReaction = null;
    } else {
      if (previous.user_reaction) {
        counts[previous.user_reaction] = Math.max(0, (counts[previous.user_reaction] ?? 1) - 1);
      }
      counts[type] = (counts[type] ?? 0) + 1;
      newUserReaction = type;
    }
    const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
    apply({ ...previous, counts, total, user_reaction: newUserReaction });

    try {
      const result = await toggleReaction(item.type, item.id, type);
      if (result.data?.reactions) {
        apply(result.data.reactions);
      }
    } catch (err) {
      apply(previous);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('reaction.failed')), variant: 'danger' });
    } finally {
      isReactingRef.current = false;
    }
  }, [item.id, item.type, publish, reactions, showToast, t]);

  function showHeartOverlay() {
    if (reduceMotion) return;
    overlayOpacity.setValue(1);
    overlayScale.setValue(0.5);

    Animated.parallel([
      Animated.spring(overlayScale, {
        toValue: 1.0,
        friction: 4,
        tension: 80,
        useNativeDriver: true,
      }),
      Animated.timing(overlayOpacity, {
        toValue: 0,
        duration: 1000,
        useNativeDriver: true,
      }),
    ]).start();
  }

  function animateHeartButton() {
    heartBtnScale.setValue(1);
    if (reduceMotion) return;
    Animated.spring(heartBtnScale, {
      toValue: 1.3,
      friction: 3,
      tension: 200,
      useNativeDriver: true,
    }).start(() => {
      Animated.spring(heartBtnScale, {
        toValue: 1.0,
        friction: 3,
        tension: 200,
        useNativeDriver: true,
      }).start();
    });
  }

  function navigateToDetail() {
    if (disableDetailNavigation) return;
    setReactionBarVisible(false);
    const detailTarget = getDetailTarget(item);
    if (detailTarget) {
      router.push({ pathname: detailTarget.pathname as never, params: detailTarget.params });
    }
  }

  function handleFeedImagePress() {
    if (detailTarget) {
      navigateToDetail();
      return;
    }
    if (imageUrl) {
      router.push({ pathname: '/(modals)/image-viewer', params: { uri: imageUrl, title: item.title ?? '' } });
    }
  }

  function handleDoubleTap() {
    const now = Date.now();
    if (now - lastTapRef.current < 300) {
      lastTapRef.current = 0;
      if (singleTapTimerRef.current) {
        clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      // 🔴 A double tap on a card nothing can be liked on (a podcast, say) used to send a
      // like anyway, and the server answered 400 "Invalid target_type" as a toast. There
      // is nothing to like, so treat the double tap as the open it was meant to be.
      if (!canRespond) {
        navigateToDetail();
        return;
      }
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      showHeartOverlay();
      animateHeartButton();
      if (isReactable) {
        if (!userReaction) void performReact('like');
      } else if (!liked) {
        void performLike();
      }
    } else {
      lastTapRef.current = now;
      singleTapTimerRef.current = setTimeout(() => {
        navigateToDetail();
      }, 300);
    }
  }

  // Hold-to-react detection. We deliberately do NOT pass onLongPress to the
  // button: with the reanimated-wrapped Pressable, supplying onLongPress made
  // QUICK taps fire neither callback (verified on-device 2026-06-11 — single
  // taps produced no event while hold-and-release fired BOTH callbacks).
  // Instead we time the press ourselves from onPressIn/onPressOut — the same
  // events that drive the press animation, which fire reliably — and open the
  // reaction bar mid-hold (Instagram-style). onPress still handles the tap and
  // is skipped when the hold already fired.
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdFiredRef = useRef(false);

  function handleLikePressIn() {
    holdFiredRef.current = false;
    if (!isReactable) return;
    holdTimerRef.current = setTimeout(() => {
      holdTimerRef.current = null;
      holdFiredRef.current = true;
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      setReactionBarVisible(true);
    }, 450);
  }

  function handleLikePressOut() {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  }

  function handleLikePress() {
    if (holdFiredRef.current) {
      // The hold already opened the reaction bar — releasing the finger must
      // not ALSO toggle a like.
      holdFiredRef.current = false;
      return;
    }
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    animateHeartButton();
    if (isReactable) {
      // Quick tap: toggle the current reaction, or add the default 'like'.
      void performReact((userReaction as ReactionType | null) ?? 'like');
      return;
    }
    void performLike();
  }

  const typeConfig = getTypeConfig(item.type);
  const imageItems = item.media
    ?.filter((media) => media.media_type === 'image' && media.file_url)
    .sort((a, b) => a.display_order - b.display_order)
    .map((media) => ({ uri: resolveImageUrl(media.file_url) ?? media.file_url, alt: media.alt_text ?? undefined }));
  const videoItems = item.media?.filter((media) => media.media_type === 'video' && media.file_url) ?? [];
  const imageUrl = resolveImageUrl(item.image_url);
  const author = getFeedAuthor(item, t('stories.member'));
  const authorName = author.name;
  const createdLabel = item.created_at ? formatRelativeTime(item.created_at) : '';
  const detailTarget = disableDetailNavigation ? null : getDetailTarget(item);
  /*
    `disableDetailNavigation` is only ever set by the post's own page, so it is the honest
    signal for "this IS the detail view" — the place that must show everything.
  */
  const isDetailView = disableDetailNavigation;
  const postBody = toPlainText(item.content);
  // The server keeps an English sentence as an hour log's title; this one is in the reader's language.
  const title = item.type === 'volunteer_hours' && typeof item.hours === 'number'
    ? t('volunteerHoursTitle', { hours: formatDecimal(item.hours, 2) })
    : toPlainText(item.title ?? '');
  const typeLabel = item.type === 'listing' && (item.listing_type === 'offer' || item.listing_type === 'request')
    ? t(`exchanges:${item.listing_type}`)
    : t(`feedTypes.${item.type}`, { defaultValue: item.type });
  const startLabel = item.type === 'event' ? feedStartLabel(item.start_date) : null;
  const rating = item.type === 'review' && item.rating ? Math.max(1, Math.min(5, Math.round(item.rating))) : null;
  const reviewedName = item.type === 'review' ? item.receiver?.name : null;

  /*
   * 🔴 The stray "..." floating on a line of its own under a card (photographed 2026-08-28).
   *
   * It is NOT left-over markup, which is what it looks like and what it was first taken for.
   * The card clips to four or five lines; a blank line between two paragraphs spends one of
   * them on nothing, and React Native then draws its own "there is more" ellipsis onto that
   * empty line. So the reader sees three lines of the post, a gap, and three dots.
   *
   * The detail screen keeps the paragraph breaks — there is no line budget there and they are
   * what makes a long post readable. The preview closes the gaps so its four lines are spent
   * on the member's words.
   */
  const previewBody = isDetailView ? postBody : postBody.replace(/\n{2,}/g, '\n');
  const showReadMore = !isDetailView
    && needsReadMore(previewBody, Boolean(item.content_truncated), { width: screenWidth, fontScale, maxLines: PREVIEW_LINES });
  // "Read more" and "View post" open the same page: one of them is enough.
  const showDetailButton = detailTarget !== null && !(item.type === 'post' && showReadMore);
  const isCommentable = COMMENTABLE_TYPES.has(item.type);
  const canBookmark = BOOKMARKABLE_TYPES.has(item.type);
  const reactionTotal = reactions?.total ?? likesCount;
  const userReactionEmoji = userReaction ? REACTION_EMOJI_MAP[userReaction] : null;
  const likeButtonActive = isReactable ? userReaction !== null : liked;
  const linkPreview = item.link_previews?.[0];
  const linkPreviewImageUrl = resolveImageUrl(linkPreview?.image_url);
  const linkPreviewIsVideo = linkPreview?.content_type === 'video';
  /**
   * Open a link preview outside the app.
   *
   * 🔴 This card had no press handler at all. For a YouTube link that was the
   * whole bug: `image_url` is the video's own thumbnail, so the card looked
   * exactly like a player, and tapping it did nothing. The web build embeds an
   * iframe; this app has no WebView, so handing the URL to the OS is the fix —
   * on Android that opens the YouTube app, which plays it better than an
   * in-app frame would.
   *
   * The scheme is checked before opening. `url` is member-supplied content
   * echoed back by the API, and `Linking.openURL` will happily hand a custom
   * scheme to whatever app claims it.
   */
  const openLinkPreview = useCallback(() => {
    const url = linkPreview?.url;
    if (!url || !/^https?:\/\//i.test(url)) return;
    void Linking.openURL(url).catch(() => {
      // Nothing installed can open it. Silence is correct here: the card is
      // still readable and there is no recovery to offer.
    });
  }, [linkPreview?.url]);
  const commentTarget = isCommentable
    ? { targetType: item.type as CommentTargetType, targetId: item.id, initialCount: commentsCount }
    : null;

  function handleCommentPress() {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (commentTarget && onOpenComments) {
      onOpenComments(commentTarget);
      return;
    }
    setCommentsVisible(true);
  }

  const handleShare = useCallback(async () => {
    try {
      // `item.content` is stored HTML for web-written posts; the display path already
      // flattens it, and so must the share sheet, or WhatsApp receives `<p class=…>`.
      /*
        🔴 S3-08: the share carried the words and no link at all, so a recipient had no way
        to open the post — or to find the community it belongs to.
      */
      const link = buildWebUrl(tenant?.slug, webPathForFeedItem(item));
      const body = `${toPlainText(item.title ?? '')}\n${toPlainText(item.content ?? '')}`.trim();
      await Share.share({ message: `${body}\n\n${link}`.trim(), url: link });
    } catch {
      // User cancelled or share failed.
    }
  }, [item, tenant?.slug]);

  const handleSave = useCallback(async () => {
    const apply = (isBookmarked: boolean) => {
      setBookmarked(isBookmarked);
      publish({ is_bookmarked: isBookmarked });
    };
    apply(!bookmarked);
    try {
      const result = await toggleBookmark(item.type, item.id);
      apply(result.data.bookmarked);
      if (item.type === 'listing') announceListingSaved(item.id, result.data.bookmarked);
      // The success buzz belongs AFTER the server agreed; before, a failed save buzzed
      // "success" and then rolled back.
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      apply(bookmarked);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('saveFailed')), variant: 'danger' });
    }
  }, [bookmarked, item.id, item.type, publish, showToast, t]);

  // Null where the server has no such kind, and on the member's own content (as on the website).
  const isOwn = author.id !== 0 && author.id === currentUserId;
  const moderationTargetType = !isOwn && canModerateFeedType(item.type) ? item.type : null;

  const runModeration = useCallback(
    async (fn: () => Promise<unknown>, successTitle: string, mutedAuthorId?: number) => {
      try {
        await fn();
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        showToast({ title: successTitle, variant: 'success' });
        announceFeedRemoval({ type: item.type, id: item.id }, mutedAuthorId);
        // 🔴 On a detail screen there is nothing behind the card, so dismissing it in
        // place leaves the member staring at an empty page with a header. Measured on a
        // device on 2026-08-22. `disableDetailNavigation` is only set by the detail
        // screen, so it is the signal for "this card IS the page".
        if (disableDetailNavigation && typeof router.back === 'function') router.back();
        else setDismissed(true);
      } catch (err) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        showToast({
          title: t('common:errors.alertTitle'),
          description: describeApiError(err, t('moderationFailed')),
          variant: 'danger',
        });
      }
    },
    [disableDetailNavigation, item.id, item.type, showToast, t],
  );

  const submitReport = useCallback(async () => {
    if (isReporting || !moderationTargetType) return;
    setIsReporting(true);
    try {
      await reportFeedItem(item.id, reportReason, moderationTargetType);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setReportSheetVisible(false);
      showToast({ title: t('reportSentTitle'), description: t('reportSentBody'), variant: 'success' });
    } catch (err) {
      // 🔴 409 means "you already reported this", which is an ANSWER, not a failure. Showing
      // it as an error would tell a member their report had not gone through when it had.
      const already = err instanceof ApiResponseError && err.status === 409;
      void Haptics.notificationAsync(
        already ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Error,
      );
      setReportSheetVisible(false);
      showToast(
        already
          ? { title: t('reportAlreadyTitle'), description: t('reportAlreadyBody') }
          : {
              title: t('common:errors.alertTitle'),
              description: describeApiError(err, t('moderationFailed')),
              variant: 'danger',
            },
      );
    } finally {
      setIsReporting(false);
    }
  }, [isReporting, item.id, moderationTargetType, reportReason, showToast, t]);

  /*
    🔴 There is deliberately no `accessibilityLabel` on the card wrapper any more.

    It used to be `accessible` with a composed summary — author, title, first 100 characters
    — and that made every post announce TWICE. Measured with TalkBack running on
    emulator-5554 on 2026-08-24, reading the live accessibility tree:

      [View]      "E2E UserA. Leaking tap in the kitchen - urgent. Need help with plumbing…"
      [ViewGroup] "E2E UserA, E2E UserA, 2h ago, Leaking tap in the kitchen - urgent, Need
                   help with plumbing…, Cork, Ireland"        <- nested inside the above

    Android does not collapse a container that holds focusable children: the buttons stay
    separate stops, so the summary was an EXTRA stop rather than a replacement, and the
    inner group re-read the whole post. Worse, the truncation meant the first reading cut
    off mid-sentence at 100 characters.

    Without it the card reads as its parts — who and when, then the title and body in full,
    then each action — which is one clear pass instead of one truncated pass followed by a
    full one.
  */

  // Hidden or muted: the card goes at once. See `dismissed` above for why.
  if (dismissed) return null;

  return (
    <View className="mx-4 my-2">
      {/* `p-0`: HeroUI's own 16dp plus this card's 16dp left phones with a very narrow column. */}
      <HeroCard variant="default" className="overflow-hidden rounded-panel p-0">
        <View
          className="h-1 w-full"
          style={[
            /*
              A plain post used to get #E4E4E7: a stark white bar in dark mode and an
              invisible one in light. A neutral post reads as neutral in both schemes when
              it borrows the theme's muted text tone (emulator, 2026-09-05).
            */
            { backgroundColor: item.type === 'post' ? withAlpha(theme.textMuted, 0.45) : typeConfig.strip[1] },
            Platform.OS === 'web'
              ? ({
                  backgroundImage: `linear-gradient(90deg, ${typeConfig.strip[0]}, ${typeConfig.strip[1]}, ${typeConfig.strip[2]})`,
                } as object)
              : null,
          ]}
        />
        {/*
          Outside the double-tap area below: a link inside it would be read after the whole post,
          so nobody would hear whose post it is until the end.
        */}
        <HeroCard.Header className="flex-row items-center gap-3 px-4 pb-2 pt-4">
          <MemberLink
            memberId={author.id}
            name={authorName}
            details={[createdLabel, item.type !== 'post' && typeLabel, item.is_official && t('official')]}
            onPressWithoutProfile={handleDoubleTap}
            className="min-w-0 flex-1 rounded-xl"
            contentClassName="min-h-12 flex-row items-center gap-3"
            testID={`feed-author-${item.type}-${item.id}`}
          >
            {/*
              Decorative here: the name is the very next thing read, so a labelled avatar
              made TalkBack say it twice — "E2E UserA, E2E UserA" — with heroui's own
              "Avatar" description as a third stop after it.
            */}
            <Avatar uri={author.avatar} name={authorName} size={40} decorative />
            {/*
              The type and "official" chips sit on the timestamp line, not beside the name.
              Beside it, a 360dp phone squeezed the author to "E2E Us…" (emulator,
              2026-09-05); here the name keeps the whole row and the chips wrap if needed.
            */}
            <View className="min-w-0 flex-1">
              <Text className="text-sm font-semibold" style={{ color: theme.text }} numberOfLines={1}>
                {authorName}
              </Text>
              <View className="flex-row flex-wrap items-center gap-x-2 gap-y-1">
                <Text className="text-xs" style={{ color: theme.textSecondary }}>{createdLabel}</Text>
                {item.type !== 'post' ? (
                  <Chip size="sm" variant="soft" color={getTypeColor(item.type)}>
                    <Ionicons name={getTypeIcon(item.type)} size={12} color={typeConfig.strip[1]} />
                    <Chip.Label>{typeLabel}</Chip.Label>
                  </Chip>
                ) : null}
                {item.is_official ? (
                  <Chip size="sm" variant="soft" color="accent">
                    <Chip.Label>{t('official')}</Chip.Label>
                  </Chip>
                ) : null}
              </View>
            </View>
          </MemberLink>
          <HeroButton
            isIconOnly
            size="sm"
            // 48dp square — Android's guidance, measured rather than eyeballed.
            className="h-12 w-12"
            variant="ghost"
            onPress={() => setActionSheetVisible(true)}
            accessibilityLabel={t('moreOptions')}
          >
            <Ionicons name="ellipsis-horizontal" size={20} color={theme.textMuted} />
          </HeroButton>
        </HeroCard.Header>
        {/*
          🔴 Not one single stop on iPhone. A Pressable is `accessible` by default, and iOS then
          offers VoiceOver the whole block as one element and hides the buttons inside it
          ("Read more" and the link button). Android keeps inner buttons
          reachable, and reads the text as one clear pass, so it stays as it was there.
        */}
        <Pressable onPress={handleDoubleTap} accessible={Platform.OS !== 'ios'}>
          <HeroCard.Body className="gap-3 px-4 pb-4 pt-1">
            {title ? (
              <Text className="text-lg font-bold leading-6" style={{ color: theme.text }}>
                {title}
              </Text>
            ) : null}
            {startLabel ? (
              <View testID="feed-event-start" className="flex-row items-center gap-2">
                <Ionicons name="calendar-outline" size={18} color={primary} />
                <Text className="min-w-0 flex-1 text-base font-semibold" style={{ color: theme.text }}>{startLabel}</Text>
              </View>
            ) : null}
            {rating || reviewedName ? (
              <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1">
                {rating ? (
                  <View accessible accessibilityRole="image" accessibilityLabel={t('reviewStars', { rating })} className="flex-row gap-0.5">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <Ionicons key={star} name={star <= rating ? 'star' : 'star-outline'} size={18} color={theme.warning} />
                    ))}
                  </View>
                ) : null}
                {reviewedName ? (
                  // In a list the button below opens them; the review's own page has no such button.
                  <MemberLink
                    memberId={isDetailView ? item.receiver?.id : null}
                    name={reviewedName}
                    details={[t('reviewOf', { name: reviewedName })]}
                    className="rounded-xl"
                    contentClassName={isDetailView ? 'min-h-12 justify-center' : undefined}
                    testID={`feed-reviewed-${item.id}`}
                  >
                    <Text className="text-sm font-semibold" style={{ color: theme.text }}>{t('reviewOf', { name: reviewedName })}</Text>
                  </MemberLink>
                ) : null}
              </View>
            ) : null}
            {item.type === 'volunteer_hours' && item.organization ? (
              <Text className="text-base" style={{ color: theme.text }}>{item.organization}</Text>
            ) : null}
            {postBody ? (
              <View className="gap-1">
                {/*
                  🔴 Two faults a member reported on 2026-08-24, in one screenshot.

                  "Writing also garbled": a post written on the website is stored as HTML, and
                  this rendered it literally — her post began `<p class="mb-1 leading-relaxed
                  text-[var(--text-primary)]"><span>So I had meeting booked…`. Six other
                  screens in this app already strip HTML; the feed, which is the first screen
                  anyone sees, did not. `toPlainText` keeps the paragraph breaks.

                  "It won't let me read more": on the post's OWN page this text was still
                  clipped to four lines, and the only control was a "Read more" that
                  navigates to the page you are already on — so it was disabled and grey, and
                  the rest of the post was unreachable. On the detail screen the body is now
                  shown in full and the button is not rendered at all.
                */}
                <Text
                  className="text-base leading-6"
                  style={{ color: theme.text }}
                  numberOfLines={isDetailView ? undefined : PREVIEW_LINES}
                >
                  {previewBody}
                </Text>
                {showReadMore ? (
                  <HeroButton
                    size="sm"
                    variant="ghost"
                    isDisabled={!detailTarget}
                    className="self-start px-0"
                    onPress={navigateToDetail}
                    accessibilityLabel={t('readMore')}
                  >
                    <HeroButton.Label style={{ color: detailTarget ? primary : theme.textMuted }}>
                      {t('readMore')}
                    </HeroButton.Label>
                  </HeroButton>
                ) : null}
              </View>
            ) : null}

            <ContentTranslation contentType={`feed_${item.type ?? 'post'}`} contentId={item.id} fields={{ body: postBody, title: item.type === 'volunteer_hours' ? '' : title }} />

            {imageItems && imageItems.length > 0 ? (
              <View className="overflow-hidden rounded-panel-inner">
                <ImageCarousel images={imageItems} height={210} onImagePress={detailTarget ? handleFeedImagePress : undefined} />
              </View>
            ) : imageUrl ? (
              <Pressable
                onPress={handleFeedImagePress}
                // The member's own description of a listing or event photo when they wrote
                // one; otherwise the generic label this image always had.
                accessibilityLabel={imageDescription(item.image_alt) ?? t('feedTypes.post')}
                accessibilityRole="imagebutton"
              >
                <RemoteImage uri={imageUrl} style={{ width: '100%', height: 210, borderRadius: 14 }} testID="feed-item-image" />
              </Pressable>
            ) : null}

            {videoItems.length > 0 ? (
              <Surface variant="secondary" className="flex-row items-center gap-3 rounded-panel-inner p-4">
                <Ionicons name="play-circle-outline" size={28} color={primary} />
                <View className="min-w-0 flex-1">
                  <Text className="font-semibold" style={{ color: theme.text }}>{t('media.video')}</Text>
                  <Text className="text-sm" style={{ color: theme.textSecondary }} numberOfLines={1}>
                    {videoItems[0]?.alt_text || t('media.videoDescription')}
                  </Text>
                </View>
              </Surface>
            ) : null}

            {linkPreview ? (
              <Pressable
                onPress={openLinkPreview}
                accessibilityRole="link"
                accessibilityLabel={
                  linkPreviewIsVideo
                    ? t('link_preview.play_video_accessibility', {
                        title: linkPreview.title || linkPreview.domain || linkPreview.url,
                      })
                    : t('link_preview.open_link_accessibility', {
                        title: linkPreview.title || linkPreview.domain || linkPreview.url,
                      })
                }
                testID="feed-link-preview"
              >
                <Surface variant="secondary" className="overflow-hidden rounded-panel-inner">
                  {linkPreviewImageUrl ? (
                    <View style={{ position: 'relative' }}>
                      <RemoteImage uri={linkPreviewImageUrl} style={{ width: '100%', height: 120 }} fallbackIcon="link-outline" />
                      {/* A video thumbnail with no play mark is what made this
                          look broken rather than external. */}
                      {linkPreviewIsVideo ? (
                        <View
                          style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center' }}
                          pointerEvents="none"
                        >
                          <View
                            style={{
                              width: 48,
                              height: 48,
                              borderRadius: 24,
                              backgroundColor: 'rgba(0,0,0,0.6)',
                              alignItems: 'center',
                              justifyContent: 'center',
                            }}
                          >
                            <Ionicons name="play" size={24} color="#ffffff" />
                          </View>
                        </View>
                      ) : null}
                    </View>
                  ) : null}
                  <View className="gap-1 p-3">
                    <Text className="text-xs font-semibold uppercase" style={{ color: theme.textSecondary }}>{linkPreview.domain || linkPreview.site_name}</Text>
                    <Text className="font-semibold" style={{ color: theme.text }} numberOfLines={2}>
                      {linkPreview.title || linkPreview.url}
                    </Text>
                    {linkPreview.description ? (
                      <Text className="text-sm" style={{ color: theme.textSecondary }} numberOfLines={2}>
                        {linkPreview.description}
                      </Text>
                    ) : null}
                    {linkPreviewIsVideo ? (
                      <Text className="text-xs" style={{ color: theme.textSecondary }}>
                        {t('link_preview.opens_externally')}
                      </Text>
                    ) : null}
                  </View>
                </Surface>
              </Pressable>
            ) : null}

            {item.type === 'poll' && pollData ? (
              <PollCard
                pollData={pollData}
                itemId={item.id}
                onVoted={(updated) => {
                  setPollData(updated);
                  publish({ poll_data: updated });
                }}
                // The card's own title is the poll question for a poll item, so asking the
                // poll to print it again put the same line on screen twice.
                showQuestion={(item.title ?? '').trim() !== (pollData.question ?? '').trim()}
                showDescription={postBody !== (pollData.description ?? '').trim()}
              />
            ) : null}

            {item.location ? (
              <View className="flex-row items-center gap-1">
                <Ionicons name="location-outline" size={14} color={theme.textMuted} />
                <Text className="text-xs" style={{ color: theme.textSecondary }} numberOfLines={1}>
                  {item.location}
                </Text>
              </View>
            ) : null}

            {showDetailButton && detailTarget ? (
              <HeroButton size="sm" className="h-12" variant="secondary" onPress={navigateToDetail}>
                <Ionicons name={getTypeIcon(item.type)} size={16} color={primary} />
                <HeroButton.Label>{t(detailTarget.labelKey)}</HeroButton.Label>
                <Ionicons name="arrow-forward" size={15} color={primary} />
              </HeroButton>
            ) : null}
          </HeroCard.Body>

          <Animated.View
            pointerEvents="none"
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              justifyContent: 'center',
              alignItems: 'center',
              opacity: overlayOpacity,
              transform: [{ scale: overlayScale }],
            }}
          >
            <Ionicons name="heart" size={80} color={primary} />
          </Animated.View>
        </Pressable>

        <View className="mx-4">
          <Separator />
        </View>

        {reactionTotal > 0 || (!isCommentable && commentsCount > 0) || (item.views_count ?? 0) > 0 || (item.share_count ?? 0) > 0 ? (
          <View className="flex-row items-center justify-between gap-3 px-4 pt-3">
            {/*
              `min-w-0 shrink`: when "Name and N others" plus the comment count is wider
              than the card, THIS group gives way (the names end in "…") rather than the
              comment count going off the edge. Never `flex-1` here or in
              ReactionSummaryRow: a zero starting width is what cut names to "Jy…".
            */}
            <View testID="feed-item-stats-summary" className="min-w-0 shrink flex-row flex-wrap items-center gap-3">
              {isReactable && reactions && reactions.total > 0 ? (
                <ReactionSummaryRow
                  reactions={reactions}
                  primary={primary}
                  onPress={() => onOpenReactors?.({ targetType: item.type, targetId: item.id, reactions })}
                />
              ) : reactionTotal > 0 ? (
                <Text className="text-xs" style={{ color: theme.textSecondary }}>
                  {t('stats.reactions', { count: reactionTotal })}
                </Text>
              ) : null}
              {(item.views_count ?? 0) > 0 ? (
                <Text className="text-xs" style={{ color: theme.textSecondary }}>
                  {t('stats.views', { count: item.views_count })}
                </Text>
              ) : null}
              {(item.share_count ?? 0) > 0 ? (
                <Text className="text-xs" style={{ color: theme.textSecondary }}>
                  {t('stats.shares', { count: item.share_count })}
                </Text>
              ) : null}
            </View>
            {/* With a comment button, the figure stands beside its icon and nowhere else. */}
            {!isCommentable && commentsCount > 0 ? (
              <Text className="text-xs" style={{ color: theme.textSecondary }}>
                {t('stats.comments', { count: commentsCount })}
              </Text>
            ) : null}
          </View>
        ) : null}

        {/*
          Icons and figures only, at every width. With the words "Comment" and "Share" the row
          needed 375dp and a 411dp phone had 315, so Save fell onto a line of its own; on a
          360dp phone it was once clipped away altogether. Every button here has an
          `accessibilityLabel`, because without a word in it that is all a screen reader has.
          `flex-wrap` stays as the backstop for large text.
        */}
        <HeroCard.Footer className="flex-row flex-wrap items-center gap-2 px-2 py-1">
          {/*
            🔴 Gated on `canRespond`. This control used to render on EVERY card, including
            milestone cards where both the reaction and the like endpoint answer 400
            "Invalid target_type" — so the heart there could only ever fail, revert, and
            raise a "reaction failed" toast. Same fix, and same reasoning, as
            react-frontend/src/components/feed/FeedCard.tsx (Sentry NEXUS-PHP-1Y): a
            milestone is not user-authored content, there is nothing to react against, so
            it gets no control rather than a broken one.
          */}
          {canRespond ? (
            <HeroButton
              size="sm"
              className="h-12 min-w-12"
              variant={likeButtonActive ? 'secondary' : 'ghost'}
              onPress={handleLikePress}
              onPressIn={handleLikePressIn}
              onPressOut={handleLikePressOut}
              accessibilityLabel={likeButtonActive ? t('unlikePost') : t('likePost')}
              accessibilityHint={isReactable ? t('reaction.longPressHint') : undefined}
            >
              <Animated.View style={{ transform: [{ scale: heartBtnScale }] }}>
                {userReactionEmoji ? (
                  userReaction === 'time_credit' ? (
                    <Ionicons name="time-outline" size={18} color={primary} />
                  ) : (
                    <Text style={{ fontSize: 16 }}>{userReactionEmoji}</Text>
                  )
                ) : (
                  <Ionicons name={likeButtonActive ? 'heart' : 'heart-outline'} size={18} color={likeButtonActive ? primary : theme.textMuted} />
                )}
              </Animated.View>
              {(isReactable ? reactionTotal : likesCount) > 0 ? (
                <HeroButton.Label style={{ color: likeButtonActive ? primary : theme.textMuted }}>
                  {isReactable ? reactionTotal : likesCount}
                </HeroButton.Label>
              ) : null}
              {/*
                🔴 The eight emoji reactions were invisible. `ReactionBar` offers 👍 ❤️ 😂
                😮 😢 🎉 👏 ⏰, but the only way to reach it is a long press with no
                affordance — so the app looked as though it had one reaction, a heart.
                Reported as "the emojis are shit, there's just a heart". This chevron is
                the smallest honest fix: it says more is available without changing what a
                tap does (a tap stays a quick reaction, so nobody loses the fast path).
              */}
              {isReactable && !userReactionEmoji ? (
                <Ionicons name="chevron-up" size={11} color={theme.textMuted} />
              ) : null}
            </HeroButton>
          ) : null}

          {isCommentable ? (
            <HeroButton
              size="sm"
              className="h-12 min-w-12"
              variant={commentsVisible ? 'secondary' : 'ghost'}
              onPress={handleCommentPress}
              accessibilityLabel={commentsCount > 0 ? t('stats.comments', { count: commentsCount }) : t('comment')}
            >
              <Ionicons name="chatbubble-outline" size={17} color={theme.textMuted} />
              {commentsCount > 0 ? (
                <HeroButton.Label style={{ color: commentsVisible ? primary : theme.textMuted }}>{commentsCount}</HeroButton.Label>
              ) : null}
            </HeroButton>
          ) : null}

          <HeroButton size="sm" className="h-12 min-w-12" variant="ghost" onPress={() => void handleShare()} accessibilityLabel={t('share')}>
            <Ionicons name="share-social-outline" size={17} color={theme.textMuted} />
          </HeroButton>

          {canBookmark ? (
            /*
              🔴 Icon-only, so the label is the ONLY thing a screen reader can announce.
              It had none, and the icon glyph masked that: TalkBack read the private-use
              codepoint, so the control looked "named" in an accessibility dump. Found on
              2026-08-23 once decorative icons stopped reaching the tree. Its Share
              sibling above has carried a label all along. Reuses the same keys as the
              overflow menu entry below.
            */
            <HeroButton
              size="sm"
              className="h-12 min-w-12"
              variant={bookmarked ? 'secondary' : 'ghost'}
              onPress={() => void handleSave()}
              accessibilityLabel={bookmarked ? t('unsave') : t('save')}
            >
              <Ionicons name={bookmarked ? 'bookmark' : 'bookmark-outline'} size={17} color={bookmarked ? primary : theme.textMuted} />
            </HeroButton>
          ) : null}
        </HeroCard.Footer>

        {isReactable ? (
          <ReactionBar
            visible={reactionBarVisible}
            userReaction={userReaction}
            primary={primary}
            onSelect={(type) => void performReact(type)}
            onDismiss={() => setReactionBarVisible(false)}
          />
        ) : null}
      </HeroCard>

      <ActionSheet
        visible={actionSheetVisible}
        onClose={() => setActionSheetVisible(false)}
        actions={[
          { label: t('share'), icon: 'share-outline', onPress: () => void handleShare() },
          ...(canBookmark ? [{ label: bookmarked ? t('unsave') : t('save'), icon: bookmarked ? 'bookmark' : 'bookmark-outline', onPress: () => void handleSave() }] : []),
          ...(detailTarget ? [{ label: t(detailTarget.labelKey), icon: 'arrow-forward-outline', onPress: navigateToDetail }] : []),
          ...(moderationTargetType ? [{
            label: t('notInterested'),
            icon: 'eye-off-outline' as const,
            onPress: () => void runModeration(
              () => markFeedItemNotInterested(item.id, moderationTargetType),
              t('notInterestedToast'),
            ),
          },
          {
            label: t('hidePost'),
            icon: 'close-circle-outline' as const,
            onPress: () => void runModeration(
              () => hideFeedItem(item.id, moderationTargetType),
              t('hiddenToast'),
            ),
          }] : []),
          // Muting is about a PERSON, so it is only offered on someone else's content —
          // and the label names them, because "Mute" alone does not say whom.
          ...(author.id && !isOwn
            ? [{
                label: t('muteAuthor', { name: authorName }),
                icon: 'volume-mute-outline' as const,
                onPress: () => void runModeration(
                  () => muteFeedAuthor(author.id),
                  t('mutedToast', { name: authorName }),
                  author.id,
                ),
              }]
            : []),
          ...(moderationTargetType ? [{
            label: t('reportPost'),
            icon: 'flag-outline' as const,
            destructive: true,
            onPress: () => setReportSheetVisible(true),
          }] : []),
        ]}
      />

      {/*
        The report sheet lives here, beside the action sheet, and both render from inside a
        FlatList row. That was impossible before 2026-08-21 — a portal opened from a row never
        became visible — which is why `CommentSheet` is hoisted to the screen instead. Now
        that sheets work, keeping this local means the card owns its own reporting.
      */}
      <BottomSheet
        visible={reportSheetVisible}
        onClose={() => setReportSheetVisible(false)}
        title={t('reportTitle')}
      >
        <View className="gap-3 pt-2">
          <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>
            {t('reportIntro')}
          </Text>
          <View className="flex-row flex-wrap gap-2">
            {REPORT_REASONS.map((reason) => {
              const selected = reportReason === reason;
              return (
                <NativePressable
                  key={reason}
                  onPress={() => setReportReason(reason)}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={t(`reportReason.${reason}`)}
                >
                  <Chip size="sm" variant={selected ? 'primary' : 'secondary'}>
                    <Chip.Label>{t(`reportReason.${reason}`)}</Chip.Label>
                  </Chip>
                </NativePressable>
              );
            })}
          </View>
          <HeroButton
            isDisabled={isReporting}
            onPress={() => void submitReport()}
            testID="feed-report-submit"
          >
            <HeroButton.Label>{t('reportSend')}</HeroButton.Label>
          </HeroButton>
        </View>
      </BottomSheet>
      {isCommentable && !onOpenComments ? (
        <CommentSheet
          visible={commentsVisible}
          targetType={item.type as CommentTargetType}
          targetId={item.id}
          focusCommentId={initialCommentId}
          initialCount={commentsCount}
          strings={{
            title: t('comment'),
            placeholder: t('exchanges:detail.commentPlaceholder'),
            empty: t('exchanges:detail.noComments'),
            loadFailed: t('exchanges:detail.commentsFailed'),
            submitFailed: t('exchanges:detail.commentFailed'),
            actionFailedTitle: t('exchanges:detail.actionFailedTitle'),
            reactionFailed: t('exchanges:detail.likeFailed'),
            send: t('common:buttons.send'),
            authorFallback: t('common:labels.member'),
            reply: t('exchanges:detail.commentReply'),
            replyingTo: t('exchanges:detail.commentReplyingTo'),
            edit: t('common:buttons.edit'),
            editing: t('exchanges:detail.commentEditing'),
            delete: t('common:buttons.delete'),
            deleteConfirmTitle: t('exchanges:detail.commentDeleteTitle'),
            deleteConfirmMessage: t('exchanges:detail.commentDeleteMessage'),
            edited: t('exchanges:detail.commentEdited'),
            cancel: t('common:buttons.cancel'),
            like: t('exchanges:detail.commentLike'),
            editFailed: t('exchanges:detail.commentEditFailed'),
            deleteFailed: t('exchanges:detail.commentDeleteFailed'),
          }}
          onClose={() => setCommentsVisible(false)}
          onCountChange={setCommentsCount}
        />
      ) : null}
    </View>
  );
}

/**
 * Memoized: home.tsx re-renders on every comment-count / target change; without
 * memo every visible card re-rendered (animations re-initialised, images
 * re-evaluated). Rows only re-render when their own item or count changes.
 */
/**
 * Gamification milestone cards are never rendered.
 *
 * `badge_earned` and `level_up` used to render as a full-width celebratory panel
 * (a large circular icon and a bold headline) inside the card. They dominated the
 * feed, so they were removed on the owner's instruction (2026-08-27).
 *
 * The API no longer serves them and the lists filter them out
 * (`excludeGamificationMilestones`). This guard is the last line: a phone can
 * hold a cached page for days, and nothing should be drawn for a stale milestone.
 * Rendering `null` rather than a slimmer card is deliberate — "no more
 * gamification badges on the feed" means no card at all.
 *
 * The rest of gamification is untouched. Badges and levels are still awarded,
 * still notified, and still shown on the achievements and profile screens.
 */
function FeedItemGuarded(props: FeedItemProps) {
  if (isGamificationMilestone(props.item)) return null;
  return <FeedItemInner {...props} />;
}

const FeedItem = memo(FeedItemGuarded, (prev, next) =>
  prev.item === next.item &&
  prev.initialCommentsOpen === next.initialCommentsOpen &&
  prev.initialCommentId === next.initialCommentId &&
  prev.disableDetailNavigation === next.disableDetailNavigation &&
  prev.onOpenComments === next.onOpenComments &&
  prev.onOpenReactors === next.onOpenReactors,
);

export default FeedItem;
