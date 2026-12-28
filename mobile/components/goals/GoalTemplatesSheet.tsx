// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import BottomSheet from '@/components/ui/BottomSheet';
import ChoiceChips, { toOptions } from '@/components/ui/ChoiceChips';
import ErrorState from '@/components/ui/ErrorState';
import { Ionicons } from '@/components/ui/Icon';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { getGoalTemplates, type GoalTemplate } from '@/lib/api/goals';
import { amount } from '@/lib/goals/goalValues';
import { useApi } from '@/lib/hooks/useApi';
import { useTheme } from '@/lib/hooks/useTheme';

/** Ready-made goals. Choosing one fills in the form, where it can still be changed. */
export default function GoalTemplatesSheet({ visible, onClose, onChoose }: {
  visible: boolean;
  onClose: () => void;
  onChoose: (template: GoalTemplate) => void;
}) {
  const { t } = useTranslation(['goals', 'common']);
  const theme = useTheme();
  const [category, setCategory] = useState('');
  const { data, isLoading, error, refresh } = useApi(() => getGoalTemplates(), [], { enabled: visible });
  const templates = data?.data ?? [];
  const categories = [...new Set(templates.map((template) => template.category).filter((value): value is string => Boolean(value)))];
  const shown = category ? templates.filter((template) => template.category === category) : templates;

  return (
    <BottomSheet visible={visible} onClose={onClose} snapPoints={['75%', '92%']} title={t('templates.title')} scrollable testID="goal-templates">
      <View className="gap-4 py-3">
        {isLoading && !data ? <LoadingSpinner /> : error && !data ? (
          <ErrorState title={t('templates.loadError')} subtitle={error} onRetry={refresh} isRetrying={isLoading} />
        ) : templates.length === 0 ? (
          <Text className="py-6 text-center text-sm" style={{ color: theme.textSecondary }}>{t('templates.empty')}</Text>
        ) : (
          <>
            {categories.length > 1 ? (
              <ChoiceChips
                options={[{ value: '', label: t('templates.allCategories') }, ...toOptions(categories, (value) => value)]}
                selected={category}
                onSelect={setCategory}
              />
            ) : null}
            <View>
              {shown.map((template, index) => {
                const target = Number(template.default_target_value ?? template.target_value ?? 0);
                return (
                  <Pressable
                    key={template.id}
                    onPress={() => onChoose(template)}
                    accessibilityRole="button"
                    accessibilityLabel={[template.title, template.description].filter(Boolean).join('. ')}
                    className={`flex-row items-center gap-3 py-3 active:opacity-60${index > 0 ? ' border-t border-border' : ''}`}
                    testID={`goal-template-${template.id}`}
                  >
                    <View className="min-w-0 flex-1 gap-0.5">
                      <Text className="text-base font-semibold" style={{ color: theme.text }}>{template.title}</Text>
                      {template.description ? <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{template.description}</Text> : null}
                      {target > 0 && target !== 100 ? <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('templates.target', { value: amount(target) })}</Text> : null}
                    </View>
                    <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
                  </Pressable>
                );
              })}
            </View>
          </>
        )}
      </View>
    </BottomSheet>
  );
}
