// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useHubAction } from '@/components/jobs/hub/useHubAction';
import { useAppToast } from '@/components/ui/AppToast';
import BottomSheet from '@/components/ui/BottomSheet';
import ChoiceChips, { toOptions } from '@/components/ui/ChoiceChips';
import Input from '@/components/ui/Input';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import Toggle from '@/components/ui/Toggle';
import { describeApiError } from '@/lib/api/describeApiError';
import { createJobAlert, type CreateJobAlertPayload, type JobCommitment, type JobType } from '@/lib/api/jobs';
import { useTheme } from '@/lib/hooks/useTheme';
import { jobTypesOffered, useJobSettings } from '@/lib/jobs/settings';
import { mutationAttemptFor, type MutationAttempt } from '@/lib/utils/idempotencyKey';

const EMPTY = { keywords: '', categories: '', location: '', type: '' as JobType | '', commitment: '' as JobCommitment | '', remoteOnly: false };
const COMMITMENTS: readonly JobCommitment[] = ['full_time', 'part_time', 'flexible', 'one_off'];

/** The form of a new alert. What was typed stays when the sheet is closed by mistake. */
export default function NewAlertSheet({ visible, onClose, onCreated }: { visible: boolean; onClose: () => void; onCreated: () => void }) {
  const { t } = useTranslation(['jobs', 'common']);
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const types = jobTypesOffered(useJobSettings());
  const { busy, run } = useHubAction();
  const [form, setForm] = useState(EMPTY);
  const [problem, setProblem] = useState<string | null>(null);
  // The same alert sent again after a lost answer keeps its key, so it is made once.
  const attempt = useRef<MutationAttempt | null>(null);
  const isSaving = busy !== null;

  const set = (change: Partial<typeof EMPTY>) => {
    setProblem(null);
    setForm((current) => ({ ...current, ...change }));
  };

  const create = () => {
    const payload: CreateJobAlertPayload = {
      keywords: form.keywords.trim() || undefined,
      categories: form.categories.trim() || undefined,
      location: form.location.trim() || undefined,
      type: form.type || undefined,
      commitment: form.commitment || undefined,
      is_remote_only: form.remoteOnly || undefined,
    };
    attempt.current = mutationAttemptFor(attempt.current, JSON.stringify(payload), 'mobile-job-alert-create');
    const { key } = attempt.current;
    setProblem(null);
    void run(
      'create',
      () => createJobAlert({ ...payload, idempotency_key: key }),
      () => {
        attempt.current = null;
        setForm(EMPTY);
        onClose();
        showToast({ title: t('alerts.createSuccess'), variant: 'success' });
        onCreated();
      },
      // An alert with nothing filled in is refused by the server, in the member's language.
      (error) => setProblem(describeApiError(error, t('alerts.createError'))),
    );
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      dismissible={!isSaving}
      scrollable
      title={t('alerts.new')}
      testID="job-alert-sheet"
      footer={(
        <View className="gap-2">
          {problem ? (
            <Text accessibilityRole="alert" accessibilityLiveRegion="polite" className="text-sm leading-5" style={{ color: theme.error }}>{problem}</Text>
          ) : null}
          <HeroButton
            variant="primary"
            testID="job-alert-create"
            isDisabled={isSaving}
            accessibilityState={{ busy: isSaving, disabled: isSaving }}
            onPress={create}
            style={{ minHeight: 48 }}
          >
            <HeroButton.Label>{t(isSaving ? 'alerts.creating' : 'alerts.create')}</HeroButton.Label>
          </HeroButton>
        </View>
      )}
    >
      <View className="gap-4">
        <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('alerts.formHint')}</Text>
        <Input
          testID="job-alert-keywords"
          label={t('alerts.keywordsLabel')}
          placeholder={t('alerts.keywordsPlaceholder')}
          helper={t('alerts.severalHint')}
          value={form.keywords}
          onChangeText={(keywords) => set({ keywords })}
          editable={!isSaving}
          autoCorrect={false}
          autoCapitalize="none"
        />
        <Input
          testID="job-alert-categories"
          label={t('alerts.categoriesLabel')}
          helper={t('alerts.severalHint')}
          value={form.categories}
          onChangeText={(categories) => set({ categories })}
          editable={!isSaving}
          autoCorrect={false}
        />
        <Input
          testID="job-alert-location"
          label={t('alerts.locationLabel')}
          helper={t('alerts.locationHint')}
          value={form.location}
          onChangeText={(location) => set({ location })}
          editable={!isSaving}
          autoCorrect={false}
        />
        {types.length > 1 ? (
          <ChoiceChips<JobType | ''>
            label={t('create.typeLabel')}
            testID="job-alert-type"
            options={toOptions(['', ...types], (type) => t(`filters.type.${type || 'all'}`)).map((option) => ({ ...option, disabled: isSaving }))}
            selected={form.type}
            onSelect={(type) => set({ type })}
          />
        ) : null}
        <ChoiceChips<JobCommitment | ''>
          label={t('create.commitmentLabel')}
          testID="job-alert-commitment"
          options={toOptions(['', ...COMMITMENTS], (commitment) => t(`filters.commitment.${commitment || 'all'}`)).map((option) => ({ ...option, disabled: isSaving }))}
          selected={form.commitment}
          onSelect={(commitment) => set({ commitment })}
        />
        <Toggle label={t('alerts.remoteOnly')} value={form.remoteOnly} onValueChange={(remoteOnly) => set({ remoteOnly })} disabled={isSaving} />
      </View>
    </BottomSheet>
  );
}
