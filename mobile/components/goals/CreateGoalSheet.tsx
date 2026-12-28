// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * The goal form, as a bottom sheet.
 *
 * 🔴 Reproduced on the emulator on 2026-09-09 after the owner reported it as "completely
 * malfunctioning": with the keyboard up, the lower fields and both buttons were off screen
 * and nothing could scroll to them. The sheet is `scrollable` and its actions live in the
 * sticky footer, which stays above the keyboard however far the form is scrolled.
 *
 * What is typed is kept on the phone until it is posted or thrown away.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';

import GoalFormFields from '@/components/goals/GoalFormFields';
import GoalSheetFooter from '@/components/goals/GoalSheetFooter';
import { useAppToast } from '@/components/ui/AppToast';
import BottomSheet from '@/components/ui/BottomSheet';
import DraftStorageWarning from '@/components/ui/DraftStorageWarning';
import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { describeApiError } from '@/lib/api/describeApiError';
import { createGoal, createGoalFromTemplate, type Goal, type GoalTemplate } from '@/lib/api/goals';
import { clearCreationDraft, loadCreationDraft, saveCreationDraft, type CreationDraftScope } from '@/lib/creationDraftStore';
import { completeGoalCreationOperation, reserveGoalCreationOperation } from '@/lib/goalCreationOperation';
import {
  canSubmitGoal, emptyGoalForm, formToInput, isGoalFormChanged, restoreGoalForm, templateToForm, type GoalFormValues,
} from '@/lib/goals/goalForm';
import { usePrimaryColor } from '@/lib/hooks/useTenant';

const EMPTY = emptyGoalForm();

