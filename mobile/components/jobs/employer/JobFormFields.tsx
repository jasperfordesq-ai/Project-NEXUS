// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { ComponentProps } from 'react';
import { Text, View, useWindowDimensions } from 'react-native';
import { useTranslation } from 'react-i18next';

import EventDateTimeField from '@/components/events/EventDateTimeField';
import ChoiceChips, { toOptions } from '@/components/ui/ChoiceChips';
import { FormSection } from '@/components/ui/FormSection';
import { Ionicons } from '@/components/ui/Icon';
import Input from '@/components/ui/Input';
import { Button } from '@/components/ui/NativeButton';
import TextArea from '@/components/ui/TextArea';
import Toggle from '@/components/ui/Toggle';
import type { JobType } from '@/lib/api/jobs';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import type { JobSettings } from '@/lib/jobs/settings';
import { dayFromToday } from '@/lib/polls/pollForm';

import { COMMITMENTS, COMPANY_SIZES, PAY_TYPES, type JobForm, type JobFormErrors } from './jobForm';

/** The questions of the job form. What is asked follows the kind of job and the community's switches. */
export default function JobFormFields({ form, change, errors, disabled, types, settings, closingDays, isGenerating, onGenerate }: {
  form: JobForm;
  change: (part: Partial<JobForm>) => void;
  errors: JobFormErrors;
  disabled: boolean;
  types: JobType[];
  settings: Pick<JobSettings, 'blindHiring' | 'companyDetails'>;
  /** Days until the job closes when no date is given; 0 when it then stays open. */
  closingDays: number;
  isGenerating: boolean;
  /** Left out where the community does not use generated texts. */
  onGenerate?: () => void;
}) {
  const { t } = useTranslation(['jobs', 'common']);
  const theme = useTheme();
  const primary = usePrimaryColor();
  const isLargeText = useWindowDimensions().fontScale > 1.3;

  type TextKey = { [Key in keyof JobForm]: string extends JobForm[Key] ? Key : never }[keyof JobForm];
  const field = (key: TextKey, label: string, rest: Partial<ComponentProps<typeof Input>> = {}) => (
    <Input
      label={label}
      value={form[key]}
      onChangeText={(value) => change({ [key]: value })}
      error={errors[key]}
      editable={!disabled}
      placeholderTextColor={theme.textMuted}
      containerClassName=""
      {...rest}
    />
  );
  const hint = (words: string) => <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{words}</Text>;
  const choices = <T extends string>(label: string, values: readonly T[], labelFor: (value: T) => string, selected: string, onSelect: (value: T) => void) => (
    <ChoiceChips
      label={label}
      options={toOptions(values, labelFor).map((option) => ({ ...option, disabled }))}
      selected={selected as T}
      onSelect={(value) => { if (value) onSelect(value); }}
    />
  );

  return (
    <>
      <FormSection title={t('create.sectionRole')} icon="document-text-outline" testID="job-section-role">
        {field('title', t('create.titleLabel'), { placeholder: t('create.titlePlaceholder'), maxLength: 255 })}
        <TextArea
          label={t('create.descriptionLabel')}
          value={form.description}
          onChangeText={(description) => change({ description })}
          error={errors.description}
          editable={!disabled}
          placeholder={t('create.descriptionPlaceholder')}
          placeholderTextColor={theme.textMuted}
          containerClassName=""
        />
        {onGenerate ? (
          <Button
            variant="secondary"
            onPress={onGenerate}
            isDisabled={disabled || isGenerating || !form.title.trim()}
            accessibilityState={{ disabled: disabled || isGenerating || !form.title.trim() }}
          >
            <Ionicons name="sparkles-outline" size={16} color={primary} />
            <Button.Label>{isGenerating ? t('create.generatingDescription') : t('create.generateDescription')}</Button.Label>
          </Button>
        ) : null}
        {choices(t('create.typeLabel'), types, (type) => t(`filters.type.${type}`), form.type, (type) => change({ type }))}
        {choices(t('create.commitmentLabel'), COMMITMENTS, (value) => t(`filters.commitment.${value}`), form.commitment, (commitment) => change({ commitment }))}
        {form.type === 'timebank' ? field('credits', t('create.creditsLabel'), { keyboardType: 'decimal-pad', helper: t('create.creditsHint') }) : null}
      </FormSection>

      {form.type === 'paid' ? (
        <FormSection title={t('create.sectionPay')} icon="cash-outline" testID="job-section-pay">
          <Toggle label={t('create.salaryNegotiable')} value={form.negotiable} onValueChange={(negotiable) => change({ negotiable })} disabled={disabled} />
          <View testID="job-pay-range" className={`${isLargeText ? '' : 'flex-row'} gap-3`}>
            <View className="min-w-0 flex-1">{field('payMin', t('create.salaryMinLabel'), { keyboardType: 'decimal-pad' })}</View>
            <View className="min-w-0 flex-1">{field('payMax', t('create.salaryMaxLabel'), { keyboardType: 'decimal-pad' })}</View>
          </View>
          {field('currency', t('create.salaryCurrencyLabel'), { autoCapitalize: 'characters', autoCorrect: false, maxLength: 3 })}
          {choices(t('create.salaryTypeLabel'), PAY_TYPES, (value) => t(`create.salaryType.${value}`), form.payType, (payType) => change({ payType }))}
        </FormSection>
      ) : null}

      <FormSection title={t('create.sectionDetails')} icon="location-outline" testID="job-section-details">
        {field('location', t('create.locationLabel'), { placeholder: t('create.locationPlaceholder'), maxLength: 255 })}
        <Toggle label={t('create.remote')} value={form.isRemote} onValueChange={(isRemote) => change({ isRemote })} disabled={disabled} />
        {hint(t('create.remoteHint'))}
        {field('hours', t('create.hoursLabel'), { placeholder: t('create.hoursPlaceholder'), keyboardType: 'decimal-pad' })}
      </FormSection>

      <FormSection title={t('create.sectionContact')} icon="mail-outline" testID="job-section-contact">
        {field('contactEmail', t('create.contactEmailLabel'), { placeholder: t('create.contactEmailPlaceholder'), keyboardType: 'email-address', autoCapitalize: 'none', autoCorrect: false, maxLength: 255 })}
        {field('contactPhone', t('create.contactPhoneLabel'), { placeholder: t('create.contactPhonePlaceholder'), keyboardType: 'phone-pad', maxLength: 50 })}
        <EventDateTimeField
          dateOnly
          dateLabel={t('create.closingLabel')}
          value={form.closing}
          firstDay={dayFromToday(0)}
          disabled={disabled}
          error={errors.closing}
          onChange={(closing) => change({ closing })}
          testID="job-closing"
        />
        {form.closing ? (
          <Button variant="ghost" isDisabled={disabled} onPress={() => change({ closing: '' })}>
            <Button.Label>{t('create.clearClosing')}</Button.Label>
          </Button>
        ) : hint(closingDays > 0 ? t('create.closingDefault', { count: closingDays }) : t('create.closingOpen'))}
      </FormSection>

      <FormSection title={t('create.sectionExtras')} icon="options-outline" testID="job-section-extras">
        {field('category', t('create.categoryLabel'), { placeholder: t('create.categoryPlaceholder'), maxLength: 100 })}
        {field('skills', t('create.skillsLabel'), { placeholder: t('create.skillsPlaceholder') })}
        {settings.blindHiring ? (
          <>
            <Toggle label={t('create.blindHiring')} value={form.blindHiring} onValueChange={(blindHiring) => change({ blindHiring })} disabled={disabled} />
            {hint(t('create.blindHiringHint'))}
          </>
        ) : null}
        {form.type === 'paid' && settings.companyDetails ? (
          <>
            {field('tagline', t('create.taglineLabel'), { placeholder: t('create.taglinePlaceholder'), maxLength: 160 })}
            {field('videoUrl', t('create.videoUrlLabel'), { placeholder: t('create.videoUrlPlaceholder'), keyboardType: 'url', autoCapitalize: 'none', autoCorrect: false, maxLength: 500 })}
            {choices(t('create.companySizeLabel'), COMPANY_SIZES, (value) => t(`create.companySize.${value}`), form.companySize, (companySize) => change({ companySize }))}
            {field('benefits', t('create.benefitsLabel'), { placeholder: t('create.benefitsPlaceholder') })}
          </>
        ) : null}
      </FormSection>
    </>
  );
}
