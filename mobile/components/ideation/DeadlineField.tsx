// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import EventDateTimeField from '@/components/events/EventDateTimeField';
import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';

/** What a new time starts at: people read "5 pm" as a deadline more often than midnight. */
const FIRST_TIME = '17:00';

/**
 * When ideas or votes close: a day, and a time if the organiser wants one.
 *
 * 🔴 The value is what the community's own clock says (`YYYY-MM-DD`, or `YYYY-MM-DDTHH:mm`), never
 * a time on this phone. The server reads it on that clock, and a day alone as the end of the day.
 */
export default function DeadlineField({ label, value, onChange, error, timezone, firstDay, disabled = false, testID }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  timezone: string;
  firstDay?: string;
  disabled?: boolean;
  testID: string;
}) {
  const { t } = useTranslation('ideation');
  const theme = useTheme();
  const primary = usePrimaryColor();
  const hasTime = value.includes('T');

  return (
    <View className="gap-2">
      <EventDateTimeField
        dateLabel={label}
        timeLabel={t('create.timeLabel')}
        value={value}
        dateOnly={!hasTime}
        firstDay={firstDay}
        disabled={disabled}
        error={error}
        onChange={onChange}
        testID={testID}
      />
      {value ? (
        <>
          <Text className="text-xs leading-4" style={{ color: theme.textSecondary }}>
            {hasTime ? t('create.communityTime', { timezone }) : t('create.endOfDay')}
          </Text>
          <View className="flex-row flex-wrap gap-2">
            {hasTime ? null : (
              <HeroButton size="sm" variant="secondary" isDisabled={disabled} onPress={() => onChange(`${value}T${FIRST_TIME}`)} testID={`${testID}-add-time`} style={{ minHeight: 48 }}>
                <Ionicons name="time-outline" size={16} color={primary} />
                <HeroButton.Label>{t('create.addTime')}</HeroButton.Label>
              </HeroButton>
            )}
            <HeroButton size="sm" variant="ghost" isDisabled={disabled} onPress={() => onChange('')} testID={`${testID}-clear`} style={{ minHeight: 48 }}>
              <HeroButton.Label>{t('create.clearDate')}</HeroButton.Label>
            </HeroButton>
          </View>
        </>
      ) : null}
    </View>
  );
}