export default function CreateGoalSheet({ visible, template, onCreated, onCancel, onUseTemplate, onDraftStateChange, onDraftRestored, draftScope, discardVersion }: {
  visible: boolean;
  /** The template just chosen. A new object each time, so the same one can be chosen twice. */
  template: { chosen: GoalTemplate } | null;
  onCreated: (goal: Goal) => void;
  onCancel: () => void;
  onUseTemplate: () => void;
  onDraftStateChange: (state: { isDirty: boolean; isSaving: boolean }) => void;
  onDraftRestored: () => void;
  draftScope: CreationDraftScope;
  discardVersion: number;
}) {
  const { t } = useTranslation(['goals', 'common']);
  const primary = usePrimaryColor();
  const { show: showToast } = useAppToast();
  const [values, setValues] = useState<GoalFormValues>(EMPTY);
  const [submitting, setSubmitting] = useState(false);
  const [draftStorageFailed, setDraftStorageFailed] = useState(false);
  const submittingRef = useRef(false);
  const mountedRef = useRef(true);
  const draftHydratedRef = useRef(false);
  const draftEditedRef = useRef(false);
  const draftSaveEnabledRef = useRef(false);
  const initialDiscardRef = useRef(true);
  const screenFocusedRef = useRef(false);
  const onDraftRestoredRef = useRef(onDraftRestored);
  const valuesRef = useRef(values);
  valuesRef.current = values;
  const isDirty = isGoalFormChanged(
    { ...values, title: values.title.trim(), description: values.description.trim(), targetValue: values.targetValue.trim() }, EMPTY,
  );

  const change = useCallback((next: Partial<GoalFormValues>) => {
    draftEditedRef.current = true;
    draftSaveEnabledRef.current = true;
    setValues((current) => ({ ...current, ...next }));
  }, []);

  useEffect(() => () => { mountedRef.current = false; }, []);
  useFocusEffect(useCallback(() => {
    screenFocusedRef.current = true;
    return () => { screenFocusedRef.current = false; };
  }, []));
  useEffect(() => { onDraftRestoredRef.current = onDraftRestored; }, [onDraftRestored]);

  useEffect(() => {
    if (template) change(templateToForm(template.chosen));
  }, [change, template]);

  const persistDraft = useCallback(async () => {
    const saved = await saveCreationDraft(draftScope, valuesRef.current);
    if (mountedRef.current) setDraftStorageFailed(!saved);
    return saved;
  }, [draftScope]);
  const clearDraft = useCallback(async () => {
    const cleared = await clearCreationDraft(draftScope);
    if (mountedRef.current) setDraftStorageFailed(!cleared);
    return cleared;
  }, [draftScope]);

  useEffect(() => {
    let active = true;
    setDraftStorageFailed(false);
    void loadCreationDraft<unknown>(draftScope).then((stored) => {
      const restored = restoreGoalForm(stored);
      if (!active || draftEditedRef.current || !restored) return;
      if (!restored.title.trim() && !restored.description.trim() && !restored.targetValue.trim()) return;
      setValues(restored);
      draftSaveEnabledRef.current = true;
      onDraftRestoredRef.current();
    }).finally(() => {
      if (active) draftHydratedRef.current = true;
    });
    return () => { active = false; };
  }, [draftScope]);

  useEffect(() => {
    onDraftStateChange({ isDirty, isSaving: submitting });
  }, [isDirty, onDraftStateChange, submitting]);
  useEffect(() => {
    if (initialDiscardRef.current) {
      initialDiscardRef.current = false;
      return;
    }
    draftEditedRef.current = true;
    draftSaveEnabledRef.current = false;
    setValues(EMPTY);
  }, [discardVersion, draftScope]);

  useEffect(() => {
    if (!draftHydratedRef.current) return;
    const timer = setTimeout(() => {
      if (isDirty && draftSaveEnabledRef.current && screenFocusedRef.current) void persistDraft();
      else if (!isDirty) void clearDraft();
    }, 400);
    return () => clearTimeout(timer);
  }, [clearDraft, draftScope, isDirty, persistDraft, values]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active' && screenFocusedRef.current && draftHydratedRef.current && draftSaveEnabledRef.current && isDirty) {
        void persistDraft();
      }
    });
    return () => subscription.remove();
  }, [draftScope, isDirty, persistDraft]);

  async function handleSubmit() {
    if (submittingRef.current || !canSubmitGoal(values)) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const input = formToInput(values);
      const { templateId } = values;
      const operation = await reserveGoalCreationOperation(JSON.stringify(templateId ? ['template', templateId, input] : ['goal', input]));
      const result = templateId
        ? await createGoalFromTemplate(templateId, input, operation.key)
        : await createGoal(input, operation.key);
      draftSaveEnabledRef.current = false;
      const cleared = await clearDraft();
      if (!cleared) {
        draftSaveEnabledRef.current = true;
        showToast({ title: t('common:draftStorage.title'), description: t('common:draftStorage.message'), variant: 'warning' });
        return;
      }
      await completeGoalCreationOperation(operation);
      if (!mountedRef.current) return;
      onCreated(result.data);
      setValues(EMPTY);
    } catch (err) {
      if (!mountedRef.current) return;
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('create.error')), variant: 'danger' });
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setSubmitting(false);
    }
  }

  return (
    <BottomSheet
      visible={visible}
      onClose={onCancel}
      snapPoints={['75%', '92%']}
      title={t('create.title')}
      scrollable
      dismissible={!isDirty && !submitting}
      testID="goal-composer"
      footer={<GoalSheetFooter label={t('create.submit')} isBusy={submitting} isDisabled={!canSubmitGoal(values)} onCancel={onCancel} onSubmit={() => void handleSubmit()} testID="goal-composer" />}
    >
      <View className="gap-4 py-3">
        <DraftStorageWarning visible={draftStorageFailed} testID="goal-draft-storage-warning" />
        {/* Only while there is nothing to lose: a template replaces what the form holds. */}
        {!isDirty ? (
          <HeroButton variant="secondary" onPress={onUseTemplate} testID="goal-use-template">
            <Ionicons name="sparkles-outline" size={16} color={primary} />
            <HeroButton.Label>{t('templates.open')}</HeroButton.Label>
          </HeroButton>
        ) : null}
        <GoalFormFields values={values} onChange={change} disabled={submitting} />
      </View>
    </BottomSheet>
  );
}
