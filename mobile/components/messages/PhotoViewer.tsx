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

import { usePhotoSource } from '@/components/messages/MessagePhoto';
import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { describeApiError } from '@/lib/api/describeApiError';
import type { MessageAttachment } from '@/lib/api/messages';
import { openAuthenticatedMessageMedia } from '@/lib/messageMedia';

/* The same black surround and white controls as the app's other photo viewer. */
const ON_BLACK = '#FFFFFF';
const CONTROL = { backgroundColor: 'rgba(255,255,255,0.14)' };

/**
 * A message's photo, full screen, inside the app. A photo from a conversation used to open only
 * in the phone's share sheet, so looking at one meant handing it to another app.
 */
export default function PhotoViewer({ photo, onClose }: { photo: MessageAttachment | null; onClose: () => void }) {
  return (
    <Modal visible={photo !== null} animationType="fade" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      {photo ? <OpenPhoto key={String(photo.id)} photo={photo} onClose={onClose} /> : null}
    </Modal>
  );
}

function OpenPhoto({ photo, onClose }: { photo: MessageAttachment; onClose: () => void }) {
  const { t } = useTranslation('messages');
  const { source, failed, attempt, onError, retry } = usePhotoSource(photo.url, false);
  const [canvas, setCanvas] = useState({ width: 0, height: 0 });
  const [shareFailure, setShareFailure] = useState<string | null>(null);
  const [isSharing, setIsSharing] = useState(false);
  const description = (photo.alt_text ?? '').trim();

  const share = async () => {
    setIsSharing(true);
    setShareFailure(null);
    try {
      await openAuthenticatedMessageMedia(photo.url, photo.name || t('thread.attachments.file'));
    } catch (err) {
      // Said here: the app's own message line is behind this window.
      setShareFailure(describeApiError(err, t('thread.attachmentOpenFailed')));
    } finally {
      setIsSharing(false);
    }
  };

  return (
    // A Modal is its own window, so the pinch needs its own gesture root.
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: '#000' }}>
      <SafeAreaView testID="photo-viewer" style={{ flex: 1 }} accessibilityViewIsModal>
        <View className="flex-row items-center justify-between px-3 py-2">
          <HeroButton isIconOnly variant="secondary" onPress={onClose} accessibilityLabel={t('thread.photo.close')} style={CONTROL}>
            <Ionicons name="close" size={22} color={ON_BLACK} />
          </HeroButton>
          <HeroButton
            isIconOnly
            variant="secondary"
            isDisabled={isSharing}
            onPress={() => void share()}
            accessibilityLabel={t('thread.photo.share')}
            style={CONTROL}
          >
            <Ionicons name="share-outline" size={20} color={ON_BLACK} />
          </HeroButton>
        </View>
        <View
          testID="photo-viewer-canvas"
          className="items-center justify-center overflow-hidden"
          style={{ flex: 1 }}
          onLayout={({ nativeEvent: { layout } }) => setCanvas({ width: layout.width, height: layout.height })}
        >
          {failed ? (
            <View className="items-center gap-3 px-6">
              <Text accessibilityRole="alert" className="text-center text-sm" style={{ color: ON_BLACK }}>{t('thread.photo.loadFailed')}</Text>
              <HeroButton variant="secondary" onPress={retry}>
                <HeroButton.Label>{t('thread.photo.retry')}</HeroButton.Label>
              </HeroButton>
            </View>
          ) : source && canvas.width > 0 ? (
            <ResumableZoom key={[attempt, canvas.width, canvas.height].join(':')} maxScale={5}>
              <Image
                testID="photo-viewer-image"
                source={source}
                style={canvas}
                contentFit="contain"
                onError={onError}
                accessible
                accessibilityRole="image"
                accessibilityLabel={description || t('thread.photo.title')}
              />
            </ResumableZoom>
          ) : <Spinner color={ON_BLACK} />}
        </View>
        {description || shareFailure ? (
          <View className="gap-1 px-5 py-3">
            {/* The picture's own label already says the description. */}
            {description ? (
              <Text className="text-center text-sm" style={{ color: ON_BLACK }} accessibilityElementsHidden importantForAccessibility="no">
                {description}
              </Text>
            ) : null}
            {shareFailure ? (
              <Text accessibilityRole="alert" accessibilityLiveRegion="polite" className="text-center text-sm" style={{ color: ON_BLACK }}>
                {shareFailure}
              </Text>
            ) : null}
          </View>
        ) : null}
      </SafeAreaView>
    </GestureHandlerRootView>
  );
}
