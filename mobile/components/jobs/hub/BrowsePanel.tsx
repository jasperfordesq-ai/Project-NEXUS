// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useState } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import JobListView, { EmptyAction, openJob, openNewJob } from '@/components/jobs/hub/JobListView';
import { useJobList } from '@/components/jobs/hub/useJobList';
import JobCard from '@/components/jobs/JobCard';
import JobFiltersSheet from '@/components/jobs/JobFiltersSheet';
import AccentIcon from '@/components/ui/AccentIcon';
import { Ionicons } from '@/components/ui/Icon';
import ListMessage from '@/components/ui/ListMessage';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import SearchInput from '@/components/ui/SearchInput';
import { getJobs, type JobVacancy } from '@/lib/api/jobs';
import { useDebounce } from '@/lib/hooks/useDebounce';
import { useTheme } from '@/lib/hooks/useTheme';
import { countJobFilters, jobFiltersToQuery, NO_JOB_FILTERS } from '@/lib/jobs/filters';

/** Every open job, with search and filters. */
export default function BrowsePanel({ isShown }: { isShown: boolean }) {
  const { t } = useTranslation(['jobs', 'exchanges', 'common']);
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const [text, setText] = useState('');
  const [filters, setFilters] = useState(NO_JOB_FILTERS);
  const [showFilters, setShowFilters] = useState(false);
  const search = useDebounce(text, 400).trim();
  const filterCount = countJobFilters(filters);

  const list = useJobList<JobVacancy>(isShown, JSON.stringify([search, filters]), (cursor) => (
    getJobs({ ...jobFiltersToQuery(filters), search: search || undefined, cursor })
  ));

  const header = (
    // At large text the count and the button cannot share a row.
    <View className={fontScale > 1.3 ? 'gap-2 px-4 pb-2' : 'min-h-12 flex-row items-center justify-between gap-3 px-4 pb-2'}>
      <Text testID="jobs-count" accessibilityLiveRegion="polite" className="min-w-0 shrink text-sm" style={{ color: theme.textSecondary }}>
        {list.items.length > 0 && list.total !== null ? t('hub.count', { count: list.total }) : null}
      </Text>
      <HeroButton
        size="sm"
        variant={filterCount > 0 ? 'primary' : 'secondary'}
        testID="jobs-filters"
        onPress={() => setShowFilters(true)}
        style={{ minHeight: 48 }}
      >
        {filterCount > 0 ? <AccentIcon name="options-outline" size={15} /> : <Ionicons name="options-outline" size={15} color={theme.textMuted} />}
        <HeroButton.Label>
          {filterCount > 0 ? t('exchanges:filtersWithCount', { count: filterCount }) : t('exchanges:filters')}
        </HeroButton.Label>
      </HeroButton>
    </View>
  );

  return (
    <>
      <View className="px-4 pb-1">
        <SearchInput
          testID="jobs-search"
          value={text}
          onChangeText={setText}
          placeholder={t('search.placeholder')}
          clearLabel={t('exchanges:clearSearch')}
          returnKeyType="search"
          containerClassName="mb-0"
        />
      </View>
      <JobListView
        testID="jobs-browse"
        list={list}
        header={header}
        renderItem={(job) => <JobCard job={job} onPress={() => openJob(job.id)} />}
        empty={search || filterCount > 0 ? (
          <ListMessage icon="search-outline" title={t('hub.noMatchTitle')} subtitle={t('hub.noMatchHint')}>
            <EmptyAction
              testID="jobs-clear"
              label={t('exchanges:clearFilters')}
              onPress={() => { setText(''); setFilters(NO_JOB_FILTERS); }}
            />
          </ListMessage>
        ) : (
          <ListMessage icon="briefcase-outline" title={t('hub.emptyTitle')} subtitle={t('hub.emptyHint')}>
            <EmptyAction testID="jobs-create-first" icon="add" label={t('createJob')} onPress={openNewJob} />
          </ListMessage>
        )}
      />
      <JobFiltersSheet
        visible={showFilters}
        onClose={() => setShowFilters(false)}
        filters={filters}
        onChange={setFilters}
        onClear={() => setFilters(NO_JOB_FILTERS)}
      />
    </>
  );
}
