// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * ReportOrderProblemModal — the buyer tells us something is wrong with an order.
 *
 * Calls POST /v2/marketplace/orders/{id}/dispute, as the phone app and the
 * accessible site do. While a problem is open, a card payment held for the
 * seller is not paid out.
 */

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import CircleAlert from 'lucide-react/icons/circle-alert';
import { Button } from '@/components/ui/Button';
import { Modal, ModalContent, ModalHeader, ModalBody, ModalFooter } from '@/components/ui/Modal';
import { Radio, RadioGroup } from '@/components/ui/Radio';
import { Textarea } from '@/components/ui/Textarea';
import { useToast } from '@/contexts';
import { api } from '@/lib/api';
import { logError } from '@/lib/logger';

const REASONS = ['not_received', 'not_as_described', 'damaged', 'wrong_item', 'other'] as const;
const DESCRIPTION_MAX_LENGTH = 2000;

/** The stages at which the phone app offers this too, unless the API says it would refuse (already decided). */
export function canReportOrderProblem(order: { status: string; can_report_problem?: boolean | null }): boolean {
  return ['paid', 'shipped', 'delivered'].includes(order.status) && order.can_report_problem !== false;
}

export interface ReportOrderProblemModalProps {
  orderId: number | null;
  onClose: () => void;
  onReported: (orderId: number) => void;
}

export function ReportOrderProblemModal({ orderId, onClose, onReported }: ReportOrderProblemModalProps) {
  const { t } = useTranslation('marketplace');
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [description, setDescription] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (orderId !== null) {
      setReason('');
      setDescription('');
      setShowErrors(false);
    }
  }, [orderId]);

  const reasonMissing = showErrors && reason === '';
  const descriptionMissing = showErrors && description.trim() === '';

  const handleSubmit = async () => {
    if (orderId === null) return;
    if (reason === '' || description.trim() === '') {
      setShowErrors(true);
      return;
    }

    setIsSubmitting(true);
    try {
      const response = await api.post(`/v2/marketplace/orders/${orderId}/dispute`, {
        reason,
        description: description.trim(),
      });
      if (response.success) {
        toast.success(t('orders.problem.success'));
        onReported(orderId);
        onClose();
      } else {
        toast.error(response.error || t('orders.problem.error'));
      }
    } catch (err) {
      logError('Failed to report a marketplace order problem', err);
      toast.error(t('orders.problem.error'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={orderId !== null}
      onOpenChange={(open) => { if (!open && !isSubmitting) onClose(); }}
      size="md"
      placement="center"
    >
      <ModalContent>
        <ModalHeader className="flex items-center gap-2">
          <CircleAlert className="w-5 h-5 text-danger" aria-hidden="true" />
          {t('orders.problem.title')}
        </ModalHeader>
        <ModalBody className="space-y-4">
          <p className="text-sm text-muted">{t('orders.problem.body')}</p>
          <RadioGroup
            label={t('orders.problem.reason_label')}
            value={reason}
            onValueChange={setReason}
            isRequired
            isInvalid={reasonMissing}
            errorMessage={reasonMissing ? t('orders.problem.reason_required') : undefined}
          >
            {REASONS.map((value) => (
              <Radio key={value} value={value}>{t(`orders.problem.reasons.${value}`)}</Radio>
            ))}
          </RadioGroup>
          <Textarea
            label={t('orders.problem.description_label')}
            description={t('orders.problem.description_hint')}
            value={description}
            onValueChange={setDescription}
            maxLength={DESCRIPTION_MAX_LENGTH}
            minRows={4}
            variant="bordered"
            isRequired
            isInvalid={descriptionMissing}
            errorMessage={descriptionMissing ? t('orders.problem.description_required') : undefined}
          />
        </ModalBody>
        <ModalFooter>
          <Button variant="tertiary" onPress={onClose} isDisabled={isSubmitting}>
            {t('common.cancel')}
          </Button>
          <Button onPress={handleSubmit} isLoading={isSubmitting}>
            {t('orders.problem.submit')}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

export default ReportOrderProblemModal;
