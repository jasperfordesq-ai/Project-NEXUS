// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useState } from 'react';
import { Platform, Text, View } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { useTranslation } from 'react-i18next';

import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { dateToDay, dayFromToday, dayToDate } from '@/lib/polls/pollForm';
import { dateLocale } from '@/lib/utils/dateLocale';

/** A due date is a day, not a moment: read as a moment, it shows as the day before west of Greenwich. */
export function formatDueDay(day: string): string {
  const date = dayToDate(day.slice(0, 10));
  if (Number.isNaN(date.getTime())) return day;
  return date.toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' });
}

export default function GroupTaskDueDateField({ value, onChange, disabled = false }: {
  /** `YYYY-MM-DD`, or empty for no due date. */
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation(['groups', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const [pickerOpen, setPickerOpen] = useState(false);
  const label = t('detail.tasks.dueDateLabel');
  const shown = value ? formatDueDay(value) : t('detail.tasks.noDueDate');
  // An unfinished task saved by an older version can hold a date typed by hand.
  const startDay = value && !Number.isNaN(dayToDate(value).getTime()) ? value : dayFromToday(0);

  return (
    <View className="gap-2">
      <Text className="text-sm font-semibold" style={{ color: theme.text }}>{label}</Text>
      <HeroButton
        testID="group-task-due-date"
        variant="secondary"
        isDisabled={disabled}
        onPress={() => setPickerOpen((open) => !open)}
        accessibilityLabel={`${label}: ${shown}`}
      >
        <Ionicons name="calendar-outline" size={18} color={primary} />
        <HeroButton.Label>{shown}</HeroButton.Label>
      </HeroButton>
      {pickerOpen && !disabled ? (
        <>
          <DateTimePicker
            testID="group-task-due-date-picker"
            value={dayToDate(startDay)}
            mode="date"
            onChange={(event, date) => {
              if (Platform.OS !== 'ios') setPickerOpen(false);
              if (event.type === 'set' && date) onChange(dateToDay(date));
            }}
          />
          {/* iOS sends no change until the wheel moves: Done keeps the date on screen. */}
          {Platform.OS === 'ios' ? (
            <HeroButton variant="ghost" onPress={() => { onChange(startDay); setPickerOpen(false); }}>
              <HeroButton.Label>{t('common:buttons.done')}</HeroButton.Label>
            </HeroButton>
          ) : null}
        </>
      ) : null}
      {value ? (
        <HeroButton variant="ghost" isDisabled={disabled} onPress={() => { setPickerOpen(false); onChange(''); }}>
          <HeroButton.Label>{t('detail.tasks.clearDueDate')}</HeroButton.Label>
        </HeroButton>
      ) : null}
    </View>
  );
}
