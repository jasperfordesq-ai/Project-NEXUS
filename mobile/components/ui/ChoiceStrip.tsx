// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { ComponentProps, ReactNode } from 'react';
import { ScrollView, View } from 'react-native';

import AccentIcon from '@/components/ui/AccentIcon';
import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { useTheme } from '@/lib/hooks/useTheme';

/** One row of choices, of which one is chosen, that scrolls sideways when it does not fit. */
export function ChoiceStrip({ label, children, trailing }: {
  label: string;
  children: ReactNode;
  /** Shown in the same row, but not one of the choices. */
  trailing?: ReactNode;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ gap: 8, paddingHorizontal: 16 }}
    >
      <View accessibilityRole="radiogroup" accessibilityLabel={label} className="flex-row gap-2">
        {children}
      </View>
      {trailing}
    </ScrollView>
  );
}

export function Choice({ label, icon, selected, busy, onPress, testID }: {
  label: string;
  icon?: ComponentProps<typeof Ionicons>['name'];
  selected: boolean;
  busy?: boolean;
  onPress: () => void;
  testID?: string;
}) {
  const theme = useTheme();
  return (
    <HeroButton
      size="sm"
      variant={selected ? 'primary' : 'secondary'}
      onPress={onPress}
      isDisabled={busy}
      testID={testID}
      accessibilityLabel={label}
      accessibilityState={{ selected, busy }}
      style={{ minHeight: 48 }}
    >
      {icon ? (selected ? <AccentIcon name={icon} size={15} /> : <Ionicons name={icon} size={15} color={theme.textMuted} />) : null}
      <HeroButton.Label>{label}</HeroButton.Label>
    </HeroButton>
  );
}
