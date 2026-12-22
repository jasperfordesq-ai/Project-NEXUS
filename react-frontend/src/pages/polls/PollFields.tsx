// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/** The fields that writing a poll and changing one have in common. */

import { useEffect, useId, useRef } from 'react';
import Plus from 'lucide-react/icons/plus';
import X from 'lucide-react/icons/x';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { DatePicker, type DateInputValue } from '@/components/ui/DatePicker';
import { Input } from '@/components/ui/Input';
import { Radio, RadioGroup } from '@/components/ui/Radio';
import { Switch } from '@/components/ui/Switch';
import { Textarea } from '@/components/ui/Textarea';
import { FIELD_CLASS_NAMES } from './pollStyles';
import { POLL_LIMITS } from './types';
import type { PollCreate } from './usePollCreate';
import { firstEndDate, lastEndDate, type PollForm } from './usePollForm';

/** How close to its limit an option gets before the counter appears. */
const OPTION_COUNTER_FROM = 200;

export function PollWordFields({ form }: { form: PollForm }) {
  const { t } = useTranslation('polls');
  const { values, errors, update, setOption, addOption, removeOption } = form;
  const optionsLabelId = useId();
  const optionsErrorId = useId();
  const optionsRef = useRef<HTMLDivElement>(null);
  const addedRef = useRef(false);

  // A new option is there to be typed in.
  useEffect(() => {
    if (!addedRef.current) return;
    addedRef.current = false;
    const inputs = optionsRef.current?.querySelectorAll('input');
    inputs?.[inputs.length - 1]?.focus();
  }, [values.options.length]);

  const counter = (used: number, max: number) => t('char_count', { used, max });

  return (
    <>
      <Input
        label={t('question')}
        placeholder={t('question_placeholder')}
        value={values.question}
        onChange={(event) => update({ question: event.target.value })}
        maxLength={POLL_LIMITS.question}
        description={counter(values.question.length, POLL_LIMITS.question)}
        isInvalid={Boolean(errors.question)}
        errorMessage={errors.question}
        classNames={FIELD_CLASS_NAMES}
      />

      <Textarea
        label={t('description')}
        placeholder={t('description_placeholder')}
        value={values.description}
        onChange={(event) => update({ description: event.target.value })}
        maxLength={POLL_LIMITS.description}
        minRows={2}
        maxRows={6}
        isInvalid={Boolean(errors.description)}
        errorMessage={errors.description}
        classNames={FIELD_CLASS_NAMES}
      />

      <div role="group" aria-labelledby={optionsLabelId} aria-describedby={errors.options ? optionsErrorId : undefined}>
        <p id={optionsLabelId} className="mb-2 text-sm font-medium text-[var(--text-primary)]">{t('options')}</p>
        <div className="space-y-2" ref={optionsRef}>
          {values.options.map((option, index) => (
            <div key={option.key}>
              <div className="flex items-center gap-2">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[var(--border-hover)] text-xs font-medium text-[var(--text-muted)]" aria-hidden="true">
                  {index + 1}
                </span>
                <Input
                  placeholder={t('option_placeholder', { number: index + 1 })}
                  value={option.label}
                  onChange={(event) => setOption(option.key, event.target.value)}
                  maxLength={POLL_LIMITS.option}
                  aria-label={t('option_placeholder', { number: index + 1 })}
                  classNames={FIELD_CLASS_NAMES}
                  className="min-h-11 flex-1"
                />
                {values.options.length > POLL_LIMITS.minOptions && (
                  <Button
                    isIconOnly
                    variant="tertiary"
                    className="h-11 w-11 min-w-11 text-[var(--text-muted)] hover:text-danger"
                    onPress={() => removeOption(option.key)}
                    aria-label={`${t('remove_option')} ${index + 1}`}
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </Button>
                )}
              </div>
              {option.label.length >= OPTION_COUNTER_FROM && (
                <p className="ms-8 mt-1 text-xs text-[var(--text-muted)]">
                  {counter(option.label.length, POLL_LIMITS.option)}
                </p>
              )}
            </div>
          ))}
        </div>
        {errors.options && (
          <p id={optionsErrorId} role="alert" className="mt-2 text-sm text-danger">{errors.options}</p>
        )}
        {values.options.length < POLL_LIMITS.maxOptions ? (
          <Button
            variant="secondary"
            className="mt-2 min-h-11 border border-[var(--border-hover)] bg-[var(--surface-elevated)] text-[var(--color-primary)]"
            startContent={<Plus className="h-4 w-4" aria-hidden="true" />}
            onPress={() => { addedRef.current = true; addOption(); }}
          >
            {t('add_option')}
          </Button>
        ) : (
          <p className="mt-2 text-xs text-[var(--text-muted)]">{t('max_options', { max: POLL_LIMITS.maxOptions })}</p>
        )}
      </div>

      <Input
        label={t('category_label')}
        placeholder={t('category_placeholder')}
        value={values.category}
        onChange={(event) => update({ category: event.target.value })}
        maxLength={POLL_LIMITS.category}
        isInvalid={Boolean(errors.category)}
        errorMessage={errors.category}
        classNames={FIELD_CLASS_NAMES}
      />
    </>
  );
}

