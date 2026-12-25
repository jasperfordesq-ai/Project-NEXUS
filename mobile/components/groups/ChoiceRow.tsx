// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, View } from 'react-native';

import { Button as HeroButton } from '@/components/ui/NativeButton';
import { useTheme } from '@/lib/hooks/useTheme';

/** A few choices, of which one is chosen, on as many lines as they need. */
export default function ChoiceRow<T extends string | number | null>({ label, showLabel = true, options, value, onChange, disabled = false }: {
  label: string;
  /** Off where the choices explain themselves, such as a filter above a list. */
  showLabel?: boolean;
  options: { value: T; label: string; testID?: string }[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  const theme = useTheme();
  return (
    <View className="gap-2">
      {showLabel ? <Text className="text-sm font-semibold" style={{ color: theme.text }}>{label}</Text> : null}
      <View accessibilityRole="radiogroup" accessibilityLabel={label} className="flex-row flex-wrap gap-2">
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <HeroButton
              key={String(option.value)}
              size="sm"
              variant={selected ? 'primary' : 'secondary'}
              isDisabled={disabled}
              testID={option.testID}
              accessibilityState={{ selected, disabled }}
              onPress={() => onChange(option.value)}
            >
              <HeroButton.Label>{option.label}</HeroButton.Label>
            </HeroButton>
          );
        })}
      </View>
    </View>
  );
}
