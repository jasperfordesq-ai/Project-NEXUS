// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/** Small pieces of a poll that its own card and the feed both show. */

import type { Ref } from 'react';
import Check from 'lucide-react/icons/check';
import { useTranslation } from 'react-i18next';
import { formatPollMoment, formatTimeLeft } from './pollFormat';
import type { Poll } from './types';

interface NamedOption {
  id: number;
  label: string;
}

/** When voting closes or closed, in the reader's own language and time zone. */
export function PollTiming({ poll }: { poll: Pick<Poll, 'status' | 'expires_at' | 'closed_at' | 'closed_early'> }) {
  const { t } = useTranslation('polls');

  if (poll.status === 'closed') {
    const closedAt = poll.closed_at ?? poll.expires_at;
    if (!closedAt) return <>{t('status.closed')}</>;
    return <>{t(poll.closed_early ? 'closed_early_on' : 'closed_on', { date: formatPollMoment(closedAt) })}</>;
  }
  if (!poll.expires_at) return <>{t('no_end_date')}</>;
  const left = formatTimeLeft(poll.expires_at);
  if (!left) return <>{t('closing_now')}</>;
  return <>{t('closes_on', { date: formatPollMoment(poll.expires_at), time: left })}</>;
}

/** The reader's own vote, in words. Takes focus when the ballot it replaces goes away. */
export function PollOwnVote({ isRanked, choice, ranking, note, ref }: {
  isRanked: boolean;
  choice?: string;
  /** The reader's order, first choice first. Empty for a pick-one poll. */
  ranking: NamedOption[];
  note?: string | null;
  ref?: Ref<HTMLParagraphElement>;
}) {
  const { t } = useTranslation('polls');
  const ranked = isRanked && ranking.length > 0;

  return (
    <div className="rounded-lg border border-[var(--color-primary)]/30 bg-[var(--color-primary)]/5 px-3 py-2">
      <p ref={ref} tabIndex={-1} className="flex items-start gap-2 text-sm font-medium text-[var(--text-primary)] outline-none">
        <Check className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-primary)]" aria-hidden="true" />
        <span className="min-w-0 break-words">
          {ranked ? t('your_ranking') : !isRanked && choice ? t('your_vote', { option: choice }) : t('voted')}
        </span>
      </p>
      {ranked && (
        <ol className="ms-6 mt-1 list-inside list-decimal text-sm text-[var(--text-primary)]">
          {ranking.map((option) => <li key={option.id} className="break-words">{option.label}</li>)}
        </ol>
      )}
      {note && <p className="ms-6 mt-1 text-xs text-[var(--text-secondary)]">{note}</p>}
    </div>
  );
}

/** The options without any numbers: nobody can vote here, or the results are withheld. */
export function PollOptionList({ options, labelledBy, ownChoiceId }: {
  options: NamedOption[];
  labelledBy: string;
  ownChoiceId?: number | null;
}) {
  const { t } = useTranslation('polls');
  return (
    <ul className="space-y-2" aria-labelledby={labelledBy}>
      {options.map((option) => {
        const isOwn = option.id === ownChoiceId;
        return (
          <li
            key={option.id}
            className={`break-words rounded-lg border px-3 py-2 text-sm text-[var(--text-primary)] ${isOwn ? 'border-[var(--color-primary)] font-semibold' : 'border-[var(--border-hover)]'}`}
            {...(isOwn ? { 'data-voted-option': '' } : {})}
          >
            {option.label}
            {isOwn && <span className="ms-2 text-xs font-medium text-[var(--color-primary)]">{t('your_choice')}</span>}
          </li>
        );
      })}
    </ul>
  );
}
