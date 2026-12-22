// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * The ballot for a pick-one poll: choose, then press Vote. Two steps on purpose,
 * because a vote cannot be changed and a single tap was easy to get wrong.
 */

import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { Radio, RadioGroup } from '@/components/ui/Radio';
import { PRIMARY_ACTION } from './pollStyles';

interface PollVoteFormProps {
  options: { id: number; label: string }[];
  question: string;
  onVote: (optionId: number) => Promise<boolean>;
}

export function PollVoteForm({ options, question, onVote }: PollVoteFormProps) {
  const { t } = useTranslation('polls');
  const noteId = useId();
  const [choice, setChoice] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);

  const submit = async () => {
    if (choice === null) return;
    setIsSending(true);
    await onVote(Number(choice));
    setIsSending(false);
  };

  return (
    <div className="space-y-3">
      {/* A real label, not aria-label: without one the group borrows the first option's name as well. */}
      <RadioGroup
        label={question}
        aria-describedby={noteId}
        value={choice}
        onValueChange={setChoice}
        isDisabled={isSending}
        classNames={{ wrapper: 'relative flex flex-col gap-2', label: 'sr-only' }}
      >
        {options.map((option) => (
          <Radio
            key={option.id}
            value={String(option.id)}
            className="m-0 flex min-h-11 w-full max-w-none cursor-pointer items-center gap-3 rounded-lg border border-[var(--border-hover)] bg-[var(--surface-elevated)] px-3 py-2 transition-colors hover:border-[var(--color-primary)] data-[selected=true]:border-[var(--color-primary)]"
            classNames={{ label: 'cursor-pointer break-words text-sm text-[var(--text-primary)]', labelWrapper: 'min-w-0' }}
          >
            {option.label}
          </Radio>
        ))}
      </RadioGroup>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          className={`min-h-11 px-6 ${PRIMARY_ACTION}`}
          onPress={submit}
          isLoading={isSending}
          isDisabled={choice === null}
          aria-label={t('vote_in', { question })}
        >
          {t('vote')}
        </Button>
        <p id={noteId} className="text-xs text-[var(--text-muted)]">{t('vote_is_final')}</p>
      </div>
    </div>
  );
}
