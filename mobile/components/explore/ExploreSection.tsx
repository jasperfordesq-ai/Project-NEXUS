// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Card as HeroCard } from 'heroui-native';

import ExploreRow from '@/components/explore/ExploreRow';
import Avatar from '@/components/ui/Avatar';
import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import NativePressable from '@/components/ui/NativePressable';
import type { ExplorePersonModel, ExploreRowModel, ExploreSectionModel } from '@/lib/explore/exploreSections';
import { useTheme } from '@/lib/hooks/useTheme';

/** One kind of thing: its heading, a way to all of them, and the first few. */
export default function ExploreSection({ section, showAll, colourOf }: {
  section: ExploreSectionModel;
  /** Everything the server sent, once a member has chosen this kind. */
  showAll: boolean;
  colourOf: (row: ExploreRowModel) => string;
}) {
  const { t } = useTranslation(['explore', 'endorsements']);
  const theme = useTheme();
  const title = t(`sections.${section.key}`);
  const seeAll = t(section.seeAllLabel ?? 'seeAll');
  const limit = showAll ? undefined : section.shortList;

  return (
    <View className="gap-1" testID={`explore-section-${section.key}`}>
      {/* Wraps: beside a long heading (Irish, German, or large text) the button takes its own line. */}
      <View className="flex-row flex-wrap items-center justify-between gap-x-2 px-4">
        <Text accessibilityRole="header" className="min-w-0 shrink text-lg font-bold" style={{ color: theme.text }}>{title}</Text>
        <HeroButton
          size="sm"
          variant="ghost"
          // The button's own padding would set its words in from the edge of the rows below.
          className="-mr-3"
          testID={`explore-see-all-${section.key}`}
          onPress={() => router.push(section.seeAll)}
          accessibilityLabel={section.seeAllLabel ? seeAll : t('seeAllOf', { section: title })}
          style={{ minHeight: 48 }}
        >
          <HeroButton.Label style={{ color: theme.textSecondary }}>{seeAll}</HeroButton.Label>
          <Ionicons name="chevron-forward-outline" size={16} color={theme.textMuted} />
        </HeroButton>
      </View>

      {section.people ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 4, paddingHorizontal: 12 }}>
          {section.people.slice(0, limit).map((person) => <Person key={person.key} person={person} />)}
        </ScrollView>
      ) : (
        <HeroCard
          variant="default"
          // p-0: the Card's own padding would come on top of each row's.
          className="mx-4 overflow-hidden rounded-panel p-0"
          style={{ borderWidth: 1, borderColor: theme.borderSubtle }}
        >
          {section.rows.slice(0, limit).map((row, index) => (
            <ExploreRow key={row.key} row={row} colour={colourOf(row)} divided={index > 0} />
          ))}
        </HeroCard>
      )}
    </View>
  );
}

function Person({ person }: { person: ExplorePersonModel }) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  return (
    <NativePressable
      testID={`explore-person-${person.key}`}
      accessibilityLabel={person.spoken}
      onPress={() => router.push(person.href)}
      feedback="highlight"
      style={{ width: 104 * Math.min(Math.max(fontScale, 1), 1.6), borderRadius: 16 }}
    >
      <View className="items-center gap-1 px-1 py-2">
        {/* In a box of its own: Avatar keeps to the start of its parent. */}
        <View><Avatar uri={person.avatar} name={person.name} size={56} decorative /></View>
        <Text className="text-center text-sm font-semibold leading-5" style={{ color: theme.text }} numberOfLines={2}>{person.name}</Text>
        {person.detail ? (
          <Text className="text-center text-xs leading-4" style={{ color: theme.textSecondary }} numberOfLines={2}>{person.detail}</Text>
        ) : null}
      </View>
    </NativePressable>
  );
}
