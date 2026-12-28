// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { View } from 'react-native';
import { Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { Button as HeroButton } from '@/components/ui/NativeButton';

export default function GoalSheetFooter({ label, isBusy, isDisabled, onCancel, onSubmit, testID }: {
  label: string;
  isBusy: boolean;
  isDisabled?: boolean;
  onCancel: () => void;
  onSubmit: () => void;
  testID: string;
}) {
  const { t } = useTranslation('common');
  return (
    <View className="flex-row gap-2">
      <HeroButton className="flex-1" variant="tertiary" onPress={onCancel} isDisabled={isBusy} testID={`${testID}-cancel`}>
        <HeroButton.Label>{t('common:buttons.cancel')}</HeroButton.Label>
      </HeroButton>
      <HeroButton className="flex-[2]" variant="primary" onPress={onSubmit} isDisabled={isBusy || isDisabled} testID={`${testID}-submit`}>
        {isBusy ? <Spinner size="sm" /> : null}
        <HeroButton.Label>{label}</HeroButton.Label>
      </HeroButton>
    </View>
  );
}
