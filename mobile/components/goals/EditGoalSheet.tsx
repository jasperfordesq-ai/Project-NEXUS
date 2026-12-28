// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';

import GoalFormFields from '@/components/goals/GoalFormFields';
import GoalSheetFooter from '@/components/goals/GoalSheetFooter';
import { useAppToast } from '@/components/ui/AppToast';
import BottomSheet from '@/components/ui/BottomSheet';
import { useConfirm } from '@/components/ui/useConfirm';
import { describeApiError } from '@/lib/api/describeApiError';
import { updateGoal, type Goal } from '@/lib/api/goals';
import { canSubmitGoal, formToInput, goalToForm, isGoalFormChanged } from '@/lib/goals/goalForm';

export default function EditGoalSheet({ goal, visible, onClose, onSaved }: {
  goal: Goal;
  visible: boolean;
  onClose: () => void;
  onSaved: (goal: Goal) => void;
}) {
  const { t } = useTranslation(['goals', 'common']);
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const [start, setStart] = useState(() => goalToForm(goal));
  const [values, setValues] = useState(start);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const isDirty = isGoalFormChanged(values, start);

  // Opened afresh each time: what was typed and then cancelled is gone.
  useEffect(() => {
    if (!visible) return;
    const from = goalToForm(goal);
    setStart(from);
    setValues(from);
    // Only on opening: a reload behind the sheet must not wipe what is being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  function requestClose() {
    if (savingRef.current) return;
    if (!isDirty) { onClose(); return; }
    confirm({
      title: t('common:unsavedChanges.title'),
      message: t('common:unsavedChanges.message'),
      confirmLabel: t('common:unsavedChanges.discard'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      onConfirm: onClose,
    });
  }

  async function save() {
    if (savingRef.current || !canSubmitGoal(values)) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const { data } = await updateGoal(goal.id, formToInput(values));
      onSaved(data);
      onClose();
    } catch (err) {
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('updateError')), variant: 'danger' });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <>
      <BottomSheet
        visible={visible}
        onClose={requestClose}
        snapPoints={['75%', '92%']}
        title={t('edit.title')}
        scrollable
        dismissible={!isDirty && !saving}
        testID="goal-edit"
        footer={<GoalSheetFooter label={t('common:buttons.save')} isBusy={saving} isDisabled={!isDirty || !canSubmitGoal(values)} onCancel={requestClose} onSubmit={() => void save()} testID="goal-edit" />}
      >
        <View className="py-3">
          <GoalFormFields values={values} onChange={(change) => setValues((current) => ({ ...current, ...change }))} disabled={saving} />
        </View>
      </BottomSheet>
      {confirmDialog}
    </>
  );
}
