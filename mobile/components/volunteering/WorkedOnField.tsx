// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/** The day the volunteering was done: today or earlier, picked rather than typed. */

import { useState } from 'react';
import { Platform, Text, View } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { useTranslation } from 'react-i18next';

import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { dateLocale } from '@/lib/utils/dateLocale';
import { parseDay } from '@/lib/volunteering/format';

function toDay(date: Date): string {
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export default function WorkedOnField({ value, onChange, disabled = false }: {
  /** `YYYY-MM-DD`. */
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation(['volunteering', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const [pickerOpen, setPickerOpen] = useState(false);
  const date = parseDay(value) ?? new Date();
  const shown = date.toLocaleDateString(dateLocale(), { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });

  return (
    <View className="gap-1.5">
      <Text className="text-sm font-semibold" style={{ color: theme.text }}>{t('hoursDateLabel')}</Text>
      <HeroButton
        testID="volunteering-hours-date"
        variant="secondary"
        isDisabled={disabled}
        onPress={() => setPickerOpen((open) => !open)}
        accessibilityLabel={`${t('hoursDateLabel')}: ${shown}`}
      >
        <Ionicons name="calendar-outline" size={18} color={primary} />
        <HeroButton.Label>{shown}</HeroButton.Label>
      </HeroButton>
      {pickerOpen && !disabled ? (
        <>
          <DateTimePicker
            testID="volunteering-hours-date-picker"
            value={date}
            mode="date"
            maximumDate={new Date()}
            onChange={(event, picked) => {
              if (Platform.OS !== 'ios') setPickerOpen(false);
              if (event.type === 'set' && picked) onChange(toDay(picked));
            }}
          />
          {Platform.OS === 'ios' ? (
            <HeroButton variant="ghost" onPress={() => setPickerOpen(false)}>
              <HeroButton.Label>{t('common:buttons.done')}</HeroButton.Label>
            </HeroButton>
          ) : null}
        </>
      ) : null}
    </View>
  );
}
