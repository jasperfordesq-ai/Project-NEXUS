// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Button } from '@/components/ui/Button';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { GlassCard } from '@/components/ui/GlassCard';
import { Link } from 'react-router-dom';import Briefcase from 'lucide-react/icons/briefcase';
import Edit3 from 'lucide-react/icons/pen-line';
import BarChart3 from 'lucide-react/icons/chart-column';
import Users from 'lucide-react/icons/users';
import CalendarClock from 'lucide-react/icons/calendar-clock';
import CheckCircle from 'lucide-react/icons/circle-check-big';
import { useTranslation } from 'react-i18next';
import { useToast } from '@/contexts';
import { api } from '@/lib/api';
import { logError } from '@/lib/logger';
import type { JobVacancy } from './JobDetailTypes';

interface JobOwnerBannerProps {
  vacancy: JobVacancy;
  tenantPath: (path: string) => string;
  onVacancyUpdated: () => void;
}

export function JobOwnerBanner({ vacancy, tenantPath, onVacancyUpdated }: JobOwnerBannerProps) {
  const { t } = useTranslation('jobs');
  const confirm = useConfirm();
  const toast = useToast();

  const handleCloseVacancy = async () => {
    const ok = await confirm({
      title: t('detail.confirm_close_title'),
      body: t('detail.confirm_close'),
      status: 'warning',
      confirmLabel: t('common:confirm'),
      cancelLabel: t('common:cancel'),
    });
    if (!ok) return;
    try {
      const res = await api.put(`/v2/jobs/${vacancy.id}`, { status: 'closed' });
      if (res.success) {
        onVacancyUpdated();
      }
    } catch (err) {
      logError('Failed to close vacancy', err);
    }
  };

  const handleReopenVacancy = async () => {
    const ok = await confirm({
      title: t('detail.confirm_reopen_title'),
      body: t(vacancy.status === 'filled' ? 'detail.confirm_reopen_filled' : 'detail.confirm_reopen'),
      status: 'success',
      confirmLabel: t('common:confirm'),
      cancelLabel: t('common:cancel'),
    });
    if (!ok) return;
    try {
      const res = await api.put(`/v2/jobs/${vacancy.id}`, { status: 'open' });
      if (res.success) {
        onVacancyUpdated();
      }
    } catch (err) {
      logError('Failed to reopen vacancy', err);
    }
  };

  const handleFillVacancy = async () => {
    const ok = await confirm({
      title: t('detail.confirm_fill_title'),
      body: t('detail.confirm_fill'),
      status: 'warning',
      confirmLabel: t('detail.fill_vacancy'),
      cancelLabel: t('common:cancel'),
    });
    if (!ok) return;
    try {
      const res = await api.put(`/v2/jobs/${vacancy.id}`, { status: 'filled' });
      if (res.success) {
        onVacancyUpdated();
      } else {
        toast.error(res.error || t('detail.status_change_failed'));
      }
    } catch (err) {
      logError('Failed to mark vacancy as filled', err);
      toast.error(t('detail.status_change_failed'));
    }
  };

  return (
    <GlassCard className="p-4 bg-theme-elevated border border-theme-default">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-accent/10 flex items-center justify-center">
            <Briefcase className="w-5 h-5 text-accent" aria-hidden="true" />
          </div>
          <div>
            <p className="font-semibold text-theme-primary">{t('detail.owner_banner_title')}</p>
            <p className="text-sm text-theme-muted">
              {vacancy.applications_count > 0
                ? t('detail.owner_has_applicants', { count: vacancy.applications_count })
                : t('detail.owner_no_applicants')}
            </p>
          </div>
        </div>
        <div className="flex gap-2 flex-wrap">
          <Button as={Link} to={tenantPath(`/jobs/${vacancy.id}/edit`)} size="sm" variant="flat" className="bg-theme-elevated text-theme-muted" startContent={<Edit3 className="w-4 h-4" aria-hidden="true" />}>
            {t('detail.edit')}
          </Button>
          <Button as={Link} to={tenantPath(`/jobs/${vacancy.id}/analytics`)} size="sm" variant="flat" className="bg-theme-elevated text-theme-muted" startContent={<BarChart3 className="w-4 h-4" aria-hidden="true" />}>
            {t('detail.analytics')}
          </Button>
          <Button as={Link} to={tenantPath(`/jobs/${vacancy.id}/kanban`)} size="sm" variant="flat" color="primary" startContent={<Users className="w-4 h-4" aria-hidden="true" />}>
            {t('detail.kanban_board')}
          </Button>
          <Button
            size="sm"
            variant="flat"
            color="secondary"
            startContent={<CalendarClock className="w-4 h-4" aria-hidden="true" />}
            onPress={() => {
              const el = document.getElementById('interview-slots-section');
              if (el) el.scrollIntoView({ behavior: 'smooth' });
            }}
          >
            {t('self_scheduling.manage_slots')}
          </Button>
          {(vacancy.status === 'open' || vacancy.status === 'closed') && (
            <Button size="sm" color="success" variant="flat" startContent={<CheckCircle className="w-4 h-4" aria-hidden="true" />} onPress={handleFillVacancy}>
              {t('detail.fill_vacancy')}
            </Button>
          )}
          {vacancy.status === 'open' && (
            <Button size="sm" color="warning" variant="flat" onPress={handleCloseVacancy}>
              {t('detail.close_vacancy')}
            </Button>
          )}
          {vacancy.status !== 'open' && (
            <Button size="sm" color="success" variant="flat" onPress={handleReopenVacancy}>
              {t('detail.reopen_vacancy')}
            </Button>
          )}
        </div>
      </div>
    </GlassCard>
  );
}
