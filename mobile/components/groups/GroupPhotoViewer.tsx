// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useState } from 'react';
import { Modal, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { Spinner } from 'heroui-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ResumableZoom } from 'react-native-zoom-toolkit';
import { useTranslation } from 'react-i18next';

import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { useGroupMediaSource } from '@/lib/groups/groupMediaSource';

/* The same black surround and white controls as the app's other photo viewers. */
const ON_BLACK = '#FFFFFF';
const CONTROL = { backgroundColor: 'rgba(255,255,255,0.14)' };

interface GroupPhoto {
  url: string;
  /** What a screen reader says for the picture. */
  label: string;
  caption?: string | null;
}

/** A gallery photo, full screen, inside the app: it needs the member's sign-in, which a browser does not have. */
export default function GroupPhotoViewer({ photo, onClose }: { photo: GroupPhoto | null; onClose: () => void }) {
  return (
    <Modal visible={photo !== null} animationType="fade" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      {photo ? <OpenPhoto key={photo.url} photo={photo} onClose={onClose} /> : null}
    </Modal>
  );
}

function OpenPhoto({ photo, onClose }: { photo: GroupPhoto; onClose: () => void }) {
  const { t } = useTranslation(['groups', 'messages']);
  const [attempt, setAttempt] = useState(0);
  const { source, failed } = useGroupMediaSource(photo.url, attempt);
  const [failedAttempt, setFailedAttempt] = useState<number | null>(null);
  const [canvas, setCanvas] = useState({ width: 0, height: 0 });

  return (
    // A Modal is its own window, so the pinch needs its own gesture root.
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: '#000' }}>
      <SafeAreaView testID="group-photo-viewer" style={{ flex: 1 }} accessibilityViewIsModal>
        <View className="flex-row px-3 py-2">
          <HeroButton isIconOnly variant="secondary" onPress={onClose} accessibilityLabel={t('messages:thread.photo.close')} style={CONTROL}>
            <Ionicons name="close" size={22} color={ON_BLACK} />
          </HeroButton>
        </View>
        <View
          testID="group-photo-canvas"
          className="items-center justify-center overflow-hidden"
          style={{ flex: 1 }}
          onLayout={({ nativeEvent: { layout } }) => setCanvas({ width: layout.width, height: layout.height })}
        >
          {failed || failedAttempt === attempt ? (
            <View className="items-center gap-3 px-6">
              <Text accessibilityRole="alert" className="text-center text-sm" style={{ color: ON_BLACK }}>{t('messages:thread.photo.loadFailed')}</Text>
              <HeroButton variant="secondary" onPress={() => setAttempt((value) => value + 1)}>
                <HeroButton.Label>{t('messages:thread.photo.retry')}</HeroButton.Label>
              </HeroButton>
            </View>
          ) : source && canvas.width > 0 ? (
            <ResumableZoom key={[attempt, canvas.width, canvas.height].join(':')} maxScale={5}>
              <Image
                testID="group-photo-image"
                source={source}
                style={canvas}
                contentFit="contain"
                onError={() => setFailedAttempt(attempt)}
                accessible
                accessibilityRole="image"
                accessibilityLabel={photo.label}
              />
            </ResumableZoom>
          ) : <Spinner color={ON_BLACK} />}
        </View>
        {photo.caption ? (
          // The picture's own label already says the caption.
          <Text className="px-5 py-3 text-center text-sm" style={{ color: ON_BLACK }} accessibilityElementsHidden importantForAccessibility="no">
            {photo.caption}
          </Text>
        ) : null}
      </SafeAreaView>
    </GestureHandlerRootView>
  );
}
