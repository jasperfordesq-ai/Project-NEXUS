// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * HeldPaymentsPanel — card payments held until delivery, why each is held, and
 * paying the seller by hand with a written reason (O-353). The server decides
 * which rows can be paid; refunding a buyer stays with order disputes.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Banknote from 'lucide-react/icons/banknote';
import {
  Button,
  Chip,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
  Textarea,
} from '@/components/ui';
import { useToast } from '@/contexts';
import { api } from '@/lib/api';
import { getFormattingLocale } from '@/lib/helpers';
import { formatMarketplaceCurrency } from '@/lib/marketplaceNumbers';
import { normalizeMarketplaceCasePage, type MarketplaceHeldPayment } from '@/types/marketplaceCases';
import { DataTable, type Column } from '../../components/DataTable';
import { EmptyState } from '../../components/EmptyState';

const PAGE_SIZE = 20;
const MIN_REASON_LENGTH = 5;

function dayLabel(value: string | null): string {
  return value ? new Date(value).toLocaleDateString(getFormattingLocale(), { dateStyle: 'medium' }) : '';
}

export function HeldPaymentsPanel() {
  const { t } = useTranslation('marketplace_cases');
  const toast = useToast();
  const [items, setItems] = useState<MarketplaceHeldPayment[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [isLoading, setIsLoading] = useState(true);
  const [target, setTarget] = useState<MarketplaceHeldPayment | null>(null);
  const [reason, setReason] = useState('');
  const [isPaying, setIsPaying] = useState(false);

  const load = useCallback(async () => {
    setIsLoading(true);
    try {
      const response = await api.get<unknown>(`/v2/admin/marketplace/held-payments?page=${page}&per_page=${PAGE_SIZE}`);
      if (!response.success) {
        toast.error(t('admin.held.load_error'));
        return;
      }
      const result = normalizeMarketplaceCasePage<MarketplaceHeldPayment>(response.data);
      const count = typeof response.meta?.total === 'number' ? response.meta.total : result.total;
      if (result.items.length === 0 && count > 0 && page > 1) {
        // The last payment on this page was just paid: show the last page that has any.
        setPage(Math.min(page - 1, Math.ceil(count / PAGE_SIZE)));
        return;
      }
      setItems(result.items);
      setTotal(count);
    } catch {
      toast.error(t('admin.held.load_error'));
    } finally {
      setIsLoading(false);
    }
  }, [page, t, toast]);

  useEffect(() => { void load(); }, [load]);

  const pay = async () => {
    if (!target || reason.trim().length < MIN_REASON_LENGTH) return;
    setIsPaying(true);
    try {
      const response = await api.post(`/v2/admin/marketplace/held-payments/${target.id}/release`, { reason: reason.trim() });
      if (!response.success) {
        // admin-i18n-ignore: the API answers in the administrator's own language
        toast.error(response.error || t('admin.held.error'));
        return;
      }
      toast.success(t('admin.held.success'));
      setTarget(null);
      await load();
    } catch {
      toast.error(t('admin.held.error'));
    } finally {
      setIsPaying(false);
    }
  };

  // Three columns with capped widths, so the table never scrolls sideways.
  const columns = useMemo<Column<MarketplaceHeldPayment>[]>(() => [
    {
      key: 'order_number',
      label: t('admin.columns.order'),
      render: (item) => (
        <div className="max-w-48 break-words text-sm text-muted">
          <div className="font-medium text-foreground">{item.order_number}</div>
          <div>{item.listing_title}</div>
          <div className="text-foreground">{formatMarketplaceCurrency(item.amount, item.currency)}</div>
          <div>{t('admin.buyer')}: {item.buyer || t('common.not_available')}</div>
          <div>{t('admin.seller')}: {item.seller || t('common.not_available')}</div>
        </div>
      ),
    },
    {
      key: 'why',
      label: t('admin.held.why'),
      render: (item) => (
        <div className="max-w-60 space-y-1 text-sm text-muted">
          <div className="text-foreground">{t(`admin.held.reasons.${item.why}`, { date: dayLabel(item.pays_after) })}</div>
          <div>{t('admin.held.held_since')}: {dayLabel(item.held_at) || t('common.not_available')}</div>
          {item.held_too_long && <Chip size="sm" color="warning" variant="soft">{t('admin.held.too_long')}</Chip>}
        </div>
      ),
    },
    {
      key: 'actions',
      label: t('admin.columns.actions'),
      render: (item) => {
        if (item.can_release) {
          return (
            <Button size="sm" variant="tertiary" onPress={() => { setReason(''); setTarget(item); }}>
              <Banknote className="size-4" aria-hidden="true" />
              {t('admin.held.pay')}
            </Button>
          );
        }
        return item.own_order ? <div className="max-w-36 text-sm text-muted">{t('admin.held.own_order')}</div> : null;
      },
    },
  ], [t]);

  return (
    <div className="space-y-4 pt-4">
      <p className="text-sm text-muted">{t('admin.held.intro')}</p>
      <DataTable
        columns={columns}
        data={items}
        isLoading={isLoading}
        searchable={false}
        mobileCards
        totalItems={total}
        page={page}
        pageSize={PAGE_SIZE}
        onPageChange={setPage}
        onRefresh={load}
        emptyContent={<EmptyState icon={Banknote} title={t('admin.held.empty')} description={t('admin.held.empty_description')} />}
      />

      <Modal isOpen={Boolean(target)} onClose={() => { if (!isPaying) setTarget(null); }} size="lg">
        <ModalContent>
          <ModalHeader>{t('admin.held.pay_title')}</ModalHeader>
          <ModalBody className="space-y-4">
            {target && (
              <p className="text-sm text-foreground">
                {t('admin.held.pay_body', {
                  amount: formatMarketplaceCurrency(target.amount, target.currency),
                  seller: target.seller || t('admin.seller'),
                })}
              </p>
            )}
            <Textarea
              label={t('admin.held.reason_label')}
              description={t('admin.held.reason_hint')}
              value={reason}
              onValueChange={setReason}
              maxLength={2000}
              minRows={3}
              isRequired
            />
          </ModalBody>
          <ModalFooter>
            <Button variant="tertiary" isDisabled={isPaying} onPress={() => setTarget(null)}>{t('common.cancel')}</Button>
            <Button isPending={isPaying} isDisabled={reason.trim().length < MIN_REASON_LENGTH} onPress={() => void pay()}>
              {t('admin.held.pay')}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>
    </div>
  );
}

export default HeldPaymentsPanel;
