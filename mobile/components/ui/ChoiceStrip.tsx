// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { createContext, useContext, useEffect, useRef, type ComponentProps, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';

import AccentIcon from '@/components/ui/AccentIcon';
import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { useTheme } from '@/lib/hooks/useTheme';

const SIDE = 16;

type Place = { x: number; width: number };
const ChosenPlaceContext = createContext<(place: Place) => void>(() => undefined);

/** One row of choices, of which one is chosen, that scrolls sideways when it does not fit. */
export function ChoiceStrip({ label, children, trailing }: {
  label: string;
  children: ReactNode;
  /** Shown in the same row, but not one of the choices. */
  trailing?: ReactNode;
}) {
  const strip = useRef<ScrollView>(null);
  const shown = useRef<Place>({ x: 0, width: 0 });
  const chosen = useRef<Place | null>(null);

  // The chosen one is never left off the edge, as when a link opens the last tab.
  function reveal() {
    const place = chosen.current;
    if (!place || !shown.current.width) return;
    const { x, width } = shown.current;
    const end = place.x + place.width + SIDE * 2;
    if (place.x < x) strip.current?.scrollTo({ x: place.x, animated: false });
    else if (end > x + width) strip.current?.scrollTo({ x: end - width, animated: false });
  }

  return (
    <ScrollView
      ref={strip}
      horizontal
      scrollEventThrottle={16}
      onScroll={({ nativeEvent }) => { shown.current.x = nativeEvent.contentOffset.x; }}
      onLayout={({ nativeEvent }) => { shown.current.width = nativeEvent.layout.width; reveal(); }}
      onContentSizeChange={reveal}
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ gap: 8, paddingHorizontal: SIDE }}
    >
      <View accessibilityRole="radiogroup" accessibilityLabel={label} className="flex-row gap-2">
        <ChosenPlaceContext.Provider value={(place) => { chosen.current = place; reveal(); }}>
          {children}
        </ChosenPlaceContext.Provider>
      </View>
      {trailing}
    </ScrollView>
  );
}

export function Choice({ label, icon, selected, busy, onPress, testID }: {
  label: string;
  icon?: ComponentProps<typeof Ionicons>['name'];
  selected: boolean;
  busy?: boolean;
  onPress: () => void;
  testID?: string;
}) {
  const theme = useTheme();
  const tellPlace = useContext(ChosenPlaceContext);
  const place = useRef<Place | null>(null);
  useEffect(() => {
    if (selected && place.current) tellPlace(place.current);
    // Only when it is chosen: the strip hands out a new function each time it is drawn.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);
  return (
    <HeroButton
      onLayout={({ nativeEvent }) => {
        place.current = { x: nativeEvent.layout.x, width: nativeEvent.layout.width };
        if (selected) tellPlace(place.current);
      }}
      size="sm"
      variant={selected ? 'primary' : 'secondary'}
      onPress={onPress}
      isDisabled={busy}
      testID={testID}
      accessibilityLabel={label}
      accessibilityState={{ selected, busy }}
      style={{ minHeight: 48 }}
    >
      {icon ? (selected ? <AccentIcon name={icon} size={15} /> : <Ionicons name={icon} size={15} color={theme.textMuted} />) : null}
      <HeroButton.Label>{label}</HeroButton.Label>
    </HeroButton>
  );
}
