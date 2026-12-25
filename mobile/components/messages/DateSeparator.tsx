// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { View } from 'react-native';

import { Chip } from '@/components/ui/StatusChip';

/** A small centred day chip. Announced as a heading so a screen reader can skip by day. */
export default function DateSeparator({ label }: { label: string }) {
  return (
    <View className="items-center py-1.5" accessibilityRole="header" accessible accessibilityLabel={label}>
      {/* The chip aligns itself to the left unless told otherwise. */}
      <Chip size="sm" variant="soft" color="default" style={{ alignSelf: 'center' }}>
        <Chip.Label>{label}</Chip.Label>
      </Chip>
    </View>
  );
}
