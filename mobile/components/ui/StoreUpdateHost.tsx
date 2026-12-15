// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Tells the member when a newer build of the app is live in their store, and offers to
 * open the store page. Gentle and skippable.
 *
 * The three update paths, kept deliberately distinct:
 *
 *   UpdateReadyHost       an over-the-air fix is downloaded and waiting. Restart toast.
 *   StoreUpdateHost       a newer STORE build is live. Gentle toast with "Update".  ← this
 *   UpdateRequiredScreen  the server has refused this build. Blocking, no way out.
 *
 * Restraint is the whole design:
 * - asks the server at most once a day: on start-up and on return to the foreground;
 * - offers each version at most once every 7 days (`DISMISS_FOR_MS`);
 * - never while the blocking screen is up, and never on top of the restart toast (the
 *   waiting fix wins; the store prompt waits for the next check);
 * - never in a development build or Expo Go (`Updates.isEnabled` is false there, the same
 *   guard `UpdateReadyHost` uses), and never on web, where there is no store.
 *
 * `AppToast` has no "closed" callback, so the 7-day pause starts when the prompt is SHOWN.
 * For a member that is the same thing: whether they tap Update or ignore it, they are not
 * asked again about that version for a week.
 */

import { useCallback, useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';
import * as Updates from 'expo-updates';
import { useTranslation } from 'react-i18next';

import { useAppToast } from './AppToast';
import { APP_VERSION, STORAGE_KEYS } from '@/lib/constants';
import { reportException } from '@/lib/observability/report';
import { storage } from '@/lib/storage';
import { updateRequiredStore } from '@/lib/updates/updateRequiredStore';
import { openExternalUrl } from '@/lib/utils/openExternalUrl';
import {
  fetchStoreVersion,
  shouldOfferStoreUpdate,
  type StoreUpdateDismissal,
} from '@/lib/updates/storeVersionCheck';

const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;

function readDismissal(raw: string | null): StoreUpdateDismissal | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === 'object' &&
      typeof (parsed as StoreUpdateDismissal).version === 'string' &&
      typeof (parsed as StoreUpdateDismissal).at === 'number'
    ) {
      return parsed as StoreUpdateDismissal;
    }
  } catch {
    // A corrupt record is treated as "never offered".
  }
  return null;
}

export default function StoreUpdateHost(): null {
  const { t } = useTranslation(['common']);
  const { show } = useAppToast();
  const { isUpdatePending } = Updates.useUpdates();

  // Read inside the async check, so it must not be a stale closure value.
  const updatePending = useRef(isUpdatePending);
  updatePending.current = isUpdatePending;

  const checking = useRef(false);
  const offered = useRef<string | null>(null);

  const check = useCallback(async () => {
    if (!Updates.isEnabled) return;
    if (Platform.OS !== 'android' && Platform.OS !== 'ios') return;
    if (updateRequiredStore.getSnapshot() !== null) return;
    if (checking.current) return;

    checking.current = true;
    try {
      const now = Date.now();
      const lastCheck = Number((await storage.get(STORAGE_KEYS.STORE_UPDATE_LAST_CHECK)) ?? 0);
      if (Number.isFinite(lastCheck) && now - lastCheck < CHECK_EVERY_MS) return;

      // Before the request: a server that keeps failing is then asked once a day, not on
      // every return to the foreground.
      await storage.set(STORAGE_KEYS.STORE_UPDATE_LAST_CHECK, String(now));

      const info = await fetchStoreVersion(Platform.OS);
      const dismissal = readDismissal(await storage.get(STORAGE_KEYS.STORE_UPDATE_DISMISSAL));

      if (!info || !shouldOfferStoreUpdate({ installed: APP_VERSION, info, dismissal, now })) return;
      if (updatePending.current) return;
      if (updateRequiredStore.getSnapshot() !== null) return;
      if (offered.current === info.latestVersion) return;

      offered.current = info.latestVersion;
      const storeUrl = info.storeUrl;

      show({
        title: t('common:storeUpdate.title'),
        description: t('common:storeUpdate.description', { version: info.latestVersion }),
        variant: 'accent',
        duration: 'persistent',
        actionLabel: t('common:storeUpdate.action'),
        onActionPress: () => {
          // The app's one validated way out (F-445). It never throws, so a phone with no
          // store app cannot turn an optional prompt into a crash.
          void openExternalUrl(storeUrl);
        },
      });

      await storage.set(
        STORAGE_KEYS.STORE_UPDATE_DISMISSAL,
        JSON.stringify({ version: info.latestVersion, at: now } satisfies StoreUpdateDismissal),
      );
    } catch (error: unknown) {
      // Storage failures included: the prompt is optional, so it gives up quietly.
      reportException(error, { context: 'store-update-check' }, 'store-update-check-failed');
    } finally {
      checking.current = false;
    }
  }, [show, t]);

  useEffect(() => {
    void check();

    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void check();
    });

    return () => subscription.remove();
  }, [check]);

  return null;
}
