// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Report a poll to the community's moderators. Uses the same endpoint as every
 * other item in the feed (FeedPage), so one queue holds all of them.
 */

import { useState } from 'react';
import Flag from 'lucide-react/icons/flag';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, ModalHeading } from '@/components/ui/Modal';
import { Textarea } from '@/components/ui/Textarea';
import { useToast } from '@/contexts';
import { api } from '@/lib/api';
import { logError } from '@/lib/logger';
import { FIELD_CLASS_NAMES } from './pollStyles';

/** The server keeps this many characters of the reason. */
const MAX_REASON = 1000;

export function ReportPollModal({ pollId, question, onClose }: {
  pollId: number;
  question: string;
  onClose: () => void;
}) {
  const { t } = useTranslation('polls');
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);

  const submit = async () => {
    if (!reason.trim()) {
      setError(t('report.reason_required'));
      return;
    }
    setIsSending(true);
    setError(null);
    try {
      const response = await api.post(`/v2/feed/items/poll/${pollId}/report`, { reason: reason.trim() });
      if (response.success) {
        toast.success(t('report.sent'));
        onClose();
        return;
      }
      setError(response.error || t('report.failed'));
    } catch (err) {
      logError('Failed to report poll', err);
      setError(t('report.failed'));
    }
    setIsSending(false);
  };

  return (
    <Modal isOpen onClose={onClose} size="md" classNames={{ base: 'bg-overlay border border-theme-default' }}>
      <ModalContent>
        <ModalHeader>
          <ModalHeading className="flex items-center gap-2 text-[var(--text-primary)]">
            <Flag className="h-5 w-5 text-danger" aria-hidden="true" />
            {t('report.title')}
          </ModalHeading>
        </ModalHeader>
        <ModalBody>
          <p className="mb-1 text-sm font-medium text-[var(--text-primary)]">{question}</p>
          <p className="mb-3 text-sm text-[var(--text-secondary)]">{t('report.description')}</p>
          <Textarea
            label={t('report.reason_label')}
            placeholder={t('report.reason_placeholder')}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={MAX_REASON}
            minRows={3}
            isInvalid={error !== null}
            errorMessage={error ?? undefined}
            classNames={FIELD_CLASS_NAMES}
          />
        </ModalBody>
        <ModalFooter>
          <Button variant="tertiary" onPress={onClose} isDisabled={isSending} className="min-h-11 text-[var(--text-secondary)]">
            {t('confirm_delete.cancel')}
          </Button>
          <Button variant="danger" className="min-h-11" onPress={submit} isLoading={isSending}>
            {t('report.submit')}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
