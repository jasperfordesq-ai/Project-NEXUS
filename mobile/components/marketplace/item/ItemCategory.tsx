// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Text } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import ChoiceChips, { toOptions } from '@/components/ui/ChoiceChips';
import Input from '@/components/ui/Input';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { getMarketplaceCategoryTemplate, type MarketplaceCategoryTemplateField } from '@/lib/api/marketplace';
import type { MarketplaceCategoriesState } from '@/lib/marketplace/useMarketplaceCategories';
import { useTheme } from '@/lib/hooks/useTheme';

/** The extra questions a category asks. */
export function useCategoryQuestions(categoryId: number | null) {
  const [answer, setAnswer] = useState<{ id: number; fields: MarketplaceCategoryTemplateField[] | null } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!categoryId) return undefined;
    let isCurrent = true;
    setAnswer(null);
    getMarketplaceCategoryTemplate(categoryId)
      .then(({ data }) => { if (isCurrent) setAnswer({ id: categoryId, fields: data.fields ?? [] }); })
      .catch(() => { if (isCurrent) setAnswer({ id: categoryId, fields: null }); });
    return () => { isCurrent = false; };
  }, [attempt, categoryId]);

  const known = categoryId && answer?.id === categoryId ? answer : null;
  return {
    fields: known?.fields ?? [],
    isLoading: Boolean(categoryId) && !known,
    hasFailed: Boolean(known) && known?.fields === null,
    reload: () => setAttempt((n) => n + 1),
  };
}

function LoadFailed({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { t } = useTranslation('common');
  const theme = useTheme();
  return (
    <View className="gap-2" accessibilityRole="alert">
      <Text className="text-sm leading-5" style={{ color: theme.error }}>{message}</Text>
      <HeroButton size="sm" variant="secondary" style={{ minHeight: 44 }} onPress={onRetry}>
        <HeroButton.Label>{t('buttons.retry')}</HeroButton.Label>
      </HeroButton>
    </View>
  );
}

export default function ItemCategory({ all: { categories, failed, reload }, categoryId, questions, answers, showMissing, onCategory, onAnswer }: {
  all: MarketplaceCategoriesState;
  categoryId: number | null;
  questions: ReturnType<typeof useCategoryQuestions>;
  answers: Record<string, string>;
  showMissing: boolean;
  onCategory: (id: number | null) => void;
  onAnswer: (key: string, value: string) => void;
}) {
  const { t } = useTranslation('marketplace');
  const theme = useTheme();

  return (
    <View className="gap-4">
      {failed ? <LoadFailed message={t('forms.categoriesLoadFailed')} onRetry={reload} /> : categories.length > 0 ? (
        <ChoiceChips
          label={t('forms.category')}
          options={toOptions(categories.map(({ id }) => String(id)), (id) => categories.find((category) => String(category.id) === id)?.name ?? id)}
          selected={categoryId === null ? null : String(categoryId)}
          onSelect={(id) => onCategory(id ? Number(id) : null)}
          allowDeselect
          testID="marketplace-form-category"
        />
      ) : null}
      {questions.isLoading ? (
        <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('forms.loadingCategoryFields')}</Text>
      ) : null}
      {questions.hasFailed ? <LoadFailed message={t('forms.categoryFieldsLoadFailed')} onRetry={questions.reload} /> : null}
      {questions.fields.map((field) => {
        const label = field.required ? `${field.label} *` : field.label;
        const value = answers[field.key] ?? '';
        const error = showMissing && field.required && !value.trim() ? t('forms.fieldNeeded') : undefined;
        if (field.type === 'select' && field.options?.length) {
          return (
            <View key={field.key} className="gap-2">
              <ChoiceChips
                label={label}
                options={toOptions(field.options, (option) => option)}
                selected={value}
                onSelect={(option) => onAnswer(field.key, option)}
                allowDeselect
              />
              {error ? <Text className="text-xs" style={{ color: theme.error }}>{error}</Text> : null}
            </View>
          );
        }
        return (
          <Input
            key={field.key}
            label={label}
            accessibilityLabel={label}
            value={value}
            onChangeText={(text) => onAnswer(field.key, text)}
            placeholder={t('forms.templateFieldPlaceholder', { field: field.label.toLowerCase() })}
            keyboardType={field.type === 'number' ? 'decimal-pad' : undefined}
            error={error}
          />
        );
      })}
    </View>
  );
}
