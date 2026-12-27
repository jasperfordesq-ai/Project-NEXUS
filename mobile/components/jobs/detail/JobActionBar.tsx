// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { ComponentProps, ReactNode } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';

import AccentIcon from '@/components/ui/AccentIcon';
import { Ionicons } from '@/components/ui/Icon';
import { Button } from '@/components/ui/NativeButton';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { useBottomInset } from '@/lib/ui/rootInsets';

type IconName = ComponentProps<typeof Ionicons>['name'];

export interface JobBarAction {
  label: string;
  icon: IconName;
  onPress: () => void;
  testID: string;
  /** The thing to do now is on the page itself, so this button does not compete with it. */
  isQuiet?: boolean;
}

/** What stands above the buttons: that the member applied, or why nobody can. */
export interface JobBarNote {
  icon: IconName;
  colour: string;
  text: string;
  chip?: ReactNode;
}

/** The bar at the foot of a job: the one thing to do now, and at most one more beside it. */
export default function JobActionBar({ note, main, second }: { note?: JobBarNote | null; main: JobBarAction; second?: JobBarAction | null }) {
  const theme = useTheme();
  const primary = usePrimaryColor();
  // In a modal the safe area's bottom is 0 on Android; the bar clears the system bar itself.
  const bottomInset = useBottomInset();
  const { fontScale, width } = useWindowDimensions();
  const actions = second ? [main, second] : [main];
  // As on an event: about sixteen letters each before two buttons side by side break their words.
  const isStacked = fontScale > 1.15 || width < 360 || actions.some(({ label }) => label.length > 16);

  return (
    <View
      testID="job-detail-footer"
      className="gap-3"
      style={{
        backgroundColor: theme.bg, borderTopWidth: 1, borderTopColor: theme.border,
        paddingHorizontal: 16, paddingTop: 12, paddingBottom: Math.max(16, bottomInset + 12),
      }}
    >
      {note ? (
        <View className="flex-row flex-wrap items-center gap-2" accessibilityLiveRegion="polite">
          <Ionicons name={note.icon} size={20} color={note.colour} />
          <Text className="shrink text-base font-semibold" style={{ color: theme.text }}>{note.text}</Text>
          {note.chip}
        </View>
      ) : null}
      <View className={isStacked ? 'gap-3' : 'flex-row gap-3'}>
        {actions.map((action, index) => {
          // Under a note the button only leads somewhere, so it does not call for attention.
          const isMain = index === 0 && !note && !action.isQuiet;
          return (
            <Button
              key={action.testID}
              testID={action.testID}
              style={isStacked ? undefined : { flex: 1 }}
              variant={isMain ? 'primary' : 'secondary'}
              accessibilityLabel={action.label}
              onPress={action.onPress}
            >
              {isMain ? <AccentIcon name={action.icon} size={18} /> : <Ionicons name={action.icon} size={18} color={primary} />}
              <Button.Label>{action.label}</Button.Label>
            </Button>
          );
        })}
      </View>
    </View>
  );
}
