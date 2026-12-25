// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { View } from 'react-native';
import { useTranslation } from 'react-i18next';

import AccentIcon from '@/components/ui/AccentIcon';
import { Button as HeroButton } from '@/components/ui/NativeButton';

/** Floats over the list, so showing it moves nothing. Says how many messages arrived meanwhile. */
export default function JumpToLatest({ visible, unseen, onPress }: { visible: boolean; unseen: number; onPress: () => void }) {
  const { t } = useTranslation('messages');
  if (!visible && unseen === 0) return null;
  const newMessages = unseen > 0 ? t('thread.newMessages', { count: unseen }) : null;
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', right: 12, bottom: 8 }}>
      <HeroButton
        testID="thread-jump-to-latest"
        size="sm"
        variant="primary"
        isIconOnly={!newMessages}
        className="rounded-full"
        accessibilityLabel={[newMessages, t('thread.scrollToLatest')].filter(Boolean).join('. ')}
        onPress={onPress}
      >
        <AccentIcon name="arrow-down" size={18} />
        {newMessages ? <HeroButton.Label>{newMessages}</HeroButton.Label> : null}
      </HeroButton>
    </View>
  );
}
