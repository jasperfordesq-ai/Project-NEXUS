// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';

import ContentTranslation from '@/components/ContentTranslation';
import { EventLinkRow, EventSection } from '@/components/events/EventSection';
import { Fact } from '@/components/ideation/ChallengeCard';
import ProgressSteps from '@/components/ideation/ProgressSteps';
import MemberLink from '@/components/MemberLink';
import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import RemoteImage from '@/components/ui/RemoteImage';
import { Chip } from '@/components/ui/StatusChip';
import type { IdeationChallenge, IdeationIdea, IdeationOutcome, IdeationTeam } from '@/lib/api/ideation';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import {
  CHALLENGE_STATUS_COLOUR,
  challengeStep,
  formatDeadline,
  OUTCOME_STATUS_COLOUR,
  parseCriteria,
  timeLeft,
} from '@/lib/ideation/challengeStage';
import { formatDate } from '@/lib/utils/formatRelativeTime';
import { memberText } from '@/lib/utils/plainText';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';

/** What the challenge asks, how long there is, and how an idea is chosen. */
export function ChallengeAbout({ challenge, isSaving, onSave }: {
  challenge: IdeationChallenge;
  isSaving: boolean;
  onSave: () => void;
}) {
  const { t } = useTranslation(['ideation', 'common']);
  const theme = useTheme();
  const primary = usePrimaryColor();
  const left = timeLeft(challenge);
  const saved = Boolean(challenge.is_favorited);
  const description = memberText(challenge.description);

  return (
    <>
      {challenge.cover_image ? (
        <RemoteImage uri={resolveImageUrl(challenge.cover_image)} style={{ width: '100%', height: 180, borderRadius: 16 }} fallbackIcon="bulb-outline" testID="challenge-cover" />
      ) : null}
      <EventSection testID="challenge-about">
        <Text accessibilityRole="header" className="text-2xl font-bold leading-8" style={{ color: theme.text }}>{challenge.title}</Text>
        <View className="flex-row flex-wrap items-center gap-x-3 gap-y-2">
          <Chip size="sm" variant="soft" color={CHALLENGE_STATUS_COLOUR[challenge.status] ?? 'default'}>
            <Chip.Label>{t(`ideation:status.${challenge.status}`)}</Chip.Label>
          </Chip>
          {challenge.is_featured ? <Fact icon="star" text={t('ideation:featured')} /> : null}
          <Fact icon="bulb-outline" text={t('ideation:ideasCount', { count: challenge.ideas_count ?? 0 })} />
          {left ? <Fact icon="time-outline" text={t(`ideation:${left.key}`, { count: left.count })} /> : null}
          {challenge.category ? <Fact icon="pricetag-outline" text={challenge.category} /> : null}
        </View>
        {description ? <Text selectable className="text-base leading-7" style={{ color: theme.textSecondary }}>{description}</Text> : null}
        <ContentTranslation align="start" contentType="ideation_challenge" contentId={challenge.id} fields={{ title: challenge.title, body: challenge.description }} />
        {challenge.creator?.name ? (
          <MemberLink memberId={challenge.creator.id} name={challenge.creator.name} details={[t('ideation:challenge.created_by', { name: challenge.creator.name })]} contentClassName="min-h-12 justify-center" testID="challenge-creator">
            <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('ideation:challenge.created_by', { name: challenge.creator.name })}</Text>
          </MemberLink>
        ) : null}
        <HeroButton
          variant="secondary"
          isDisabled={isSaving}
          onPress={onSave}
          accessibilityLabel={t(saved ? 'ideation:favorites.remove' : 'ideation:favorites.add')}
          accessibilityState={{ selected: saved, busy: isSaving, disabled: isSaving }}
          testID="challenge-save"
        >
          <Ionicons name={saved ? 'bookmark' : 'bookmark-outline'} size={18} color={primary} />
          <HeroButton.Label>{t(saved ? 'ideation:save.saved' : 'ideation:save.save')}</HeroButton.Label>
        </HeroButton>
      </EventSection>
    </>
  );
}

