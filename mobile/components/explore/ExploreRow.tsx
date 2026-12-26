// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, View } from 'react-native';
import { router } from 'expo-router';

import Avatar from '@/components/ui/Avatar';
import CategoryLabel from '@/components/ui/CategoryLabel';
import { Ionicons } from '@/components/ui/Icon';
import ItemCover from '@/components/ui/ItemCover';
import NativePressable from '@/components/ui/NativePressable';
import RemoteImage from '@/components/ui/RemoteImage';
import type { ExploreRowModel } from '@/lib/explore/exploreSections';
import { useTheme } from '@/lib/hooks/useTheme';
import { bandColours } from '@/lib/theme/itemColours';
import { useColourScheme } from '@/lib/theme/useItemColours';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';

const TILE = 56;
const TILE_STYLE = { width: TILE, height: TILE, borderRadius: 12 } as const;

/** One listing, event, group or post: what it is, and the few facts that help a member choose. */
export default function ExploreRow({ row, colour, divided }: { row: ExploreRowModel; colour: string; divided: boolean }) {
  const theme = useTheme();
  return (
    // One button, so a screen reader reads its label and nothing inside it.
    <NativePressable
      className="w-full"
      testID={`explore-row-${row.key}`}
      accessibilityLabel={row.spoken}
      onPress={() => router.push(row.href)}
      feedback="highlight"
    >
      <View
        className="flex-row items-start gap-3 p-3"
        style={divided ? { borderTopWidth: 1, borderTopColor: theme.borderSubtle } : undefined}
      >
        <Visual row={row} colour={colour} />
        <View className="min-w-0 flex-1 gap-0.5">
          {row.label ? (
            <View className="mb-0.5 flex-row"><CategoryLabel label={row.label} colour={colour} icon={row.icon} /></View>
          ) : null}
          <Text className="text-base font-bold leading-6" style={{ color: theme.text }} numberOfLines={2}>{row.title}</Text>
          {row.facts.map((fact) => (
            <View key={`${fact.icon ?? ''}${fact.text}`} className="flex-row items-start gap-1.5">
              {fact.icon ? <Ionicons name={fact.icon} size={14} color={theme.textMuted} style={{ marginTop: 3 }} /> : null}
              <Text
                className={fact.strong ? 'min-w-0 flex-1 text-sm font-semibold leading-5' : 'min-w-0 flex-1 text-sm leading-5'}
                style={{ color: fact.strong ? theme.text : theme.textSecondary }}
                // A time is never cut short: half a time is worse than none.
                numberOfLines={fact.strong ? undefined : 2}
              >
                {fact.text}
              </Text>
            </View>
          ))}
        </View>
      </View>
    </NativePressable>
  );
}

function Visual({ row, colour }: { row: ExploreRowModel; colour: string }) {
  const band = bandColours(colour, useColourScheme());

  if (row.day) {
    return (
      <View className="items-center rounded-xl px-1 py-1" style={{ minWidth: TILE, backgroundColor: band.background }} testID="explore-row-day">
        {row.day.weekday ? <Text className="text-xs" style={{ color: band.text }}>{row.day.weekday}</Text> : null}
        <Text className="text-xl font-bold" style={{ color: band.text }}>{row.day.day}</Text>
        {row.day.month ? <Text className="text-xs font-semibold" style={{ color: band.text }}>{row.day.month}</Text> : null}
      </View>
    );
  }

  if (row.author) {
    return (
      <View className="items-center" style={{ width: TILE }}>
        <Avatar uri={row.author.avatar} name={row.author.name} size={48} decorative />
      </View>
    );
  }

  const cover = <ItemCover colour={colour} icon={row.icon} size="sm" style={TILE_STYLE} testID="explore-row-cover" />;
  const photo = resolveImageUrl(row.image);
  return photo ? <RemoteImage uri={photo} style={TILE_STYLE} fallback={cover} testID="explore-row-photo" /> : cover;
}
