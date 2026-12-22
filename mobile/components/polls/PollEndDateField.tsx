// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/** The day a poll closes: pick one, or remove it. */

import { useState } from 'react';
import { Platform, Text, View } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { useTranslation } from 'react-i18next';

import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { dateToDay, dayFromToday, dayToDate, defaultPollEndDate, lastPollEndDate } from '@/lib/polls/pollForm';
import { dateLocale } from '@/lib/utils/dateLocale';

interface PollEndDateFieldProps {
  /** `YYYY-MM-DD`, or null for no end date. */
  value: string | null;
  onChange: (value: string | null) => void;
  /** Earliest day on offer. Today unless given. */
  firstDay?: string;
  canClear?: boolean;
  disabled?: boolean;
}

export default function PollEndDateField({ value, onChange, firstDay = dayFromToday(0), canClear = true, disabled = false }: PollEndDateFieldProps) {
  const { t } = useTranslation(['home', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const [pickerOpen, setPickerOpen] = useState(false);
  const fallback = [value ?? defaultPollEndDate(), firstDay].sort()[1];
  const shown = value
    ? dayToDate(value).toLocaleDateString(dateLocale(), { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })
    : t('poll.noEndDate');

  return (
    <View className="gap-2">
      <Text className="text-sm font-semibold" style={{ color: theme.text }}>{t('pollsScreen.endDate')}</Text>
      <HeroButton
        testID="poll-end-date"
        variant="secondary"
        isDisabled={disabled}
        onPress={() => setPickerOpen((open) => !open)}
        accessibilityLabel={`${t('pollsScreen.endDate')}: ${shown}`}
      >
        <Ionicons name="calendar-outline" size={18} color={primary} />
        <HeroButton.Label>{shown}</HeroButton.Label>
      </HeroButton>
      {pickerOpen && !disabled ? (
        <>
          <DateTimePicker
            value={dayToDate(fallback)}
            mode="date"
            minimumDate={dayToDate(firstDay)}
            maximumDate={dayToDate(lastPollEndDate())}
            onChange={(event, date) => {
              if (Platform.OS !== 'ios') setPickerOpen(false);
              if (event.type === 'set' && date) onChange(dateToDay(date));
            }}
          />
          {/* iOS sends no change until the wheel moves: Done keeps the date on screen. */}
          {Platform.OS === 'ios' ? (
            <HeroButton variant="ghost" onPress={() => { onChange(fallback); setPickerOpen(false); }}>
              <HeroButton.Label>{t('common:buttons.done')}</HeroButton.Label>
            </HeroButton>
          ) : null}
        </>
      ) : null}
      {value ? <Text className="text-xs leading-4" style={{ color: theme.textSecondary }}>{t('pollsScreen.endDateHelp')}</Text> : null}
      {value && canClear ? (
        <HeroButton variant="ghost" isDisabled={disabled} onPress={() => { setPickerOpen(false); onChange(null); }}>
          <HeroButton.Label>{t('pollsScreen.clearEndDate')}</HeroButton.Label>
        </HeroButton>
      ) : null}
    </View>
  );
}
