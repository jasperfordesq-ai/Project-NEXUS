// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useAppToast } from '@/components/ui/AppToast';
import { useConfirm } from '@/components/ui/useConfirm';
import { describeApiError } from '@/lib/api/describeApiError';
import { getSavedCoverMessage, saveCoverMessage } from '@/lib/api/jobs';

/** The cover message the member keeps for jobs, read each time it is wanted, and how to delete it. */
export function useSavedMessage(isWanted: boolean) {
  const { t } = useTranslation(['jobs', 'common']);
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const [text, setText] = useState<string | null>(null);
  const [state, setState] = useState<'loading' | 'loaded' | 'error'>('loaded');
  const request = useRef(0);

  const load = useCallback(async () => {
    const id = ++request.current;
    setState('loading');
    try {
      const answer = await getSavedCoverMessage();
      if (request.current !== id) return;
      setText(answer);
      setState('loaded');
    } catch {
      // What was read before still counts: unknown is not the same as nothing kept.
      if (request.current === id) setState('error');
    }
  }, []);

  useEffect(() => {
    if (!isWanted) return undefined;
    void load();
    return () => { request.current += 1; };
  }, [isWanted, load]);

  function askToDelete() {
    confirm({
      title: t('saved_profile.deleteTitle'),
      message: t('saved_profile.deleteMessage'),
      confirmLabel: t('common:buttons.delete'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      onConfirm: async () => {
        try {
          await saveCoverMessage('');
          setText(null);
          showToast({ title: t('saved_profile.deleted'), variant: 'success' });
        } catch (err) {
          showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('common:errors.generic')), variant: 'danger' });
        }
      },
    });
  }

  return { text, state, retry: load, askToDelete, confirmDialog };
}
