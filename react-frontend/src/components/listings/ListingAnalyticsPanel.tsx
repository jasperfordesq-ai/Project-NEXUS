// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Button } from '@/components/ui/Button';
import { GlassCard } from '@/components/ui/GlassCard';
import { Spinner } from '@/components/ui/Spinner';
/**
 * ListingAnalyticsPanel - Shows analytics for a listing owner
 *
 * Displays view counts, contact rate, save rate, and trends over time.
 */

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';import Eye from 'lucide-react/icons/eye';
import MessageCircle from 'lucide-react/icons/message-circle';
import Heart from 'lucide-react/icons/heart';
import TrendingUp from 'lucide-react/icons/trending-up';
import TrendingDown from 'lucide-react/icons/trending-down';
import AlertTriangle from 'lucide-react/icons/triangle-alert';
import RefreshCw from 'lucide-react/icons/refresh-cw';
import { useTranslation } from 'react-i18next';
import { api } from '@/lib/api';
import { logError } from '@/lib/logger';
import type { ListingAnalytics } from '@/types/api';

interface ListingAnalyticsPanelProps {
  listingId: number;
}

export function ListingAnalyticsPanel({ listingId }: ListingAnalyticsPanelProps) {
  const { t } = useTranslation('listings');
  const [analytics, setAnalytics] = useState<ListingAnalytics | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(false);
  const analyticsAbortRef = useRef<AbortController | null>(null);

  const loadAnalytics = useCallback(async () => {
    analyticsAbortRef.current?.abort();
    const controller = new AbortController();
    analyticsAbortRef.current = controller;
    try {
      setIsLoading(true);
      setError(false);
      const response = await api.get<ListingAnalytics>(`/v2/listings/${listingId}/analytics?days=30`);
      if (controller.signal.aborted) return;
      if (response.success && response.data) {
        setAnalytics(response.data);
      } else {
        // A refused request (403/429/…) resolves without throwing. Rendering
        // nothing here made the Analytics button look dead; say it failed.
        setError(true);
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      logError('Failed to load listing analytics', err);
      setError(true);
    } finally {
      if (!controller.signal.aborted) {
        setIsLoading(false);
      }
    }
  }, [listingId]);

  useEffect(() => {
    void loadAnalytics();
    return () => analyticsAbortRef.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listingId]); // depend on listingId directly, not loadAnalytics

  // The server lists only days that had views. Fill in every day of the
  // period, so three views spread over a month read as three bars a month
  // apart, not three bars side by side.
  const dailyViews = useMemo(
    () => fillDays(analytics?.views_over_time ?? [], analytics?.period_days ?? 30),
    [analytics?.views_over_time, analytics?.period_days]
  );
  const maxViewCount = useMemo(
    () => Math.max(...dailyViews.map((day) => day.count), 1),
    [dailyViews]
  );

  if (isLoading) {
    return (
      <GlassCard className="p-6">
        <div className="flex items-center justify-center py-8" role="status" aria-busy="true" aria-label={t('common:loading')}>
          <Spinner size="lg" />
        </div>
      </GlassCard>
    );
  }

  if (error) {
    return (
      <GlassCard className="p-6">
        <div className="flex flex-col items-center justify-center py-6 text-center">
          <AlertTriangle className="w-10 h-10 text-[var(--color-warning)] mb-3" aria-hidden="true" />
          <p className="text-theme-muted mb-4">
            {t('analytics.load_error')}
          </p>
          <Button
            variant="flat"
            className="bg-theme-elevated text-theme-primary"
            startContent={<RefreshCw className="w-4 h-4" aria-hidden="true" />}
            onPress={loadAnalytics}
          >
            {t('analytics.retry')}
          </Button>
        </div>
      </GlassCard>
    );
  }

  if (!analytics) {
    return null;
  }

  const { summary } = analytics;
  const viewsInPeriod = dailyViews.reduce((sum, day) => sum + day.count, 0);
  const lastWeek = summary.views_last_7_days;
  const weekBefore = summary.views_previous_7_days;
  // With no views the week before there is nothing to compare against, and a
  // percentage ("+100%", "+0%") would mislead. Show this week's views instead.
  const noBaseline = typeof lastWeek === 'number' && weekBefore === 0;
  const trendPositive = summary.views_trend_percent >= 0;

  return (
    <GlassCard className="p-6">
      <h3 className="text-lg font-semibold text-theme-primary mb-4">{t('analytics.title')}</h3>

      {/* Summary Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-6">
        <StatCard
          icon={<Eye className="w-5 h-5 text-[var(--color-info)]" />}
          label={t('analytics.total_views')}
          value={summary.total_views}
          subtext={t('analytics.unique_viewers', { count: summary.unique_viewers })}
        />
        <StatCard
          icon={<MessageCircle className="w-5 h-5 text-[var(--color-success)]" />}
          label={t('analytics.contacts')}
          value={summary.total_contacts}
          subtext={t('analytics.contact_rate', { rate: summary.contact_rate })}
        />
        <StatCard
          icon={<Heart className="w-5 h-5 text-rose-500" />}
          label={t('analytics.saves')}
          value={summary.total_saves}
          subtext={t('analytics.save_rate', { rate: summary.save_rate })}
        />
        {noBaseline ? (
          <StatCard
            icon={<Eye className="w-5 h-5 text-emerald-500" />}
            label={t('analytics.trend_7day')}
            value={lastWeek}
            subtext={t('analytics.trend_no_baseline', { count: lastWeek })}
          />
        ) : (
          <StatCard
            icon={trendPositive
              ? <TrendingUp className="w-5 h-5 text-emerald-500" />
              : <TrendingDown className="w-5 h-5 text-[var(--color-warning)]" />
            }
            label={t('analytics.trend_7day')}
            value={`${trendPositive ? '+' : ''}${summary.views_trend_percent}%`}
            subtext={t('analytics.vs_previous_week')}
          />
        )}
      </div>

      {/* Simple sparkline-style visualization using bars */}
      <div>
        <h4 className="text-sm font-medium text-theme-muted mb-2">{t('analytics.views_last_days', { days: analytics.period_days })}</h4>
        {viewsInPeriod === 0 ? (
          <p className="text-sm text-theme-muted text-center py-4">
            {summary.total_views > 0
              ? t('analytics.no_views_in_period', { days: analytics.period_days })
              : t('analytics.no_data')}
          </p>
        ) : (
          <>
            <div className="flex items-end gap-px h-16">
              {dailyViews.map((day) => {
                const label = t('analytics.bar_label', { date: day.date, count: day.count });
                return (
                  <div
                    key={day.date}
                    className={day.count > 0
                      ? 'flex-1 bg-blue-500/70 rounded-t transition-all hover:bg-blue-600'
                      : 'flex-1 bg-theme-hover rounded-t'}
                    style={{ height: `${day.count > 0 ? Math.max((day.count / maxViewCount) * 100, 8) : 3}%` }}
                    title={label}
                    role="img"
                    aria-label={label}
                  />
                );
              })}
            </div>
            <div className="flex justify-between text-[10px] text-theme-subtle mt-1">
              <span>{dailyViews[0]?.date}</span>
              <span>{dailyViews[dailyViews.length - 1]?.date}</span>
            </div>
          </>
        )}
      </div>
    </GlassCard>
  );
}

/** Every day of the period, oldest first, ending today; missing days are 0. */
export function fillDays(
  rows: Array<{ date: string; count: number | string }>,
  periodDays: number,
  today: Date = new Date()
): Array<{ date: string; count: number }> {
  const byDate = new Map(rows.map((row) => [String(row.date).slice(0, 10), Number(row.count) || 0]));
  const days = Math.max(1, Math.min(periodDays, 366));
  const out: Array<{ date: string; count: number }> = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    out.push({ date: key, count: byDate.get(key) ?? 0 });
  }
  // A view the server dated "tomorrow" (its clock or timezone is ahead of the
  // browser's) still happened; count it on the last day rather than drop it.
  const lastDay = out[out.length - 1];
  for (const [date, count] of byDate) {
    if (lastDay && date > lastDay.date) lastDay.count += count;
  }
  return out;
}

interface StatCardProps {
  icon: React.ReactNode;
  label: string;
  value: number | string;
  subtext?: string;
}

function StatCard({ icon, label, value, subtext }: StatCardProps) {
  return (
    <div className="bg-theme-elevated rounded-lg p-3 text-center">
      <div className="flex justify-center mb-1">{icon}</div>
      <div className="text-xl font-bold text-theme-primary">{value}</div>
      <div className="text-xs text-theme-muted">{label}</div>
      {subtext && <div className="text-[10px] text-theme-subtle mt-0.5">{subtext}</div>}
    </div>
  );
}

export default ListingAnalyticsPanel;
