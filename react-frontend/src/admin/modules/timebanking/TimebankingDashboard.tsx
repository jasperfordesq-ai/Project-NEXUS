import { Card, CardBody, CardHeader, Button, Spinner } from '@/components/ui';
import { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import ArrowLeftRight from 'lucide-react/icons/arrow-left-right';
import AlertTriangle from 'lucide-react/icons/triangle-alert';
import TrendingUp from 'lucide-react/icons/trending-up';
import Wallet from 'lucide-react/icons/wallet';
import Users from 'lucide-react/icons/users';
import Building2 from 'lucide-react/icons/building-2';
import HandHeart from 'lucide-react/icons/hand-heart';
import RefreshCw from 'lucide-react/icons/refresh-cw';
import ChevronRight from 'lucide-react/icons/chevron-right';
import { useAdminPageMeta } from '../../AdminMetaContext';
import { useTenant } from '@/contexts';
import { adminTimebanking } from '../../api/adminApi';
import { StatCard } from '../../components/StatCard';
import { PageHeader } from '../../components/PageHeader';
import type { TimebankingStats } from '../../api/types';
import { useTranslation } from 'react-i18next';
import { formatNumber } from '@/lib/helpers';
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Timebanking Dashboard
 * Transaction analytics overview with top earners/spenders and quick links.
 * Parity: PHP Admin\TimebankingController::index()
 */


export function TimebankingDashboard() {
  const { t: tNav } = useTranslation('admin_nav');
  const { t } = useTranslation('admin_timebanking');
  const { t: tAnalytics } = useTranslation('admin_analytics');
  // Community Analytics has lists with the same names over the last 30 days.
  const topListPeriod = tAnalytics('analytics.regional.periods.all_time');
  useAdminPageMeta({ title: tNav('timebanking') });
  const { tenantPath } = useTenant();

  const [stats, setStats] = useState<TimebankingStats | null>(null);
  const [loading, setLoading] = useState(true);

  const loadStats = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminTimebanking.getStats();
      if (res.success && res.data) {
        setStats(res.data as unknown as TimebankingStats);
      }
    } catch {
      // Silently handle — stats will show loading state
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStats();
  }, [loadStats]);

  return (
    <div>
      <PageHeader
        title={t('timebanking.timebanking_dashboard_title')}
        description={t('timebanking.timebanking_dashboard_desc')}
        actions={
          <Button
            variant="tertiary"
            startContent={<RefreshCw size={16} />}
            onPress={loadStats}
            isLoading={loading}
            size="sm"
          >
            {t('common.refresh')}
          </Button>
        }
      />

      {/* Stats Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 mb-6">
        <StatCard
          label={t('timebanking.label_total_transactions')}
          value={stats?.total_transactions ?? '—'}
          icon={ArrowLeftRight}
          loading={loading}
        />
        <StatCard
          label={t('timebanking.label_total_volume')}
          value={stats?.total_volume ?? '—'}
          icon={TrendingUp}
          color="success"
          loading={loading}
        />
        <StatCard
          label={t('timebanking.label_avg_transaction')}
          value={stats?.avg_transaction ?? '—'}
          icon={Wallet}
          loading={loading}
        />
        <StatCard
          label={t('timebanking.label_active_alerts')}
          value={stats?.active_alerts ?? '—'}
          icon={AlertTriangle}
          color={stats?.active_alerts && stats.active_alerts > 0 ? 'danger' : 'warning'}
          loading={loading}
        />
      </div>

      {/* Top Earners & Top Spenders */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 mb-6">
        {/* Top Earners */}
        <Card >
          <CardHeader className="flex items-center gap-2 px-4 pt-4 pb-0">
            <TrendingUp size={18} className="text-success" aria-hidden="true" />
            <h3 className="font-semibold">{t('timebanking.top_earners')}</h3>
            <span className="text-sm text-muted">{topListPeriod}</span>
          </CardHeader>
          <CardBody className="px-4 pb-4">
            {loading ? (
              <div role="status" aria-busy="true" aria-label={t('common.loading')} className="flex h-40 items-center justify-center">
                <Spinner />
              </div>
            ) : stats?.top_earners && stats.top_earners.length > 0 ? (
              <div className="space-y-3">
                {stats.top_earners.map((earner, idx) => (
                  <div
                    key={earner.user_id}
                    className="flex items-center justify-between border-b border-divider pb-2 last:border-0 last:pb-0"
                  >
                    <div className="flex items-center gap-3">
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-success/10 text-xs font-bold text-success">
                        {idx + 1}
                      </span>
                      <Link
                        to={tenantPath(`/admin/users/${earner.user_id}/edit`)}
                        className="text-sm font-medium hover:text-accent transition-colors"
                      >
                        {earner.user_name}
                      </Link>
                    </div>
                    <span className="text-sm font-semibold text-success">
                      {formatNumber(earner.amount, { style: 'unit', unit: 'hour', unitDisplay: 'narrow' })}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="py-8 text-center text-sm text-muted">
                {t('timebanking.no_transaction_data')}
              </p>
            )}
          </CardBody>
        </Card>

        {/* Top Spenders */}
        <Card >
          <CardHeader className="flex items-center gap-2 px-4 pt-4 pb-0">
            <Wallet size={18} className="text-warning" aria-hidden="true" />
            <h3 className="font-semibold">{t('timebanking.top_spenders')}</h3>
            <span className="text-sm text-muted">{topListPeriod}</span>
          </CardHeader>
          <CardBody className="px-4 pb-4">
            {loading ? (
              <div role="status" aria-busy="true" aria-label={t('common.loading')} className="flex h-40 items-center justify-center">
                <Spinner />
              </div>
            ) : stats?.top_spenders && stats.top_spenders.length > 0 ? (
              <div className="space-y-3">
                {stats.top_spenders.map((spender, idx) => (
                  <div
                    key={spender.user_id}
                    className="flex items-center justify-between border-b border-divider pb-2 last:border-0 last:pb-0"
                  >
                    <div className="flex items-center gap-3">
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-warning/10 text-xs font-bold text-warning">
                        {idx + 1}
                      </span>
                      <Link
                        to={tenantPath(`/admin/users/${spender.user_id}/edit`)}
                        className="text-sm font-medium hover:text-accent transition-colors"
                      >
                        {spender.user_name}
                      </Link>
                    </div>
                    <span className="text-sm font-semibold text-warning">
                      {formatNumber(spender.amount, { style: 'unit', unit: 'hour', unitDisplay: 'narrow' })}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="py-8 text-center text-sm text-muted">
                {t('timebanking.no_transaction_data')}
              </p>
            )}
          </CardBody>
        </Card>
      </div>

      {/* Quick Links */}
      <Card >
        <CardHeader className="px-4 pt-4 pb-0">
          <h3 className="font-semibold">{t('timebanking.quick_links')}</h3>
        </CardHeader>
        <CardBody className="px-4 pb-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Button
              as={Link}
              to={tenantPath('/admin/timebanking/alerts')}
              variant="danger-soft"
              className="min-h-11 justify-between px-4 py-3"
              endContent={<ChevronRight size={16} />}
            >
              <div className="flex items-center gap-2">
                <AlertTriangle size={18} aria-hidden="true" />
                <span>{t('timebanking.fraud_alerts_title')}</span>
              </div>
            </Button>

            <Button
              as={Link}
              to={tenantPath('/admin/timebanking/community-fund')}
              variant="secondary"
              className="min-h-11 justify-between px-4 py-3"
              endContent={<ChevronRight size={16} />}
            >
              <div className="flex items-center gap-2">
                <HandHeart size={18} aria-hidden="true" />
                <span>{t('timebanking.community_fund_title')}</span>
              </div>
            </Button>

            <Button
              as={Link}
              to={tenantPath('/admin/timebanking/user-report')}
              variant="secondary"
              className="min-h-11 justify-between px-4 py-3"
              endContent={<ChevronRight size={16} />}
            >
              <div className="flex items-center gap-2">
                <Users size={18} aria-hidden="true" />
                <span>{t('timebanking.user_report_title')}</span>
              </div>
            </Button>

            <Button
              as={Link}
              to={tenantPath('/admin/timebanking/org-wallets')}
              variant="secondary"
              className="min-h-11 justify-between px-4 py-3"
              endContent={<ChevronRight size={16} />}
            >
              <div className="flex items-center gap-2">
                <Building2 size={18} aria-hidden="true" />
                <span>{t('timebanking.org_wallets_title')}</span>
              </div>
            </Button>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}

export default TimebankingDashboard;
