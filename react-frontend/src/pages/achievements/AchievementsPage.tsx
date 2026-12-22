// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { BadgeTranslation } from '@/components/i18n/BadgeTranslation';
import { getFormattingLocale } from '@/lib/helpers';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { Chip } from '@/components/ui/Chip';
import { GlassCard } from '@/components/ui/GlassCard';
import { Modal, ModalContent, ModalHeader, ModalBody, ModalFooter } from '@/components/ui/Modal';
import { Progress } from '@/components/ui/Progress';
import { Select, SelectItem } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { Spinner } from '@/components/ui/Spinner';
import { Tabs, Tab } from '@/components/ui/Tabs';
/**
 * Achievements Page - Badge showcase, challenges, collections, XP shop, daily rewards
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { motion } from '@/lib/motion';

import Trophy from 'lucide-react/icons/trophy';
import Medal from 'lucide-react/icons/medal';
import Star from 'lucide-react/icons/star';
import Sparkles from 'lucide-react/icons/sparkles';
import RefreshCw from 'lucide-react/icons/refresh-cw';
import AlertTriangle from 'lucide-react/icons/triangle-alert';
import Lock from 'lucide-react/icons/lock';
import Target from 'lucide-react/icons/target';
import Clock from 'lucide-react/icons/clock';
import Gift from 'lucide-react/icons/gift';
import ShoppingBag from 'lucide-react/icons/shopping-bag';
import CheckCircle from 'lucide-react/icons/circle-check-big';
import Gem from 'lucide-react/icons/gem';
import Layers from 'lucide-react/icons/layers';
import Zap from 'lucide-react/icons/zap';
import Package from 'lucide-react/icons/package';
import Route from 'lucide-react/icons/route';
import Calendar from 'lucide-react/icons/calendar';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { useBadgeCopy } from '@/hooks/useBadgeCopy';
import { EmptyState } from '@/components/feedback';
import { usePageTitle } from '@/hooks';
import { PageMeta } from '@/components/seo';
import { PublicPageHero } from '@/components/public/PublicPageHero';
import { BadgeMedallion } from '@/components/achievements/BadgeMedallion';
import { ConfettiCelebration } from '@/components/ui/ConfettiCelebration';
import { useAuth, useTenant } from '@/contexts';
import { useToast } from '@/contexts/ToastContext';
import { api } from '@/lib/api';
import { logError } from '@/lib/logger';

import { LoadError } from '@/components/feedback/LoadError';
// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

interface GamificationProfile {
  user: {
    id: number;
    name: string;
    avatar_url: string | null;
  };
  xp: number;
  level: number;
  level_progress: {
    current_xp: number;
    xp_for_current_level: number;
    xp_for_next_level: number;
    progress_percentage: number;
  };
  badges_count: number;
  showcased_badges: BadgeEntry[];
  /** Days in a row the daily reward was claimed; own profile only. */
  current_streak?: number;
  is_own_profile: boolean;
}

interface BadgeEntry {
  name_code?: string | null;
  description_code?: string | null;
  badge_key: string;
  name: string;
  description: string;
  icon: string;
  type: string;
  created_at: string;
  is_showcased: boolean;
  earned?: boolean;
  earned_at?: string | null;
  rarity?: string;
  threshold?: number;
  /** How far a member is towards a badge not earned yet; null when it cannot be counted. */
  progress?: number | null;
}

interface Challenge {
  id: number;
  title: string;
  description: string;
  reward_xp: number;
  user_progress: number;
  target_count: number;
  end_date: string | null;
  is_completed: boolean;
  reward_claimed: boolean;
  progress_percent: number;
  challenge_type: string;
}

interface BadgeCollection {
  id: number;
  name: string;
  description: string | null;
  icon?: string | null;
  badges: {
    key: string;
    name: string;
    name_code?: string | null;
    icon: string;
    type?: string;
    earned: boolean;
  }[];
  earned_count: number;
  total_count: number;
  /** Paid once, when the last badge is earned. */
  bonus_xp?: number | null;
  is_completed: boolean;
}

interface ShopItem {
  id: number;
  name: string;
  description: string;
  cost_xp: number;
  xp_cost: number;
  item_type: string;
  icon: string | null;
  user_purchases: number;
  per_user_limit?: number | null;
  /** How many are left; null when there is no limit. */
  stock_remaining?: number | null;
  is_active: boolean;
}

interface DailyRewardStatus {
  claimed_today: boolean;
  current_streak: number;
  reward_xp: number;
  next_reward_xp: number;
  next_milestone?: { day: number; bonus: number } | null;
  next_claim_at: string | null;
}

/** The default track is white, and so is the card behind it. */
const TRACK_CLASS = { track: 'bg-[var(--border-default)]' };

const PAGE_CLASS = 'mx-auto max-w-5xl space-y-6 px-4 py-8';

const TAB_KEYS = ['badges', 'challenges', 'journeys', 'engagement', 'shop'] as const;

/** What must be switched on for a badge to be a goal the member can reach. */
const BADGE_NEEDS: Record<string, { feature?: 'volunteering' | 'events' | 'groups' | 'connections' | 'reviews'; module?: 'listings' | 'messages' | 'feed' | 'wallet' }> = {
  vol: { feature: 'volunteering' },
  vol_org: { feature: 'volunteering' },
  offer: { module: 'listings' },
  request: { module: 'listings' },
  earn: { module: 'wallet' },
  spend: { module: 'wallet' },
  transaction: { module: 'wallet' },
  diversity: { module: 'wallet' },
  connection: { feature: 'connections' },
  message: { module: 'messages' },
  review_given: { feature: 'reviews' },
  '5star': { feature: 'reviews' },
  event_attend: { feature: 'events' },
  event_host: { feature: 'events' },
  group_join: { feature: 'groups' },
  group_create: { feature: 'groups' },
  post: { module: 'feed' },
  likes_received: { module: 'feed' },
};

function isEarned(badge: BadgeEntry): boolean {
  return Boolean(badge.earned_at) || badge.earned !== false;
}

/** 0–1 towards a badge not earned yet; -1 when it cannot be counted. */
function badgeRatio(badge: BadgeEntry): number {
  return typeof badge.progress === 'number' && badge.threshold ? badge.progress / badge.threshold : -1;
}

function formatNumber(value: number): string {
  return value.toLocaleString(getFormattingLocale());
}

function formatDate(value: string, timeZone?: string): string {
  return new Date(value).toLocaleDateString(getFormattingLocale(), { day: 'numeric', month: 'short', year: 'numeric', timeZone });
}

// ─────────────────────────────────────────────────────────────────────────────
// Daily reward
// ─────────────────────────────────────────────────────────────────────────────

