// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { FilterChipGroup } from '@/components/ui/FilterChipGroup';
import { GlassCard } from '@/components/ui/GlassCard';
import { Select, SelectItem } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { Tabs, Tab } from '@/components/ui/Tabs';
/**
 * Leaderboard Page — four tabs:
 *   1. Most Active (default) — the ranking: top three on a podium, everyone else in a list
 *   2. Community Impact — aggregate stats, trends
 *   3. My Journey — personal growth timeline
 *   4. Member Spotlight — daily rotating featured members
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import Trophy from 'lucide-react/icons/trophy';
import Crown from 'lucide-react/icons/crown';
import Star from 'lucide-react/icons/star';
import Clock from 'lucide-react/icons/clock';
import Coins from 'lucide-react/icons/coins';
import Zap from 'lucide-react/icons/zap';
import Route from 'lucide-react/icons/route';
import Sparkles from 'lucide-react/icons/sparkles';
import BarChart3 from 'lucide-react/icons/chart-column';
import { useTranslation } from 'react-i18next';
import { EmptyState } from '@/components/feedback';
import { PageMeta } from '@/components/seo';
import { PublicPageHero } from '@/components/public/PublicPageHero';
import { usePageTitle } from '@/hooks';
import { useTenant } from '@/contexts';
import { api } from '@/lib/api';
import { logError } from '@/lib/logger';
import { resolveAvatarUrl, getFormattingLocale } from '@/lib/helpers';
import CommunityImpactTab from './CommunityImpactTab';
import PersonalJourneyTab from './PersonalJourneyTab';
import MemberSpotlightTab from './MemberSpotlightTab';

import { LoadError } from '@/components/feedback/LoadError';
// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

type LeaderboardPeriod = 'all' | 'month' | 'week';
type LeaderboardType = 'xp' | 'volunteer_hours' | 'credits_earned' | 'nexus_score';

interface LeaderboardEntry {
  position: number;
  user: {
    id: number;
    name: string;
    avatar_url: string | null;
  };
  xp: number;
  score: number;
  level: number;
  is_current_user: boolean;
}

interface LeaderboardMeta {
  period: string;
  type: string;
  your_position: number | null;
  total_entries: number;
  has_more?: boolean;
}

const typeIcons: Record<LeaderboardType, React.ReactNode> = {
  xp: <Zap className="w-4 h-4 text-theme-subtle" aria-hidden="true" />,
  volunteer_hours: <Clock className="w-4 h-4 text-theme-subtle" aria-hidden="true" />,
  credits_earned: <Coins className="w-4 h-4 text-theme-subtle" aria-hidden="true" />,
  nexus_score: <Trophy className="w-4 h-4 text-accent" aria-hidden="true" />,
};

// ─────────────────────────────────────────────────────────────────────────────
// Main Leaderboard Page
// ─────────────────────────────────────────────────────────────────────────────

const LEADERBOARD_PAGE_SIZE = 50;

const SCORE_UNIT_KEYS = {
  xp: 'leaderboard.score_unit.xp',
  volunteer_hours: 'leaderboard.score_unit.hours',
  credits_earned: 'leaderboard.score_unit.credits',
  nexus_score: 'leaderboard.score_unit.nexus_score',
} as const satisfies Record<LeaderboardType, string>;

// The three steps in reading order (first, second, third); `order` stands them
// second, first, third. Classes are written out whole so Tailwind generates
// them; each step's number is dark on a light fill (light theme) and light on a
// tinted fill (dark theme).
const PODIUM_STEPS = [
  { place: 1, order: 'order-2', height: 'h-24', avatar: 'size-20 text-2xl', ring: 'ring-amber-400', step: 'bg-linear-to-b from-amber-200 to-amber-300 text-amber-900 dark:from-amber-400/35 dark:to-amber-400/15 dark:text-amber-100' },
  { place: 2, order: 'order-1', height: 'h-16', avatar: 'size-14 text-lg', ring: 'ring-slate-300 dark:ring-slate-400', step: 'bg-linear-to-b from-slate-200 to-slate-300 text-slate-800 dark:from-slate-400/30 dark:to-slate-400/15 dark:text-slate-100' },
  { place: 3, order: 'order-3', height: 'h-11', avatar: 'size-14 text-lg', ring: 'ring-orange-300 dark:ring-orange-400', step: 'bg-linear-to-b from-orange-200 to-orange-300 text-orange-900 dark:from-orange-400/30 dark:to-orange-400/15 dark:text-orange-100' },
] as const;

interface EntryViewProps {
  entries: LeaderboardEntry[];
  type: LeaderboardType;
}

function Score({ entry, type }: { entry: LeaderboardEntry; type: LeaderboardType }) {
  const { t } = useTranslation('gamification');
  // Coerce to 0: a degraded entry with neither score nor xp must not throw and
  // blank the whole page.
  const value = entry.score ?? entry.xp ?? 0;
  return (
    <span className="whitespace-nowrap">
      <span className="font-bold tabular-nums text-theme-primary">{value.toLocaleString(getFormattingLocale())}</span>
      <span className="ml-1 text-xs text-theme-subtle">{t(SCORE_UNIT_KEYS[type])}</span>
    </span>
  );
}

/** The top three. These are their only rows: the list below starts at fourth. */
function LeaderboardPodium({ entries, type }: EntryViewProps) {
  const { t } = useTranslation('gamification');
  const { tenantPath } = useTenant();

  return (
    <ol data-testid="leaderboard-podium" className="grid grid-cols-3 items-end gap-2 sm:gap-3">
      {PODIUM_STEPS.map((step, index) => {
        const entry = entries[index];
        if (!entry) return null;
        return (
          <li key={entry.user.id} className={`min-w-0 ${step.order}`}>
            <Link
              to={tenantPath(`/profile/${entry.user.id}`)}
              className="group flex flex-col items-center rounded-2xl text-center"
            >
              {step.place === 1 && <Crown className="mb-1.5 size-7 text-amber-500 dark:text-yellow-400" aria-hidden="true" />}
              <Avatar
                name={entry.user.name}
                src={resolveAvatarUrl(entry.user.avatar_url)}
                size="md"
                showFallback
                className={`rounded-full ring-4 ${step.avatar} ${step.ring}`}
              />
              <span className="mt-2.5 w-full truncate text-sm font-semibold text-theme-primary group-hover:underline">{entry.user.name}</span>
              {entry.is_current_user && <span className="text-xs font-medium text-theme-secondary">{t('leaderboard.you')}</span>}
              <span className="text-xs text-theme-subtle">{t('leaderboard.level', { level: entry.level })}</span>
              <span className="mt-1 text-sm"><Score entry={entry} type={type} /></span>
              <span className={`mt-2 flex w-full items-center justify-center rounded-t-2xl text-2xl font-bold ${step.height} ${step.step}`}>
                {step.place}
              </span>
            </Link>
          </li>
        );
      })}
    </ol>
  );
}

