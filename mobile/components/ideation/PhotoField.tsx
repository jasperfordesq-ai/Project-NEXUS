// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useState } from 'react';
import { Text, View } from 'react-native';
import { Spinner } from 'heroui-native';
import * as ImagePicker from 'expo-image-picker';
import { useTranslation } from 'react-i18next';

import { useAppToast } from '@/components/ui/AppToast';
import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import RemoteImage from '@/components/ui/RemoteImage';
import { describeApiError } from '@/lib/api/describeApiError';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { prepareImageForUpload } from '@/lib/media/prepareImageForUpload';

/** A photo from the phone, made small enough to send, and turned into a kind the server takes. */
export default function PhotoField({ uri, onPick, onRemove, onPreparing, disabled = false }: {
  /** What is chosen now, or what is saved already. */
  uri: string | null;
  onPick: (uri: string) => void;
  /** Left out where a saved photo can be replaced but not taken away. */
  onRemove?: () => void;
  /** A large photo takes a moment to make ready. Nothing may be sent until it is, or it goes without it. */
  onPreparing?: (isPreparing: boolean) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation('ideation');
  const theme = useTheme();
  const primary = usePrimaryColor();
  const { show: showToast } = useAppToast();

  const [preparing, setPreparing] = useState(false);

  function tellPreparing(value: boolean) {
    setPreparing(value);
    onPreparing?.(value);
  }

  async function pick() {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.85, allowsMultipleSelection: false });
      const asset = result.canceled ? undefined : result.assets?.[0];
      if (!asset?.uri) return;
      tellPreparing(true);
      onPick((await prepareImageForUpload(asset, { convertUnsupportedFormats: true })).uri);
    } catch (error) {
      showToast({ title: t('ideas.photo_failed'), description: describeApiError(error, t('toast.error_generic')), variant: 'danger' });
    } finally {
      tellPreparing(false);
    }
  }

  return (
    <View className="gap-2">
      <Text className="text-sm font-semibold" style={{ color: theme.text }}>{t('ideas.photo_label')}</Text>
      {uri ? (
        <RemoteImage key={uri} uri={uri} style={{ width: '100%', height: 180, borderRadius: 12 }} accessibilityLabel={t('ideas.photo_chosen')} testID="ideation-photo" />
      ) : null}
      <View className="flex-row flex-wrap gap-2">
        <HeroButton variant="secondary" isDisabled={disabled || preparing} accessibilityState={{ busy: preparing, disabled: disabled || preparing }} onPress={() => void pick()} testID="ideation-photo-pick" style={{ flexGrow: 1 }}>
          {preparing ? <Spinner size="sm" /> : <Ionicons name="image-outline" size={18} color={primary} />}
          <HeroButton.Label>{t(uri ? 'ideas.photo_change' : 'ideas.photo_add')}</HeroButton.Label>
        </HeroButton>
        {uri && onRemove ? (
          <HeroButton variant="danger-soft" isDisabled={disabled || preparing} onPress={onRemove} testID="ideation-photo-remove" style={{ flexGrow: 1 }}>
            <Ionicons name="trash-outline" size={18} color={theme.error} />
            <HeroButton.Label>{t('ideas.photo_remove')}</HeroButton.Label>
          </HeroButton>
        ) : null}
      </View>
    </View>
  );
}
