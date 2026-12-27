// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useState, type ComponentProps } from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { EventSection } from '@/components/events/EventSection';
import { useOwnJobActions } from '@/components/jobs/detail/useOwnJobActions';
import AccentIcon from '@/components/ui/AccentIcon';
import BottomSheet from '@/components/ui/BottomSheet';
import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import type { JobVacancy } from '@/lib/api/jobs';
import { useTheme } from '@/lib/hooks/useTheme';
import { useJobSettings } from '@/lib/jobs/settings';
import { jobOwnerActions, jobState } from '@/lib/jobs/state';

type IconName = ComponentProps<typeof Ionicons>['name'];

/** The server renews for 1 to 90 days. */
const RENEW_DAYS = [14, 30, 60, 90];
const HINTS = { draft: 'draftHint', waiting: 'waitingHint', refused: 'refusedHint', expired: 'expiredHint' } as const;

function Tool({ icon, label, onPress, colour, isMain, isDisabled, testID }: {
  icon: IconName; label: string; onPress: () => void; colour?: string; isMain?: boolean; isDisabled?: boolean; testID: string;
}) {
  const theme = useTheme();
  return (
    <HeroButton size="sm" variant={isMain ? 'primary' : 'secondary'} style={{ minHeight: 48 }} isDisabled={isDisabled} accessibilityLabel={label} onPress={onPress} testID={testID}>
      {isMain ? <AccentIcon name={icon} size={16} /> : <Ionicons name={icon} size={16} color={colour ?? theme.text} />}
      <HeroButton.Label>{label}</HeroButton.Label>
    </HeroButton>
  );
}

/**
 * How a job is doing and what can be done with it. Somebody who may only help with the hiring
 * sees the applicants and the figures; the rest belongs to the owner.
 */
export default function JobTools({ job, isOwner, onApplicants, onFigures, onChanged, onDeleted }: {
  job: JobVacancy;
  isOwner: boolean;
  onApplicants: () => void;
  onFigures: () => void;
  onChanged: () => void;
  onDeleted: () => void;
}) {
  const { t } = useTranslation('jobs');
  const theme = useTheme();
  const settings = useJobSettings();
  const actions = useOwnJobActions(job, { onChanged, onDeleted });
  const [isRenewing, setIsRenewing] = useState(false);
  const state = jobState(job);
  const can = jobOwnerActions(job);
  const hint = isOwner && state in HINTS ? t(`manage.${HINTS[state as keyof typeof HINTS]}`) : null;
  const reason = state === 'refused' ? job.moderation_notes?.trim() : null;
  const isDisabled = actions.isBusy;
  // A job nobody has seen has no figures yet.
  const isUnseen = (state === 'draft' || state === 'waiting' || state === 'refused') && !job.views_count && !job.applications_count;

  return (
    <EventSection title={t('manage.title')} testID="job-tools">
      {reason ? <Text className="text-base leading-6" style={{ color: theme.text }}>{t('card.refusedReason', { reason })}</Text> : null}
      {hint ? <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{hint}</Text> : null}
      {isUnseen ? null : <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('detail.views', { count: job.views_count })}</Text>}
      <View className="flex-row flex-wrap gap-2">
        {/* The owner has the applicants in the bar below. */}
        {!isOwner && settings.applicantsPage ? (
          <Tool icon="people-outline" label={t('manage.applicants', { number: job.applications_count })} onPress={onApplicants} testID="job-applicants" />
        ) : null}
        {settings.figuresPage && !isUnseen ? <Tool icon="stats-chart-outline" label={t('manage.figures')} onPress={onFigures} testID="job-figures" /> : null}
        {isOwner ? (
          <>
            {can.publish ? <Tool icon="send-outline" label={t('manage.publish')} onPress={actions.publish} isMain isDisabled={isDisabled} testID="job-publish" /> : null}
            {can.renew ? <Tool icon="refresh-outline" label={t('manage.renew')} onPress={() => setIsRenewing(true)} isDisabled={isDisabled} testID="job-renew" /> : null}
            {can.reopen ? <Tool icon="refresh-outline" label={t('manage.reopen')} onPress={actions.reopen} isDisabled={isDisabled} testID="job-reopen" /> : null}
            {can.fill ? <Tool icon="checkmark-done-outline" label={t('manage.fill')} onPress={actions.fill} isDisabled={isDisabled} testID="job-fill" /> : null}
            {can.close ? <Tool icon="close-circle-outline" label={t('manage.close')} onPress={actions.close} isDisabled={isDisabled} testID="job-close" /> : null}
            <Tool icon="trash-outline" colour={theme.error} label={t('manage.delete')} onPress={actions.delete} isDisabled={isDisabled} testID="job-delete" />
          </>
        ) : null}
      </View>
      <BottomSheet visible={isRenewing} onClose={() => setIsRenewing(false)} title={t('manage.renewTitle')}>
        <View className="gap-2 pb-2">
          {RENEW_DAYS.map((days) => (
            <HeroButton key={days} variant="secondary" onPress={() => { setIsRenewing(false); actions.renew(days); }} testID={`job-renew-${days}`}>
              <HeroButton.Label>{t('manage.renewFor', { days })}</HeroButton.Label>
            </HeroButton>
          ))}
        </View>
      </BottomSheet>
      {actions.confirmDialog}
    </EventSection>
  );
}
