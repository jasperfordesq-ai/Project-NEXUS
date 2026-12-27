// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { View } from 'react-native';
import { useTranslation } from 'react-i18next';

import BottomSheet from '@/components/ui/BottomSheet';
import ChoiceChips, { toOptions } from '@/components/ui/ChoiceChips';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import type { JobCommitment, JobSort, JobType } from '@/lib/api/jobs';
import { countJobFilters, type JobFilters } from '@/lib/jobs/filters';
import { jobTypesOffered, useJobSettings } from '@/lib/jobs/settings';

const COMMITMENTS: readonly JobCommitment[] = ['full_time', 'part_time', 'flexible', 'one_off'];

interface JobFiltersSheetProps {
  visible: boolean;
  onClose: () => void;
  filters: JobFilters;
  /** Called at each choice. */
  onChange: (update: (current: JobFilters) => JobFilters) => void;
  onClear: () => void;
}

/** The choices behind the Filters button. Each takes effect at once, on the list behind. */
export default function JobFiltersSheet({ visible, onClose, filters, onChange, onClear }: JobFiltersSheetProps) {
  const { t } = useTranslation(['jobs', 'exchanges', 'common']);
  const types = jobTypesOffered(useJobSettings());
  const set = (choice: Partial<JobFilters>) => onChange((current) => ({ ...current, ...choice }));
  // Voluntary and time-credit jobs have no pay to put in order.
  const hasPay = (type: JobType | '') => (type === '' ? types.includes('paid') : type === 'paid');
  const sorts: Record<JobSort, string> = {
    newest: t('exchanges:sort.newest'),
    deadline: t('filterSheet.closingSoon'),
    salary_desc: t('filterSheet.highestPay'),
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      scrollable
      title={t('exchanges:filters')}
      testID="job-filters-sheet"
      footer={
        <View className="flex-row flex-wrap gap-2">
          {countJobFilters(filters) > 0 ? (
            <HeroButton variant="secondary" testID="job-filters-clear" style={{ flexGrow: 1, minHeight: 48 }} onPress={onClear}>
              <HeroButton.Label>{t('exchanges:clearFilters')}</HeroButton.Label>
            </HeroButton>
          ) : null}
          <HeroButton variant="primary" testID="job-filters-done" style={{ flexGrow: 1, minHeight: 48 }} onPress={onClose}>
            <HeroButton.Label>{t('common:buttons.done')}</HeroButton.Label>
          </HeroButton>
        </View>
      }
    >
      <View className="gap-5">
        {types.length > 1 ? (
          <ChoiceChips<JobType | ''>
            label={t('create.typeLabel')}
            testID="job-type"
            options={toOptions(['', ...types], (type) => t(`filters.type.${type || 'all'}`))}
            selected={filters.type}
            onSelect={(type) => onChange((current) => ({
              ...current, type, sort: current.sort === 'salary_desc' && !hasPay(type) ? '' : current.sort,
            }))}
          />
        ) : null}
        <ChoiceChips<JobCommitment | ''>
          label={t('create.commitmentLabel')}
          testID="job-commitment"
          options={toOptions(['', ...COMMITMENTS], (commitment) => t(`filters.commitment.${commitment || 'all'}`))}
          selected={filters.commitment}
          onSelect={(commitment) => set({ commitment })}
        />
        <ChoiceChips
          label={t('filterSheet.place')}
          testID="job-place"
          options={toOptions(['any', 'remote'], (place) => t(place === 'remote' ? 'filterSheet.remoteOnly' : 'filterSheet.anyPlace'))}
          selected={filters.remoteOnly ? 'remote' : 'any'}
          onSelect={(place) => set({ remoteOnly: place === 'remote' })}
        />
        <ChoiceChips
          label={t('exchanges:sort.label')}
          testID="job-sort"
          options={toOptions<JobSort>(['newest', 'deadline', ...(hasPay(filters.type) ? ['salary_desc'] as const : [])], (sort) => sorts[sort])}
          // Newest first is what the list does anyway, so it counts as not chosen.
          selected={filters.sort || 'newest'}
          onSelect={(sort) => set({ sort: sort === 'newest' ? '' : sort })}
        />
      </View>
    </BottomSheet>
  );
}
