// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import {
  clearCreationDraft,
  loadCreationDraft,
  saveCreationDraft,
  type CreationDraftScope,
} from '@/lib/creationDraftStore';
import type { ItemForm } from './itemForm';

/**
 * Keeps an item that has not been published yet, so a closed app does not lose the text. Photos are
 * not kept: the phone may clear their copies at any time. `scope` is null when there is nothing to
 * keep (an edit, or nobody signed in).
 */
export function useUnfinishedItem({ scope, form, isDirty, onRestore }: {
  scope: CreationDraftScope | null;
  form: ItemForm;
  isDirty: boolean;
  onRestore: (form: Partial<ItemForm>) => void;
}) {
  const [hasLoaded, setHasLoaded] = useState(false);
  const [isRestored, setIsRestored] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);
  const latest = useRef({ scope, form, isDirty, onRestore });
  latest.current = { scope, form, isDirty, onRestore };
  const isFinished = useRef(false);
  const isMounted = useRef(true);

  useEffect(() => {
    isMounted.current = true;
    return () => { isMounted.current = false; };
  }, []);

  const save = useCallback(async () => {
    const current = latest.current;
    if (!current.scope || !current.isDirty || isFinished.current) return;
    const isSaved = await saveCreationDraft(current.scope, current.form);
    if (isMounted.current) setHasFailed(!isSaved);
  }, []);

  /** Published, or thrown away: forget it and keep no more. False when the phone could not. */
  const forget = useCallback(async (): Promise<boolean> => {
    isFinished.current = true;
    const current = latest.current.scope;
    return current ? clearCreationDraft(current) : true;
  }, []);

  useEffect(() => {
    if (!latest.current.scope) return undefined;
    let isCurrent = true;
    void loadCreationDraft<Partial<ItemForm>>(latest.current.scope).then((draft) => {
      if (!isCurrent) return;
      // Whatever was typed while this was loading is newer.
      if (typeof draft?.title === 'string' && !latest.current.isDirty) {
        latest.current.onRestore(draft);
        setIsRestored(true);
      }
      setHasLoaded(true);
    });
    return () => { isCurrent = false; };
  }, []);

  useEffect(() => {
    if (!hasLoaded || isFinished.current) return undefined;
    const timer = setTimeout(() => {
      if (isDirty) void save();
      else if (latest.current.scope) void clearCreationDraft(latest.current.scope);
    }, 400);
    return () => clearTimeout(timer);
  }, [form, hasLoaded, isDirty, save]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') void save();
    });
    return () => subscription.remove();
  }, [save]);

  return { isRestored, hasFailed, forget, dismiss: () => setIsRestored(false) };
}