/** Choices that are fixed once the poll exists: how people vote, and whether names are kept private. */
export function PollSettingsFields({ create }: {
  create: Pick<PollCreate, 'pollType' | 'setPollType' | 'isAnonymous' | 'setIsAnonymous'>;
}) {
  const { t } = useTranslation('polls');

  return (
    <>
      <RadioGroup
        label={t('poll_type')}
        value={create.pollType}
        onValueChange={(value) => create.setPollType(value === 'ranked' ? 'ranked' : 'standard')}
        classNames={{ wrapper: 'flex flex-col gap-2', label: 'text-sm font-medium text-[var(--text-primary)]' }}
      >
        <Radio value="standard" className="min-h-11" description={t('poll_type_standard_help')}>{t('poll_type_standard')}</Radio>
        <Radio value="ranked" className="min-h-11" description={t('poll_type_ranked_help')}>{t('poll_type_ranked')}</Radio>
      </RadioGroup>

      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-[var(--text-primary)]">{t('anonymous_voting')}</p>
          <p className="text-xs text-[var(--text-muted)]">{t('anonymous_voting_desc')}</p>
        </div>
        <Switch isSelected={create.isAnonymous} onValueChange={create.setIsAnonymous} aria-label={t('anonymous_voting')} />
      </div>
    </>
  );
}

export function PollEndDateField({ form, firstDate = firstEndDate(), canClear = true, description }: {
  form: PollForm;
  firstDate?: DateInputValue;
  canClear?: boolean;
  description?: string;
}) {
  const { t } = useTranslation('polls');
  const { values, errors, update } = form;

  return (
    <div className="space-y-2">
      <DatePicker
        label={t(canClear ? 'expires_at' : 'end_date')}
        value={values.endDate}
        onChange={(endDate) => update({ endDate })}
        minValue={firstDate}
        maxValue={lastEndDate()}
        granularity="day"
        isInvalid={Boolean(errors.endDate)}
        errorMessage={errors.endDate}
        classNames={{ inputWrapper: FIELD_CLASS_NAMES.inputWrapper }}
        description={description ?? t(values.endDate ? 'end_date_help' : 'no_deadline')}
      />
      {canClear && values.endDate && (
        <Button
          variant="tertiary"
          className="min-h-11 px-3 text-[var(--color-primary)]"
          onPress={() => update({ endDate: null })}
        >
          {t('clear_end_date')}
        </Button>
      )}
    </div>
  );
}

export function PollFormError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-[var(--text-primary)]">
      {message}
    </p>
  );
}
