// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Card as HeroCard } from 'heroui-native';

import { Ionicons } from '@/components/ui/Icon';
import NativePressable from '@/components/ui/NativePressable';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';

type IoniconName = React.ComponentProps<typeof Ionicons>['name'];

/** One block of the event page: a plain bordered card, as on the other redone pages. */
export function EventSection({
  title, icon, right, children, style, testID,
}: {
  title?: string;
  icon?: IoniconName;
  right?: React.ReactNode;
  children?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const theme = useTheme();
  return (
    <HeroCard variant="default" className="rounded-panel p-0" style={[{ borderWidth: 1, borderColor: theme.borderSubtle }, style]} testID={testID}>
      <HeroCard.Body className="gap-3 p-4">
        {title ? <EventSectionTitle title={title} icon={icon} right={right} /> : null}
        {children}
      </HeroCard.Body>
    </HeroCard>
  );
}

export function EventSectionTitle({ title, icon, right }: { title: string; icon?: IoniconName; right?: React.ReactNode }) {
  const theme = useTheme();
  const primary = usePrimaryColor();
  return (
    <View className="flex-row items-center gap-2">
      {icon ? <Ionicons name={icon} size={18} color={primary} /> : null}
      <Text accessibilityRole="header" className="min-w-0 flex-1 text-base font-semibold" style={{ color: theme.text }}>{title}</Text>
      {right}
    </View>
  );
}

/** A row that opens something: at least 48 high, with a chevron, read out as one button. */
export function EventLinkRow({
  icon, leading, title, detail, onPress, accessibilityLabel, trailingIcon = 'chevron-forward', expanded, testID,
}: {
  icon?: IoniconName;
  leading?: React.ReactNode;
  title: string;
  detail?: string | null;
  onPress: () => void;
  accessibilityLabel?: string;
  trailingIcon?: IoniconName;
  expanded?: boolean;
  testID?: string;
}) {
  const theme = useTheme();
  const primary = usePrimaryColor();
  return (
    <NativePressable
      onPress={onPress}
      feedback="highlight"
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? [title, detail].filter(Boolean).join('. ')}
      accessibilityState={expanded === undefined ? undefined : { expanded }}
      testID={testID}
    >
      <View className="flex-row items-center gap-3 py-1" style={{ minHeight: 48 }}>
        {leading ?? (icon ? <Ionicons name={icon} size={20} color={primary} /> : null)}
        <View className="min-w-0 flex-1">
          <Text className="text-base" style={{ color: theme.text }}>{title}</Text>
          {detail ? <Text className="text-sm" style={{ color: theme.textSecondary }}>{detail}</Text> : null}
        </View>
        <Ionicons name={trailingIcon} size={18} color={theme.textMuted} />
      </View>
    </NativePressable>
  );
}
