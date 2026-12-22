// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/** Pieces shared by the idea page and the challenge page (redesign, 22 Dec 2026). */

import Check from 'lucide-react/icons/check';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { StepTracker } from '@/components/ui/StepTracker';
import { getFormattingLocale } from '@/lib/helpers';

export interface ChallengeStage {
  status: string;
  submission_deadline: string | null;
  voting_deadline: string | null;
}

export function formatDate(value: string | null, style: 'full' | 'short' = 'full'): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(getFormattingLocale(), style === 'short'
    ? { month: 'short', day: 'numeric' }
    : { month: 'long', day: 'numeric', year: 'numeric' });
}

/** Whole days until a deadline, counting today: 0 once it has passed, null when there is none. */
export function daysLeft(deadline: string | null | undefined, now = Date.now()): number | null {
  if (!deadline) return null;
  const time = new Date(deadline).getTime();
  return Number.isNaN(time) ? null : Math.max(0, Math.ceil((time - now) / 86_400_000));
}

const votingIsOver = (stage: ChallengeStage) =>
  !['open', 'voting'].includes(stage.status) || daysLeft(stage.voting_deadline) === 0;

/** `evaluation_criteria` is stored as JSON text; older rows can hold plain text. */
export function parseCriteria(value: unknown): string[] {
  let list = value;
  if (typeof value === 'string') {
    try {
      list = JSON.parse(value);
    } catch {
      list = [value];
    }
  }
  return (Array.isArray(list) ? list : [list])
    .filter((item): item is string => typeof item === 'string' && item.trim() !== '');
}

/** Ask, vote, review, decide, report: where the challenge is. */
export function ChallengeProgress({ stage, hasOutcome }: { stage: ChallengeStage; hasOutcome: boolean }) {
  const { t } = useTranslation('ideation');
  if (stage.status === 'draft') return null;

  let current = 0;
  if (['closed', 'archived'].includes(stage.status)) current = hasOutcome ? 4 : 3;
  else if (votingIsOver(stage)) current = 2;
  else if (stage.status === 'voting' || daysLeft(stage.submission_deadline) === 0) current = 1;

  const withDate = (key: string, date: string | null) =>
    date ? t('progress.step_until', { step: t(key), date: formatDate(date, 'short') }) : t(key);

  return (
    <StepTracker
      stackOnPhone
      label={t('progress.challenge_title')}
      doneText={t('progress.done')}
      currentText={t('progress.current')}
      current={current}
      steps={[
        { key: 'share', label: withDate('progress.challenge_share', stage.submission_deadline) },
        { key: 'vote', label: withDate('progress.challenge_vote', stage.voting_deadline) },
        { key: 'review', label: t('progress.challenge_review') },
        { key: 'decision', label: t('progress.challenge_decision') },
        { key: 'results', label: t('progress.challenge_results') },
      ]}
    />
  );
}

/** Where one idea is, and one sentence on what happens next. */
export function IdeaProgress({ status, stage }: { status: string; stage: ChallengeStage }) {
  const { t } = useTranslation('ideation');

  let current = 1;
  let note = stage.voting_deadline
    ? t('progress.note_voting_until', { date: formatDate(stage.voting_deadline) })
    : t('progress.note_voting');
  if (status === 'winner') {
    current = 4;
    note = t('progress.note_chosen');
  } else if (['closed', 'archived'].includes(stage.status)) {
    current = 3;
    note = t('progress.note_closed');
  } else if (votingIsOver(stage)) {
    current = 2;
    note = t('progress.note_review');
  }

  return (
    <>
      <StepTracker
        stackOnPhone
        label={t('progress.idea_title')}
        doneText={t('progress.done')}
        currentText={t('progress.current')}
        current={current}
        steps={['shared', 'support', 'review', 'decision', 'happen'].map((key) => ({
          key,
          label: t(`progress.idea_${key}`),
        }))}
      />
      <p className="mt-5 text-sm text-[var(--color-text-secondary)]">{note}</p>
    </>
  );
}

interface SupportButtonProps {
  supported: boolean;
  isDisabled: boolean;
  isLoading: boolean;
  onPress: () => void;
  /** Named in the button's label when several ideas are on one page. */
  title?: string;
  full?: boolean;
}

/** One press supports the idea, a second takes the support back. */
export function SupportButton({ supported, isDisabled, isLoading, onPress, title, full = false }: SupportButtonProps) {
  const { t } = useTranslation('ideation');
  const label = supported ? t('support.supported') : t(full ? 'support.button' : 'support.short');
  const action = supported ? t('support.remove') : t(full ? 'support.button' : 'support.short');
  return (
    <Button
      color="primary"
      variant={supported ? 'outline' : undefined}
      fullWidth={full}
      size={full ? 'lg' : 'md'}
      className="min-h-11"
      isDisabled={isDisabled}
      isLoading={isLoading}
      aria-label={title ? `${action}: ${title}` : action}
      startContent={supported ? <Check aria-hidden="true" className="h-4 w-4" /> : undefined}
      onPress={onPress}
    >
      {label}
    </Button>
  );
}