function LeaderboardRows({ entries, type }: EntryViewProps) {
  const { t } = useTranslation('gamification');
  const { tenantPath } = useTenant();

  return (
    <GlassCard className="overflow-hidden p-2">
      <ol data-testid="leaderboard-rows" className="space-y-0.5">
        {entries.map((entry) => (
          <li key={entry.user.id}>
            <Link
              to={tenantPath(`/profile/${entry.user.id}`)}
              className={`flex min-h-14 items-center gap-3 rounded-2xl px-2 py-2 transition-colors sm:px-3 ${
                entry.is_current_user ? 'bg-accent-soft ring-1 ring-inset ring-accent/40' : 'hover:bg-theme-hover'
              }`}
            >
              <span className="w-8 shrink-0 text-center text-sm font-semibold tabular-nums text-theme-subtle">{entry.position}</span>
              <Avatar name={entry.user.name} src={resolveAvatarUrl(entry.user.avatar_url)} size="sm" showFallback />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-theme-primary">
                  {entry.user.name}
                  {entry.is_current_user && <span className="ml-2 text-xs text-theme-secondary">{t('leaderboard.you')}</span>}
                </span>
                <span className="block text-xs text-theme-subtle">{t('leaderboard.level', { level: entry.level })}</span>
              </span>
              <Score entry={entry} type={type} />
            </Link>
          </li>
        ))}
      </ol>
    </GlassCard>
  );
}

