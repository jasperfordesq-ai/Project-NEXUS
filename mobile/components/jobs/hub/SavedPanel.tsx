// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useTranslation } from 'react-i18next';

import JobListView, { EmptyAction, openJob } from '@/components/jobs/hub/JobListView';
import { useJobList } from '@/components/jobs/hub/useJobList';
import JobCard from '@/components/jobs/JobCard';
import ListMessage from '@/components/ui/ListMessage';
import { getSavedJobs } from '@/lib/api/jobs';

/** The jobs the member saved, closed and filled ones included: the card says so. */
export default function SavedPanel({ isShown, onBrowse }: { isShown: boolean; onBrowse: () => void }) {
  const { t } = useTranslation('jobs');
  const list = useJobList(isShown, 'saved', (cursor) => getSavedJobs({ cursor }));
  return (
    <JobListView
      testID="jobs-saved"
      list={list}
      renderItem={(job) => <JobCard job={job} onPress={() => openJob(job.id)} />}
      empty={(
        <ListMessage icon="bookmark-outline" title={t('saved.empty')} subtitle={t('saved.emptyHint')}>
          <EmptyAction testID="jobs-saved-browse" label={t('hub.browse')} onPress={onBrowse} />
        </ListMessage>
      )}
    />
  );
}
