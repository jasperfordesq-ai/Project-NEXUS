// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { ComponentProps } from 'react';
import { View } from 'react-native';
import { Text } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { Ionicons } from '@/components/ui/Icon';
import Input from '@/components/ui/Input';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import RemoteImage from '@/components/ui/RemoteImage';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';

/** A photo description's limit, as the API's `max:255`. */
const ALT_MAX = 255;

export interface ItemPhoto {
  key: string;
  /** Saved on the server already. */
  id?: number;
  uri: string;
  alt: string;
}

/** The item's photos in the order people see them. The first is the cover. */
export default function ItemPhotos({ photos, max, onChange, onAdd }: {
  photos: ItemPhoto[];
  max: number;
  onChange: (photos: ItemPhoto[]) => void;
  onAdd: () => void;
}) {
  const { t } = useTranslation('marketplace');
  const theme = useTheme();
  const primary = usePrimaryColor();

  function move(from: number, to: number) {
    const next = [...photos];
    next.splice(to, 0, ...next.splice(from, 1));
    onChange(next);
  }

  return (
    <View className="gap-3">
      <HeroButton variant="secondary" onPress={onAdd} testID="marketplace-add-photos">
        <Ionicons name="images-outline" size={16} color={primary} />
        <HeroButton.Label>{t('forms.addImages')}</HeroButton.Label>
      </HeroButton>
      {photos.length === 0 ? null : (
        <>
          <Text className="text-xs leading-5" style={{ color: theme.textSecondary }}>
            {t('forms.photosCount', { current: photos.length, max })} · {t('forms.imageAltHint')}
          </Text>
          {photos.map((photo, index) => {
            const number = index + 1;
            return (
              <View key={photo.key} className="gap-2 rounded-panel-inner p-3" style={{ borderWidth: 1, borderColor: theme.border }}>
                <View className="flex-row flex-wrap items-center gap-2">
                  <RemoteImage
                    uri={photo.uri}
                    accessibilityLabel={photo.alt.trim() || t('forms.imageAlt', { number })}
                    style={{ width: 80, height: 80, borderRadius: 12 }}
                  />
                  {index === 0 ? (
                    <Text className="text-sm font-bold" style={{ color: theme.text }}>{t('forms.coverImage')}</Text>
                  ) : (
                    <HeroButton
                      size="sm"
                      variant="secondary"
                      style={{ minHeight: 44 }}
                      onPress={() => move(index, 0)}
                      accessibilityLabel={`${t('forms.makeCover')}: ${t('forms.imageAlt', { number })}`}
                      testID={`marketplace-photo-cover-${number}`}
                    >
                      <HeroButton.Label>{t('forms.makeCover')}</HeroButton.Label>
                    </HeroButton>
                  )}
                  <View className="flex-1 flex-row justify-end gap-1">
                    {photos.length > 1 ? (
                      <>
                        <PhotoButton icon="arrow-up-outline" color={primary} label={t('forms.moveEarlier', { number })} isDisabled={index === 0} onPress={() => move(index, index - 1)} />
                        <PhotoButton icon="arrow-down-outline" color={primary} label={t('forms.moveLater', { number })} isDisabled={number === photos.length} onPress={() => move(index, index + 1)} />
                      </>
                    ) : null}
                    <PhotoButton icon="trash-outline" color={theme.error} label={t('forms.removeImage')} onPress={() => onChange(photos.filter((item) => item !== photo))} />
                  </View>
                </View>
                <Input
                  label={t('forms.imageAltLabel', { number })}
                  accessibilityLabel={t('forms.imageAltLabel', { number })}
                  value={photo.alt}
                  onChangeText={(alt) => onChange(photos.map((item) => (item === photo ? { ...photo, alt } : item)))}
                  placeholder={t('forms.imageAltPlaceholder')}
                  maxLength={ALT_MAX}
                />
              </View>
            );
          })}
        </>
      )}
    </View>
  );
}

function PhotoButton({ icon, color, label, isDisabled, onPress }: {
  icon: ComponentProps<typeof Ionicons>['name'];
  color: string;
  label: string;
  isDisabled?: boolean;
  onPress: () => void;
}) {
  return (
    <HeroButton isIconOnly variant="ghost" style={{ minWidth: 44, minHeight: 44 }} accessibilityLabel={label} isDisabled={isDisabled} onPress={onPress}>
      <Ionicons name={icon} size={18} color={color} />
    </HeroButton>
  );
}
