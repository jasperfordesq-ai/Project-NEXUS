// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useState } from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';

import JobAlertCard, { alertName } from '@/components/jobs/hub/JobAlertCard';
import JobListView, { EmptyAction } from '@/components/jobs/hub/JobListView';
import NewAlertSheet from '@/components/jobs/hub/NewAlertSheet';
import { useHubAction } from '@/components/jobs/hub/useHubAction';
import { useJobList } from '@/components/jobs/hub/useJobList';
import { useAppToast } from '@/components/ui/AppToast';
import ListMessage from '@/components/ui/ListMessage';
import { useConfirm } from '@/components/ui/useConfirm';
import { describeApiError } from '@/lib/api/describeApiError';
import { deleteJobAlert, getJobAlerts, pauseJobAlert, resumeJobAlert, type JobAlert } from '@/lib/api/jobs';

/** The member's alerts, and a button to make another. */
export default function AlertsPanel({ isShown }: { isShown: boolean }) {
  const { t } = useTranslation(['jobs', 'common']);
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const { busy, run } = useHubAction();
  const [showsForm, setShowsForm] = useState(false);
  const list = useJobList<JobAlert>(isShown, 'alerts', () => getJobAlerts());

  const failed = (title: string) => (error: unknown) => {
    showToast({ title, description: describeApiError(error, '') || undefined, variant: 'danger' });
    // The answer may have been lost after the change was made.
    list.reload();
  };

  const toggle = (alert: JobAlert) => run(
    String(alert.id),
    () => (alert.is_active ? pauseJobAlert(alert.id) : resumeJobAlert(alert.id)),
    () => {
      list.mutateItems((rows) => rows.map((row) => (row.id === alert.id ? { ...row, is_active: !alert.is_active } : row)));
      showToast({ title: t(alert.is_active ? 'alerts.pauseSuccess' : 'alerts.resumeSuccess'), variant: 'success' });
    },
    failed(t('alerts.toggleError')),
  );

  // The member typed all of this in and cannot get it back, so deleting asks first.
  const askToDelete = (alert: JobAlert) => confirm({
    title: t('alerts.deleteConfirmTitle'),
    message: t('alerts.deleteConfirmMessage'),
    confirmLabel: t('alerts.delete'),
    cancelLabel: t('common:buttons.cancel'),
    variant: 'danger',
    confirmTestID: `job-alert-delete-confirm-${alert.id}`,
    onConfirm: () => run(
      String(alert.id),
      () => deleteJobAlert(alert.id),
      () => {
        list.mutateItems((rows) => rows.filter((row) => row.id !== alert.id));
        showToast({ title: t('alerts.deleteSuccess'), variant: 'success' });
      },
      failed(t('alerts.deleteError')),
    ),
  });

  const newAlert = <EmptyAction testID="job-alert-new" icon="add" label={t('alerts.new')} onPress={() => setShowsForm(true)} />;

  return (
    <>
      <JobListView
        testID="jobs-alerts"
        list={list}
        header={list.items.length > 0 ? <View className="flex-row px-4 pb-3">{newAlert}</View> : null}
        renderItem={(alert) => (
          <JobAlertCard
            alert={alert}
            name={alertName(alert, t)}
            isBusy={busy === String(alert.id)}
            onToggle={() => void toggle(alert)}
            onDelete={() => askToDelete(alert)}
          />
        )}
        empty={(
          <ListMessage icon="notifications-outline" title={t('alerts.emptyTitle')} subtitle={t('alerts.emptyDescription')}>{newAlert}</ListMessage>
        )}
      />
      <NewAlertSheet visible={showsForm} onClose={() => setShowsForm(false)} onCreated={list.reload} />
      {confirmDialog}
    </>
  );
}
