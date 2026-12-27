// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { memo } from 'react';
import { Text, View } from 'react-native';
import { Card as HeroCard } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { JobStateChip } from '@/components/jobs/JobChips';
import { Ionicons } from '@/components/ui/Icon';
import ItemCover from '@/components/ui/ItemCover';
import NativePressable from '@/components/ui/NativePressable';
import RemoteImage from '@/components/ui/RemoteImage';
import { Chip } from '@/components/ui/StatusChip';
import type { JobVacancy } from '@/lib/api/jobs';
import { useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { jobClosingLabel } from '@/lib/jobs/dates';
import { jobPayLabel } from '@/lib/jobs/pay';
import { jobState, jobStateLabel, myApplication } from '@/lib/jobs/state';
import { useReadableAccent } from '@/lib/theme/accentForeground';
import { colourForSeed, coverSeed } from '@/lib/theme/itemColours';
import { useItemPalette } from '@/lib/theme/useItemColours';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';

const TILE = { width: 48, height: 48, borderRadius: 12 } as const;

interface JobCardProps {
  job: JobVacancy;
  onPress: () => void;
  /** `own` is for the member's own jobs: where the job stands and how many applied, not who posted it. */
  variant?: 'browse' | 'own';
}

function JobCardRow({ job, onPress, variant = 'browse' }: JobCardProps) {
  const { t } = useTranslation('jobs');
  const { tenant } = useTenant();
  const theme = useTheme();
  const accent = useReadableAccent();
  const palette = useItemPalette();
  const isOwn = variant === 'own';

  const state = jobState(job);
  // The closing date of a job that was closed, filled or never published says nothing.
  const closing = state === 'live' || state === 'waiting' || state === 'expired' ? jobClosingLabel(job, t) : null;
  const pay = jobPayLabel(job, t, tenant?.currency);
  const facts = [
    t(`filters.type.${job.type}`),
    t(`filters.commitment.${job.commitment}`),
    job.is_remote ? t('card.remote') : job.location?.trim(),
  ].filter(Boolean).join(' · ');

  const employer = isOwn ? null : job.organization?.name?.trim() || job.creator?.name?.trim() || null;
  const applicants = !isOwn ? null
    : job.applications_count > 0 ? t('card.applicants', { count: job.applications_count }) : t('card.noApplicants');
  const reason = isOwn && state === 'refused' ? job.moderation_notes?.trim() : null;
  const refusal = reason ? t('card.refusedReason', { reason }) : null;

  // Others see only live jobs, so a job they saved says when it no longer is one.
  const showsState = isOwn || state !== 'live';
  const application = isOwn ? 'none' : myApplication(job);
  const applied = application === 'none' ? null : t(application === 'withdrawn' ? 'applications.status.withdrawn' : 'detail.applied');
  const saved = !isOwn && job.is_saved ? t('detail.saved') : null;
  const featured = job.is_featured ? t('card.featured') : null;

  // The card is one button, so a screen reader reads this label and nothing inside it.
  const spoken = [
    job.title, showsState ? jobStateLabel(state, t) : null, refusal, applicants, employer, facts, pay, closing, applied, saved, featured,
  ].filter(Boolean).join('. ');

  const cover = <ItemCover colour={colourForSeed(coverSeed.jobType(job.type), palette)} icon="briefcase-outline" size="sm" style={TILE} />;
  const logo = isOwn ? null : resolveImageUrl(job.organization?.logo_url);

  return (
    <HeroCard
      variant="default"
      // 🔴 p-0 is load-bearing: the Card has its own padding.
      className="mb-2 overflow-hidden rounded-panel p-0"
      style={{ borderWidth: 1, borderColor: theme.borderSubtle }}
    >
      <NativePressable className="w-full" onPress={onPress} accessibilityLabel={spoken} feedback="highlight" testID={`job-card-${job.id}`}>
        <View className="flex-row gap-3 p-3">
          {logo ? <RemoteImage uri={logo} style={TILE} fallback={cover} /> : cover}
          <View className="min-w-0 flex-1 gap-1">
            <Text
              className="text-base font-bold leading-6"
              style={{ color: theme.text }}
              numberOfLines={2}
              // A long German word breaks at a syllable rather than anywhere.
              android_hyphenationFrequency="normal"
            >
              {job.title}
            </Text>
            {showsState || applicants ? (
              <View className="flex-row flex-wrap items-center gap-2">
                {showsState ? <JobStateChip job={job} /> : null}
                {applicants ? <Text className="text-sm font-semibold" style={{ color: theme.text }}>{applicants}</Text> : null}
              </View>
            ) : null}
            {refusal ? <Text className="text-sm leading-5" style={{ color: theme.text }} numberOfLines={3}>{refusal}</Text> : null}
            {employer ? <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} numberOfLines={1}>{employer}</Text> : null}
            <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} numberOfLines={2}>{facts}</Text>
            {pay ? <Text className="text-sm font-bold leading-5" style={{ color: theme.text }}>{pay}</Text> : null}
            {closing ? <Text className="text-xs leading-4" style={{ color: theme.textSecondary }}>{closing}</Text> : null}
            {applied || saved || featured ? (
              <View className="flex-row flex-wrap items-center gap-3 pt-0.5">
                {applied ? <Mark icon={application === 'withdrawn' ? 'arrow-undo-outline' : 'checkmark-circle'} label={applied} colour={application === 'withdrawn' ? theme.textSecondary : theme.success} /> : null}
                {saved ? <Mark icon="bookmark" label={saved} colour={accent} /> : null}
                {featured ? (
                  <Chip size="sm" variant="soft" color="warning">
                    <Chip.Label style={{ color: theme.warning }}>{featured}</Chip.Label>
                  </Chip>
                ) : null}
              </View>
            ) : null}
          </View>
        </View>
      </NativePressable>
    </HeroCard>
  );
}

function Mark({ icon, label, colour }: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; colour: string }) {
  return (
    <View className="flex-row items-center gap-1">
      <Ionicons name={icon} size={16} color={colour} />
      <Text className="text-xs font-semibold" style={{ color: colour }}>{label}</Text>
    </View>
  );
}

/*
  🔴 Memoised because this renders once per row in a long list whose screen re-renders on every
  filter change, refresh and page. Screens pass an inline callback, a new function every time, so
  only what the card draws is compared: the callback closes over its own row.
*/
const JobCard = memo(JobCardRow, (prev, next) => prev.job === next.job && prev.variant === next.variant);

export default JobCard;
