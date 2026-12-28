// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Children, Fragment, type ComponentProps, type ReactNode } from 'react';
import { View } from 'react-native';
import { ListGroup, Text } from 'heroui-native';

import { Ionicons } from '@/components/ui/Icon';
import Toggle from '@/components/ui/Toggle';
import { withAlpha } from '@/lib/utils/color';

/**
 * The rows Settings and its subpages are built from. A heading is one word or two and rows
 * explain themselves only where the label cannot, so a page of settings stays a short list.
 */

type IoniconName = ComponentProps<typeof Ionicons>['name'];

export function SettingsSection({ title, children }: { title?: string; children: ReactNode }) {
  const rows = Children.toArray(children);
  if (rows.length === 0) return null;
  return (
    <View className="gap-2">
      {title ? (
        <Text accessibilityRole="header" className="px-1 text-base font-bold text-foreground">{title}</Text>
      ) : null}
      <ListGroup className="overflow-hidden rounded-panel border border-border">
        {rows.map((row, index) => (
          <Fragment key={index}>
            {index > 0 ? <View className="h-px bg-border" /> : null}
            {row}
          </Fragment>
        ))}
      </ListGroup>
    </View>
  );
}

/** A row that opens another page. */
export function LinkRow({ label, description, icon, tone, onPress, testID }: {
  label: string;
  description?: string;
  icon: IoniconName;
  tone: string;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <ListGroup.Item
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={description ? `${label}. ${description}` : label}
      className="active:opacity-60"
      testID={testID}
    >
      <ListGroup.ItemPrefix>
        <View className="h-9 w-9 items-center justify-center rounded-2xl" style={{ backgroundColor: withAlpha(tone, 0.12) }}>
          <Ionicons name={icon} size={18} color={tone} />
        </View>
      </ListGroup.ItemPrefix>
      <ListGroup.ItemContent>
        <ListGroup.ItemTitle>{label}</ListGroup.ItemTitle>
        {description ? <ListGroup.ItemDescription>{description}</ListGroup.ItemDescription> : null}
      </ListGroup.ItemContent>
      <ListGroup.ItemSuffix />
    </ListGroup.Item>
  );
}

/** A switch. The row itself is not pressable: the switch owns the tap and its disabled state. */
export function SwitchRow({ label, description, value, onToggle, disabled = false }: {
  label: string;
  description?: string;
  value: boolean;
  onToggle: () => void;
  disabled?: boolean;
}) {
  return (
    <ListGroup.Item>
      <ListGroup.ItemContent>
        <ListGroup.ItemTitle>{label}</ListGroup.ItemTitle>
        {description ? <ListGroup.ItemDescription>{description}</ListGroup.ItemDescription> : null}
      </ListGroup.ItemContent>
      <ListGroup.ItemSuffix>
        <Toggle value={value} onValueChange={onToggle} disabled={disabled} accessibilityLabel={label} />
      </ListGroup.ItemSuffix>
    </ListGroup.Item>
  );
}

/** A label with its choices underneath, all of them in view. */
export function ChoiceRow({ label, description, children }: { label: string; description?: string; children: ReactNode }) {
  return (
    <View className="gap-2.5 px-4 py-3">
      <View className="gap-0.5">
        <Text className="text-base font-medium text-foreground">{label}</Text>
        {description ? <Text className="text-sm leading-5 text-muted-foreground">{description}</Text> : null}
      </View>
      {children}
    </View>
  );
}

export function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <ListGroup.Item>
      <ListGroup.ItemContent>
        <ListGroup.ItemTitle>{label}</ListGroup.ItemTitle>
      </ListGroup.ItemContent>
      <ListGroup.ItemSuffix>
        <Text className="shrink text-right text-sm text-muted-foreground">{value}</Text>
      </ListGroup.ItemSuffix>
    </ListGroup.Item>
  );
}
