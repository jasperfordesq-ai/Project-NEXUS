// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { ComponentProps, ReactNode } from 'react';
import { Text, View } from 'react-native';
import { Card as HeroCard } from 'heroui-native';

import { Ionicons } from '@/components/ui/Icon';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';

/** What a list says in place of its rows, with the buttons that help. */
export default function ListMessage({ icon, iconColor, title, subtitle, children }: {
  icon: ComponentProps<typeof Ionicons>['name'];
  iconColor?: string;
  title?: string;
  subtitle?: string;
  children?: ReactNode;
}) {
  const primary = usePrimaryColor();
  const theme = useTheme();
  return (
    <HeroCard variant="secondary" className="mx-4 my-4">
      <HeroCard.Body className="items-center gap-3">
        <Ionicons name={icon} size={32} color={iconColor ?? primary} />
        {title ? (
          <Text className="text-center text-[17px] font-semibold" style={{ color: theme.text }}>{title}</Text>
        ) : null}
        {subtitle ? (
          <Text className="text-center text-sm leading-5" style={{ color: theme.textSecondary }}>{subtitle}</Text>
        ) : null}
        {children ? <View className="flex-row flex-wrap justify-center gap-2">{children}</View> : null}
      </HeroCard.Body>
    </HeroCard>
  );
}
