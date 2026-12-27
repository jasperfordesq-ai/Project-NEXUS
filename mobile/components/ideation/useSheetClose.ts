// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useRef } from 'react';
import { BackHandler, Platform } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useConfirm } from '@/components/ui/useConfirm';

/**
 * Closing a sheet that holds a form: ask first when something was changed, and never while saving.
 *
 * 🔴 The phone's Back button belongs to the sheet while it is open. A sheet that cannot be swiped
 * away registers no listener of its own, so Back reached the page underneath, which closed and
 * took the words with it. The listener is put back on every render to stay ahead of the page's.
 */
export function useSheetClose({ isDirty, isSaving, onClose }: { isDirty: boolean; isSaving: boolean; onClose: () => void }) {
  const { t } = useTranslation('common');
  const { confirm, confirmDialog, dismiss } = useConfirm();

  function close() {
    if (isSaving) return;
    if (!isDirty) { onClose(); return; }
    confirm({
      title: t('unsavedChanges.title'),
      message: t('unsavedChanges.message'),
      confirmLabel: t('unsavedChanges.discard'),
      cancelLabel: t('buttons.cancel'),
      variant: 'danger',
      confirmTestID: 'sheet-discard',
      onConfirm: onClose,
    });
  }

  const onBack = useRef(close);
  onBack.current = confirmDialog?.props.visible ? dismiss : close;
  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack.current();
      return true;
    });
    return () => subscription.remove();
  });

  return { close, confirmDialog };
}
