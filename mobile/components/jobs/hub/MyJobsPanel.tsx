// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useTranslation } from 'react-i18next';

import JobListView, { EmptyAction, openJob, openNewJob } from '@/components/jobs/hub/JobListView';
import { useJobList } from '@/components/jobs/hub/useJobList';
import JobCard from '@/components/jobs/JobCard';
import ListMessage from '@/components/ui/ListMessage';
import { getMyPostings } from '@/lib/api/jobs';

/** The jobs the member posted, with where each one stands and how many applied. */
export default function MyJobsPanel({ isShown }: { isShown: boolean }) {
  const { t } = useTranslation('jobs');
  const list = useJobList(isShown, 'mine', (cursor) => getMyPostings({ cursor }));
  return (
    <JobListView
      testID="jobs-mine"
      list={list}
      renderItem={(job) => <JobCard job={job} variant="own" onPress={() => openJob(job.id)} />}
      empty={(
        <ListMessage icon="briefcase-outline" title={t('postings.empty')} subtitle={t('postings.emptyHint')}>
          <EmptyAction testID="jobs-mine-create" icon="add" label={t('createJob')} onPress={openNewJob} />
        </ListMessage>
      )}
    />
  );
}
