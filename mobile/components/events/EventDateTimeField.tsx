// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useState } from 'react';
import { Platform, Text, View } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { useTranslation } from 'react-i18next';

import { Ionicons } from '@/components/ui/Icon';
import { Button } from '@/components/ui/NativeButton';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { dateLocale } from '@/lib/utils/dateLocale';

type Part = 'date' | 'time';

/** A clock reading with no time zone, held in UTC so that no phone's clock change can move it. */
function toPickerDate(value: string): Date {
  const [day, clock = '09:00'] = value.split('T');
  const parsed = new Date(`${day}T${clock}:00.000Z`);
  return Number.isNaN(parsed.getTime()) ? new Date(`${new Date().toISOString().slice(0, 10)}T09:00:00.000Z`) : parsed;
}

/**
 * A day, or a day and a time, chosen with the phone's own pickers. The value is what the
 * clock on the wall of the venue says (`YYYY-MM-DDTHH:mm`, or `YYYY-MM-DD` for a whole
 * day); which instant that is depends on the event's time zone and is worked out on saving.
 */
export default function EventDateTimeField({ dateLabel, timeLabel, value, startFrom, dateOnly = false, timeOnly = false, firstDay, disabled = false, error, onChange, testID }: {
  dateLabel?: string;
  timeLabel?: string;
  value: string;
  /** Where the picker opens while nothing is chosen yet. */
  startFrom?: string;
  dateOnly?: boolean;
  /** Shows the time alone; the day in the value stays as it is. */
  timeOnly?: boolean;
  /** Earliest day on offer, `YYYY-MM-DD`. */
  firstDay?: string;
  disabled?: boolean;
  error?: string;
  onChange: (value: string) => void;
  testID: string;
}) {
  const { t } = useTranslation(['events', 'common']);
  const theme = useTheme();
  const primary = usePrimaryColor();
  const [open, setOpen] = useState<Part | null>(null);
  const current = toPickerDate(value || startFrom || '');

  function choose(part: Part, date: Date) {
    // Only the part that was asked for changes; the other keeps what it said.
    const iso = date.toISOString();
    const kept = current.toISOString();
    const day = part === 'date' ? iso.slice(0, 10) : kept.slice(0, 10);
    onChange(dateOnly ? day : `${day}T${(part === 'time' ? iso : kept).slice(11, 16)}`);
  }

  const shown: Record<Part, string> = {
    date: value ? current.toLocaleDateString(dateLocale(), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : t('create.notSet'),
    time: value ? current.toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) : t('create.notSet'),
  };
  const parts: { part: Part; label: string; icon: 'calendar-outline' | 'time-outline' }[] = [
    ...(timeOnly ? [] : [{ part: 'date' as const, label: dateLabel ?? '', icon: 'calendar-outline' as const }]),
    ...(dateOnly ? [] : [{ part: 'time' as const, label: timeLabel ?? '', icon: 'time-outline' as const }]),
  ];

  return (
    <View className="gap-2">
      <View className="flex-row flex-wrap gap-3">
        {parts.map(({ part, label, icon }) => (
          <View key={part} className="gap-1" style={{ flexGrow: part === 'date' ? 2 : 1 }}>
            <Text className="text-sm font-semibold" style={{ color: theme.text }}>{label}</Text>
            <Button
              variant="secondary"
              isDisabled={disabled}
              onPress={() => setOpen((now) => (now === part ? null : part))}
              accessibilityLabel={`${label}: ${shown[part]}`}
              testID={`${testID}-${part}`}
            >
              <Ionicons name={icon} size={18} color={primary} />
              <Button.Label>{shown[part]}</Button.Label>
            </Button>
          </View>
        ))}
      </View>
      {error ? <Text accessibilityRole="alert" className="text-sm" style={{ color: theme.error }}>{error}</Text> : null}
      {open && !disabled ? (
        <>
          <DateTimePicker
            value={current}
            mode={open}
            timeZoneName="UTC"
            minimumDate={open === 'date' && firstDay ? toPickerDate(`${firstDay}T00:00`) : undefined}
            onChange={(event, date) => {
              const part = open;
              if (Platform.OS !== 'ios') setOpen(null);
              if (event.type === 'set' && date) choose(part, date);
            }}
            testID={`${testID}-picker`}
          />
          {/* iOS sends no change until the wheel moves: Done keeps what is on screen. */}
          {Platform.OS === 'ios' ? (
            <Button variant="ghost" onPress={() => { choose(open, current); setOpen(null); }}>
              <Button.Label>{t('common:buttons.done')}</Button.Label>
            </Button>
          ) : null}
        </>
      ) : null}
    </View>
  );
}
