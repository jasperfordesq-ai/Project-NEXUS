// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/** The words, options and end date of a poll being written or changed, with their checks. */

import { useCallback, useRef, useState } from 'react';
import { getLocalTimeZone, today } from '@internationalized/date';
import { useTranslation } from 'react-i18next';
import type { DateInputValue } from '@/components/ui/DatePicker';
import type { ApiResponse } from '@/lib/api';
import { POLL_LIMITS } from './types';

export interface PollFormOption {
  /** Stays with its text when another option is removed, so focus and typing do too. */
  key: number;
  label: string;
}

export interface PollFormValues {
  question: string;
  description: string;
  category: string;
  options: PollFormOption[];
  endDate: DateInputValue | null;
}

export type PollFormField = 'question' | 'description' | 'category' | 'options' | 'endDate';
export type PollFormErrors = Partial<Record<PollFormField | 'form', string>>;

/** The server's field names, as they come back in `errors[].field`. */
const SERVER_FIELDS: Record<string, PollFormField> = {
  question: 'question',
  description: 'description',
  category: 'category',
  options: 'options',
  expires_at: 'endDate',
  end_date: 'endDate',
};

export function firstEndDate() {
  return today(getLocalTimeZone());
}

export function lastEndDate() {
  return firstEndDate().add({ years: 1 });
}

/** `YYYY-MM-DD`: the server ends the poll at the close of that day, community time. */
export function endDateParam(value: DateInputValue | null): string | null {
  return value ? value.toString().slice(0, 10) : null;
}

export function optionLabels(values: PollFormValues): string[] {
  return values.options.map((option) => option.label.trim()).filter(Boolean);
}

export function usePollForm(initial: () => { question: string; description: string; category: string; options: string[]; endDate: DateInputValue | null }) {
  const { t } = useTranslation('polls');
  const nextKey = useRef(0);
  const build = (): PollFormValues => {
    const start = initial();
    return { ...start, options: start.options.map((label) => ({ key: nextKey.current++, label })) };
  };
  const [values, setValues] = useState<PollFormValues>(build);
  const [errors, setErrors] = useState<PollFormErrors>({});

  const update = useCallback((patch: Partial<PollFormValues>) => {
    setValues((prev) => ({ ...prev, ...patch }));
    setErrors((prev) => {
      const next = { ...prev };
      delete next.form;
      for (const field of Object.keys(patch)) delete next[field as PollFormField];
      return next;
    });
  }, []);

  const setOption = (key: number, label: string) => update({
    options: values.options.map((option) => (option.key === key ? { ...option, label } : option)),
  });
  const addOption = () => {
    if (values.options.length >= POLL_LIMITS.maxOptions) return;
    update({ options: [...values.options, { key: nextKey.current++, label: '' }] });
  };
  const removeOption = (key: number) => {
    if (values.options.length <= POLL_LIMITS.minOptions) return;
    update({ options: values.options.filter((option) => option.key !== key) });
  };

  /** Returns true when the form can be sent. `dateOnly`: people have voted, so only the date counts. */
  const validate = ({ dateOnly = false, firstDate = firstEndDate(), checkDate = true } = {}): boolean => {
    const found: PollFormErrors = {};
    if (!dateOnly) {
      if (!values.question.trim()) found.question = t('errors.question_required');
      const labels = optionLabels(values);
      if (labels.length < POLL_LIMITS.minOptions) {
        found.options = t('errors.min_options');
      } else if (new Set(labels.map((label) => label.toLocaleLowerCase())).size < labels.length) {
        found.options = t('errors.duplicate_options');
      }
    }
    const end = endDateParam(values.endDate);
    if (dateOnly && !end) found.endDate = t('errors.end_date_later');
    if (checkDate && end) {
      if (end < firstDate.toString()) found.endDate = t(dateOnly ? 'errors.end_date_later' : 'errors.end_date_past');
      else if (end > lastEndDate().toString()) found.endDate = t('errors.end_date_too_far');
    }
    setErrors(found);
    return Object.keys(found).length === 0;
  };

  /** Put each of the server's reasons beside the field it is about. */
  const showRefusal = (response: ApiResponse<unknown>, fallback: string) => {
    const found: PollFormErrors = {};
    for (const error of response.errors ?? []) {
      const field = SERVER_FIELDS[(error.field ?? '').split('.')[0] ?? ''] ?? 'form';
      if (error.message && !found[field]) found[field] = error.message;
    }
    if (Object.keys(found).length === 0) found.form = response.error || fallback;
    setErrors(found);
  };

  const showFailure = (message: string) => setErrors({ form: message });

  return {
    values, errors, update, setOption, addOption, removeOption, validate, showRefusal, showFailure,
    reset: () => { setValues(build()); setErrors({}); },
  };
}

export type PollForm = ReturnType<typeof usePollForm>;
