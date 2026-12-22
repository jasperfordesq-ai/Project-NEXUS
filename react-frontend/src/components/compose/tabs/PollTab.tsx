// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * PollTab — writing a poll from the feed. The fields, limits and checks are the
 * polls page's own; this adds the saved draft, templates and emoji picker.
 */

import { useCallback, useEffect, useRef } from 'react';
import { parseDate } from '@internationalized/date';
import { useTranslation } from 'react-i18next';
import { useAuth, useTenant } from '@/contexts';
import { userScopedStorageKey } from '@/lib/userScopedStorage';
import { useDraftPersistence } from '@/hooks';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { resolveAvatarUrl } from '@/lib/helpers';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { PollEndDateField, PollFormError, PollSettingsFields, PollWordFields } from '@/pages/polls/PollFields';
import { PRIMARY_ACTION } from '@/pages/polls/pollStyles';
import { POLL_LIMITS } from '@/pages/polls/types';
import { blankPoll, usePollCreate, type PollStart } from '@/pages/polls/usePollCreate';
import { endDateParam, firstEndDate, optionLabels } from '@/pages/polls/usePollForm';
import { EmojiPicker } from '../shared/EmojiPicker';
import { useComposeSubmit } from '../ComposeSubmitContext';
import type { TabSubmitProps } from '../types';

/** Only the question and options are certain: older drafts hold nothing else. */
interface PollDraft {
  question: string;
  options: string[];
  description?: string;
  category?: string;
  endDate?: string | null;
  pollType?: PollStart['pollType'];
  isAnonymous?: boolean;
}

function emptyDraft(): PollDraft {
  const { endDate, ...blank } = blankPoll();
  return { ...blank, endDate: endDateParam(endDate) };
}

function fromDraft(draft: PollDraft): PollStart {
  const start: PollStart = { ...blankPoll() };
  if (draft.question) start.question = draft.question;
  if (Array.isArray(draft.options) && draft.options.length >= POLL_LIMITS.minOptions) {
    start.options = draft.options.slice(0, POLL_LIMITS.maxOptions);
  }
  start.description = draft.description ?? '';
  start.category = draft.category ?? '';
  start.pollType = draft.pollType === 'ranked' ? 'ranked' : 'standard';
  start.isAnonymous = draft.isAnonymous === true;
  if (draft.endDate === null) start.endDate = null;
  // A day that has gone by since the draft was saved is replaced by the usual one.
  else if (draft.endDate && draft.endDate >= firstEndDate().toString()) {
    try {
      start.endDate = parseDate(draft.endDate);
    } catch {
      // Not a date: keep the usual one.
    }
  }
  return start;
}

export function PollTab(props: TabSubmitProps) {
  const { user } = useAuth();
  const { tenant } = useTenant();
  // F-109: drafts belong to one member of one community. The key also remounts
  // the form, so another member never sees the previous one's text.
  const draftKey = userScopedStorageKey('compose-draft-poll', tenant?.id, user?.id);
  return <PollTabForm key={draftKey} draftKey={draftKey} {...props} />;
}

function PollTabForm({ draftKey, onSuccess, onClose, groupId, templateData }: TabSubmitProps & { draftKey: string }) {
  const { t } = useTranslation('polls');
  const { user } = useAuth();
  const { register, unregister } = useComposeSubmit();
  const isMobile = useMediaQuery('(max-width: 639px)');

  const [draft, setDraft, clearDraft] = useDraftPersistence<PollDraft>(draftKey, emptyDraft());
  const create = usePollCreate({
    groupId,
    start: () => fromDraft(draft),
    onCreated: (pollId) => {
      clearDraft();
      onClose();
      onSuccess('poll', pollId);
    },
  });
  const { form, pollType, isAnonymous, isSending, submit } = create;
  const { values, update } = form;

  const isFirstRender = useRef(true);
  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    setDraft({
      question: values.question,
      description: values.description,
      category: values.category,
      options: values.options.map((option) => option.label),
      endDate: endDateParam(values.endDate),
      pollType,
      isAnonymous,
    });
  }, [values, pollType, isAnonymous, setDraft]);

  // Apply template data when selected from TemplatePicker
  useEffect(() => {
    if (templateData) update({ question: templateData.content.slice(0, POLL_LIMITS.question) });
  }, [templateData, update]);

  const questionRef = useRef(values.question);
  questionRef.current = values.question;
  const addEmoji = useCallback((emoji: string) => {
    const question = questionRef.current + emoji;
    if (question.length <= POLL_LIMITS.question) update({ question });
  }, [update]);

  const canSubmit = values.question.trim().length > 0 && optionLabels(values).length >= POLL_LIMITS.minOptions;

  // Register submit capabilities for mobile header button
  const submitRef = useRef(submit);
  submitRef.current = submit;
  const buttonLabel = t('submit');
  useEffect(() => {
    register({
      canSubmit,
      isSubmitting: isSending,
      onSubmit: () => { void submitRef.current(); },
      buttonLabel,
      gradientClass: 'from-accent-strong to-accent-strong-end',
    });
    return unregister;
  }, [canSubmit, isSending, register, unregister, buttonLabel]);

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <Avatar
          name={user?.first_name ?? ''}
          src={resolveAvatarUrl(user?.avatar)}
          size="sm"
          className="mt-1 shrink-0"
          isBordered
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1 space-y-4">
          <PollWordFields form={form} />
          <PollSettingsFields create={create} />
          <PollEndDateField form={form} />
          <PollFormError message={form.errors.form} />
        </div>
      </div>

      <div className={`flex items-center justify-between pt-1 ${isMobile ? 'sticky bottom-0 bg-[var(--surface-base)] py-3 border-t border-[var(--border-default)]' : ''}`}>
        <EmojiPicker onSelect={addEmoji} />

        {!isMobile && (
          <div className="flex items-center gap-2">
            <Button variant="tertiary" onPress={onClose} isDisabled={isSending} className="min-h-11 text-[var(--text-secondary)]">
              {t('confirm_delete.cancel')}
            </Button>
            <Button className={`min-h-11 ${PRIMARY_ACTION}`} onPress={submit} isLoading={isSending} isDisabled={!canSubmit}>
              {buttonLabel}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
