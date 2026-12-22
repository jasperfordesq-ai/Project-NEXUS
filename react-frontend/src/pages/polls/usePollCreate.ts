// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/** Writing a new poll and sending it. The polls page and the feed's composer share this. */

import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useToast } from '@/contexts';
import { api } from '@/lib/api';
import { logError } from '@/lib/logger';
import { POLL_LIMITS, type Poll } from './types';
import { endDateParam, firstEndDate, optionLabels, usePollForm } from './usePollForm';

type FormStart = ReturnType<Parameters<typeof usePollForm>[0]>;

export interface PollStart extends FormStart {
  pollType: NonNullable<Poll['poll_type']>;
  isAnonymous: boolean;
}

export function blankPoll(): PollStart {
  return {
    question: '',
    description: '',
    category: '',
    options: ['', ''],
    endDate: firstEndDate().add({ days: POLL_LIMITS.defaultRunDays }),
    pollType: 'standard',
    isAnonymous: false,
  };
}

function newKey(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return `poll-create-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function usePollCreate({ onCreated, groupId, start = blankPoll }: {
  /** `pollId` is missing only when the server's answer did not carry the poll. */
  onCreated: (pollId?: number) => void;
  groupId?: number | null;
  start?: () => PollStart;
}) {
  const { t } = useTranslation('polls');
  const toast = useToast();
  const [first] = useState(start);
  const form = usePollForm(() => ({
    question: first.question,
    description: first.description,
    category: first.category,
    options: first.options,
    endDate: first.endDate,
  }));
  const [pollType, setPollType] = useState(first.pollType);
  const [isAnonymous, setIsAnonymous] = useState(first.isAnonymous);
  const [isSending, setIsSending] = useState(false);

  /**
   * One key per poll the member means to create. Sending the same words again
   * after a lost answer replays the first poll instead of making a second one;
   * changed words are a new poll and get a new key.
   */
  const attempt = useRef<{ body: string; key: string } | null>(null);

  const submit = async () => {
    if (!form.validate()) return;
    const { values } = form;
    const payload = {
      question: values.question.trim(),
      description: values.description.trim() || undefined,
      options: optionLabels(values),
      poll_type: pollType,
      is_anonymous: isAnonymous,
      category: values.category.trim() || undefined,
      expires_at: endDateParam(values.endDate) ?? undefined,
      group_id: groupId || undefined,
    };
    const body = JSON.stringify(payload);
    if (attempt.current?.body !== body) attempt.current = { body, key: newKey() };

    setIsSending(true);
    try {
      const response = await api.post<Poll>('/v2/polls', payload, {
        headers: { 'Idempotency-Key': attempt.current.key },
      });
      if (response.success) {
        attempt.current = null;
        // Wording that looks like spam is held for a moderator instead of published.
        if (response.data?.is_hidden) toast.info(t('hidden_notice'));
        else toast.success(t('toast.created'));
        onCreated(response.data?.id);
      } else {
        form.showRefusal(response, t('toast.create_failed'));
      }
    } catch (err) {
      logError('Failed to create poll', err);
      form.showFailure(t('toast.create_failed'));
    }
    setIsSending(false);
  };

  return { form, pollType, setPollType, isAnonymous, setIsAnonymous, isSending, submit };
}

export type PollCreate = ReturnType<typeof usePollCreate>;
