// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback } from 'react';
import { BackHandler, Platform, Text, View, useWindowDimensions } from 'react-native';
import { router, useFocusEffect, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';

import Avatar from '@/components/ui/Avatar';
import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import NativePressable from '@/components/ui/NativePressable';
import { useTheme } from '@/lib/hooks/useTheme';
import { CHROME_MAX_FONT_SCALE } from '@/lib/ui/textScale';

const FALLBACK_HREF: Href = '/(tabs)/messages';

/**
 * The open conversation's one header: Back, the other member, and what they are doing now.
 * AppTopBar and a card under it named them twice and took a fifth of the screen.
 */
export default function ThreadHeader({
  name,
  avatarUrl,
  isOnline,
  isTyping,
  onOpenProfile,
}: {
  name: string;
  avatarUrl: string | null;
  isOnline: boolean;
  isTyping: boolean;
  /** Absent until the server has named the other member. */
  onOpenProfile?: () => void;
}) {
  const { t } = useTranslation(['messages', 'common']);
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();

  // The same Back as AppTopBar, including Android's own, and only while this screen is focused:
  // see the note there (audit 2026-09-06, F10).
  const goBack = useCallback(() => {
    if (typeof router.canGoBack === 'function' && router.canGoBack()) router.back();
    else router.replace(FALLBACK_HREF);
  }, []);
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== 'android') return undefined;
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        goBack();
        return true;
      });
      return () => subscription.remove();
    }, [goBack]),
  );

  const status = isTyping ? t('thread.typing', { name }) : isOnline ? t('thread.online') : null;
  const person = (
    <View className="flex-row items-center gap-3 pr-2" style={{ minHeight: 48 }}>
      <Avatar uri={avatarUrl} name={name} size={36} showOnline={isOnline} decorative />
      <View className="min-w-0 flex-1">
        <Text
          key={`name-${fontScale}`}
          testID="thread-header-name"
          accessibilityRole="header"
          className="text-base font-semibold"
          style={{ color: theme.text }}
          numberOfLines={1}
          maxFontSizeMultiplier={CHROME_MAX_FONT_SCALE}
        >
          {name}
        </Text>
        {status ? (
          <Text
            key={`status-${fontScale}`}
            testID="thread-header-status"
            className="text-xs"
            style={{ color: theme.textSecondary }}
            numberOfLines={1}
            maxFontSizeMultiplier={CHROME_MAX_FONT_SCALE}
          >
            {status}
          </Text>
        ) : null}
      </View>
    </View>
  );

  return (
    <View testID="thread-header" className="flex-row items-center gap-1 border-b border-border/50 px-2 py-1" style={{ minHeight: 56, backgroundColor: theme.bg }}>
      <HeroButton isIconOnly variant="ghost" accessibilityLabel={t('common:back')} onPress={goBack}>
        <Ionicons name="arrow-back-outline" size={22} color={theme.text} />
      </HeroButton>
      <View className="min-w-0 flex-1">
        {onOpenProfile ? (
          <NativePressable
            feedback="highlight"
            className="rounded-panel-inner"
            accessibilityLabel={[t('thread.viewProfile', { name }), isOnline ? t('thread.online') : null].filter(Boolean).join(', ')}
            onPress={onOpenProfile}
          >
            {person}
          </NativePressable>
        ) : person}
      </View>
    </View>
  );
}
