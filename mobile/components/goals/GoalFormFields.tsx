// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useState } from 'react';
import { Platform, Text, View } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { useTranslation } from 'react-i18next';

import { formatDueDay } from '@/components/groups/GroupTaskDueDateField';
import { SettingsSection, SwitchRow } from '@/components/settings/SettingsList';
import ChoiceChips, { toOptions } from '@/components/ui/ChoiceChips';
import { Ionicons } from '@/components/ui/Icon';
import Input from '@/components/ui/Input';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { CHECKIN_FREQUENCIES, isTargetInvalid, type GoalFormValues } from '@/lib/goals/goalForm';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { dateToDay, dayFromToday, dayToDate } from '@/lib/polls/pollForm';

/** The fields of a goal, the same when it is made and when it is changed. */
export default function GoalFormFields({ values, onChange, disabled }: {
  values: GoalFormValues;
  onChange: (change: Partial<GoalFormValues>) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation(['goals', 'common']);
  const theme = useTheme();
  const primary = usePrimaryColor();
  const [pickerOpen, setPickerOpen] = useState(false);
  const shownDay = values.deadline ? formatDueDay(values.deadline) : t('form.noDueDate');
  const startDay = values.deadline || dayFromToday(30);

  return (
    <View className="gap-4">
      <Input
        label={t('form.titleLabel')}
        placeholder={t('form.titlePlaceholder')}
        placeholderTextColor={theme.textMuted}
        value={values.title}
        onChangeText={(title) => onChange({ title })}
        editable={!disabled}
        maxLength={255}
        containerClassName="mb-0"
        testID="goal-title"
      />
      <Input
        label={t('form.descriptionLabel')}
        style={{ minHeight: 82, textAlignVertical: 'top' }}
        placeholder={t('form.descriptionPlaceholder')}
        placeholderTextColor={theme.textMuted}
        value={values.description}
        onChangeText={(description) => onChange({ description })}
        editable={!disabled}
        multiline
        containerClassName="mb-0"
        testID="goal-description"
      />
      <Input
        label={t('form.targetLabel')}
        placeholder={t('form.targetPlaceholder')}
        placeholderTextColor={theme.textMuted}
        value={values.targetValue}
        onChangeText={(targetValue) => onChange({ targetValue })}
        editable={!disabled}
        keyboardType="decimal-pad"
        helper={t('form.targetHelp')}
        error={isTargetInvalid(values) ? t('form.targetInvalid') : undefined}
        containerClassName="mb-0"
        testID="goal-target"
      />
      <View className="gap-2">
        <Text className="text-sm font-semibold" style={{ color: theme.text }}>{t('form.dueDateLabel')}</Text>
        <HeroButton
          testID="goal-due-date"
          variant="secondary"
          isDisabled={disabled}
          onPress={() => setPickerOpen((open) => !open)}
          accessibilityLabel={`${t('form.dueDateLabel')}: ${shownDay}`}
        >
          <Ionicons name="calendar-outline" size={18} color={primary} />
          <HeroButton.Label>{shownDay}</HeroButton.Label>
        </HeroButton>
        {pickerOpen && !disabled ? (
          <>
            <DateTimePicker
              testID="goal-due-date-picker"
              value={dayToDate(startDay)}
              mode="date"
              minimumDate={dayToDate([startDay, dayFromToday(0)].sort()[0])}
              onChange={(event, date) => {
                if (Platform.OS !== 'ios') setPickerOpen(false);
                if (event.type === 'set' && date) onChange({ deadline: dateToDay(date) });
              }}
            />
            {/* iOS sends no change until the wheel moves: Done keeps the date on screen. */}
            {Platform.OS === 'ios' ? (
              <HeroButton variant="ghost" onPress={() => { onChange({ deadline: startDay }); setPickerOpen(false); }}>
                <HeroButton.Label>{t('common:buttons.done')}</HeroButton.Label>
              </HeroButton>
            ) : null}
          </>
        ) : null}
        {values.deadline ? (
          <HeroButton variant="ghost" isDisabled={disabled} onPress={() => { setPickerOpen(false); onChange({ deadline: '' }); }} testID="goal-due-date-clear">
            <HeroButton.Label>{t('form.clearDueDate')}</HeroButton.Label>
          </HeroButton>
        ) : null}
      </View>
      <ChoiceChips
        label={t('form.checkins')}
        options={toOptions(CHECKIN_FREQUENCIES, (frequency) => t(`frequency.${frequency}`)).map((option) => ({ ...option, disabled }))}
        selected={values.checkinFrequency}
        onSelect={(frequency) => { if (frequency) onChange({ checkinFrequency: frequency }); }}
        testID="goal-checkins"
      />
      <SettingsSection>
        <SwitchRow
          label={t('form.makePublic')}
          description={t('form.makePublicHelp')}
          value={values.isPublic}
          onToggle={() => onChange({ isPublic: !values.isPublic })}
          disabled={disabled}
        />
      </SettingsSection>
    </View>
  );
}
