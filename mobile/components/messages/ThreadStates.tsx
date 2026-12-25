// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { ComponentProps, ReactNode } from 'react';
import { Text, View } from 'react-native';
import { Card as HeroCard } from 'heroui-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import AppTopBar from '@/components/ui/AppTopBar';
import { Ionicons } from '@/components/ui/Icon';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';

/** The screen before there is a conversation to show: loading, refused, or failed. */
export function ThreadShell({ title, backLabel, children }: { title: string; backLabel: string; children: ReactNode }) {
  const theme = useTheme();
  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
      <AppTopBar title={title} backLabel={backLabel} fallbackHref="/(tabs)/messages" />
      <View className="flex-1 items-center justify-center px-6" style={{ flex: 1, backgroundColor: theme.bg }}>{children}</View>
    </SafeAreaView>
  );
}

export function CenteredState({
  icon,
  text,
  children,
  testID,
}: {
  icon: ComponentProps<typeof Ionicons>['name'];
  text: string;
  children?: ReactNode;
  testID?: string;
}) {
  const primary = usePrimaryColor();
  return (
    <HeroCard variant="secondary" className="w-full" testID={testID}>
      <HeroCard.Body className="items-center gap-4 px-5 py-6">
        <Ionicons name={icon} size={34} color={primary} />
        <Text className="text-center text-sm leading-5 text-muted-foreground">{text}</Text>
        {children}
      </HeroCard.Body>
    </HeroCard>
  );
}
