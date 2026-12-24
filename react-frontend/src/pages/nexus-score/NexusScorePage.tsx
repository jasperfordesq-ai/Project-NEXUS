// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Button } from '@/components/ui/Button';
import { useChartColors } from '@/hooks/useChartColors';
import { Chip } from '@/components/ui/Chip';
import { GlassCard } from '@/components/ui/GlassCard';
import { Progress } from '@/components/ui/Progress';
import { Skeleton } from '@/components/ui/Skeleton';
/**
 * NexusScore Page — the member's score and level, how to raise it, and what each
 * of the six areas is made of.
 */

import {
  useState,
  useEffect,
  useCallback,
  useRef } from 'react';
import Trophy from 'lucide-react/icons/trophy';
import Users from 'lucide-react/icons/users';
import Star from 'lucide-react/icons/star';
import Clock from 'lucide-react/icons/clock';
import Medal from 'lucide-react/icons/medal';
import Heart from 'lucide-react/icons/heart';
import RefreshCw from 'lucide-react/icons/refresh-cw';
import AlertTriangle from 'lucide-react/icons/triangle-alert';
import TrendingUp from 'lucide-react/icons/trending-up';
import Lightbulb from 'lucide-react/icons/lightbulb';
import Check from 'lucide-react/icons/check';
import ArrowRight from 'lucide-react/icons/arrow-right';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Link } from 'react-router-dom';
import { usePageTitle } from '@/hooks';
import { PageMeta } from '@/components/seo';
import { PublicPageHero } from '@/components/public/PublicPageHero';
import { useAuth } from '@/contexts/AuthContext';
import { useTenant } from '@/contexts/TenantContext';
import { useToast } from '@/contexts/ToastContext';
import { api } from '@/lib/api';
import { logError } from '@/lib/logger';
import { getFormattingLocale } from '@/lib/helpers';


// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

interface ScoreCategory {
  key: string;
  label: string;
  score: number;
  max: number;
  percentage: number;
  details: Record<string, unknown>;
}

