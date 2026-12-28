// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useTranslation } from 'react-i18next';

import ApplicationCard from '@/components/jobs/hub/ApplicationCard';
import JobListView, { EmptyAction } from '@/components/jobs/hub/JobListView';
import SavedMessageCard from '@/components/jobs/hub/SavedMessageCard';
import { useJobList } from '@/components/jobs/hub/useJobList';
import ListMessage from '@/components/ui/ListMessage';
import { getMyApplications, type JobApplication } from '@/lib/api/jobs';

/** Everything the member applied for, with the interviews and offers that wait for an answer. */
export default function ApplicationsPanel({ isShown, onBrowse }: { isShown: boolean; onBrowse: () => void }) {
  const { t } = useTranslation('jobs');
  const list = useJobList<JobApplication>(isShown, 'applications', (cursor) => getMyApplications({ cursor }));
  return (
    <JobListView
      testID="jobs-applications"
      list={list}
      header={<SavedMessageCard isShown={isShown} />}
      renderItem={(application) => (
        <ApplicationCard
          application={application}
          onChange={(change) => list.mutateItems((rows) => rows.map((row) => (row.id === application.id ? change(row) : row)))}
          onStale={list.reload}
        />
      )}
      empty={(
        <ListMessage icon="document-text-outline" title={t('applications.empty')} subtitle={t('applications.emptyHint')}>
          <EmptyAction testID="jobs-applications-browse" label={t('hub.browse')} onPress={onBrowse} />
        </ListMessage>
      )}
    />
  );
}
