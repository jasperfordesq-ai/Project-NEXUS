// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { ComponentProps } from 'react';
import { Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';

import ContentTranslation from '@/components/ContentTranslation';
import { EventLinkRow, EventSection, EventSectionTitle } from '@/components/events/EventSection';
import { JobStateChip } from '@/components/jobs/JobChips';
import MemberLink from '@/components/MemberLink';
import Avatar from '@/components/ui/Avatar';
import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { Chip } from '@/components/ui/StatusChip';
import { useOpenExternalUrl } from '@/components/ui/useOpenExternalUrl';
import type { JobVacancy } from '@/lib/api/jobs';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { jobClosingLabel, jobDay } from '@/lib/jobs/dates';
import { jobPayLabel } from '@/lib/jobs/pay';
import { jobState } from '@/lib/jobs/state';
import { useMessagingOn } from '@/lib/marketplace/useMessageSeller';
import { formatDecimal } from '@/lib/utils/decimal';

type IconName = ComponentProps<typeof Ionicons>['name'];

function Fact({ icon, text, isStrong = false }: { icon: IconName; text: string; isStrong?: boolean }) {
  const theme = useTheme();
  return (
    <View className="flex-row gap-3">
      <View style={{ width: 24, alignItems: 'center', paddingTop: 2 }}>
        <Ionicons name={icon} size={18} color={theme.textSecondary} />
      </View>
      <Text className={`min-w-0 flex-1 text-base${isStrong ? ' font-bold' : ''}`} style={{ color: theme.text }}>{text}</Text>
    </View>
  );
}

export interface JobSaveState { isSaved: boolean; isBusy: boolean; toggle: () => void }

/** What a member needs first: the job, what it pays, where, how many hours and until when. */
export function JobHeader({ job, save }: { job: JobVacancy; save: JobSaveState | null }) {
  const { t } = useTranslation('jobs');
  const { tenant } = useTenant();
  const theme = useTheme();
  const primary = usePrimaryColor();
  const state = jobState(job);
  const pay = jobPayLabel(job, t, tenant?.currency);
  const place = job.is_remote ? t('card.remote') : job.location?.trim();
  const hours = Number(job.hours_per_week ?? 0);
  // The closing date of a job that was closed, filled or never published says nothing.
  const closing = state === 'live' || state === 'waiting' || state === 'expired' ? jobClosingLabel(job, t) : null;

  return (
    <EventSection>
      <View className="flex-row items-start gap-3">
        <View className="min-w-0 flex-1 gap-1">
          <Text accessibilityRole="header" className="text-xl font-bold leading-7" style={{ color: theme.text }} android_hyphenationFrequency="normal">
            {job.title}
          </Text>
          {job.tagline?.trim() ? <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{job.tagline.trim()}</Text> : null}
        </View>
        {save ? (
          <HeroButton
            isIconOnly
            variant="secondary"
            style={{ width: 48, height: 48 }}
            isDisabled={save.isBusy}
            onPress={save.toggle}
            accessibilityLabel={t(save.isSaved ? 'detail.saved' : 'detail.save')}
            accessibilityState={{ selected: save.isSaved, busy: save.isBusy, disabled: save.isBusy }}
            testID="job-save"
          >
            <Ionicons name={save.isSaved ? 'bookmark' : 'bookmark-outline'} size={20} color={primary} />
          </HeroButton>
        ) : null}
      </View>
      {state !== 'live' || job.is_featured ? (
        <View className="flex-row flex-wrap items-center gap-2">
          {state !== 'live' ? <JobStateChip job={job} /> : null}
          {job.is_featured ? (
            <Chip size="sm" variant="soft" color="warning">
              <Chip.Label style={{ color: theme.warning }}>{t('card.featured')}</Chip.Label>
            </Chip>
          ) : null}
        </View>
      ) : null}
      <View className="gap-2">
        {pay ? <Fact icon={job.type === 'timebank' ? 'time-outline' : 'cash-outline'} text={pay} isStrong /> : null}
        <Fact icon="briefcase-outline" text={`${t(`filters.type.${job.type}`)} · ${t(`filters.commitment.${job.commitment}`)}`} />
        {hours > 0 ? <Fact icon="hourglass-outline" text={t('detail.hours', { count: hours, replace: { count: formatDecimal(hours, 2) } })} /> : null}
        {place ? <Fact icon={job.is_remote ? 'wifi-outline' : 'location-outline'} text={place} /> : null}
        {closing ? <Fact icon="calendar-outline" text={closing} /> : null}
      </View>
    </EventSection>
  );
}

function Words({ title, words }: { title: string; words: string[] }) {
  if (words.length === 0) return null;
  return (
    <EventSection title={title}>
      <View className="flex-row flex-wrap gap-2">
        {words.map((word, index) => (
          <Chip key={`${index}-${word}`} size="sm" variant="secondary"><Chip.Label>{word}</Chip.Label></Chip>
        ))}
      </View>
    </EventSection>
  );
}

const wordsOf = (list: string[] | null | undefined) => (Array.isArray(list) ? list : []).map((word) => word.trim()).filter(Boolean);

/** The description, then everything else the server says about the job, each thing once. */
export function JobAbout({ job }: { job: JobVacancy }) {
  const { t } = useTranslation('jobs');
  const theme = useTheme();
  const openExternal = useOpenExternalUrl();
  const posted = jobDay(job.created_at);
  const video = job.video_url?.trim();

  return (
    <>
      <EventSection title={t('detail.description')}>
        {job.description?.trim() ? <Text className="text-base leading-6" style={{ color: theme.text }}>{job.description.trim()}</Text> : null}
        <ContentTranslation contentType="job" contentId={job.id} fields={{ title: job.title, body: job.description }} />
      </EventSection>
      <Words title={t('detail.skills')} words={wordsOf(job.skills)} />
      <Words title={t('detail.benefits')} words={wordsOf(job.benefits)} />
      <EventSection title={t('detail.more')}>
        {job.category?.trim() ? <Fact icon="folder-open-outline" text={job.category.trim()} /> : null}
        {job.company_size?.trim() ? <Fact icon="people-outline" text={t('detail.companySize', { size: job.company_size.trim() })} /> : null}
        {posted ? <Fact icon="today-outline" text={t('detail.posted', { date: posted })} /> : null}
        {video ? <EventLinkRow icon="videocam-outline" title={t('detail.video')} trailingIcon="open-outline" onPress={() => void openExternal(video)} testID="job-video" /> : null}
      </EventSection>
    </>
  );
}

/** Who posted it, and every way to reach them that the server gives this member. */
export function JobPostedBy({ job, isOwner }: { job: JobVacancy; isOwner: boolean }) {
  const { t } = useTranslation(['jobs', 'common']);
  const theme = useTheme();
  const primary = usePrimaryColor();
  const openExternal = useOpenExternalUrl();
  const messagingOn = useMessagingOn();
  const name = job.creator.name?.trim() || t('common:labels.member');
  // 🔴 Not a link: a job's organisation is not one of those `organisation-detail` can open.
  // They are two tables, and the same number is another organisation there.
  const organisation = job.organization?.name?.trim();
  const email = job.contact_email?.trim();
  const phone = job.contact_phone?.trim();

  return (
    <EventSection>
      <EventSectionTitle title={t('detail.postedBy')} />
      <MemberLink memberId={job.creator.id} name={name} details={[organisation]} contentClassName="min-h-[48px] flex-row items-center gap-3" testID="job-posted-by">
        <Avatar uri={job.creator.avatar_url} name={name} size={40} />
        <View className="min-w-0 flex-1">
          <Text className="text-base font-semibold" style={{ color: theme.text }}>{name}</Text>
          {organisation ? <Text className="text-sm" style={{ color: theme.textSecondary }}>{organisation}</Text> : null}
        </View>
      </MemberLink>
      {messagingOn && !isOwner && job.creator.id > 0 ? (
        <HeroButton
          variant="secondary"
          accessibilityLabel={t('detail.messageTo', { name })}
          onPress={() => router.push({
            pathname: '/(modals)/thread', params: { recipientId: String(job.creator.id), context_type: 'job', context_id: String(job.id) },
          } as unknown as Href)}
          testID="job-message"
        >
          <Ionicons name="chatbubble-outline" size={18} color={primary} />
          <HeroButton.Label>{t('detail.message')}</HeroButton.Label>
        </HeroButton>
      ) : null}
      {email ? (
        <EventLinkRow
          icon="mail-outline" title={email} accessibilityLabel={t('detail.emailTo', { address: email })} trailingIcon="open-outline"
          onPress={() => void openExternal(`mailto:${encodeURIComponent(email).replace('%40', '@')}`, { allowSchemes: ['mailto:'] })}
        />
      ) : null}
      {phone ? (
        <EventLinkRow
          icon="call-outline" title={phone} accessibilityLabel={t('detail.call', { number: phone })} trailingIcon="open-outline"
          onPress={() => void openExternal(`tel:${phone.replace(/[^\d+]/g, '')}`, { allowSchemes: ['tel:'] })}
        />
      ) : null}
    </EventSection>
  );
}
