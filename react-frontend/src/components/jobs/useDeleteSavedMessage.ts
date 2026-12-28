// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useTranslation } from 'react-i18next';

import { useConfirm } from '@/components/ui/ConfirmDialog';
import { api } from '@/lib/api';
import { logError } from '@/lib/logger';

/** Asks first, then deletes the cover message the member keeps for jobs. Answers whether it is gone. */
export function useDeleteSavedMessage(toast: { success: (message: string) => void; error: (message: string) => void }) {
  const { t } = useTranslation('jobs');
  const confirm = useConfirm();

  return async (): Promise<boolean> => {
    const isSure = await confirm({
      title: t('saved_profile.delete_title'),
      body: t('saved_profile.delete_body'),
      confirmLabel: t('saved_profile.delete_confirm'),
      status: 'danger',
    });
    if (!isSure) return false;
    try {
      const res = await api.put('/v2/jobs/saved-profile', { headline: '', cover_text: '' });
      if (!res.success) throw new Error(res.error);
      toast.success(t('saved_profile.deleted'));
      return true;
    } catch (err) {
      logError('Failed to delete the saved cover message', err);
      toast.error(t('saved_profile.delete_failed'));
      return false;
    }
  };
}
