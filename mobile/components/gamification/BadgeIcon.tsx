// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text } from 'react-native';

import { Ionicons } from '@/components/ui/Icon';
import { badgeEmoji, badgeIconName } from '@/lib/gamification/badgeIcon';

/**
 * A badge's own picture. Decoration: the badge's name is always written beside it.
 *
 * 🔴 Every badge used to show the same ribbon, because an emoji is not an icon name.
 */
export default function BadgeIcon({ icon, size, color }: { icon: string | null | undefined; size: number; color: string }) {
  const emoji = badgeEmoji(icon);
  if (!emoji) return <Ionicons name={badgeIconName(icon)} size={size} color={color} />;
  return (
    <Text
      allowFontScaling={false}
      style={{ fontSize: size, lineHeight: Math.round(size * 1.3) }}
      accessibilityElementsHidden
      importantForAccessibility="no"
    >
      {emoji}
    </Text>
  );
}
