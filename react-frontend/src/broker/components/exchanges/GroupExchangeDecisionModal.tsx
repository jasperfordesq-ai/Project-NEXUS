// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Approve, or do not approve, a group exchange waiting for a coordinator.
 *
 * The typed text belongs to the page, not to this dialog, so it is still there
 * when the dialog closes because the exchange changed and has to be read again.
 * A note on an approval is for staff only; the reason for a refusal is shown to
 * the organiser, and the dialog says so next to the box.
 */

import { useTranslation } from 'react-i18next';
import AlertCircle from 'lucide-react/icons/circle-alert';
import CheckCircle from 'lucide-react/icons/circle-check-big';
import XCircle from 'lucide-react/icons/circle-x';
import {
  Alert,
  Button,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
  Textarea,
} from '@/components/ui';

export type GroupExchangeDecision = 'approve' | 'refuse';

/** The longest note or reason the server accepts. */
const MAX_LENGTH = 1000;

interface GroupExchangeDecisionModalProps {
  decision: GroupExchangeDecision;
  text: string;
  onTextChange: (text: string) => void;
  /** Why the last attempt was not saved; the dialog stays open so it can be tried again. */
  error: string | null;
  sending: boolean;
  onSubmit: () => void;
  onClose: () => void;
}

export function GroupExchangeDecisionModal({
  decision,
  text,
  onTextChange,
  error,
  sending,
  onSubmit,
  onClose,
}: GroupExchangeDecisionModalProps) {
  const { t } = useTranslation('broker');
  const isApprove = decision === 'approve';
  // While the decision is on its way the dialog cannot be closed: it would hide the answer.
  const close = () => {
    if (!sending) onClose();
  };

  return (
    <Modal isOpen onClose={close} size="md" isDismissable={!sending} isKeyboardDismissDisabled={sending}>
      <ModalContent>
        <ModalHeader className="flex flex-row items-center gap-2">
          {isApprove ? (
            <CheckCircle size={20} className="shrink-0 text-success" aria-hidden="true" />
          ) : (
            <XCircle size={20} className="shrink-0 text-danger" aria-hidden="true" />
          )}
          {isApprove ? t('group_exchanges.approve_title') : t('group_exchanges.refuse_title')}
        </ModalHeader>
        <ModalBody>
          <p className="mb-3 text-foreground/70">
            {isApprove ? t('group_exchanges.approve_text') : t('group_exchanges.refuse_text')}
          </p>
          <Textarea
            label={isApprove ? t('group_exchanges.note_label') : t('exchanges.reason_required_label')}
            description={isApprove ? t('group_exchanges.note_hint') : t('group_exchanges.reason_hint')}
            value={text}
            onValueChange={onTextChange}
            maxLength={MAX_LENGTH}
            minRows={3}
            variant="secondary"
            isRequired={!isApprove}
          />
          {error && (
            <Alert
              role="alert"
              color="danger"
              className="mt-3"
              icon={<AlertCircle size={18} aria-hidden="true" />}
              description={error}
            />
          )}
        </ModalBody>
        <ModalFooter>
          <Button variant="tertiary" onPress={close} isDisabled={sending}>
            {t('common.cancel')}
          </Button>
          <Button
            {...(isApprove ? { color: 'success' as const } : { variant: 'danger' as const })}
            onPress={onSubmit}
            isLoading={sending}
          >
            {isApprove ? t('exchanges.approve') : t('group_exchanges.refuse')}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

export default GroupExchangeDecisionModal;
