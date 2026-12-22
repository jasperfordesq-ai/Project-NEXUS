// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Change a poll. Until someone votes, everything can change. After that only
 * the end date can, and only to a later day, so nobody's vote changes meaning.
 */

import { useState } from 'react';
import { parseDate } from '@internationalized/date';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, ModalHeading } from '@/components/ui/Modal';
import { useToast } from '@/contexts';
import { api } from '@/lib/api';
import { logError } from '@/lib/logger';
import { PollEndDateField, PollFormError, PollWordFields } from './PollFields';
import { PRIMARY_ACTION } from './pollStyles';
import { isPoll, type Poll } from './types';
import { endDateParam, firstEndDate, optionLabels, usePollForm } from './usePollForm';

interface EditPollModalProps {
  poll: Poll;
  onClose: () => void;
  onSaved: (poll: Poll) => void;
  onRefresh: (pollId: number) => Promise<void>;
}

/** The date part carries the community's own offset, so it is the community's day. */
function endDay(poll: Poll) {
  try {
    return poll.expires_at ? parseDate(poll.expires_at.slice(0, 10)) : null;
  } catch {
    return null;
  }
}

export function EditPollModal({ poll, onClose, onSaved, onRefresh }: EditPollModalProps) {
  const { t } = useTranslation('polls');
  const toast = useToast();
  const dateOnly = !poll.can_edit_options;
  const currentEnd = endDay(poll);
  const form = usePollForm(() => ({
    question: poll.question,
    description: poll.description ?? '',
    category: poll.category ?? '',
    options: poll.options.map((option) => option.label),
    endDate: currentEnd,
  }));
  const [isSending, setIsSending] = useState(false);

  const newEnd = endDateParam(form.values.endDate);
  const endChanged = newEnd !== endDateParam(currentEnd);
  const firstDate = dateOnly && currentEnd ? currentEnd.add({ days: 1 }) : firstEndDate();

  const submit = async () => {
    if (dateOnly && !endChanged) {
      onClose();
      return;
    }
    // An end date that was not touched is not checked again: it was accepted once.
    if (!form.validate({ dateOnly, firstDate, checkDate: endChanged })) return;

    const payload: Record<string, unknown> = {};
    if (!dateOnly) {
      payload.question = form.values.question.trim();
      payload.description = form.values.description.trim() || null;
      payload.category = form.values.category.trim() || null;
      payload.options = optionLabels(form.values);
    }
    if (endChanged) payload.expires_at = newEnd;

    setIsSending(true);
    try {
      const response = await api.put<Poll>(`/v2/polls/${poll.id}`, payload);
      if (response.success) {
        if (isPoll(response.data)) onSaved(response.data);
        else await onRefresh(poll.id);
        toast.success(t('toast.updated'));
        onClose();
        return;
      }
      form.showRefusal(response, t('toast.update_failed'));
    } catch (err) {
      logError('Failed to update poll', err);
      form.showFailure(t('toast.update_failed'));
    }
    setIsSending(false);
  };

  return (
    <Modal isOpen onClose={onClose} size="lg" scrollBehavior="inside" classNames={{ base: 'bg-overlay border border-theme-default' }}>
      <ModalContent>
        <ModalHeader>
          <ModalHeading className="text-[var(--text-primary)]">{t('edit_poll')}</ModalHeading>
        </ModalHeader>
        <ModalBody>
          <div className="space-y-4">
            {dateOnly ? (
              <>
                <p className="text-sm font-medium text-[var(--text-primary)]">{poll.question}</p>
                <p className="text-sm text-[var(--text-secondary)]">{t('edit_date_only')}</p>
              </>
            ) : (
              <PollWordFields form={form} />
            )}
            <PollEndDateField form={form} firstDate={firstDate} canClear={!dateOnly} description={dateOnly ? t('end_date_help') : undefined} />
            <PollFormError message={form.errors.form} />
          </div>
        </ModalBody>
        <ModalFooter>
          <Button variant="tertiary" onPress={onClose} isDisabled={isSending} className="min-h-11 text-[var(--text-secondary)]">
            {t('confirm_delete.cancel')}
          </Button>
          <Button className={`min-h-11 ${PRIMARY_ACTION}`} onPress={submit} isLoading={isSending}>
            {t('save_changes')}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