/** Where the challenge is, its dates and its rules. */
export function ChallengeRules({ challenge, hasOutcome }: { challenge: IdeationChallenge; hasOutcome: boolean }) {
  const { t } = useTranslation('ideation');
  const theme = useTheme();
  const step = challengeStep(challenge, hasOutcome);
  const ideasClose = formatDeadline(challenge.submission_deadline);
  const votingCloses = formatDeadline(challenge.voting_deadline);
  const criteria = parseCriteria(challenge.evaluation_criteria);
  const limit = challenge.max_ideas_per_user;

  const rows: { label: string; content: ReactNode }[] = [];
  const addRow = (label: string, text: string | null | undefined) => {
    if (text) rows.push({ label, content: <Text className="text-base leading-6" style={{ color: theme.text }}>{text}</Text> });
  };
  addRow(t('detail.ideas_close'), ideasClose);
  addRow(t('detail.voting_closes'), votingCloses);
  addRow(t('challenge.prize'), memberText(challenge.prize_description));
  if (criteria.length > 0) {
    rows.push({
      label: t('challenge.evaluation_criteria'),
      content: criteria.map((item) => (
        <View key={item} className="flex-row gap-2">
          <Text className="text-base leading-6" style={{ color: theme.textSecondary }}>•</Text>
          <Text className="min-w-0 flex-1 text-base leading-6" style={{ color: theme.text }}>{item}</Text>
        </View>
      )),
    });
  }

  if (step === null && rows.length === 0 && !limit) return null;
  return (
    <EventSection title={step === null ? undefined : t('progress.challenge_title')} testID="challenge-progress">
      {step === null ? null : (
        <ProgressSteps
          current={step}
          steps={['share', 'vote', 'review', 'decision', 'results'].map((name) => t(`progress.challenge_${name}`))}
        />
      )}
      {rows.map(({ label, content }) => (
        <View key={label} className="gap-0.5">
          <Text className="text-sm" style={{ color: theme.textSecondary }}>{label}</Text>
          {content}
        </View>
      ))}
      {limit ? (
        <Text className="text-sm" style={{ color: theme.textSecondary }}>
          {challenge.user_idea_count
            ? t('ideas.your_ideas', { count: challenge.user_idea_count, max: limit })
            : t('challenge.max_ideas', { count: limit })}
        </Text>
      ) : null}
    </EventSection>
  );
}

/** What came of it, and the idea that won. */
export function ChallengeOutcome({ outcome }: { outcome: IdeationOutcome }) {
  const { t } = useTranslation('ideation');
  const theme = useTheme();
  const winner = outcome.winning_idea;
  const impact = memberText(outcome.impact_description);
  return (
    <EventSection
      title={t('outcomes.title')}
      icon="trophy-outline"
      right={(
        <Chip size="sm" variant="soft" color={OUTCOME_STATUS_COLOUR[outcome.status] ?? 'default'}>
          <Chip.Label>{t(`outcomes.status_${outcome.status}`)}</Chip.Label>
        </Chip>
      )}
      testID="challenge-outcome"
    >
      {impact ? <Text className="text-base leading-6" style={{ color: theme.text }}>{impact}</Text> : null}
      {winner ? (
        <EventLinkRow
          icon="bulb-outline"
          title={winner.title}
          detail={t('outcomes.winning_idea')}
          accessibilityLabel={t('outcomes.open_idea', { title: winner.title })}
          onPress={() => openIdea(winner.id, outcome.challenge_id)}
          testID="challenge-winner"
        />
      ) : null}
    </EventSection>
  );
}

/** The groups that carry ideas out. */
export function ChallengeTeams({ teams }: { teams: IdeationTeam[] }) {
  const { t } = useTranslation('ideation');
  if (teams.length === 0) return null;
  return (
    <EventSection title={t('challenge.team_links')} icon="people-outline" testID="challenge-teams">
      {teams.map((team) => (
        <EventLinkRow
          key={team.group_id}
          title={team.group_name}
          // A team is named after its idea unless its maker chose another name.
          detail={team.idea_title === team.group_name ? undefined : team.idea_title}
          accessibilityLabel={t('convert_to_group.open', { name: team.group_name })}
          onPress={() => router.push({ pathname: '/(modals)/group-detail', params: { id: String(team.group_id) } })}
          testID={`challenge-team-${team.group_id}`}
        />
      ))}
    </EventSection>
  );
}

/** Ideas the member began and has not shared. Opening one goes straight to its form. */
export function ChallengeDrafts({ drafts, challengeId }: { drafts: IdeationIdea[]; challengeId: number }) {
  const { t } = useTranslation('ideation');
  if (drafts.length === 0) return null;
  return (
    <EventSection title={t('ideas.your_drafts')} icon="document-text-outline" testID="challenge-drafts">
      {drafts.map((draft) => {
        const date = draft.updated_at ?? draft.created_at;
        return (
          <EventLinkRow
            key={draft.id}
            title={draft.title.trim() || t('ideas.untitled_draft')}
            detail={date ? t('ideas.draft_updated', { date: formatDate(date) }) : null}
            onPress={() => openIdea(draft.id, challengeId, true)}
            testID={`challenge-draft-${draft.id}`}
          />
        );
      })}
    </EventSection>
  );
}

/** The subjects of a challenge; each opens the challenges that share it. */
export function ChallengeTags({ tags }: { tags: string[] }) {
  const { t } = useTranslation('ideation');
  if (tags.length === 0) return null;
  return (
    <View className="flex-row flex-wrap gap-2" accessibilityLabel={t('tags.label')}>
      {tags.map((tag) => (
        <HeroButton
          key={tag}
          size="sm"
          variant="secondary"
          onPress={() => router.push({ pathname: '/(modals)/ideation', params: { tag } } as unknown as Href)}
          testID={`challenge-tag-${tag}`}
          style={{ minHeight: 48 }}
        >
          <HeroButton.Label>{`#${tag}`}</HeroButton.Label>
        </HeroButton>
      ))}
    </View>
  );
}

export function openIdea(id: number, challengeId: number, edit = false) {
  router.push({
    pathname: '/(modals)/ideation-idea',
    params: { id: String(id), challengeId: String(challengeId), ...(edit ? { edit: '1' } : {}) },
  } as unknown as Href);
}
