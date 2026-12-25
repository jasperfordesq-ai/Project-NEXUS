// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import BottomSheet from '@/components/ui/BottomSheet';
import { Choice } from '@/components/ui/ChoiceStrip';
import { Ionicons } from '@/components/ui/Icon';
import NativePressable from '@/components/ui/NativePressable';
import { useTheme } from '@/lib/hooks/useTheme';

export interface GroupSection<K extends string> {
  key: K;
  label: string;
  icon: ComponentProps<typeof Ionicons>['name'];
  /** Always in the strip; the others are listed under More. */
  main?: boolean;
}

/** The group page's sections: the main ones side by side, the rest behind More. */
export default function GroupSectionStrip<K extends string>({ sections, selected, onSelect }: {
  sections: readonly GroupSection<K>[];
  selected: K;
  onSelect: (key: K) => void;
}) {
  const { t } = useTranslation('groups');
  const theme = useTheme();
  const [showMore, setShowMore] = useState(false);
  const scrollRef = useRef<ScrollView>(null);
  const offsets = useRef(new Map<K, number>());
  const reveal = useCallback((key: K) => {
    const x = offsets.current.get(key);
    if (x !== undefined) scrollRef.current?.scrollTo({ x: Math.max(0, x - 64), animated: true });
  }, []);
  useEffect(() => { reveal(selected); }, [reveal, selected]);

  const rest = sections.filter((section) => !section.main);
  // A section opened from More joins the strip while it is open, so the strip always shows where you are.
  const shown = sections.filter((section) => section.main || section.key === selected || rest.length === 1);

  if (sections.length < 2) return null;

  return (
    <>
      <ScrollView
        ref={scrollRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        testID="group-sections"
        style={{ flexGrow: 0 }}
        contentContainerStyle={{ gap: 8, paddingHorizontal: 16, paddingBottom: 12 }}
      >
        {shown.map((section) => (
          <View
            key={section.key}
            testID={`group-tab-slot-${section.key}`}
            onLayout={(event) => {
              offsets.current.set(section.key, event.nativeEvent.layout.x);
              if (section.key === selected) reveal(section.key);
            }}
          >
            <Choice
              label={section.label}
              selected={section.key === selected}
              onPress={() => onSelect(section.key)}
              testID={`group-tab-${section.key}`}
            />
          </View>
        ))}
        {rest.length > 1 ? (
          <Choice
            label={t('detail.tabs.more')}
            icon="chevron-down-outline"
            selected={false}
            onPress={() => setShowMore(true)}
            testID="group-tab-more"
          />
        ) : null}
      </ScrollView>

      {/* Not the shared ActionSheet: up to twelve rows do not fit a small screen, and it does not scroll. */}
      <BottomSheet visible={showMore} onClose={() => setShowMore(false)} title={t('detail.moreSections')} scrollable>
        {rest.map((section) => {
          const chosen = section.key === selected;
          return (
            <NativePressable
              key={section.key}
              feedback="highlight"
              accessibilityLabel={section.label}
              accessibilityState={{ selected: chosen }}
              testID={`group-more-${section.key}`}
              onPress={() => {
                setShowMore(false);
                onSelect(section.key);
              }}
            >
              <View className="flex-row items-center gap-3 py-2" style={{ minHeight: 52 }}>
                <Ionicons name={section.icon} size={22} color={theme.text} />
                <Text className="min-w-0 flex-1 text-base font-medium" style={{ color: theme.text }}>{section.label}</Text>
                {chosen ? <Ionicons name="checkmark" size={20} color={theme.text} /> : null}
              </View>
            </NativePressable>
          );
        })}
      </BottomSheet>
    </>
  );
}
