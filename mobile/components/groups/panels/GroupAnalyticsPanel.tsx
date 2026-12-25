// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { Card as HeroCard, Surface } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import ChoiceRow from '@/components/groups/ChoiceRow';
import { EmptyCard, formatDate, formatMetric, formatMonth, ListFailed, LoadingCard, SectionTitle, StatTile } from '@/components/groups/panels/shared';
import Avatar from '@/components/ui/Avatar';
import { Chip } from '@/components/ui/StatusChip';
import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import {
  getGroupAnalytics,
  getGroupAnalyticsComparative,
  getGroupAnalyticsRetention,
  type GroupAnalyticsComparative,
  type GroupAnalyticsDashboard,
  type GroupAnalyticsRetentionCohort,
} from '@/lib/api/groups';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { useReadableColour } from '@/lib/theme/accentForeground';

export function GroupAnalyticsPanel({ groupId, canView }: { groupId: number; canView: boolean }) {
  const readable = useReadableColour();
  const { t } = useTranslation(['groups', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const [dashboard, setDashboard] = useState<GroupAnalyticsDashboard | null>(null);
  const [retention, setRetention] = useState<GroupAnalyticsRetentionCohort[] | null>(null);
  const [comparative, setComparative] = useState<GroupAnalyticsComparative | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [failure, setFailure] = useState<{ message: string; status: number | null } | null>(null);
  const requestRef = useRef(0);

  const loadAnalytics = useCallback(async () => {
    if (!canView) return;
    const request = ++requestRef.current;
    setIsLoading(true);
    // Retention and the comparison are extras: without them the main figures still show.
    const [main, retained, compared] = await Promise.allSettled([
      getGroupAnalytics(groupId, days),
      getGroupAnalyticsRetention(groupId, 6),
      getGroupAnalyticsComparative(groupId),
    ]);
    if (request !== requestRef.current) return;
    if (main.status === 'fulfilled') {
      setDashboard(main.value.data);
      setFailure(null);
    } else {
      setDashboard(null);
      setFailure({
        message: describeApiError(main.reason, t('detail.analytics.loadError')),
        status: main.reason instanceof ApiResponseError ? main.reason.status : null,
      });
    }
    setRetention(retained.status === 'fulfilled' ? retained.value.data : null);
    setComparative(compared.status === 'fulfilled' ? compared.value.data : null);
    setIsLoading(false);
    // Keep loading tied to data inputs. The i18n function can change identity during test/runtime renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canView, days, groupId]);

  useEffect(() => {
    void loadAnalytics();
    return () => { requestRef.current += 1; };
  }, [loadAnalytics]);

  if (!canView) {
    return <EmptyCard icon="lock-closed-outline" message={t('detail.analytics.adminOnly')} />;
  }

  const overview = dashboard?.overview;
  const engagement = dashboard?.engagement.summary;
  const latestGrowth = dashboard?.member_growth.at(-1);
  const latestEngagement = dashboard?.engagement.timeline.at(-1);
  const activity = dashboard?.activity_breakdown;
  const latestRetention = retention?.at(-1);

  return (
    <View className="gap-3">
      <SectionTitle title={t('detail.analytics.title')} />
      <ChoiceRow
        label={t('detail.analytics.title')}
        showLabel={false}
        options={([7, 30, 90] as const).map((value) => ({ value, label: t(`detail.analytics.days.${value}`) }))}
        value={days}
        onChange={setDays}
      />

      {isLoading && !dashboard ? (
        <LoadingCard />
      ) : failure ? (
        <ListFailed error={failure.message} errorStatus={failure.status} refusedMessage={t('detail.analytics.adminOnly')} isRetrying={isLoading} onRetry={() => void loadAnalytics()} testID="group-analytics-load-error" />
      ) : !dashboard ? (
        <EmptyCard icon="analytics-outline" message={t('detail.analytics.empty')} />
      ) : (
        <>
          <View className="flex-row flex-wrap gap-3">
            <StatTile label={t('detail.analytics.metrics.members')} value={formatMetric(overview?.total_members)} tone={primary} theme={theme} />
            <StatTile label={t('detail.analytics.metrics.activeMembers')} value={formatMetric(engagement?.active_members)} tone={theme.success} theme={theme} />
            <StatTile
              label={t('detail.analytics.metrics.participation')}
              value={formatMetric((engagement?.participation_rate ?? 0) / 100, { style: 'percent', maximumFractionDigits: 0 })}
              tone={theme.warning}
              theme={theme}
            />
            <StatTile label={t('detail.analytics.metrics.postsPerDay')} value={formatMetric(engagement?.avg_posts_per_day, { maximumFractionDigits: 1 })} tone={theme.info} theme={theme} />
          </View>

          <HeroCard className="rounded-panel p-0">
            <HeroCard.Body className="gap-3 p-4">
              <SectionTitle title={t('detail.analytics.activity')} />
              <View className="flex-row flex-wrap gap-2">
                {(['discussions', 'posts', 'events', 'files', 'member_joins'] as const).map((key) => (
                  <Chip key={key} size="sm" variant="secondary" color="default">
                    <Chip.Label>{t(`detail.analytics.breakdown.${key}`, { count: activity?.[key] ?? 0 })}</Chip.Label>
                  </Chip>
                ))}
              </View>
              <View className="gap-2">
                <Text className="text-sm" style={{ color: theme.textSecondary }}>
                  {t('detail.analytics.latestGrowth', {
                    count: latestGrowth?.new_members ?? 0,
                    total: latestGrowth?.total_members ?? overview?.total_members ?? 0,
                  })}
                </Text>
                <Text className="text-sm" style={{ color: theme.textSecondary }}>
                  {t('detail.analytics.latestEngagement', {
                    posts: latestEngagement?.posts ?? 0,
                    discussions: latestEngagement?.discussions ?? 0,
                    active: latestEngagement?.active_members ?? 0,
                  })}
                </Text>
              </View>
            </HeroCard.Body>
          </HeroCard>

          <View className="flex-row flex-wrap gap-3">
            <StatTile
              label={t('detail.analytics.metrics.retention')}
              value={latestRetention ? formatMetric((latestRetention.retention_rate ?? 0) / 100, { style: 'percent', maximumFractionDigits: 0 }) : '-'}
              tone={theme.success}
              theme={theme}
            />
            <StatTile
              label={t('detail.analytics.metrics.rank')}
              value={comparative ? t('detail.analytics.rankValue', { rank: comparative.rank, total: comparative.total_groups }) : '-'}
              tone={primary}
              theme={theme}
            />
          </View>

          {retention ? <HeroCard className="rounded-panel p-0">
            <HeroCard.Body className="gap-3 p-4">
              <SectionTitle title={t('detail.analytics.retention')} />
              {retention.length === 0 ? (
                <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('detail.analytics.noRetention')}</Text>
              ) : (
                retention.slice(-6).map((cohort) => (
                  <Surface key={cohort.month} variant="secondary" className="gap-2 rounded-panel-inner p-3">
                    <View className="flex-row items-center justify-between gap-3">
                      <Text className="text-sm font-semibold" style={{ color: theme.text }}>{formatMonth(cohort.month)}</Text>
                      <Text className="text-sm font-semibold" style={{ color: readable(primary) }}>
                        {formatMetric((cohort.retention_rate ?? 0) / 100, { style: 'percent', maximumFractionDigits: 0 })}
                      </Text>
                    </View>
                    <Text className="text-xs" style={{ color: theme.textSecondary }}>
                      {t('detail.analytics.retentionDetail', { joined: cohort.joined, active: cohort.still_active })}
                    </Text>
                  </Surface>
                ))
              )}
            </HeroCard.Body>
          </HeroCard> : null}

          {comparative ? (
            <HeroCard className="rounded-panel p-0">
              <HeroCard.Body className="gap-3 p-4">
                <SectionTitle title={t('detail.analytics.comparative')} />
                <View className="flex-row flex-wrap gap-2">
                  <Chip size="sm" variant="secondary" color="default">
                    <Chip.Label>{t('detail.analytics.comparison.members', { count: comparative.group_members })}</Chip.Label>
                  </Chip>
                  <Chip size="sm" variant="secondary" color="default">
                    <Chip.Label>{t('detail.analytics.comparison.average', { count: comparative.avg_members })}</Chip.Label>
                  </Chip>
                  <Chip size="sm" variant="secondary" color="default">
                    <Chip.Label>{t('detail.analytics.comparison.percentile', { count: comparative.percentile })}</Chip.Label>
                  </Chip>
                </View>
              </HeroCard.Body>
            </HeroCard>
          ) : null}

          <HeroCard className="rounded-panel p-0">
            <HeroCard.Body className="gap-3 p-4">
              <SectionTitle title={t('detail.analytics.contributors')} />
              {dashboard.top_contributors.length === 0 ? (
                <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('detail.analytics.noContributors')}</Text>
              ) : (
                dashboard.top_contributors.slice(0, 5).map((contributor) => (
                  <View key={contributor.user_id} className="flex-row items-center gap-3">
                    <Avatar uri={contributor.avatar_url ?? undefined} name={contributor.name} size={38} />
                    <View className="min-w-0 flex-1">
                      <Text className="text-sm font-semibold" style={{ color: theme.text }} numberOfLines={1}>
                        {contributor.name}
                      </Text>
                      <Text className="text-xs" style={{ color: theme.textSecondary }}>
                        {t('detail.analytics.postCount', { count: contributor.post_count })}
                      </Text>
                    </View>
                  </View>
                ))
              )}
            </HeroCard.Body>
          </HeroCard>

          <HeroCard className="rounded-panel p-0">
            <HeroCard.Body className="gap-3 p-4">
              <SectionTitle title={t('detail.analytics.content')} />
              {dashboard.content_performance.length === 0 ? (
                <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('detail.analytics.noContent')}</Text>
              ) : (
                dashboard.content_performance.slice(0, 5).map((item) => (
                  <Surface key={item.id} variant="secondary" className="gap-2 rounded-panel-inner p-3">
                    <Text className="text-sm font-semibold" style={{ color: theme.text }} numberOfLines={2}>
                      {item.title}
                    </Text>
                    <Text className="text-xs" style={{ color: theme.textMuted }}>
                      {[
                        item.author_name,
                        formatDate(item.created_at),
                        t('detail.analytics.replies', { count: item.reply_count }),
                        t('detail.analytics.participants', { count: item.unique_participants }),
                      ].filter(Boolean).join(' - ')}
                    </Text>
                  </Surface>
                ))
              )}
            </HeroCard.Body>
          </HeroCard>
        </>
      )}
    </View>
  );
}