interface NexusScoreData {
  total_score: number;
  max_score: number;
  percentage: number;
  percentile: number;
  tier: {
    name: string;
    icon: string;
    color: string;
  };
  breakdown: ScoreCategory[];
  insights: (string | Record<string, string>)[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Tier config
// ─────────────────────────────────────────────────────────────────────────────

const TIERS = [
  { name: 'Novice', key: 'novice', min: 0 },
  { name: 'Beginner', key: 'beginner', min: 200 },
  { name: 'Developing', key: 'developing', min: 300 },
  { name: 'Intermediate', key: 'intermediate', min: 400 },
  { name: 'Proficient', key: 'proficient', min: 500 },
  { name: 'Advanced', key: 'advanced', min: 600 },
  { name: 'Expert', key: 'expert', min: 700 },
  { name: 'Elite', key: 'elite', min: 800 },
  { name: 'Legendary', key: 'legendary', min: 900 },
] as const;

function getTierIndex(name: string) {
  return Math.max(0, TIERS.findIndex((tier) => tier.name === name));
}

// ─────────────────────────────────────────────────────────────────────────────
// The six areas
// ─────────────────────────────────────────────────────────────────────────────

type CategoryKey = 'engagement' | 'quality' | 'volunteer' | 'activity' | 'badges' | 'impact';

type MeasureKey =
  | 'credits_sent' | 'credits_received' | 'unique_connections' | 'active_days'
  | 'avg_rating' | 'positive_reviews' | 'success_rate'
  | 'total_hours' | 'consistency_rate'
  | 'listing_count' | 'event_count' | 'group_count' | 'login_streak'
  | 'badge_count' | 'post_count' | 'likes_received';

interface Measure {
  /** Its wording, and the figure the server sends in `details` unless `field` names another. */
  key: MeasureKey;
  field?: string;
  /** The points it earned; left out when the area has a single measure. */
  scoreKey?: string;
  /** Limits from NexusScoreService; they add up to the area's maximum. */
  max: number;
  isPercent?: boolean;
  /** The raw figure would puzzle a member (one day in ten already earns full marks). */
  pointsOnly?: boolean;
}

interface CategoryConfig {
  icon: typeof Users;
  tint: string;
  measures: Measure[];
  /** Where a member goes to earn points here, and what must be switched on for it. */
  path: string;
  feature?: 'reviews' | 'volunteering' | 'events' | 'gamification';
  module?: 'listings' | 'feed';
}

const CATEGORIES: Record<CategoryKey, CategoryConfig> = {
  engagement: {
    icon: Users,
    tint: 'bg-blue-500/10 text-blue-600 dark:text-blue-400',
    path: '/listings',
    module: 'listings',
    measures: [
      { key: 'credits_sent', field: 'hours_given', scoreKey: 'hours_given_score', max: 80 },
      { key: 'credits_received', field: 'hours_received', scoreKey: 'hours_received_score', max: 70 },
      { key: 'unique_connections', scoreKey: 'connections_score', max: 50 },
      { key: 'active_days', scoreKey: 'diversity_score', max: 50 },
    ],
  },
  quality: {
    icon: Star,
    tint: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
    path: '/reviews',
    feature: 'reviews',
    measures: [
      { key: 'avg_rating', scoreKey: 'rating_score', max: 100 },
      { key: 'positive_reviews', scoreKey: 'review_score', max: 50 },
      { key: 'success_rate', scoreKey: 'success_score', max: 50, isPercent: true },
    ],
  },
  volunteer: {
    icon: Clock,
    tint: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
    path: '/volunteering',
    feature: 'volunteering',
    measures: [
      { key: 'total_hours', scoreKey: 'hours_score', max: 150 },
      { key: 'consistency_rate', scoreKey: 'consistency_score', max: 50, pointsOnly: true },
    ],
  },
  activity: {
    icon: TrendingUp,
    tint: 'bg-violet-500/10 text-violet-600 dark:text-violet-400',
    path: '/events',
    feature: 'events',
    measures: [
      { key: 'listing_count', scoreKey: 'listing_score', max: 40 },
      { key: 'event_count', scoreKey: 'event_score', max: 40 },
      { key: 'group_count', scoreKey: 'group_score', max: 35 },
      { key: 'login_streak', scoreKey: 'streak_score', max: 35 },
    ],
  },
  badges: {
    icon: Medal,
    tint: 'bg-orange-500/10 text-orange-600 dark:text-orange-400',
    path: '/achievements',
    feature: 'gamification',
    measures: [{ key: 'badge_count', max: 100 }],
  },
  impact: {
    icon: Heart,
    tint: 'bg-rose-500/10 text-rose-600 dark:text-rose-400',
    path: '/feed',
    module: 'feed',
    measures: [
      { key: 'post_count', scoreKey: 'content_score', max: 50 },
      { key: 'likes_received', scoreKey: 'engagement_score', max: 50 },
    ],
  },
};

function isCategoryKey(key: string): key is CategoryKey {
  return key in CATEGORIES;
}

function formatNumber(value: number) {
  return value.toLocaleString(getFormattingLocale(), { maximumFractionDigits: 1 });
}

/** Shown in pairs of similar height, so no card is half empty beside its neighbour. */
const DISPLAY_ORDER = ['engagement', 'activity', 'quality', 'volunteer', 'badges', 'impact'];

/** The default track is white, and so is the card behind it. */
const TRACK_CLASS = { track: 'bg-[var(--border-default)]' };

const PAGE_CLASS = 'mx-auto max-w-5xl space-y-6 px-4 py-8';

// ─────────────────────────────────────────────────────────────────────────────
// Score ring
// ─────────────────────────────────────────────────────────────────────────────

const RING_LENGTH = 2 * Math.PI * 52;

function ScoreRing({ score, max, percentage, t }: {
  score: number;
  max: number;
  percentage: number;
  t: TFunction<'gamification'>;
}) {
  // The ring follows the community's own colours.
  const chartColors = useChartColors();
  return (
    <div className="relative h-40 w-40 shrink-0">
      <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90" aria-hidden="true">
        <circle cx="60" cy="60" r="52" fill="none" stroke="var(--border-default)" strokeWidth="9" />
        {percentage > 0 && (
          <circle
            cx="60" cy="60" r="52" fill="none"
            stroke="url(#score-grad)" strokeWidth="9" strokeLinecap="round"
            strokeDasharray={RING_LENGTH}
            strokeDashoffset={RING_LENGTH * (1 - Math.min(100, percentage) / 100)}
          />
        )}
        <defs>
          <linearGradient id="score-grad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor={chartColors.primary} />
            <stop offset="100%" stopColor={chartColors.primaryLight} />
          </linearGradient>
        </defs>
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-4xl font-bold leading-none text-theme-primary tabular-nums">{score}</span>
        <span className="mt-1 text-sm text-theme-muted tabular-nums">
          {t('nexus_score.max_score_label', { max })}
        </span>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// All nine levels, with the points each one needs
// ─────────────────────────────────────────────────────────────────────────────

function LevelLadder({ currentIndex, t }: { currentIndex: number; t: TFunction<'gamification'> }) {
  return (
    <section aria-labelledby="nexus-levels" className="mt-6 border-t border-theme-default pt-5">
      <h2 id="nexus-levels" className="mb-3 text-sm font-semibold text-theme-primary">
        {t('nexus_score.levels_title')}
      </h2>
      <ol className="grid grid-cols-3 gap-2 lg:grid-cols-9">
        {TIERS.map((tier, index) => {
          const isCurrent = index === currentIndex;
          const isPassed = index < currentIndex;
          return (
            <li
              key={tier.key}
              aria-current={isCurrent ? 'step' : undefined}
              className={[
                'min-w-0 rounded-xl border px-1.5 py-2 text-center',
                isCurrent
                  ? 'border-accent bg-accent/10'
                  : isPassed
                    ? 'border-accent/30 bg-accent/5'
                    : 'border-dashed border-theme-default',
              ].join(' ')}
            >
              <span className={`block hyphens-auto break-words text-xs leading-tight ${isCurrent ? 'font-bold text-theme-primary' : 'font-medium text-theme-muted'}`}>
                {t(`nexus_score.tiers.${tier.key}`)}
              </span>
              <span className="mt-1 flex items-center justify-center gap-1 text-xs text-theme-muted tabular-nums">
                {isPassed && <Check className="h-3 w-3 text-accent" aria-hidden="true" />}
                {`${tier.min}+`}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// One of the six areas: its score, what it is made of, and where to go next
// ─────────────────────────────────────────────────────────────────────────────

function CategoryCard({ category, hasMostRoom, t }: {
  category: ScoreCategory;
  hasMostRoom: boolean;
  t: TFunction<'gamification'>;
}) {
  const { tenantPath, hasFeature, hasModule } = useTenant();
  const key = isCategoryKey(category.key) ? category.key : null;
  const config = key ? CATEGORIES[key] : null;
  const Icon = config?.icon ?? Trophy;
  const label = key ? t(`nexus_score.categories.${key}`) : category.label;
  const canAct = config !== null
    && (!config.feature || hasFeature(config.feature))
    && (!config.module || hasModule(config.module));
  const measures = (config?.measures ?? []).filter((measure) => typeof category.details?.[measure.field ?? measure.key] === 'number');

  return (
    <GlassCard className="flex h-full flex-col p-5">
      <div className="flex items-start gap-3">
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${config?.tint ?? 'bg-theme-elevated text-theme-muted'}`}>
          <Icon className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold leading-tight text-theme-primary">{label}</h3>
          {hasMostRoom && (
            <Chip size="sm" variant="flat" color="primary" className="mt-1">
              {t('nexus_score.most_room')}
            </Chip>
          )}
        </div>
        <p className="shrink-0 text-xl font-bold leading-tight text-theme-primary tabular-nums">
          {category.score}
          <span className="ms-1 text-sm font-normal text-theme-muted">
            {t('nexus_score.max_score_label', { max: category.max })}
          </span>
        </p>
      </div>

      <Progress
        value={category.percentage}
        size="sm"
        color="primary"
        className="mt-4 w-full gap-0"
        classNames={TRACK_CLASS}
        aria-label={t('nexus_score.category_progress_aria', {
          category: label,
          score: category.score,
          max: category.max,
        })}
      />

      {measures.length > 0 && (
        <dl className="mt-4 divide-y divide-theme-default">
          {measures.map((measure) => {
            const value = category.details[measure.field ?? measure.key] as number;
            const points = measure.scoreKey ? category.details[measure.scoreKey] : category.score;
            return (
              <div key={measure.key} className="flex items-baseline justify-between gap-4 py-2">
                <dt className="text-sm text-theme-primary">{t(`nexus_score.measures.${measure.key}`)}</dt>
                <dd className="shrink-0 text-end">
                  {!measure.pointsOnly && <span className="block text-sm font-semibold text-theme-primary tabular-nums">
                    {measure.isPercent
                      ? (value / 100).toLocaleString(getFormattingLocale(), { style: 'percent', maximumFractionDigits: 1 })
                      : formatNumber(value)}
                  </span>}
                  {typeof points === 'number' && (
                    <span className="block text-xs text-theme-muted tabular-nums">
                      {t('nexus_score.measure_points', { points: formatNumber(points), max: measure.max })}
                    </span>
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      )}

      {key && config && canAct && (
        <div className="mt-auto pt-3">
          <Link
            to={tenantPath(config.path)}
            className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-accent hover:underline"
          >
            {t(`nexus_score.actions.${key}`)}
            <ArrowRight className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
          </Link>
        </div>
      )}
    </GlassCard>
  );
}

function ScoreSkeleton() {
  return (
    <div aria-hidden="true" className="space-y-6">
      <Skeleton className="h-24 w-full rounded-3xl" />
      <Skeleton className="h-80 w-full rounded-2xl" />
      <div className="grid gap-4 md:grid-cols-2">
        {[0, 1, 2, 3].map((item) => <Skeleton key={item} className="h-56 w-full rounded-2xl" />)}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Main page
// ─────────────────────────────────────────────────────────────────────────────

export default function NexusScorePage() {
  const { t } = useTranslation('gamification');
  const { user }       = useAuth();
  const { tenantPath, hasModule } = useTenant();
  const toast = useToast();

  usePageTitle(t('nexus_score.title'));

  const [data, setData]         = useState<NexusScoreData | null>(null);
  const [isLoading, setLoading] = useState(true);
  const [error, setError]       = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  // Stable refs for t/toast to avoid re-fetching on language change
  const tRef = useRef(t);
  tRef.current = t;
  const toastRef = useRef(toast);
  toastRef.current = toast;

  // AbortController ref for stale request cancellation
  const abortRef = useRef<AbortController | null>(null);

  const load = useCallback(async (force = false) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    if (!force) setLoading(true);
    else setRefreshing(true);
    setError(null);

    try {
      const url = force ? '/v2/gamification/nexus-score?force=true' : '/v2/gamification/nexus-score';
      const res = await api.get<NexusScoreData>(url);
      if (controller.signal.aborted) return;
      if (res.success && res.data) {
        setData(res.data);
      } else if (force) {
        // A failed refresh leaves the score that is already on the page.
        toastRef.current.error(tRef.current('nexus_score.refresh_error'));
      } else {
        setError(res.error ?? tRef.current('nexus_score.load_error'));
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      logError('NexusScorePage.load', err);
      if (force) toastRef.current.error(tRef.current('nexus_score.refresh_error'));
      else setError(tRef.current('nexus_score.load_error'));
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // ── Loading ────────────────────────────────────────────────────────────────

  if (isLoading) {
    return (
      <div role="status" aria-label={t('nexus_score.loading')} className={PAGE_CLASS}>
        <ScoreSkeleton />
      </div>
    );
  }

  // ── Error ──────────────────────────────────────────────────────────────────

  if (error || !data) {
    return (
      <div role="alert" className="max-w-lg mx-auto px-4 py-16 text-center">
        <AlertTriangle className="w-12 h-12 text-warning mx-auto mb-4" aria-hidden="true" />
        <p className="text-theme-subtle mb-6">{error}</p>
        <Button color="primary" onPress={() => load()}>
          {t('nexus_score.try_again')}
        </Button>
      </div>
    );
  }

  const currentIndex = getTierIndex(data.tier.name);
  const currentTier = TIERS[currentIndex] ?? TIERS[0];
  const nextTier = TIERS[currentIndex + 1];
  const pointsToNext = nextTier ? Math.max(0, nextTier.min - data.total_score) : 0;
  const levelProgress = nextTier
    ? Math.min(100, Math.max(0, ((data.total_score - currentTier.min) / (nextTier.min - currentTier.min)) * 100))
    : 100;

  // `percentile` is the share of scored members below this one. It is only worth
  // saying in the top half, and nobody is in the "top 0%". The server sends exactly
  // 50 when there are too few members to compare.
  const topPercent = data.percentile > 50 ? Math.max(1, Math.round(100 - data.percentile)) : null;

  const mostRoomKey = data.breakdown.reduce<ScoreCategory | null>(
    (best, category) => (!best || category.max - category.score > best.max - best.score ? category : best),
    null,
  )?.key;

  const breakdown = [...data.breakdown].sort((a, b) => DISPLAY_ORDER.indexOf(a.key) - DISPLAY_ORDER.indexOf(b.key));

  const insights = (Array.isArray(data.insights) ? data.insights : [])
    .map((insight) => (typeof insight === 'string' ? insight : insight.message ?? insight.title ?? ''))
    .filter(Boolean);

  return (
    <div className={PAGE_CLASS}>
      <PageMeta
        title={t('page_meta.nexus_score.title')}
        description={t('page_meta.nexus_score.description')}
        noIndex
      />

      <PublicPageHero
        size="compact"
        title={t('nexus_score.title')}
        description={t('nexus_score.subtitle')}
        icon={<Trophy className="h-6 w-6" aria-hidden="true" />}
        accent="indigo"
        action={
          <Button
            size="sm"
            variant="flat"
            color="default"
            isLoading={refreshing}
            onPress={() => load(true)}
            startContent={!refreshing && <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
          >
            {t('nexus_score.refresh')}
          </Button>
        }
      />

      {/* ── Score and level ────────────────────────────────────────────────── */}
      <GlassCard className="p-5 sm:p-6">
        <div className="flex flex-col items-center gap-6 sm:flex-row sm:gap-8">
          <ScoreRing score={data.total_score} max={data.max_score} percentage={data.percentage} t={t} />

          <div className="w-full min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-2 sm:justify-start">
              <p className="flex items-center gap-2 text-2xl font-bold text-theme-primary">
                {data.tier.icon && <span aria-hidden="true">{data.tier.icon}</span>}
                {t(`nexus_score.tiers.${currentTier.key}`)}
              </p>
              {topPercent !== null && (
                <Chip size="sm" variant="flat" color="primary">
                  {t('nexus_score.top_percent', { percent: topPercent })}
                </Chip>
              )}
            </div>

            <p className="mt-2 text-center text-base text-theme-muted sm:text-start">
              {nextTier
                ? t('nexus_score.points_to_next', {
                    count: pointsToNext,
                    tier: t(`nexus_score.tiers.${nextTier.key}`),
                  })
                : t('nexus_score.max_tier')}
            </p>

            {nextTier && (
              <>
                <Progress
                  value={levelProgress}
                  color="primary"
                  className="mt-4 w-full gap-0"
                  classNames={TRACK_CLASS}
                  aria-label={t('nexus_score.level_progress_aria', { tier: t(`nexus_score.tiers.${nextTier.key}`) })}
                />
                <div className="mt-1.5 flex justify-between text-xs text-theme-muted tabular-nums" aria-hidden="true">
                  <span>{currentTier.min}</span>
                  <span>{nextTier.min}</span>
                </div>
              </>
            )}

            <div className="mt-4 flex flex-wrap justify-center gap-2 sm:justify-start">
              <Button
                as={Link}
                to={tenantPath('/leaderboard?type=nexus_score')}
                variant="bordered"
                size="sm"
                startContent={<Trophy className="w-4 h-4" aria-hidden="true" />}
              >
                {t('nexus_score.view_leaderboard')}
              </Button>
              {hasModule('profile') && (
                <Button as={Link} to={tenantPath(`/profile/${user?.id}`)} variant="bordered" size="sm">
                  {t('nexus_score.my_profile')}
                </Button>
              )}
            </div>
          </div>
        </div>

        <LevelLadder currentIndex={currentIndex} t={t} />
      </GlassCard>

      {/* ── How to improve ─────────────────────────────────────────────────── */}
      {insights.length > 0 && (
        <GlassCard className="p-5 sm:p-6">
          <h2 className="mb-3 flex items-center gap-2 text-lg font-semibold text-theme-primary">
            <Lightbulb className="h-5 w-5 text-accent" aria-hidden="true" />
            {t('nexus_score.insights_title')}
          </h2>
          <ul className="space-y-2">
            {insights.map((text) => (
              <li key={text} className="flex items-start gap-3 text-sm text-theme-primary">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
                {text}
              </li>
            ))}
          </ul>
        </GlassCard>
      )}

      {/* ── What the score is made of ──────────────────────────────────────── */}
      <section aria-labelledby="nexus-breakdown">
        <h2 id="nexus-breakdown" className="text-lg font-semibold text-theme-primary">
          {t('nexus_score.breakdown_title')}
        </h2>
        <p className="mb-4 mt-1 text-sm text-theme-muted">{t('nexus_score.breakdown_intro')}</p>
        <div className="grid gap-4 md:grid-cols-2">
          {breakdown.map((category) => (
            <CategoryCard key={category.key} category={category} hasMostRoom={category.key === mostRoomKey} t={t} />
          ))}
        </div>
      </section>
    </div>
  );
}
