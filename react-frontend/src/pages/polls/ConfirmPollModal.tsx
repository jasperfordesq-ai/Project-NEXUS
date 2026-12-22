// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, ModalHeading } from '@/components/ui/Modal';
import { PRIMARY_ACTION } from './pollStyles';

interface ConfirmPollModalProps {
  title: string;
  message: string;
  question: string;
  confirmLabel: string;
  isDanger?: boolean;
  onClose: () => void;
  /** Resolves true when the action worked; the dialog stays open otherwise. */
  onConfirm: () => Promise<boolean>;
}

export function ConfirmPollModal({ title, message, question, confirmLabel, isDanger = false, onClose, onConfirm }: ConfirmPollModalProps) {
  const { t } = useTranslation('polls');
  const [isSending, setIsSending] = useState(false);

  const confirm = async () => {
    setIsSending(true);
    const done = await onConfirm();
    setIsSending(false);
    if (done) onClose();
  };

  return (
    <Modal isOpen onClose={onClose} size="sm">
      <ModalContent>
        <ModalHeader>
          <ModalHeading className="text-[var(--text-primary)]">{title}</ModalHeading>
        </ModalHeader>
        <ModalBody>
          <p className="text-[var(--text-secondary)]">{message}</p>
          <p className="mt-2 break-words text-sm font-medium italic text-[var(--text-primary)]">&ldquo;{question}&rdquo;</p>
        </ModalBody>
        <ModalFooter>
          <Button variant="tertiary" onPress={onClose} isDisabled={isSending} className="min-h-11 text-[var(--text-secondary)]">
            {t('confirm_delete.cancel')}
          </Button>
          <Button
            variant={isDanger ? 'danger' : undefined}
            className={isDanger ? 'min-h-11' : `min-h-11 ${PRIMARY_ACTION}`}
            onPress={confirm}
            isLoading={isSending}
          >
            {confirmLabel}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