export function LeaderboardPage() {
  // My Journey names badges from 'badge_copy'. Loaded here, with the page: when
  // the tab asked for it on first opening, the page suspended and the tabs fell
  // back to Most Active.
  const { t } = useTranslation(['gamification', 'badge_copy']);
  usePageTitle(t('page_meta.leaderboard.title'));
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [meta, setMeta] = useState<LeaderboardMeta | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [period, setPeriod] = useState<LeaderboardPeriod>('all');
  // The NexusScore page links straight to its own ranking (?type=nexus_score).
  const [searchParams] = useSearchParams();
  const [type, setType] = useState<LeaderboardType>(() => {
    const asked = searchParams.get('type') ?? '';
    return asked in typeIcons ? (asked as LeaderboardType) : 'xp';
  });

  // AbortController ref to cancel stale requests
  const abortRef = useRef<AbortController | null>(null);

  // Stable ref for t
  const tRef = useRef(t);
  tRef.current = t;

  const loadLeaderboard = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      setIsLoading(true);
      setError(null);

      const params = new URLSearchParams();
      params.set('period', period);
      params.set('type', type);
      params.set('limit', String(LEADERBOARD_PAGE_SIZE));

      const response = await api.get<LeaderboardEntry[]>(
        `/v2/gamification/leaderboard?${params}`
      );

      if (controller.signal.aborted) return;
      if (response.success && response.data) {
        setEntries(Array.isArray(response.data) ? response.data : []);
        const responseMeta = (response.meta as unknown as LeaderboardMeta) ?? null;
        setMeta(responseMeta);
        setHasMore(responseMeta?.has_more ?? false);
      } else {
        setError(response.code === 'SESSION_EXPIRED'
          ? tRef.current('leaderboard.session_expired')
          : tRef.current('leaderboard.load_error'));
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      logError('Failed to load leaderboard', err);
      setError(tRef.current('leaderboard.load_error'));
    } finally {
      // A newer request (another measure or period) owns the loading state now.
      if (!controller.signal.aborted) setIsLoading(false);
    }
  }, [period, type]);

  const loadMore = useCallback(async () => {
    if (isLoadingMore || !hasMore) return;
    // Aborted when the measure or period changes: a late page of the old
    // ranking must not be added to the new one.
    const controller = abortRef.current;

    try {
      setIsLoadingMore(true);

      const params = new URLSearchParams();
      params.set('period', period);
      params.set('type', type);
      params.set('limit', String(LEADERBOARD_PAGE_SIZE));
      params.set('offset', String(entries.length));

      const response = await api.get<LeaderboardEntry[]>(
        `/v2/gamification/leaderboard?${params}`
      );

      if (controller?.signal.aborted) return;
      if (response.success && response.data) {
        const newEntries = Array.isArray(response.data) ? response.data : [];
        // Someone can move down between two pages and be sent twice.
        setEntries((prev) => {
          const seen = new Set(prev.map((entry) => entry.user.id));
          return [...prev, ...newEntries.filter((entry) => !seen.has(entry.user.id))];
        });
        // Rank and total stay as first loaded: a later page may not hold the viewer.
        const responseMeta = (response.meta as unknown as LeaderboardMeta) ?? null;
        setHasMore(responseMeta?.has_more ?? false);
      }
    } catch (err) {
      logError('Failed to load more leaderboard entries', err);
    } finally {
      setIsLoadingMore(false);
    }
  }, [isLoadingMore, hasMore, period, type, entries.length]);

  useEffect(() => {
    loadLeaderboard();
  }, [loadLeaderboard]);

  const typeLabels: Record<LeaderboardType, string> = {
    xp: t('leaderboard.type.xp'),
    volunteer_hours: t('leaderboard.type.volunteer_hours'),
    credits_earned: t('leaderboard.type.credits_earned'),
    nexus_score: t('leaderboard.type.nexus_score'),
  };

  return (
    <div className="space-y-6">
      <PageMeta title={t('page_meta.leaderboard.title')} description={t('page_meta.leaderboard.description')} />
      <PublicPageHero
        size="compact"
        title={t('page_meta.leaderboard.title')}
        description={t('leaderboard.subtitle_redesign')}
        icon={<Trophy className="h-6 w-6" aria-hidden="true" />}
        accent="amber"
      />

      {/* Tab navigation */}
      <Tabs
        aria-label={t('leaderboard.tabs_aria')}
        color="primary"
        variant="underlined"
        classNames={{ tabList: 'gap-4' }}
        defaultSelectedKey="competitive"
      >
        <Tab
          key="competitive"
          title={
            <div className="flex items-center gap-2">
              <Trophy className="w-4 h-4" aria-hidden="true" />
              <span>{t('leaderboard.tab.competitive')}</span>
            </div>
          }
        >
          <div className="pt-4">
            <CompetitiveLeaderboard
              entries={entries}
              meta={meta}
              isLoading={isLoading}
              isLoadingMore={isLoadingMore}
              hasMore={hasMore}
              error={error}
              period={period}
              type={type}
              setPeriod={setPeriod}
              setType={setType}
              typeLabels={typeLabels}
              loadLeaderboard={loadLeaderboard}
              loadMore={loadMore}
            />
          </div>
        </Tab>

        <Tab
          key="community"
          title={
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4" aria-hidden="true" />
              <span>{t('leaderboard.tab.community')}</span>
            </div>
          }
        >
          <div className="pt-4">
            <CommunityImpactTab />
          </div>
        </Tab>

        <Tab
          key="journey"
          title={
            <div className="flex items-center gap-2">
              <Route className="w-4 h-4" aria-hidden="true" />
              <span>{t('leaderboard.tab.journey')}</span>
            </div>
          }
        >
          <div className="pt-4">
            <PersonalJourneyTab />
          </div>
        </Tab>

        <Tab
          key="spotlight"
          title={
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4" aria-hidden="true" />
              <span>{t('leaderboard.tab.spotlight')}</span>
            </div>
          }
        >
          <div className="pt-4">
            <MemberSpotlightTab />
          </div>
        </Tab>
      </Tabs>
    </div>
  );
}

