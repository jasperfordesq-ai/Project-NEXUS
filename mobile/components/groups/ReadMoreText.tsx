// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useState } from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Button as HeroButton } from '@/components/ui/NativeButton';
import { useTheme } from '@/lib/hooks/useTheme';

const LINES = 4;

/** Text that may be long: cut to a few lines only when there is a button to read the rest. */
export default function ReadMoreText({ text, className, selectable = false }: { text: string; className: string; selectable?: boolean }) {
  const { t } = useTranslation(['groups']);
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const isLong = text.length > 200 || text.split('\n').length > LINES;

  return (
    <View>
      <Text selectable={selectable} className={className} style={{ color: theme.textSecondary }} numberOfLines={isLong && !open ? LINES : undefined}>
        {text}
      </Text>
      {isLong ? (
        <HeroButton size="sm" variant="ghost" className="self-start" accessibilityState={{ expanded: open }} onPress={() => setOpen((value) => !value)}>
          <HeroButton.Label>{open ? t('detail.showLess') : t('detail.readMore')}</HeroButton.Label>
        </HeroButton>
      ) : null}
    </View>
  );
}
