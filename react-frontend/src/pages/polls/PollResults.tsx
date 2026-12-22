// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import Check from 'lucide-react/icons/check';
import { useTranslation } from 'react-i18next';
import { Progress } from '@/components/ui/Progress';
import { formatPercentValue } from '@/lib/helpers';

export interface PollResultRow {
  id: number;
  label: string;
  votes: number | null;
  percentage: number | null;
  isOwnChoice?: boolean;
  isStruck?: boolean;
}

/** One bar per option, always with the number of votes behind the percentage. */
export function PollResults({ rows, labelledBy, label }: {
  rows: PollResultRow[];
  labelledBy?: string;
  label?: string;
}) {
  const { t } = useTranslation('polls');

  return (
    <ul className="space-y-3" aria-labelledby={labelledBy} aria-label={label}>
      {rows.map((row) => {
        const figures = row.votes === null
          ? null
          : row.percentage === null
            ? t('total_votes', { count: row.votes })
            : t('option_figures', {
              votes: t('total_votes', { count: row.votes }),
              percent: formatPercentValue(row.percentage, { maximumFractionDigits: 1 }),
            });
        return (
          <li key={row.id}>
            <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-sm">
              <span
                className={`min-w-0 break-words ${row.isOwnChoice ? 'font-semibold' : ''} ${row.isStruck ? 'text-[var(--text-muted)] line-through' : 'text-[var(--text-primary)]'}`}
                {...(row.isOwnChoice ? { 'data-voted-option': '' } : {})}
              >
                {row.label}
                {row.isOwnChoice && (
                  <span className="ms-2 inline-flex items-center gap-1 text-xs font-medium text-[var(--color-primary)]">
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    {t('your_choice')}
                  </span>
                )}
              </span>
              {figures && <span className="text-xs font-medium text-[var(--text-muted)]">{figures}</span>}
            </div>
            {row.percentage !== null && (
              <Progress
                value={row.percentage}
                size="sm"
                color={row.isOwnChoice ? 'primary' : 'default'}
                classNames={{
                  track: 'bg-[var(--surface-active)]',
                  indicator: row.isOwnChoice ? 'bg-gradient-to-r from-accent to-accent-gradient-end' : 'bg-[var(--text-muted)]',
                }}
                aria-label={row.label}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}
