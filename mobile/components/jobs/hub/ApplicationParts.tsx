// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { ReactNode } from 'react';
import { Text, View } from 'react-native';

import { JobStatusChip } from '@/components/jobs/JobChips';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { useTheme } from '@/lib/hooks/useTheme';

/** An interview or an offer inside an application: what it is, and where it stands in words. */
export function ApplicationPart({ heading, status, label, testID, children }: {
  heading: string; status: string; label: string; testID: string; children: ReactNode;
}) {
  const theme = useTheme();
  return (
    <View testID={testID} className="gap-2 border-t pt-3" style={{ borderColor: theme.borderSubtle }}>
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <Text accessibilityRole="header" className="text-sm font-bold" style={{ color: theme.text }}>{heading}</Text>
        <JobStatusChip status={status} label={label} />
      </View>
      {children}
    </View>
  );
}

export function PartText({ children, strong }: { children: string; strong?: boolean }) {
  const theme = useTheme();
  return <Text selectable className={`text-sm leading-5 ${strong ? 'font-bold' : ''}`} style={{ color: theme.text }}>{children}</Text>;
}

/** Yes and no, side by side while they fit. */
export function AnswerButtons({ accept, decline, title, busy, onAccept, onDecline, testID }: {
  accept: string; decline: string; title: string; busy: string | null;
  /** Left out when it can only be declined. */
  onAccept?: () => void;
  onDecline: () => void; testID: string;
}) {
  return (
    <View className="flex-row flex-wrap gap-2">
      {onAccept ? (
        <HeroButton size="sm" variant="primary" testID={`${testID}-accept`} accessibilityLabel={`${accept}: ${title}`} isDisabled={busy !== null} onPress={onAccept} style={{ minHeight: 48 }}>
          <HeroButton.Label>{accept}</HeroButton.Label>
        </HeroButton>
      ) : null}
      <HeroButton size="sm" variant="danger-soft" testID={`${testID}-decline`} accessibilityLabel={`${decline}: ${title}`} isDisabled={busy !== null} onPress={onDecline} style={{ minHeight: 48 }}>
        <HeroButton.Label>{decline}</HeroButton.Label>
      </HeroButton>
    </View>
  );
}
