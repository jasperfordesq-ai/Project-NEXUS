// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { View } from 'react-native';

import { Button as HeroButton } from '@/components/ui/NativeButton';

/** Two lists behind one page, side by side: bought and sold, sent and received. */
export default function ModeTabs<T extends string>({ options, selected, onSelect }: {
  options: { value: T; label: string }[];
  selected: T;
  onSelect: (value: T) => void;
}) {
  return (
    <View accessibilityRole="tablist" className="flex-row flex-wrap gap-2">
      {options.map(({ value, label }) => (
        <HeroButton
          key={value}
          className="flex-1"
          variant={selected === value ? 'primary' : 'secondary'}
          accessibilityRole="tab"
          accessibilityLabel={label}
          accessibilityState={{ selected: selected === value }}
          onPress={() => onSelect(value)}
          style={{ minHeight: 48, flexBasis: '45%' }}
        >
          <HeroButton.Label>{label}</HeroButton.Label>
        </HeroButton>
      ))}
    </View>
  );
}