function DailyRewardRow({ onClaimed }: { onClaimed: () => void }) {
  const { t } = useTranslation('gamification');
  const toast = useToast();
  const [status, setStatus] = useState<DailyRewardStatus | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isClaiming, setIsClaiming] = useState(false);

  // AbortController ref to cancel stale requests
  const abortRef = useRef<AbortController | null>(null);

  // Stable refs for t/toast — avoids re-creating callbacks when i18n namespace loads
  const tRef = useRef(t);
  tRef.current = t;
  const toastRef = useRef(toast);
  toastRef.current = toast;

  const loadStatus = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      setIsLoading(true);
      const res = await api.get<DailyRewardStatus>('/v2/gamification/daily-reward');
      if (controller.signal.aborted) return;
      if (res.success && res.data) {
        setStatus(res.data);
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      logError('Failed to load daily reward status', err);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  const claimReward = async () => {
    try {
      setIsClaiming(true);
      const res = await api.post<{ claimed: boolean; reward: { xp_earned: number; streak_day: number } }>('/v2/gamification/daily-reward');
      if (res.success) {
        const reward = res.data?.reward;
        toastRef.current.success(tRef.current('achievements.daily_reward.claimed_title'), tRef.current('achievements.daily_reward.claimed_message', { xp: reward?.xp_earned ?? status?.reward_xp ?? 0 }));
        // Update status
        setStatus((prev) =>
          prev
            ? {
                ...prev,
                claimed_today: true,
                current_streak: reward?.streak_day ?? prev.current_streak + 1,
              }
            : prev
        );
        onClaimed();
      } else {
        toastRef.current.error(tRef.current('achievements.daily_reward.claim_failed'), res.error ?? tRef.current('achievements.daily_reward.claim_failed_desc'));
      }
    } catch (err) {
      logError('Failed to claim daily reward', err);
      toastRef.current.error(tRef.current('achievements.daily_reward.claim_failed'), tRef.current('achievements.daily_reward.claim_error'));
    } finally {
      setIsClaiming(false);
    }
  };

  if (isLoading) {
    return (
      <div role="status" className="mt-5 border-t border-theme-default pt-5" aria-label={t('achievements.daily_reward.loading')} aria-busy="true">
        <Skeleton className="h-12 w-full rounded-xl" />
      </div>
    );
  }

  if (!status) return null;

  const milestone = status.next_milestone;

  return (
    <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-3 border-t border-theme-default pt-5">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
        <Gift className="h-5 w-5" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="text-base font-semibold text-theme-primary">{t('achievements.daily_reward.title')}</h2>
        <p className="text-sm text-theme-muted">
          {status.claimed_today
            ? t('achievements.daily_reward.come_back_tomorrow', { xp: status.next_reward_xp })
            : t('achievements.daily_reward.claim_today', { xp: status.reward_xp })}
        </p>
        {milestone && (
          <p className="text-xs text-theme-muted">
            {t('achievements.daily_reward.streak_bonus', { xp: milestone.bonus, day: milestone.day })}
          </p>
        )}
      </div>
      {status.claimed_today ? (
        <Chip color="success" variant="flat" startContent={<CheckCircle className="h-3.5 w-3.5" aria-hidden="true" />}>
          {t('achievements.daily_reward.claimed')}
        </Chip>
      ) : (
        <Button
          color="primary"
          className="w-full sm:w-auto"
          startContent={<Sparkles className="h-4 w-4" aria-hidden="true" />}
          onPress={claimReward}
          isLoading={isClaiming}
        >
          {isClaiming ? t('achievements.daily_reward.claiming') : t('achievements.daily_reward.claim_reward')}
        </Button>
      )}
    </div>
  );
}