interface CompetitiveLeaderboardProps {
  entries: LeaderboardEntry[];
  meta: LeaderboardMeta | null;
  isLoading: boolean;
  isLoadingMore: boolean;
  hasMore: boolean;
  error: string | null;
  period: LeaderboardPeriod;
  type: LeaderboardType;
  setPeriod: (period: LeaderboardPeriod) => void;
  setType: (type: LeaderboardType) => void;
  typeLabels: Record<LeaderboardType, string>;
  loadLeaderboard: () => void;
  loadMore: () => void;
}

/** The ranking itself: choose a measure and a period, then podium and list. */
function CompetitiveLeaderboard({
  entries,
  meta,
  isLoading,
  isLoadingMore,
  hasMore,
  error,
  period,
  type,
  setPeriod,
  setType,
  typeLabels,
  loadLeaderboard,
  loadMore,
}: CompetitiveLeaderboardProps) {
  const { t } = useTranslation('gamification');

  // Prefer the position from the visible list over the server's figure, which
  // is worked out separately when the viewer is further down.
  const myPosition = entries.find((entry) => entry.is_current_user)?.position ?? meta?.your_position;
  const rankNote = myPosition ? (
    <p className="flex items-center justify-center gap-2 rounded-2xl bg-accent-soft px-4 py-3 text-center text-sm font-medium text-theme-primary">
      <Star className="size-4 shrink-0 text-accent-soft-foreground" aria-hidden="true" />
      {t('leaderboard.your_rank', {
        position: myPosition,
        total: Math.max(meta?.total_entries ?? entries.length, myPosition),
      })}
    </p>
  ) : null;

  const hasPodium = entries.length >= 3;
  const listed = hasPodium ? entries.slice(3) : entries;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Select
          placeholder={t('leaderboard.type_placeholder')}
          aria-label={t('leaderboard.type_aria')}
          selectedKeys={[type]}
          onChange={(e) => setType((e.target.value as LeaderboardType) || 'xp')}
          className="w-full sm:w-56"
          disallowEmptySelection
          classNames={{
            trigger: 'min-h-11 items-center gap-2 bg-theme-elevated border-theme-default hover:bg-theme-hover',
            value: 'text-theme-primary',
          }}
          startContent={typeIcons[type]}
        >
          <SelectItem key="xp" id="xp">{typeLabels.xp}</SelectItem>
          <SelectItem key="volunteer_hours" id="volunteer_hours">{typeLabels.volunteer_hours}</SelectItem>
          <SelectItem key="credits_earned" id="credits_earned">{typeLabels.credits_earned}</SelectItem>
          <SelectItem key="nexus_score" id="nexus_score">{typeLabels.nexus_score}</SelectItem>
        </Select>

        {/* NexusScore is one current figure: the server has no period for it. */}
        {type !== 'nexus_score' && (
          <FilterChipGroup
            ariaLabel={t('leaderboard.period_aria')}
            selected={period}
            onChange={(key) => setPeriod(key as LeaderboardPeriod)}
            options={[
              { key: 'all', label: t('leaderboard.period.all') },
              { key: 'month', label: t('leaderboard.period.month') },
              { key: 'week', label: t('leaderboard.period.week') },
            ]}
          />
        )}
      </div>

      {error && !isLoading && (
        <LoadError title={t('leaderboard.unable_to_load')} description={error} onRetry={loadLeaderboard} />
      )}

      {isLoading && <LeaderboardSkeleton />}

      {!error && !isLoading && entries.length === 0 && (
        <EmptyState
          icon={<Trophy className="w-12 h-12" aria-hidden="true" />}
          title={t('leaderboard.empty_title')}
          description={t('leaderboard.empty_description', { type: typeLabels[type] })}
        />
      )}

      {!error && !isLoading && entries.length > 0 && (
        <div className={hasPodium && listed.length > 0
          ? 'grid items-start gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]'
          : 'mx-auto max-w-2xl space-y-5'}
        >
          {hasPodium ? (
            <GlassCard className="p-4 sm:p-6 lg:sticky lg:top-24">
              <LeaderboardPodium entries={entries} type={type} />
              {rankNote}
            </GlassCard>
          ) : rankNote}

          {listed.length > 0 && (
            <div className="space-y-4">
              <LeaderboardRows entries={listed} type={type} />
              {hasMore && (
                <div className="flex justify-center">
                  <Button
                    variant="flat"
                    className="min-h-11 bg-theme-elevated text-theme-primary"
                    onPress={loadMore}
                    isLoading={isLoadingMore}
                  >
                    {t('leaderboard.load_more')}
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Same shape as the loaded page, so nothing jumps when the ranking arrives. */
function LeaderboardSkeleton() {
  const { t } = useTranslation('gamification');
  return (
    <div
      role="status"
      aria-label={t('leaderboard.loading')}
      aria-busy="true"
      className="grid items-start gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]"
    >
      <GlassCard className="p-4 sm:p-6">
        <div className="grid grid-cols-3 items-end gap-3">
          {['h-32', 'h-44', 'h-28'].map((height) => (
            <Skeleton key={height} className={`w-full rounded-2xl ${height}`} />
          ))}
        </div>
      </GlassCard>
      <GlassCard className="p-2">
        {Array.from({ length: 7 }).map((_, i) => (
          <div key={i} className="flex min-h-14 items-center gap-3 px-3">
            <Skeleton className="size-9 shrink-0 rounded-full" />
            <Skeleton className="h-4 w-1/3 rounded-lg" />
            <Skeleton className="ml-auto h-4 w-16 rounded-lg" />
          </div>
        ))}
      </GlassCard>
    </div>
  );
}

export default LeaderboardPage;
