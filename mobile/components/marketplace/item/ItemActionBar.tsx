// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { ComponentProps } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { Spinner } from 'heroui-native';

import AccentIcon from '@/components/ui/AccentIcon';
import { Ionicons } from '@/components/ui/Icon';
import { Button } from '@/components/ui/NativeButton';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { useBottomInset } from '@/lib/ui/rootInsets';

export interface ItemBarAction {
  label: string;
  icon: ComponentProps<typeof Ionicons>['name'];
  onPress: () => void;
  isBusy?: boolean;
  testID: string;
}

/** The bar at the foot of an item: the one thing to do with it, and a message beside it. */
export default function ItemActionBar({ main, second }: { main: ItemBarAction | null; second: ItemBarAction | null }) {
  const theme = useTheme();
  const primary = usePrimaryColor();
  // In a modal the safe area's bottom is 0 on Android; the bar clears the system bar itself.
  const bottomInset = useBottomInset();
  const { fontScale, width } = useWindowDimensions();
  const actions = [main, second].filter((action): action is ItemBarAction => action !== null);
  if (actions.length === 0) return null;
  // As on an event: about sixteen letters each before two buttons side by side break their words.
  const isStacked = fontScale > 1.15 || width < 360 || actions.some(({ label }) => label.length > 16);

  return (
    <View
      testID="marketplace-detail-footer"
      className={isStacked ? 'gap-3' : 'flex-row gap-3'}
      style={{
        backgroundColor: theme.bg, borderTopWidth: 1, borderTopColor: theme.border,
        paddingHorizontal: 16, paddingTop: 12, paddingBottom: Math.max(16, bottomInset + 12),
      }}
    >
      {actions.map((action, index) => {
        const isMain = index === 0;
        return (
          <Button
            key={action.testID}
            testID={action.testID}
            style={isStacked ? undefined : { flex: 1 }}
            variant={isMain ? 'primary' : 'secondary'}
            isDisabled={action.isBusy}
            accessibilityLabel={action.label}
            accessibilityState={{ busy: Boolean(action.isBusy) }}
            onPress={action.onPress}
          >
            {action.isBusy ? <Spinner size="sm" />
              : isMain ? <AccentIcon name={action.icon} size={18} />
                : <Ionicons name={action.icon} size={18} color={primary} />}
            <Button.Label>{action.label}</Button.Label>
          </Button>
        );
      })}
    </View>
  );
}
