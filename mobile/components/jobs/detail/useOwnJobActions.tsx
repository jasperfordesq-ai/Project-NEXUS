// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useRef, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

import { useAppToast } from '@/components/ui/AppToast';
import { useConfirm } from '@/components/ui/useConfirm';
import { describeApiError } from '@/lib/api/describeApiError';
import { deleteJob, renewJob, updateJobStatus, type JobVacancy } from '@/lib/api/jobs';

type Step = 'publish' | 'close' | 'fill' | 'reopen' | 'renew' | 'delete';
type Changed = Awaited<ReturnType<typeof updateJobStatus>>;

export interface OwnJobActions extends Record<Exclude<Step, 'renew'>, () => void> {
  renew: (days: number) => void;
  isBusy: boolean;
  confirmDialog: ReactElement;
}

/** What the owner can do with a job. A step that takes something away asks first. */
export function useOwnJobActions(job: Pick<JobVacancy, 'id' | 'status'>, { onChanged, onDeleted }: { onChanged: () => void; onDeleted: () => void }): OwnJobActions {
  const { t } = useTranslation(['jobs', 'common']);
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const [isBusy, setIsBusy] = useState(false);
  const busy = useRef(false);

  async function run(step: Step, action: () => Promise<Changed | void>) {
    if (busy.current) return;
    busy.current = true;
    setIsBusy(true);
    try {
      const answer = await action();
      // The community may want to approve the job again, and the server says so.
      const isWaiting = answer?.data?.moderation_status === 'pending_review';
      showToast({
        title: t(`manage.done.${isWaiting ? 'waiting' : step}`),
        description: answer?.meta?.notice ?? undefined,
        variant: 'success',
      });
      if (step === 'delete') onDeleted();
      else onChanged();
    } catch (err) {
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('manage.failed')), variant: 'danger' });
      // Somebody else may have changed it, or the answer was lost after the change was made.
      onChanged();
    } finally {
      busy.current = false;
      setIsBusy(false);
    }
  }

  const ask = (step: 'close' | 'fill' | 'reopen' | 'delete', action: () => Promise<Changed | void>) => confirm({
    title: t(`manage.${step}Title`),
    message: t(`manage.${step}Message`),
    confirmLabel: t(`manage.${step}`),
    cancelLabel: t('common:buttons.cancel'),
    confirmTestID: `job-confirm-${step}`,
    variant: step === 'delete' ? 'danger' : 'primary',
    onConfirm: () => run(step, action),
  });

  return {
    publish: () => void run('publish', () => updateJobStatus(job.id, 'open')),
    reopen: () => {
      const reopen = () => updateJobStatus(job.id, 'open');
      // The other applicants were told that the job is filled.
      if (job.status === 'filled') ask('reopen', reopen);
      else void run('reopen', reopen);
    },
    renew: (days) => void run('renew', () => renewJob(job.id, days)),
    close: () => ask('close', () => updateJobStatus(job.id, 'closed')),
    fill: () => ask('fill', () => updateJobStatus(job.id, 'filled')),
    delete: () => ask('delete', () => deleteJob(job.id)),
    isBusy,
    confirmDialog,
  };
}
