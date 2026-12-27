// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import { useAppToast } from '@/components/ui/AppToast';
import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import { getMarketplaceListing, saveMarketplaceListing, unsaveMarketplaceListing } from '@/lib/api/marketplace';
import * as Haptics from '@/lib/haptics';
import { announceItemSaved } from '@/lib/marketplace/marketplaceChanges';

/**
 * 🔴 Shared by every screen: a second tap while the first is still travelling used to send the
 * opposite request, and whichever landed last decided what the server kept.
 */
let pending: ReadonlySet<number> = new Set();
const listeners = new Set<() => void>();
const readPending = () => pending;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function setPending(itemId: number, isPending: boolean): void {
  const ids = new Set(pending);
  if (isPending) ids.add(itemId);
  else ids.delete(itemId);
  pending = ids;
  listeners.forEach((listener) => listener());
}

export interface MarketplaceSave {
  /** The offer is for an item kept for this member: nobody else can read it. */
  toggleSave: (item: { id: number; is_saved: boolean }, acceptedOfferId?: number | null) => Promise<void>;
  isSaving: (itemId: number) => boolean;
}

/** Save an item, or stop saving it. Lists hear of it through `onItemSaved`. */
export function useMarketplaceSave(): MarketplaceSave {
  const { t } = useTranslation(['marketplace', 'common']);
  const { show } = useAppToast();
  const savingIds = useSyncExternalStore(subscribe, readPending);

  const toggleSave = useCallback(async ({ id, is_saved: wasSaved }: { id: number; is_saved: boolean }, acceptedOfferId: number | null = null) => {
    if (pending.has(id)) return;
    setPending(id, true);
    announceItemSaved(id, !wasSaved);
    try {
      await (wasSaved ? unsaveMarketplaceListing(id) : saveMarketplaceListing(id));
      // Again: a page asked for before the save may have arrived in the meantime.
      announceItemSaved(id, !wasSaved);
      void Haptics.selectionAsync();
    } catch (err) {
      // No answer came back: ask what the server kept before saying that it failed.
      const kept = err instanceof ApiResponseError && err.status === 0
        ? await getMarketplaceListing(id, acceptedOfferId).then(({ data }) => data.is_saved, () => null)
        : null;
      announceItemSaved(id, kept ?? wasSaved);
      if (kept === !wasSaved) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      show({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('common.save_failed')), variant: 'danger' });
    } finally {
      setPending(id, false);
    }
  }, [show, t]);

  const isSaving = useCallback((itemId: number) => savingIds.has(itemId), [savingIds]);
  return { toggleSave, isSaving };
}