function ListSkeleton() {
  return (
    <div aria-hidden="true" className="space-y-4">
      {[0, 1, 2].map((item) => <Skeleton key={item} className="h-32 w-full rounded-2xl" />)}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Challenges Tab Content
// ─────────────────────────────────────────────────────────────────────────────

function ChallengesTab({ onClaimed }: { onClaimed: () => void }) {
  const { t } = useTranslation('gamification');
  const toast = useToast();
  const [challenges, setChallenges] = useState<Challenge[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [claimingId, setClaimingId] = useState<number | null>(null);

  // AbortController ref to cancel stale requests
  const abortRef = useRef<AbortController | null>(null);

  // Stable refs for t/toast
  const tRef = useRef(t);
  tRef.current = t;
  const toastRef = useRef(toast);
  toastRef.current = toast;

  const loadChallenges = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      setIsLoading(true);
      const res = await api.get<Challenge[]>('/v2/gamification/challenges');
      if (controller.signal.aborted) return;
      if (res.success && res.data) {
        setChallenges(Array.isArray(res.data) ? res.data : []);
        setLoadFailed(false);
      } else {
        // Not the same as "no active challenges", which is what this used to say.
        setLoadFailed(true);
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      logError('Failed to load challenges', err);
      setLoadFailed(true);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadChallenges();
  }, [loadChallenges]);

  const claimReward = async (challengeId: number) => {
    try {
      setClaimingId(challengeId);
      const res = await api.post('/v2/gamification/challenges/' + challengeId + '/claim');
      if (res.success) {
        toastRef.current.success(tRef.current('achievements.challenges.reward_claimed'), tRef.current('achievements.challenges.reward_claimed_desc'));
        setChallenges((prev) =>
          prev.map((c) => (c.id === challengeId ? { ...c, reward_claimed: true } : c))
        );
        onClaimed();
      } else {
        toastRef.current.error(tRef.current('achievements.challenges.claim_failed'), res.error ?? tRef.current('achievements.challenges.claim_failed_desc'));
      }
    } catch (err) {
      logError('Failed to claim challenge reward', err);
      toastRef.current.error(tRef.current('achievements.challenges.claim_failed'), tRef.current('achievements.challenges.claim_error'));
    } finally {
      setClaimingId(null);
    }
  };

  if (isLoading) return <ListSkeleton />;

  if (loadFailed) {
    return <LoadError title={t('achievements.challenges.load_failed_desc')} onRetry={loadChallenges} />;
  }

  if (challenges.length === 0) {
    return (
      <EmptyState
        icon={<Target className="h-12 w-12" aria-hidden="true" />}
        title={t('achievements.challenges.empty_title')}
        description={t('achievements.challenges.empty_description')}
      />
    );
  }

  const isDone = (c: Challenge) => c.is_completed || c.reward_claimed;
  // A reward waiting to be claimed comes first; it used to sit at the bottom.
  const sections = [
    { key: 'ready', title: t('achievements.challenges.ready'), items: challenges.filter((c) => c.is_completed && !c.reward_claimed) },
    { key: 'active', title: t('achievements.challenges.active_challenges'), items: challenges.filter((c) => !isDone(c)) },
    { key: 'completed', title: t('achievements.challenges.completed'), items: challenges.filter((c) => c.reward_claimed) },
  ].filter((section) => section.items.length > 0);

  return (
    <div className="space-y-6">
      {sections.map((section) => (
        <section key={section.key} aria-labelledby={`challenges-${section.key}`}>
          <h2 id={`challenges-${section.key}`} className="mb-3 text-lg font-semibold text-theme-primary">{section.title}</h2>
          <div className="grid gap-4 md:grid-cols-2">
            {section.items.map((challenge) => {
              const done = isDone(challenge);
              const progressPct = challenge.target_count > 0
                ? Math.min(100, Math.round((challenge.user_progress / challenge.target_count) * 100))
                : 0;
              return (
                <GlassCard key={challenge.id} className="flex h-full flex-col p-5">
                  <div className="flex items-start gap-3">
                    <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${done ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' : 'bg-accent/10 text-accent-soft-foreground'}`}>
                      {done ? <CheckCircle className="h-5 w-5" aria-hidden="true" /> : <Target className="h-5 w-5" aria-hidden="true" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <h3 className="font-semibold text-theme-primary">{challenge.title}</h3>
                      <p className="mt-1 text-sm text-theme-muted">{challenge.description}</p>
                    </div>
                    <Chip size="sm" color="warning" variant="flat" className="shrink-0">
                      {t('achievements.xp_value', { xp: formatNumber(challenge.reward_xp) })}
                    </Chip>
                  </div>
                  <div className="mt-auto pt-4">
                    {section.key === 'active' && (
                      <>
                        <Progress
                          value={progressPct}
                          size="sm"
                          color="primary"
                          className="w-full gap-0"
                          classNames={TRACK_CLASS}
                          aria-label={t('achievements.challenges.progress_aria', { percent: progressPct })}
                        />
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-theme-muted">
                          <span className="tabular-nums">
                            {t('achievements.progress_of', { current: formatNumber(challenge.user_progress), total: formatNumber(challenge.target_count) })}
                          </span>
                          {challenge.end_date && (
                            <span className="flex items-center gap-1">
                              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                              {t('achievements.challenges.ends', { date: formatDate(challenge.end_date, 'UTC') })}
                            </span>
                          )}
                        </div>
                      </>
                    )}
                    {section.key === 'ready' && (
                      <Button
                        color="primary"
                        className="w-full"
                        startContent={<Gift className="h-4 w-4" aria-hidden="true" />}
                        onPress={() => claimReward(challenge.id)}
                        isLoading={claimingId === challenge.id}
                      >
                        {t('achievements.challenges.claim_xp', { xp: formatNumber(challenge.reward_xp) })}
                      </Button>
                    )}
                    {section.key === 'completed' && (
                      <p className="flex items-center gap-1.5 text-sm font-medium text-theme-success">
                        <CheckCircle className="h-4 w-4" aria-hidden="true" />
                        {t('achievements.challenges.claimed')}
                      </p>
                    )}
                  </div>
                </GlassCard>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Journeys Tab Content (formerly Collections)
// ─────────────────────────────────────────────────────────────────────────────

function JourneysTab({ onOpenBadge }: { onOpenBadge: (key: string) => void }) {
  const { t } = useTranslation('gamification');
  const { badgeName } = useBadgeCopy();
  const [loadFailed, setLoadFailed] = useState(false);
  const [collections, setCollections] = useState<BadgeCollection[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // AbortController ref to cancel stale requests
  const abortRef = useRef<AbortController | null>(null);

  const loadCollections = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      setIsLoading(true);
      const res = await api.get<BadgeCollection[]>('/v2/gamification/collections');
      if (controller.signal.aborted) return;
      if (res.success && res.data) {
        setCollections(Array.isArray(res.data) ? res.data : []);
        setLoadFailed(false);
      } else {
        setLoadFailed(true);
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      logError('Failed to load collections', err);
      setLoadFailed(true);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCollections();
  }, [loadCollections]);

  if (isLoading) return <ListSkeleton />;

  if (loadFailed) {
    return <LoadError title={t('achievements.collections.load_failed_desc')} onRetry={loadCollections} />;
  }

  if (collections.length === 0) {
    return (
      <EmptyState
        icon={<Layers className="h-12 w-12" aria-hidden="true" />}
        title={t('achievements.collections.empty_title')}
        description={t('achievements.collections.empty_description')}
      />
    );
  }

  return (
    <div className="space-y-4">
      {collections.map((collection) => {
        const progressPct = collection.total_count > 0
          ? Math.round((collection.earned_count / collection.total_count) * 100)
          : 0;

        return (
          <GlassCard key={collection.id} className="p-5">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-xl text-accent-soft-foreground" aria-hidden="true">
                {collection.icon || <Layers className="h-5 w-5" />}
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="font-semibold text-theme-primary">{collection.name}</h2>
                {collection.description && <p className="mt-0.5 text-sm text-theme-muted">{collection.description}</p>}
              </div>
              <div className="flex shrink-0 flex-wrap justify-end gap-2">
                {!!collection.bonus_xp && (
                  <Chip size="sm" color="warning" variant="flat">
                    {t('achievements.xp_value', { xp: formatNumber(collection.bonus_xp) })}
                  </Chip>
                )}
                {collection.is_completed && (
                  <Chip size="sm" color="success" variant="flat">{t('achievements.collections.complete')}</Chip>
                )}
              </div>
            </div>

            <Progress
              value={progressPct}
              size="sm"
              color={collection.is_completed ? 'success' : 'primary'}
              className="mt-4 w-full gap-0"
              classNames={TRACK_CLASS}
              aria-label={t('achievements.collections.progress_aria', { percent: progressPct })}
            />
            <p className="mt-2 text-xs text-theme-muted">
              {t('achievements.collections.badges_collected', { earned: collection.earned_count, total: collection.total_count })}
            </p>

            <ul className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
              {collection.badges.map((badge) => (
                <li key={badge.key} className="min-w-0">
                  <Button
                    variant="light"
                    className="h-auto min-h-11 w-full justify-start gap-2 whitespace-normal px-2 py-2 text-start"
                    onPress={() => onOpenBadge(badge.key)}
                  >
                    <BadgeMedallion icon={badge.icon} kind={badge.type} earned={badge.earned} className="shrink-0 [&>span]:size-10 [&>span>span]:text-lg" />
                    <span className="min-w-0">
                      <span className="block break-words text-sm font-medium leading-tight text-theme-primary">{badgeName(badge)}</span>
                      <span className="mt-0.5 block text-xs font-normal text-theme-muted">
                        {badge.earned ? t('achievements.show_earned') : t('achievements.show_locked')}
                      </span>
                    </span>
                  </Button>
                </li>
              ))}
            </ul>
          </GlassCard>
        );
      })}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Engagement Tab Content
// ─────────────────────────────────────────────────────────────────────────────

interface EngagementMonth {
  year_month: string;
  was_active: boolean;
  activity_count: number;
}

export function EngagementTab() {
  const { t } = useTranslation('gamification');
  const [history, setHistory] = useState<EngagementMonth[] | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const requestIdRef = useRef(0);

  const load = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    setIsLoading(true);

    try {
      const res = await api.get<EngagementMonth[]>('/v2/gamification/engagement-history');
      if (requestId !== requestIdRef.current) return;

      if (res.success && Array.isArray(res.data)) {
        setHistory(res.data);
        setLoadFailed(false);
      } else {
        // A resolved failure envelope is still a failure. Keep previously
        // confirmed history visible instead of replacing it with fabricated zeroes.
        setLoadFailed(true);
      }
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      logError('Failed to load engagement history', err);
      setLoadFailed(true);
    } finally {
      if (requestId === requestIdRef.current) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void load();
    return () => {
      requestIdRef.current += 1;
    };
  }, [load]);

  if (isLoading && history === null) {
    return (
      <div className="space-y-4">
        <GlassCard className="p-5">
          <Skeleton className="rounded-lg"><div className="h-4 w-48 bg-surface-tertiary" /></Skeleton>
          <div className="grid grid-cols-6 gap-2 mt-4">
            {Array.from({ length: 12 }).map((_, i) => (
              <Skeleton key={i} className="rounded-lg"><div className="h-10 bg-surface-secondary" /></Skeleton>
            ))}
          </div>
        </GlassCard>
      </div>
    );
  }

  if (history === null) {
    return (
      <div role="alert">
        <EmptyState
          icon={<AlertTriangle className="h-10 w-10 text-danger" aria-hidden="true" />}
          title={t('achievements.load_error')}
          action={{ label: t('achievements.try_again'), onClick: load }}
        />
      </div>
    );
  }

  const staleDataWarning = loadFailed ? (
    <div
      className="flex flex-col gap-3 rounded-xl border border-danger/30 bg-danger/5 p-4 text-danger sm:flex-row sm:items-center sm:justify-between"
      role="alert"
    >
      <div className="flex items-center gap-2">
        <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
        <p className="text-sm">{t('achievements.load_error')}</p>
      </div>
      <Button
        variant="outline"
        onPress={load}
        isLoading={isLoading}
        startContent={<RefreshCw className="h-4 w-4" aria-hidden="true" />}
      >
        {t('achievements.try_again')}
      </Button>
    </div>
  ) : null;

  if (history.length === 0) {
    return (
      <div className="space-y-4">
        {staleDataWarning}
        <GlassCard className="p-5">
          <EmptyState
            icon={<Calendar className="h-10 w-10 text-accent" aria-hidden="true" />}
            title={t('achievements.engagement.title')}
            description={t('achievements.engagement.description')}
            action={(
              <Button
                variant="secondary"
                onPress={load}
                isLoading={isLoading}
                startContent={<RefreshCw className="h-4 w-4" aria-hidden="true" />}
              >
                {t('common.refresh')}
              </Button>
            )}
          />
        </GlassCard>
      </div>
    );
  }

  // Generate last 12 months for the grid
  const months: Array<{ label: string; ym: string; active: boolean; count: number }> = [];
  const historyMap = new Map(history.map((h) => [h.year_month, h]));

  for (let i = 11; i >= 0; i--) {
    // Count back from the 1st: from the 31st, setMonth() into a 30-day month
    // rolls forward again, so months were doubled and others went missing.
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() - i);
    const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const label = d.toLocaleDateString(getFormattingLocale(), { month: 'short', year: '2-digit' });
    const entry = historyMap.get(ym);
    months.push({
      label,
      ym,
      active: entry?.was_active ?? false,
      count: entry?.activity_count ?? 0,
    });
  }

  const activeCount = months.filter((m) => m.active).length;

  return (
    <div className="space-y-4">
      {staleDataWarning}
      <GlassCard className="p-5">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-semibold text-theme-primary flex items-center gap-2">
            <Calendar className="w-4 h-4 text-accent" aria-hidden="true" />
            {t('achievements.engagement.title')}
          </h2>
          <div className="flex items-center gap-2">
            <Chip size="sm" color={activeCount >= 6 ? 'success' : 'default'} variant="flat">
              {t('achievements.engagement.months_active', { count: activeCount })}
            </Chip>
            <Button
              isIconOnly
              size="sm"
              variant="tertiary"
              onPress={load}
              isLoading={isLoading}
              aria-label={t('common.refresh')}
              title={t('common.refresh')}
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
          {months.map((month) => (
            <div
              key={month.ym}
              className={`flex flex-col items-center p-2 rounded-lg transition-colors ${
                month.active
                  ? 'bg-emerald-500/20 border border-emerald-500/30'
                  : 'border border-dashed border-theme-default'
              }`}
              title={
                month.active
                  ? t('achievements.engagement.month_active_tooltip', { count: month.count })
                  : t('achievements.engagement.month_inactive_tooltip')
              }
            >
              <span className="text-xs text-theme-muted">{month.label}</span>
              {month.active ? (
                <span className="mt-1 flex items-center gap-1 text-sm font-semibold text-theme-primary tabular-nums">
                  <CheckCircle className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  {month.count}
                </span>
              ) : (
                <span className="mt-1 text-xs leading-5 text-theme-muted">–</span>
              )}
            </div>
          ))}
        </div>

        <p className="text-xs text-theme-muted mt-3">
          {t('achievements.engagement.description')}
        </p>
      </GlassCard>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// XP Shop Tab Content
// ─────────────────────────────────────────────────────────────────────────────

function XpShopTab({ userXp, onPurchased }: { userXp: number; onPurchased: () => void }) {
  const { t } = useTranslation('gamification');
  const toast = useToast();
  const [items, setItems] = useState<ShopItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [purchasingId, setPurchasingId] = useState<number | null>(null);
  const [currentXp, setCurrentXp] = useState(userXp);

  // AbortController ref to cancel stale requests
  const abortRef = useRef<AbortController | null>(null);

  // Stable refs for t/toast
  const tRef = useRef(t);
  tRef.current = t;
  const toastRef = useRef(toast);
  toastRef.current = toast;

  useEffect(() => {
    setCurrentXp(userXp);
  }, [userXp]);

  const loadShop = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      setIsLoading(true);
      const res = await api.get<ShopItem[]>('/v2/gamification/shop');
      if (controller.signal.aborted) return;
      if (res.success && res.data) {
        setItems(Array.isArray(res.data) ? res.data : []);
        // Update XP from shop meta if available (more current than profile)
        const metaXp = (res.meta as { user_xp?: number } | undefined)?.user_xp;
        if (metaXp !== undefined && metaXp !== null) {
          setCurrentXp(metaXp);
        }
        setLoadFailed(false);
      } else {
        setLoadFailed(true);
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      logError('Failed to load shop', err);
      setLoadFailed(true);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadShop();
  }, [loadShop]);

  const purchaseItem = async (item: ShopItem) => {
    const cost = item.cost_xp ?? item.xp_cost ?? 0;
    if (currentXp < cost) {
      toastRef.current.warning(tRef.current('achievements.shop.not_enough_xp'), tRef.current('achievements.shop.not_enough_xp_desc', { xp: cost - currentXp }));
      return;
    }

    try {
      setPurchasingId(item.id);
      // The purchase endpoint requires a client operation key (8–191 chars) so a
      // retried request returns the original purchase instead of spending XP
      // twice. Without one the API answers 422 and no web purchase can succeed.
      const idempotencyKey =
        typeof crypto !== 'undefined' && 'randomUUID' in crypto
          ? crypto.randomUUID()
          : `xp-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const res = await api.post('/v2/gamification/shop/purchase', {
        item_id: item.id,
        idempotency_key: idempotencyKey,
      });
      if (res.success) {
        toastRef.current.success(tRef.current('achievements.shop.purchase_complete'), tRef.current('achievements.shop.purchase_complete_desc', { name: item.name }));
        setItems((prev) =>
          prev.map((i) => (i.id === item.id
            ? {
                ...i,
                user_purchases: (i.user_purchases ?? 0) + 1,
                stock_remaining: typeof i.stock_remaining === 'number' ? Math.max(0, i.stock_remaining - 1) : i.stock_remaining,
              }
            : i))
        );
        setCurrentXp((prev) => prev - cost);
        onPurchased();
      } else {
        toastRef.current.error(tRef.current('achievements.shop.purchase_failed'), res.error ?? tRef.current('achievements.shop.purchase_failed_desc'));
      }
    } catch (err) {
      logError('Failed to purchase shop item', err);
      toastRef.current.error(tRef.current('achievements.shop.purchase_failed'), tRef.current('achievements.shop.purchase_error'));
    } finally {
      setPurchasingId(null);
    }
  };

  if (isLoading) return <ListSkeleton />;

  if (loadFailed) {
    return <LoadError title={t('achievements.shop.load_failed_desc')} onRetry={loadShop} />;
  }

  return (
    <div className="space-y-4">
      <p className="flex items-center gap-2 text-theme-primary">
        <Gem className="h-5 w-5 text-accent" aria-hidden="true" />
        <span>
          {t('achievements.shop.your_balance')}:{' '}
          <strong className="tabular-nums">{t('achievements.xp_value', { xp: formatNumber(currentXp) })}</strong>
        </span>
      </p>

      {items.length === 0 ? (
        <EmptyState
          icon={<ShoppingBag className="h-12 w-12" aria-hidden="true" />}
          title={t('achievements.shop.empty_title')}
          description={t('achievements.shop.empty_description')}
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => {
            const cost = item.cost_xp ?? item.xp_cost ?? 0;
            const missingXp = Math.max(0, cost - currentXp);
            const purchases = item.user_purchases ?? 0;
            // Some items may be bought more than once, so one purchase is not always "owned".
            const reachedLimit = typeof item.per_user_limit === 'number' && purchases >= item.per_user_limit;
            const soldOut = item.stock_remaining === 0;

            return (
              <GlassCard key={item.id} className="flex h-full flex-col p-5">
                <div className="flex items-start gap-3">
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-2xl text-accent-soft-foreground" aria-hidden="true">
                    {item.icon || (
                      item.item_type === 'badge'
                        ? <Medal className="h-6 w-6" />
                        : item.item_type === 'cosmetic'
                          ? <Sparkles className="h-6 w-6" />
                          : <Package className="h-6 w-6" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <h2 className="font-semibold text-theme-primary">{item.name}</h2>
                    <p className="mt-0.5 text-sm text-theme-muted">{item.description}</p>
                  </div>
                </div>

                <div className="mt-auto pt-4">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-theme-primary tabular-nums">
                      {t('achievements.xp_value', { xp: formatNumber(cost) })}
                    </span>
                    {typeof item.stock_remaining === 'number' && item.stock_remaining > 0 && !reachedLimit && (
                      <span className="text-xs text-theme-muted">{t('achievements.shop.stock_left', { count: item.stock_remaining })}</span>
                    )}
                  </div>
                  {reachedLimit ? (
                    <p className="flex min-h-10 items-center gap-1.5 text-sm font-medium text-theme-success">
                      <CheckCircle className="h-4 w-4" aria-hidden="true" />
                      {t('achievements.shop.owned')}
                    </p>
                  ) : soldOut ? (
                    <p className="flex min-h-10 items-center text-sm font-medium text-theme-muted">{t('achievements.shop.sold_out')}</p>
                  ) : missingXp > 0 ? (
                    <p className="flex min-h-10 items-center text-sm text-theme-muted">
                      {t('achievements.shop.not_enough_xp_desc', { xp: formatNumber(missingXp) })}
                    </p>
                  ) : (
                    <Button
                      color="primary"
                      className="w-full"
                      startContent={<ShoppingBag className="h-4 w-4" aria-hidden="true" />}
                      onPress={() => purchaseItem(item)}
                      isLoading={purchasingId === item.id}
                    >
                      {purchasingId === item.id ? t('achievements.shop.buying') : t('achievements.shop.purchase')}
                    </Button>
                  )}
                </div>
              </GlassCard>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Badge Detail Modal
// ─────────────────────────────────────────────────────────────────────────────

interface BadgeDetail {
  name_code?: string | null;
  description_code?: string | null;
  key: string;
  name: string;
  description: string;
  icon: string;
  type: string;
  threshold: number;
  badge_tier?: string;
  badge_class?: string;
  rarity?: string;
  xp_value?: number;
  earned: boolean;
  earned_at: string | null;
  is_showcased: boolean;
}

interface BadgeDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  badgeKey: string | null;
}

function BadgeDetailModal({ isOpen, onClose, badgeKey }: BadgeDetailModalProps) {
  const { t } = useTranslation('gamification');
  const { badgeName, badgeDescription } = useBadgeCopy();
  const [badge, setBadge] = useState<BadgeDetail | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(false);

  // Clear the badge/error when the modal closes or has no key. Done during
  // render with a prev-prop comparison (not useEffect) so a stale badge from a
  // previous open is never shown for a frame.
  const [prevBadgeKey, setPrevBadgeKey] = useState<{ isOpen: boolean; badgeKey: string | null }>({ isOpen, badgeKey });
  if (prevBadgeKey.isOpen !== isOpen || prevBadgeKey.badgeKey !== badgeKey) {
    setPrevBadgeKey({ isOpen, badgeKey });
    if (!isOpen || !badgeKey) {
      setBadge(null);
      setError(false);
    }
  }

  useEffect(() => {
    if (!isOpen || !badgeKey) {
      return;
    }

    let cancelled = false;
    const loadBadge = async () => {
      setIsLoading(true);
      setError(false);
      try {
        const res = await api.get<BadgeDetail>(`/v2/gamification/badges/${badgeKey}`);
        if (cancelled) return;
        if (res.success && res.data) {
          setBadge(res.data as BadgeDetail);
        } else {
          setError(true);
        }
      } catch {
        if (!cancelled) setError(true);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };
    loadBadge();
    return () => { cancelled = true; };
  }, [isOpen, badgeKey]);

  const typeLabel = badge ? t(`achievements.badge_type.${badge.type}`) : '';
  const rarityKey = badge?.rarity ? `achievements.badge_detail.rarity_${badge.rarity}` : '';
  const tierKey = badge?.badge_tier ? `achievements.badge_detail.tier_${badge.badge_tier}` : '';

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      size="lg"
      classNames={{
        base: 'bg-overlay border border-theme-default',
        header: 'border-b border-theme-default',
        body: 'py-6',
        footer: 'border-t border-theme-default',
      }}
    >
      <ModalContent>
        {isLoading ? (
          <ModalBody>
            <div className="flex flex-col items-center gap-4 py-8">
              <Skeleton className="rounded-full"><div className="w-20 h-20 rounded-full bg-surface-tertiary" /></Skeleton>
              <Skeleton className="rounded-lg"><div className="h-6 w-48 rounded-lg bg-surface-tertiary" /></Skeleton>
              <Skeleton className="rounded-lg"><div className="h-4 w-64 rounded-lg bg-surface-secondary" /></Skeleton>
            </div>
          </ModalBody>
        ) : error || !badge ? (
          <ModalBody>
            <div className="text-center py-8">
              <AlertTriangle className="w-10 h-10 text-warning mx-auto mb-2" aria-hidden="true" />
              <p className="text-theme-muted">{t('achievements.badge_detail.load_failed')}</p>
            </div>
          </ModalBody>
        ) : (
          <>
            <ModalHeader>{t('achievements.badge_detail.title')}</ModalHeader>
            <ModalBody>
              <div className="flex flex-col items-center text-center">
                {/* Badge Icon */}
                <motion.div
                  initial={{ scale: 0.8, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ type: 'spring', stiffness: 300, damping: 20 }}
                  className="mb-4"
                >
                  <BadgeMedallion icon={badge.icon} kind={badge.type} rarity={badge.rarity} earned={badge.earned} size="lg" />
                </motion.div>

                {/* Badge Name */}
                <h2 className="text-xl font-bold text-theme-primary mb-2">{badgeName(badge)}</h2>

                {/* Description */}
                <p className="text-theme-muted text-sm max-w-md mb-5 leading-relaxed">
                  {badgeDescription(badge)}
                </p>

                <BadgeTranslation key={JSON.stringify(badge)} id={badge.key} badge={badge} />

                {/* Earned Status */}
                {badge.earned && badge.earned_at ? (
                  <div className="flex items-center gap-2 mb-5 px-4 py-2 rounded-full bg-emerald-500/10 border border-emerald-500/20">
                    <CheckCircle className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                    <span className="text-sm text-theme-success font-medium">
                      {t('achievements.badge_detail.earned_on', { date: new Date(badge.earned_at).toLocaleDateString(getFormattingLocale()) })}
                    </span>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 mb-5 px-4 py-2 rounded-full bg-theme-hover border border-theme-default">
                    <Lock className="w-4 h-4 text-theme-subtle" aria-hidden="true" />
                    <span className="text-sm text-theme-subtle">{t('achievements.badge_detail.not_earned')}</span>
                  </div>
                )}

                {/* Info Grid */}
                <div className="grid grid-cols-2 gap-3 w-full max-w-sm">
                  {/* Category */}
                  <div className="p-3 rounded-lg bg-theme-hover border border-theme-default">
                    <p className="text-xs text-theme-subtle mb-1">{t('achievements.badge_detail.type')}</p>
                    <p className="text-sm font-medium text-theme-primary">{typeLabel}</p>
                  </div>

                  {/* Rarity */}
                  {badge.rarity && (
                    <div className="p-3 rounded-lg bg-theme-hover border border-theme-default">
                      <p className="text-xs text-theme-subtle mb-1">{t('achievements.badge_detail.rarity')}</p>
                      <p className="text-sm font-medium text-theme-primary">{t(rarityKey)}</p>
                    </div>
                  )}

                  {/* XP Reward */}
                  {badge.xp_value != null && badge.xp_value > 0 && (
                    <div className="p-3 rounded-lg bg-theme-hover border border-theme-default">
                      <p className="text-xs text-theme-subtle mb-1">{t('achievements.badge_detail.xp_reward')}</p>
                      <div className="flex items-center justify-center gap-1">
                        <Zap className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                        <p className="text-sm font-medium text-theme-warning">
                          {t('achievements.badge_detail.xp_value', { xp: badge.xp_value })}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Tier */}
                  {badge.badge_tier && (
                    <div className="p-3 rounded-lg bg-theme-hover border border-theme-default">
                      <p className="text-xs text-theme-subtle mb-1">{t('achievements.badge_detail.tier')}</p>
                      <p className="text-sm font-medium text-theme-primary">{t(tierKey)}</p>
                    </div>
                  )}
                </div>
              </div>
            </ModalBody>
            <ModalFooter>
              <Button variant="flat" onPress={onClose} className="text-theme-muted">
                {t('achievements.badge_detail.close')}
              </Button>
            </ModalFooter>
          </>
        )}
      </ModalContent>
    </Modal>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Showcase Modal
// ─────────────────────────────────────────────────────────────────────────────

interface ShowcaseModalProps {
  isOpen: boolean;
  onClose: () => void;
  badges: BadgeEntry[];
  onSave: (keys: string[]) => void;
  isSaving: boolean;
}

function ShowcaseModal({ isOpen, onClose, badges, onSave, isSaving }: ShowcaseModalProps) {
  const { t } = useTranslation('gamification');
  const { badgeName, badgeDescription } = useBadgeCopy();
  const earnedBadges = badges.filter(isEarned);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(
    new Set(badges.filter((b) => b.is_showcased).map((b) => b.badge_key))
  );

  // Sync when modal opens
  useEffect(() => {
    if (isOpen) {
      setSelectedKeys(new Set(badges.filter((b) => b.is_showcased).map((b) => b.badge_key)));
    }
  }, [isOpen, badges]);

  const toggleBadge = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else if (next.size < 5) {
        next.add(key);
      }
      return next;
    });
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      size="2xl"
      classNames={{
        base: 'bg-overlay border border-theme-default',
        header: 'border-b border-theme-default',
        body: 'py-4',
        footer: 'border-t border-theme-default',
      }}
    >
      <ModalContent>
        <ModalHeader className="flex items-center gap-2">
          <Star className="w-5 h-5 text-amber-400" aria-hidden="true" />
          {t('achievements.showcase.manage_title')}
        </ModalHeader>
        <ModalBody>
          <p className="text-sm text-theme-muted mb-4">
            {t('achievements.showcase.select_badges', { count: selectedKeys.size })}
          </p>
          {earnedBadges.length === 0 ? (
            <div className="text-center py-8">
              <Medal className="w-10 h-10 text-theme-subtle mx-auto mb-2" aria-hidden="true" />
              <p className="text-theme-muted">{t('achievements.showcase.no_badges_earned')}</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-80 overflow-y-auto pr-1">
              {earnedBadges.map((badge) => {
                const isSelected = selectedKeys.has(badge.badge_key);
                const isDisabled = !isSelected && selectedKeys.size >= 5;

                return (
                  <Checkbox
                    key={badge.badge_key}
                    isSelected={isSelected}
                    isDisabled={isDisabled}
                    onValueChange={() => toggleBadge(badge.badge_key)}
                    aria-label={t('achievements.showcase.showcase_badge', { name: badgeName(badge) })}
                    className={`w-full flex items-center gap-3 p-3 rounded-lg border transition-colors ${
                      isSelected
                        ? 'border-amber-400/50 bg-amber-500/10'
                        : isDisabled
                          ? 'border-theme-default bg-theme-hover opacity-50 cursor-not-allowed'
                          : 'border-theme-default bg-theme-elevated hover:bg-theme-hover'
                    }`}
                    classNames={{
                      wrapper: 'flex-shrink-0',
                      label: 'flex min-w-0 flex-1 items-center gap-3',
                    }}
                  >
                    <div className="w-8 h-8 rounded-full bg-gradient-to-br from-amber-500/20 to-orange-500/20 flex items-center justify-center text-sm flex-shrink-0">
                      {badge.icon || <Medal className="w-4 h-4 text-amber-400" aria-hidden="true" />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-theme-primary truncate">
                        {badgeName(badge)}
                        {isSelected && (
                          <Star className="w-3 h-3 inline ml-1 text-amber-400" aria-hidden="true" />
                        )}
                      </p>
                      <p className="text-xs text-theme-subtle truncate">{badgeDescription(badge)}</p>
                    </div>
                  </Checkbox>
                );
              })}
            </div>
          )}
        </ModalBody>
        <ModalFooter>
          <Button variant="flat" onPress={onClose} className="text-theme-muted">
            {t('achievements.showcase.cancel')}
          </Button>
          <Button
            className="bg-gradient-to-r from-accent-strong to-accent-strong-end text-white"
            startContent={
              isSaving ? (
                <div role="status" aria-busy="true" aria-label={t('common:loading')} className="flex justify-center py-4"><Spinner size="sm" color="white" /></div>
              ) : (
                <Star className="w-4 h-4" aria-hidden="true" />
              )
            }
            onPress={() => onSave(Array.from(selectedKeys))}
            isDisabled={isSaving}
          >
            {isSaving ? t('achievements.showcase.saving') : t('achievements.showcase.save')}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Main Achievements Page
// ─────────────────────────────────────────────────────────────────────────────

export function AchievementsPage() {
  // 'feed' for the shared "Badge unlocked" wording.
  const { t } = useTranslation(['gamification', 'feed']);
  const { badgeName, badgeDescription } = useBadgeCopy();
  usePageTitle(t('achievements.page_title'));
  const toast = useToast();
  const [profile, setProfile] = useState<GamificationProfile | null>(null);
  const [badges, setBadges] = useState<BadgeEntry[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filterType, setFilterType] = useState<string>('all');
  // Until the member chooses: what they have, or what they can get if they have none.
  const [chosenStatus, setChosenStatus] = useState<'all' | 'earned' | 'locked' | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const askedTab = searchParams.get('tab');
  const activeTab = TAB_KEYS.find((key) => key === askedTab) ?? 'badges';
  const setActiveTab = (key: string) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (key === 'badges') next.delete('tab'); else next.set('tab', key);
      return next;
    }, { replace: true });
  };
  const [isShowcaseOpen, setIsShowcaseOpen] = useState(false);
  const [isSavingShowcase, setIsSavingShowcase] = useState(false);
  const [selectedBadgeKey, setSelectedBadgeKey] = useState<string | null>(null);
  const { user } = useAuth();
  const { tenant, hasFeature, hasModule } = useTenant();
  const [newBadgeNames, setNewBadgeNames] = useState<string[]>([]);

  // A small celebration for badges earned since the member last opened this
  // page (warmth plan Phase 4 A4). The first visit only records what they
  // already have, so old badges never trigger it. Confetti obeys the site's
  // reduced-motion rules.
  useEffect(() => {
    if (!user?.id || badges.length === 0) return;
    // "v2": until 22 Dec 2026 the server left out which badges were earned, so
    // the old list is mostly empty and would celebrate every badge as new.
    const key = `nexus_badges_seen_v2_${String(tenant?.id ?? '')}_${String(user.id)}`;
    const earned = badges.filter((b) => b.earned_at || b.earned === true);
    let seen: string[] | null = null;
    try {
      const raw = localStorage.getItem(key);
      seen = raw ? (JSON.parse(raw) as string[]) : null;
    } catch {
      return; // No storage: no celebration rather than one every visit.
    }
    const fresh = seen === null ? [] : earned.filter((b) => !seen.includes(b.badge_key));
    if (fresh.length > 0) setNewBadgeNames(fresh.map((b) => badgeName(b)));
    try {
      localStorage.setItem(key, JSON.stringify(earned.map((b) => b.badge_key)));
    } catch {
      // Storage full or blocked: nothing to remember.
    }
  }, [badges, user?.id, tenant?.id, badgeName]);

  // AbortController ref to cancel stale requests
  const abortRef = useRef<AbortController | null>(null);

  // Stable refs for t/toast
  const tRef = useRef(t);
  tRef.current = t;
  const toastRef = useRef(toast);
  toastRef.current = toast;

  const loadData = useCallback(async (quietly = false) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      if (!quietly) setIsLoading(true);
      setError(null);

      // Load profile and badges in parallel
      const [profileRes, badgesRes] = await Promise.all([
        api.get<GamificationProfile>('/v2/gamification/profile'),
        api.get<BadgeEntry[]>('/v2/gamification/badges?include_locked=1'),
      ]);

      if (controller.signal.aborted) return;

      if (profileRes.success && profileRes.data) {
        const profileData = profileRes.data as unknown as GamificationProfile;
        setProfile(profileData);
      }

      if (badgesRes.success && badgesRes.data) {
        setBadges(Array.isArray(badgesRes.data) ? badgesRes.data : []);

        // Asking for the badges hands over any already earned, which adds XP
        // the profile above may not have counted yet.
        if (Number((badgesRes.meta as { newly_awarded?: number } | undefined)?.newly_awarded ?? 0) > 0) {
          const updated = await api.get<GamificationProfile>('/v2/gamification/profile');
          if (controller.signal.aborted) return;
          if (updated.success && updated.data) setProfile(updated.data as unknown as GamificationProfile);
        }
      }

      // A refused request comes back rather than throwing; it used to leave a
      // page that said "No badges yet" to someone who had plenty.
      if (!quietly && (!profileRes.success || !badgesRes.success)) {
        setError(tRef.current('achievements.load_error'));
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      logError('Failed to load achievements', err);
      if (!quietly) setError(tRef.current('achievements.load_error'));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // XP changed elsewhere on the page: bring the level, XP and badges up to date.
  const refreshQuietly = useCallback(() => { void loadData(true); }, [loadData]);

  const handleSaveShowcase = async (badgeKeys: string[]) => {
    try {
      setIsSavingShowcase(true);
      const res = await api.put('/v2/gamification/showcase', { badge_keys: badgeKeys });
      if (res.success) {
        toastRef.current.success(tRef.current('achievements.showcase.updated'), tRef.current('achievements.showcase.updated_desc'));
        // Update badge showcase state
        setBadges((prev) =>
          prev.map((b) => ({
            ...b,
            is_showcased: badgeKeys.includes(b.badge_key),
          }))
        );
        setIsShowcaseOpen(false);
      } else {
        toastRef.current.error(tRef.current('achievements.showcase.save_failed'), res.error ?? tRef.current('achievements.showcase.save_failed_desc'));
      }
    } catch (err) {
      logError('Failed to save showcase', err);
      toastRef.current.error(tRef.current('achievements.showcase.save_failed'), tRef.current('achievements.showcase.save_error'));
    } finally {
      setIsSavingShowcase(false);
    }
  };

  const earnedBadges = badges.filter(isEarned);
  // A badge for a part of the site that is switched off is not a goal.
  const lockedBadges = badges
    .filter((badge) => {
      if (isEarned(badge)) return false;
      const needs = BADGE_NEEDS[badge.type];
      return !needs || ((!needs.feature || hasFeature(needs.feature)) && (!needs.module || hasModule(needs.module)));
    })
    .sort((a, b) => badgeRatio(b) - badgeRatio(a));
  const allBadges = [...earnedBadges, ...lockedBadges];
  const nearlyThere = lockedBadges.filter((badge) => badgeRatio(badge) > 0 && badgeRatio(badge) < 1).slice(0, 3);
  const badgeTypes = [...new Set(allBadges.map((badge) => badge.type))];

  const filterStatus = chosenStatus ?? (earnedBadges.length > 0 ? 'earned' : 'locked');
  const statusFilters = [
    { key: 'earned', label: t('achievements.show_earned'), items: earnedBadges },
    { key: 'locked', label: t('achievements.show_locked'), items: lockedBadges },
    { key: 'all', label: t('achievements.show_all'), items: allBadges },
  ] as const;
  const filteredBadges = (statusFilters.find((option) => option.key === filterStatus)?.items ?? allBadges)
    .filter((badge) => filterType === 'all' || badge.type === filterType);

  const levelProgress = profile?.level_progress;
  const isTopLevel = !!levelProgress && levelProgress.xp_for_next_level <= levelProgress.xp_for_current_level;

  const progressText = (badge: BadgeEntry) => (badge.type === 'profile'
    ? (badgeRatio(badge)).toLocaleString(getFormattingLocale(), { style: 'percent' })
    : t('achievements.progress_of', { current: formatNumber(badge.progress ?? 0), total: formatNumber(badge.threshold ?? 0) }));

  return (
    <div className={PAGE_CLASS}>
      <PageMeta title={t('page_meta.achievements.title')} noIndex />
      <PublicPageHero
        size="compact"
        title={t('achievements.title')}
        description={t('achievements.subtitle')}
        icon={<Trophy className="h-6 w-6" aria-hidden="true" />}
        accent="amber"
      />

      {newBadgeNames.length > 0 && (
        <GlassCard
          className="relative overflow-hidden border-0 bg-accent-soft p-4 sm:p-5"
          role="status"
          data-testid="badge-unlocked"
        >
          <ConfettiCelebration show />
          <div className="relative flex items-center gap-3">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-accent-strong text-white shadow-sm" aria-hidden="true">
              <Trophy className="size-5" />
            </span>
            <p className="font-display text-lg font-semibold text-accent-soft-foreground">
              {t('card.milestone.badge_unlocked', { ns: 'feed' })}: {newBadgeNames.join(', ')}
            </p>
          </div>
        </GlassCard>
      )}

      {error && !isLoading && (
        <LoadError title={t('achievements.unable_to_load')} onRetry={() => { void loadData(); }} />
      )}

      {!error && isLoading && (
        <div role="status" aria-label={t('achievements.loading')} aria-busy="true" className="space-y-6">
          <Skeleton className="h-52 w-full rounded-2xl" />
          <Skeleton className="h-11 w-full rounded-xl" />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-44 w-full rounded-2xl" />)}
          </div>
        </div>
      )}

      {!error && !isLoading && (
        <>
          {profile && (
            <GlassCard className="p-5 sm:p-6">
              <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
                <div className="flex min-w-0 flex-1 items-center gap-4">
                  <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-accent-strong text-2xl font-bold text-white tabular-nums" aria-hidden="true">
                    {profile.level}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <h2 className="text-lg font-bold text-theme-primary">{t('achievements.level', { level: profile.level })}</h2>
                      {/* Coerce defensively: a degraded profile without xp or
                          level_progress used to blank the whole page. */}
                      <p className="text-sm text-theme-muted tabular-nums">
                        {t('achievements.xp_total', { xp: formatNumber(profile.xp ?? 0) })}
                      </p>
                    </div>
                    <Progress
                      value={Math.min(100, Math.max(0, levelProgress?.progress_percentage ?? 0))}
                      size="md"
                      color="primary"
                      className="mt-2 w-full gap-0"
                      classNames={TRACK_CLASS}
                      aria-label={t('achievements.level_progress_aria')}
                    />
                    {levelProgress && (
                      <p className="mt-1.5 text-sm text-theme-muted">
                        {isTopLevel
                          ? t('achievements.top_level')
                          : t('achievements.xp_to_level', {
                              xp: formatNumber(Math.max(0, levelProgress.xp_for_next_level - (profile.xp ?? 0))),
                              level: profile.level + 1,
                            })}
                      </p>
                    )}
                  </div>
                </div>
                <dl className="grid shrink-0 grid-cols-2 gap-3 sm:w-64">
                  <div className="flex flex-col-reverse justify-end rounded-xl border border-accent/30 bg-accent/5 px-3 py-2.5 text-center">
                    <dt className="text-xs text-theme-muted">{t('achievements.badges_label')}</dt>
                    <dd className="text-xl font-bold text-theme-primary tabular-nums">{formatNumber(earnedBadges.length)}</dd>
                  </div>
                  <div className="flex flex-col-reverse justify-end rounded-xl border border-accent/30 bg-accent/5 px-3 py-2.5 text-center">
                    <dt className="text-xs text-theme-muted">{t('achievements.day_streak_label')}</dt>
                    <dd className="text-xl font-bold text-theme-primary tabular-nums">{formatNumber(profile.current_streak ?? 0)}</dd>
                  </div>
                </dl>
              </div>
              <DailyRewardRow onClaimed={refreshQuietly} />
            </GlassCard>
          )}

          <Tabs
            selectedKey={activeTab}
            onSelectionChange={(key) => setActiveTab(String(key))}
            aria-label={t('achievements.sections_aria')}
            classNames={{
              tabList: 'bg-theme-elevated border border-theme-default rounded-lg p-1',
              cursor: 'bg-gradient-to-r from-accent-strong to-accent-strong-end',
              tab: 'text-theme-muted data-[selected=true]:text-white!',
              tabContent: 'group-data-[selected=true]:text-white',
            }}
            fullWidth
          >
            {([
              { key: 'badges', icon: Medal, label: t('achievements.tab_badges') },
              { key: 'challenges', icon: Target, label: t('achievements.tab_challenges') },
              { key: 'journeys', icon: Route, label: t('achievements.tab_journeys') },
              { key: 'engagement', icon: Calendar, label: t('achievements.tab_engagement') },
              { key: 'shop', icon: ShoppingBag, label: t('achievements.tab_shop') },
            ]).map(({ key, icon: Icon, label }) => (
              <Tab
                key={key}
                title={(
                  <div className="flex items-center gap-2">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                    <span>{label}</span>
                  </div>
                )}
              />
            ))}
          </Tabs>

          {activeTab === 'badges' && (
            <div className="space-y-6">
              {nearlyThere.length > 0 && (
                <section aria-labelledby="badges-nearly-there">
                  <h2 id="badges-nearly-there" className="mb-3 text-lg font-semibold text-theme-primary">{t('achievements.nearly_there')}</h2>
                  <div className="grid gap-3 md:grid-cols-3">
                    {nearlyThere.map((badge) => (
                      <GlassCard
                        key={badge.badge_key}
                        className="cursor-pointer p-4 focus-visible:ring-2 focus-visible:ring-accent/40"
                        onClick={() => setSelectedBadgeKey(badge.badge_key)}
                        aria-label={`${badgeName(badge)}, ${progressText(badge)}`}
                      >
                        <div className="flex items-center gap-3">
                          <BadgeMedallion icon={badge.icon} kind={badge.type} earned className="shrink-0" />
                          <div className="min-w-0 flex-1 text-start">
                            <h3 className="text-sm font-semibold text-theme-primary">{badgeName(badge)}</h3>
                            <p className="text-xs text-theme-muted">{badgeDescription(badge)}</p>
                            <Progress
                              value={badgeRatio(badge) * 100}
                              size="sm"
                              color="primary"
                              className="mt-2 w-full gap-0"
                              classNames={TRACK_CLASS}
                              aria-label={badgeName(badge)}
                            />
                            <p className="mt-1 text-xs font-medium text-theme-primary tabular-nums">{progressText(badge)}</p>
                          </div>
                        </div>
                      </GlassCard>
                    ))}
                  </div>
                </section>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div role="group" aria-label={t('achievements.show_aria')} className="flex flex-wrap gap-2">
                  {statusFilters.map((option) => (
                    <Button
                      key={option.key}
                      size="sm"
                      color={filterStatus === option.key ? 'primary' : 'default'}
                      variant={filterStatus === option.key ? 'solid' : 'bordered'}
                      aria-pressed={filterStatus === option.key}
                      onPress={() => setChosenStatus(option.key)}
                    >
                      {option.label}
                      <span className="tabular-nums">{formatNumber(option.items.length)}</span>
                    </Button>
                  ))}
                </div>
                <div className="flex w-full flex-wrap items-center gap-3 sm:w-auto">
                  {badgeTypes.length > 0 && (
                    <Select
                      placeholder={t('achievements.filter_by_type')}
                      aria-label={t('achievements.filter_badges_aria')}
                      selectedKeys={[filterType]}
                      onChange={(e) => setFilterType(e.target.value || 'all')}
                      className="min-w-0 flex-1 sm:w-48 sm:flex-none"
                      classNames={{
                        trigger: 'bg-theme-elevated border-theme-default hover:bg-theme-hover',
                        value: 'text-theme-primary',
                      }}
                      items={[
                        { key: 'all', label: t('achievements.all_types') },
                        ...badgeTypes.map((badgeType) => ({
                          key: badgeType,
                          label: t(`achievements.badge_type.${badgeType}`),
                        })),
                      ]}
                    >
                      {(item) => <SelectItem key={item.key} id={item.key}>{item.label}</SelectItem>}
                    </Select>
                  )}
                  {earnedBadges.length > 0 && (
                    <Button
                      variant="bordered"
                      startContent={<Star className="h-4 w-4" aria-hidden="true" />}
                      onPress={() => setIsShowcaseOpen(true)}
                    >
                      {t('achievements.manage_showcase')}
                    </Button>
                  )}
                </div>
              </div>

              {filteredBadges.length === 0 ? (
                <EmptyState
                  icon={<Medal className="h-12 w-12" aria-hidden="true" />}
                  title={allBadges.length > 0 ? t('achievements.filter_empty_title') : t('achievements.empty_title')}
                  description={allBadges.length > 0 ? t('achievements.filter_empty_description') : t('achievements.empty_description')}
                />
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                  {filteredBadges.map((badge) => {
                    const earned = isEarned(badge);
                    const hasProgress = !earned && badgeRatio(badge) >= 0;
                    const state = earned
                      ? (badge.earned_at ? t('achievements.earned_date', { date: formatDate(badge.earned_at) }) : t('achievements.show_earned'))
                      : hasProgress ? progressText(badge) : t('achievements.locked');
                    return (
                      <GlassCard
                        key={badge.badge_key}
                        className={`flex h-full cursor-pointer flex-col items-center gap-0 p-4 text-center transition-transform motion-safe:hover:-translate-y-0.5 focus-visible:ring-2 focus-visible:ring-accent/40 ${earned ? '' : 'border-dashed'}`}
                        onClick={() => setSelectedBadgeKey(badge.badge_key)}
                        aria-label={`${badgeName(badge)}, ${state}`}
                      >
                        <BadgeMedallion icon={badge.icon} kind={badge.type} rarity={badge.rarity} earned={earned} />
                        <h3 className="mt-3 text-sm font-semibold leading-tight text-theme-primary">{badgeName(badge)}</h3>
                        <p className="mt-1 text-xs text-theme-muted">{badgeDescription(badge)}</p>
                        <div className="mt-auto flex w-full flex-col items-center gap-1.5 pt-3">
                          {!!badge.is_showcased && (
                            <Chip size="sm" color="warning" variant="flat" startContent={<Star className="h-3 w-3" aria-hidden="true" />}>
                              {t('achievements.showcased')}
                            </Chip>
                          )}
                          {hasProgress && (
                            <Progress
                              value={badgeRatio(badge) * 100}
                              size="sm"
                              color="primary"
                              className="w-full gap-0"
                              classNames={TRACK_CLASS}
                              aria-label={badgeName(badge)}
                            />
                          )}
                          <p className="flex items-center gap-1 text-xs text-theme-muted tabular-nums">
                            {!earned && !hasProgress && <Lock className="h-3 w-3" aria-hidden="true" />}
                            {state}
                          </p>
                        </div>
                      </GlassCard>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === 'challenges' && <ChallengesTab onClaimed={refreshQuietly} />}
          {activeTab === 'journeys' && <JourneysTab onOpenBadge={setSelectedBadgeKey} />}
          {activeTab === 'engagement' && <EngagementTab />}
          {activeTab === 'shop' && <XpShopTab userXp={profile?.xp ?? 0} onPurchased={refreshQuietly} />}

          <BadgeDetailModal
            isOpen={selectedBadgeKey !== null}
            onClose={() => setSelectedBadgeKey(null)}
            badgeKey={selectedBadgeKey}
          />
          <ShowcaseModal
            isOpen={isShowcaseOpen}
            onClose={() => setIsShowcaseOpen(false)}
            badges={earnedBadges}
            onSave={handleSaveShowcase}
            isSaving={isSavingShowcase}
          />
        </>
      )}
    </div>
  );
}

export default AchievementsPage;
