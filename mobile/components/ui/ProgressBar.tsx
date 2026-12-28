// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { View } from 'react-native';

import { useTheme } from '@/lib/hooks/useTheme';

export default function ProgressBar({ percent, color, label }: { percent: number; color: string; label: string }) {
  const theme = useTheme();
  return (
    <View
      className="h-2.5 overflow-hidden rounded-full"
      style={{ backgroundColor: theme.border }}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: percent }}
    >
      <View className="h-2.5 rounded-full" style={{ width: `${percent}%`, backgroundColor: color }} />
    </View>
  );
}
