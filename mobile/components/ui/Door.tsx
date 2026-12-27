// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { ComponentProps } from 'react';

import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { useTheme } from '@/lib/hooks/useTheme';

/** A small button that leads to another page, side by side with others in a wrapping row. */
export default function Door({ testID, icon, label, iconOnly = false, onPress }: {
  testID: string;
  icon: ComponentProps<typeof Ionicons>['name'];
  label: string;
  /** For the last door of a row ("More"): the words are only read out. */
  iconOnly?: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    // Shares the row, and takes one of its own when the words need it.
    <HeroButton
      size="sm"
      variant="secondary"
      testID={testID}
      isIconOnly={iconOnly}
      accessibilityLabel={label}
      onPress={onPress}
      style={iconOnly ? { width: 48, height: 48 } : { flexGrow: 1, minHeight: 48 }}
    >
      <Ionicons name={icon} size={iconOnly ? 20 : 15} color={theme.text} />
      {iconOnly ? null : <HeroButton.Label>{label}</HeroButton.Label>}
    </HeroButton>
  );
}
