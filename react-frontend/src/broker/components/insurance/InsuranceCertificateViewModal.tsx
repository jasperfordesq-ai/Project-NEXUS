// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Read-only view of one certificate: who it covers, its type, provider and
 * dates, and who verified it and when.
 */

import { useTranslation } from 'react-i18next';
import FileCheck from 'lucide-react/icons/file-check';
import { Avatar, Button, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader } from '@/components/ui';
import { resolveAvatarUrl, resolveUserDisplayName, resolveUserDisplayNameFromPrefix } from '@/lib/helpers';
import { formatServerDate, formatServerDateTime } from '@/lib/serverTime';
import type { InsuranceCertificate } from '@/admin/api/types';
import { BrokerStatusChip } from '../BrokerStatusChip';
import { useInsuranceFormatting } from './insuranceShared';

interface InsuranceCertificateViewModalProps {
  item: InsuranceCertificate | null;
  onClose: () => void;
}

export function InsuranceCertificateViewModal({ item, onClose }: InsuranceCertificateViewModalProps) {
  const { t } = useTranslation('broker');
  const { formatInsuranceType } = useInsuranceFormatting();

  if (!item) return null;

  return (
    <Modal isOpen onClose={onClose} size="lg">
      <ModalContent>
        <ModalHeader className="flex items-center gap-2">
          <FileCheck size={20} className="text-accent" aria-hidden="true" />
          {t('insurance.modal_view_title')}
        </ModalHeader>
        <ModalBody>
          <div className="mb-4 flex items-center gap-3">
            <Avatar
              src={resolveAvatarUrl(item.avatar_url) || undefined}
              name={resolveUserDisplayName(item)}
              size="lg"
            />
            <div>
              <p className="text-lg font-semibold tracking-tight">{item.first_name} {item.last_name}</p>
              <p className="text-sm text-muted">{item.email}</p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
            <div>
              <p className="text-muted">{t('insurance.label_type')}</p>
              <p className="font-medium">{formatInsuranceType(item.insurance_type)}</p>
            </div>
            <div>
              <p className="text-muted">{t('insurance.label_status')}</p>
              <BrokerStatusChip status={item.status} />
            </div>
            <div>
              <p className="text-muted">{t('insurance.label_provider')}</p>
              <p className="font-medium">{item.provider_name || '—'}</p>
            </div>
            <div>
              <p className="text-muted">{t('insurance.label_start_date')}</p>
              <p className="font-medium tabular-nums">{item.start_date ? formatServerDate(item.start_date) : '—'}</p>
            </div>
            <div>
              <p className="text-muted">{t('insurance.label_expiry_date')}</p>
              <p className="font-medium tabular-nums">{item.expiry_date ? formatServerDate(item.expiry_date) : '—'}</p>
            </div>
            <div>
              <p className="text-muted">{t('insurance.label_verified_by')}</p>
              <p className="font-medium">
                {item.verifier_first_name
                  ? resolveUserDisplayNameFromPrefix(item as unknown as Record<string, unknown>, 'verifier_')
                  : '—'}
              </p>
            </div>
            <div>
              <p className="text-muted">{t('insurance.label_verified_at')}</p>
              <p className="font-medium tabular-nums">{item.verified_at ? formatServerDateTime(item.verified_at) : '—'}</p>
            </div>
            <div>
              <p className="text-muted">{t('insurance.label_created')}</p>
              <p className="font-medium tabular-nums">{formatServerDateTime(item.created_at)}</p>
            </div>
          </div>
        </ModalBody>
        <ModalFooter>
          <Button variant="tertiary" onPress={onClose}>
            {t('insurance.close')}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

export default InsuranceCertificateViewModal;
