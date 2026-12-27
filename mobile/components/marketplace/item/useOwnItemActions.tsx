// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useRef, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

import { useAppToast } from '@/components/ui/AppToast';
import { useConfirm } from '@/components/ui/useConfirm';
import { describeApiError } from '@/lib/api/describeApiError';
import {
  deleteMarketplaceListing,
  markMarketplaceListingGone,
  renewMarketplaceListing,
  type MarketplaceListingItem,
} from '@/lib/api/marketplace';
import { markMarketplaceStale } from '@/lib/marketplace/marketplaceChanges';
import { formatDate } from '@/lib/utils/formatRelativeTime';

export type OwnItemState = 'active' | 'pending' | 'rejected' | 'reserved' | 'draft' | 'sold' | 'expired';

/** Where the member's own item stands. A refused item is a draft with a reason. */
export function ownItemState(item: Pick<MarketplaceListingItem, 'status' | 'moderation_status'>): OwnItemState {
  if (item.status === 'draft') return item.moderation_status === 'rejected' ? 'rejected' : 'draft';
  if (item.status === 'reserved' || item.status === 'sold' || item.status === 'expired') return item.status;
  return item.moderation_status === 'pending' ? 'pending' : 'active';
}

export interface OwnItemActions {
  markGone: (item: MarketplaceListingItem) => void;
  renew: (item: MarketplaceListingItem) => void;
  remove: (item: MarketplaceListingItem) => void;
  busyId: number | null;
  confirmDialog: ReactElement;
}

/** What an owner can do with an item, on the item itself and in My listings. */
export function useOwnItemActions(onChanged: (itemId: number, removed: boolean) => void): OwnItemActions {
  const { t } = useTranslation(['marketplace', 'common']);
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const [busyId, setBusyId] = useState<number | null>(null);
  const busy = useRef(false);

  const run = useCallback(async (item: MarketplaceListingItem, action: () => Promise<void>, failed: string, removed = false) => {
    if (busy.current) return;
    busy.current = true;
    setBusyId(item.id);
    try {
      await action();
      markMarketplaceStale();
      onChanged(item.id, removed);
    } catch (err) {
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, failed), variant: 'danger' });
    } finally {
      busy.current = false;
      setBusyId(null);
    }
  }, [onChanged, showToast, t]);

  const markGone = (item: MarketplaceListingItem) => confirm({
    title: t('owner.goneTitle'),
    message: t('owner.goneMessage'),
    confirmLabel: t('owner.markGone'),
    cancelLabel: t('common:buttons.cancel'),
    confirmTestID: 'marketplace-confirm-gone',
    onConfirm: () => run(item, async () => {
      await markMarketplaceListingGone(item.id);
      showToast({ title: t('owner.goneDone'), variant: 'success' });
    }, t('owner.goneFailed')),
  });

  const renew = (item: MarketplaceListingItem) => void run(item, async () => {
    const response = await renewMarketplaceListing(item.id);
    // The server says so when the item has to wait for a moderator again.
    const notice = typeof response?.meta?.notice === 'string' ? response.meta.notice : null;
    const until = response?.data?.expires_at;
    showToast({
      title: t('owner.renewed'),
      description: notice ?? (until ? t('detail.onShowUntil', { date: formatDate(until) }) : undefined),
      variant: 'success',
    });
  }, t('owner.renewFailed'));

  const remove = (item: MarketplaceListingItem) => confirm({
    title: t('owner.deleteTitle'),
    message: t('owner.deleteMessage'),
    confirmLabel: t('common:buttons.delete'),
    cancelLabel: t('common:buttons.cancel'),
    confirmTestID: 'marketplace-confirm-delete',
    variant: 'danger',
    onConfirm: () => run(item, async () => {
      await deleteMarketplaceListing(item.id);
      showToast({ title: t('owner.deleted'), variant: 'success' });
    }, t('owner.deleteFailed'), true),
  });

  return { markGone, renew, remove, busyId, confirmDialog };
}
