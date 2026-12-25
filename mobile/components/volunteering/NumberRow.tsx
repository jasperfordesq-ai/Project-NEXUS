// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, View, useWindowDimensions } from 'react-native';
import { Card as HeroCard } from 'heroui-native';

import { useTheme } from '@/lib/hooks/useTheme';

/** Two or three numbers side by side on one low card, or one to a line in large text. */
export default function NumberRow({ numbers, testID }: {
  numbers: readonly { key: string; label: string; value: string }[];
  testID?: string;
}) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.3;
  return (
    <HeroCard variant="default" className="rounded-panel p-0" style={{ borderWidth: 1, borderColor: theme.borderSubtle }}>
      <HeroCard.Body className={`${largeText ? '' : 'flex-row'} gap-3 p-3`} testID={testID}>
        {numbers.map((number) => (
          <View
            key={number.key}
            accessible
            accessibilityLabel={`${number.label}: ${number.value}`}
            className={largeText ? 'flex-row flex-wrap items-baseline justify-between gap-2' : 'min-w-0 flex-1 items-center'}
          >
            <Text className="text-center text-lg font-bold" style={{ color: theme.text }}>{number.value}</Text>
            <Text className="text-center text-xs font-semibold" style={{ color: theme.textSecondary }}>{number.label}</Text>
          </View>
        ))}
      </HeroCard.Body>
    </HeroCard>
  );
}
