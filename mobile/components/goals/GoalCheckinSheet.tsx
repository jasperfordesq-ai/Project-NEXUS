// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';

import GoalSheetFooter from '@/components/goals/GoalSheetFooter';
import { useAppToast } from '@/components/ui/AppToast';
import BottomSheet from '@/components/ui/BottomSheet';
import ChoiceChips, { toOptions } from '@/components/ui/ChoiceChips';
import Input from '@/components/ui/Input';
import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import { createGoalCheckin, getGoalInsights, type Goal, type GoalMood } from '@/lib/api/goals';
import { amount, countsInPercent, goalPercent, goalProgress, goalTarget } from '@/lib/goals/goalValues';
import { useTheme } from '@/lib/hooks/useTheme';
import { parseDecimalInput } from '@/lib/utils/decimal';

const MOODS: readonly GoalMood[] = ['great', 'good', 'okay', 'struggling', 'motivated', 'grateful'];

/** Where the goal stands now, how it feels, and a note. A number typed too high last time is put right here too. */
export default function GoalCheckinSheet({ goal, checkinCount, visible, onClose, onSaved }: {
  goal: Goal;
  /** How many there were before this one, to tell whether an unanswered request arrived. */
  checkinCount: number | null;
  visible: boolean;
  onClose: () => void;
  onSaved: (completed: boolean) => void;
}) {
  const { t } = useTranslation(['goals', 'common']);
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const inPercent = countsInPercent(goal);
  const target = inPercent ? 100 : goalTarget(goal);
  const [reached, setReached] = useState('');
  const [mood, setMood] = useState<GoalMood | ''>('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  useEffect(() => {
    if (!visible) return;
    setReached(String(inPercent ? goalPercent(goal) : Math.min(goalProgress(goal), target)));
    setMood('');
    setNote('');
    // Only on opening: a reload behind the sheet must not wipe what is being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const value = parseDecimalInput(reached);
  const isInvalid = value === null || !Number.isFinite(value) || value < 0 || value > target;

  async function save() {
    if (savingRef.current || isInvalid || value === null) return;
    savingRef.current = true;
    setSaving(true);
    try {
      try {
        await createGoalCheckin(goal.id, {
          progress_percent: (value / target) * 100,
          ...(mood ? { mood } : {}),
          ...(note.trim() ? { note: note.trim() } : {}),
        });
      } catch (err) {
        // No answer is not a refusal: ask whether it arrived before saying it did not.
        const arrived = err instanceof ApiResponseError && err.status === 0 && checkinCount !== null
          && await getGoalInsights(goal.id).then(({ data }) => (data.checkin_count ?? 0) > checkinCount, () => false);
        if (!arrived) throw err;
      }
      onClose();
      onSaved(value >= target);
    } catch (err) {
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('checkin.error')), variant: 'danger' });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      snapPoints={['70%', '92%']}
      title={t('checkin.title')}
      scrollable
      dismissible={!saving}
      testID="goal-checkin"
      footer={<GoalSheetFooter label={t('common:buttons.save')} isBusy={saving} isDisabled={isInvalid} onCancel={onClose} onSubmit={() => void save()} testID="goal-checkin" />}
    >
      <View className="gap-4 py-3">
        <Input
          label={inPercent ? t('checkin.reachedPercent') : t('checkin.reached', { target: amount(target) })}
          value={reached}
          onChangeText={setReached}
          editable={!saving}
          keyboardType="decimal-pad"
          error={isInvalid ? t('checkin.reachedInvalid', { target: amount(target) }) : undefined}
          containerClassName="mb-0"
          testID="goal-checkin-reached"
        />
        <ChoiceChips
          label={t('checkin.mood')}
          options={toOptions(MOODS, (option) => t(`mood.${option}`))}
          selected={mood}
          onSelect={setMood}
          allowDeselect
          testID="goal-checkin-mood"
        />
        <Input
          label={t('checkin.note')}
          style={{ minHeight: 82, textAlignVertical: 'top' }}
          placeholder={t('checkin.notePlaceholder')}
          placeholderTextColor={theme.textMuted}
          value={note}
          onChangeText={setNote}
          editable={!saving}
          multiline
          containerClassName="mb-0"
          testID="goal-checkin-note"
        />
      </View>
    </BottomSheet>
  );
}
