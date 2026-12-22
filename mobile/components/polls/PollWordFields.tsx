// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/** Question, description, category and options: shared by a new poll and an edited one. */

import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Ionicons } from '@/components/ui/Icon';
import Input from '@/components/ui/Input';
import TextArea from '@/components/ui/TextArea';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { POLL_LIMITS, type PollFormValues } from '@/lib/polls/pollForm';

interface PollWordFieldsProps {
  values: PollFormValues;
  onChange: (patch: Partial<PollFormValues>) => void;
  disabled?: boolean;
}

export default function PollWordFields({ values, onChange, disabled = false }: PollWordFieldsProps) {
  const { t } = useTranslation('home');
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { options } = values;
  const counter = (text: string, max: number) => t('pollsScreen.charCount', { used: text.length, max });

  return (
    <>
      <Input
        label={t('pollsScreen.questionLabel')}
        value={values.question}
        onChangeText={(question) => onChange({ question })}
        editable={!disabled}
        placeholder={t('pollsScreen.questionPlaceholder')}
        maxLength={POLL_LIMITS.question}
        helper={counter(values.question, POLL_LIMITS.question)}
      />
      <TextArea
        label={t('pollsScreen.descriptionLabel')}
        value={values.description}
        onChangeText={(description) => onChange({ description })}
        editable={!disabled}
        placeholder={t('pollsScreen.descriptionPlaceholder')}
        maxLength={POLL_LIMITS.description}
      />
      <Input
        label={t('pollsScreen.categoryLabel')}
        value={values.category}
        onChangeText={(category) => onChange({ category })}
        editable={!disabled}
        placeholder={t('pollsScreen.categoryPlaceholder')}
        maxLength={POLL_LIMITS.category}
      />
      <View className="gap-2">
        <Text className="text-sm font-semibold" style={{ color: theme.text }}>{t('pollsScreen.optionsLabel')}</Text>
        {options.map((option, index) => (
          <View key={`option-${index}`} className="flex-row items-center gap-2">
            <Input
              containerClassName="mb-0 flex-1"
              value={option}
              onChangeText={(value) => onChange({ options: options.map((row, at) => (at === index ? value : row)) })}
              editable={!disabled}
              placeholder={t('pollsScreen.optionPlaceholder', { number: index + 1 })}
              accessibilityLabel={t('pollsScreen.optionPlaceholder', { number: index + 1 })}
              maxLength={POLL_LIMITS.option}
              // Silent until the limit is near: ten counters would bury the options.
              helper={option.length > POLL_LIMITS.option - 55 ? counter(option, POLL_LIMITS.option) : undefined}
            />
            {options.length > POLL_LIMITS.minOptions ? (
              <HeroButton
                isIconOnly
                variant="danger-soft"
                onPress={() => onChange({ options: options.filter((_, at) => at !== index) })}
                isDisabled={disabled}
                accessibilityLabel={t('pollsScreen.removeOption', { number: index + 1 })}
              >
                <Ionicons name="trash-outline" size={16} color={theme.error} />
              </HeroButton>
            ) : null}
          </View>
        ))}
        {options.length < POLL_LIMITS.maxOptions ? (
          <HeroButton variant="secondary" isDisabled={disabled} onPress={() => onChange({ options: [...options, ''] })}>
            <Ionicons name="add-outline" size={16} color={primary} />
            <HeroButton.Label>{t('pollsScreen.addOption')}</HeroButton.Label>
          </HeroButton>
        ) : (
          <Text className="text-xs" style={{ color: theme.textSecondary }}>{t('pollsScreen.maxOptions', { max: POLL_LIMITS.maxOptions })}</Text>
        )}
      </View>
    </>
  );
}
