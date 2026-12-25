// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useState } from 'react';
import { Image, Text, View } from 'react-native';
import { Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import NativePressable from '@/components/ui/NativePressable';
import { authenticatedMediaRequest } from '@/lib/api/client';
import { useTheme } from '@/lib/hooks/useTheme';

export type PhotoSource = { uri: string; headers?: Record<string, string> };

/** A photo in a message needs the member's sign-in; one still being sent is on this phone. */
export function usePhotoSource(path: string, isLocal: boolean) {
  const [source, setSource] = useState<PhotoSource | null>(isLocal ? { uri: path } : null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setFailed(false);
    if (isLocal) {
      setSource({ uri: path });
      return undefined;
    }
    let active = true;
    setSource(null);
    // Asked again on every try: the usual reason a photo stops loading is an expired sign-in.
    authenticatedMediaRequest(path)
      .then((request) => { if (active) setSource(request); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [attempt, isLocal, path]);

  return {
    source,
    failed,
    attempt,
    onError: () => setFailed(true),
    retry: () => setAttempt((current) => current + 1),
  };
}

/** The picture in the bubble. Tapping opens it; one that did not load says so and can be retried. */
export default function MessagePhoto({
  path,
  isLocal,
  label,
  onOpen,
  onLongPress,
}: {
  path: string;
  isLocal: boolean;
  label: string;
  onOpen: () => void;
  onLongPress?: () => void;
}) {
  const { t } = useTranslation('messages');
  const theme = useTheme();
  const { source, failed, attempt, onError, retry } = usePhotoSource(path, isLocal);
  const box = { width: 180, height: 132, backgroundColor: theme.bg };

  if (failed) {
    return (
      // Grows with large text, so the words and the button stay inside it.
      <View
        testID="message-photo-failed"
        className="items-center justify-center gap-1 rounded-panel-inner px-2 py-2"
        style={{ width: box.width, minHeight: box.height, backgroundColor: box.backgroundColor }}
      >
        <Ionicons name="image-outline" size={20} color={theme.textSecondary} />
        <Text className="text-center text-xs" style={{ color: theme.text }}>{t('thread.photo.loadFailed')}</Text>
        <HeroButton size="sm" variant="secondary" accessibilityLabel={t('thread.photo.retry')} onPress={retry}>
          <HeroButton.Label>{t('thread.photo.retry')}</HeroButton.Label>
        </HeroButton>
      </View>
    );
  }
  return (
    <NativePressable accessibilityLabel={label} onPress={onOpen} onLongPress={onLongPress} disabled={isLocal} className="overflow-hidden rounded-panel-inner">
      {source ? (
        <Image key={attempt} source={source} style={box} resizeMode="cover" onError={onError} />
      ) : (
        <View className="items-center justify-center" style={box}><Spinner size="sm" /></View>
      )}
    </NativePressable>
  );
}
