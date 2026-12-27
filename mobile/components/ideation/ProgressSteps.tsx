// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Ionicons } from '@/components/ui/Icon';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';

/** How far something has come, top to bottom: ticks for what is behind, bold for now, grey for what follows. */
export default function ProgressSteps({ steps, current, note, testID }: {
  steps: string[];
  current: number;
  note?: string | null;
  testID?: string;
}) {
  const { t } = useTranslation('ideation');
  const theme = useTheme();
  const primary = usePrimaryColor();
  return (
    <View className="gap-3" testID={testID}>
      <View>
        {steps.map((step, index) => {
          const isDone = index < current;
          const isNow = index === current;
          const isLast = index === steps.length - 1;
          return (
            <View
              key={step}
              className="flex-row gap-3"
              accessible
              accessibilityLabel={[step, isDone ? t('progress.done') : isNow ? t('progress.current') : null].filter(Boolean).join(', ')}
            >
              <View className="items-center" style={{ width: 20 }}>
                <View className="items-center justify-center">
                  {/* As tall as one line of the words beside it, at every text size, so the dot stays level with them. */}
                  <Text className="text-sm leading-6">{' '}</Text>
                  <View style={{ position: 'absolute' }}>
                    {isDone ? <Ionicons name="checkmark-circle" size={20} color={theme.success} /> : (
                      <View style={isNow
                        ? { width: 14, height: 14, borderRadius: 7, backgroundColor: primary }
                        : { width: 10, height: 10, borderRadius: 5, borderWidth: 2, borderColor: theme.textMuted }}
                      />
                    )}
                  </View>
                </View>
                {isLast ? null : <View style={{ flex: 1, width: 2, minHeight: 6, backgroundColor: isDone ? theme.success : theme.border }} />}
              </View>
              <Text
                className={`min-w-0 flex-1 text-sm leading-6 ${isNow ? 'font-bold' : ''} ${isLast ? '' : 'pb-1.5'}`}
                style={{ color: isNow ? theme.text : theme.textSecondary }}
              >
                {step}
              </Text>
            </View>
          );
        })}
      </View>
      {note ? <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{note}</Text> : null}
    </View>
  );
}
