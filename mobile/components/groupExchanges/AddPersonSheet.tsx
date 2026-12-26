// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import PersonPicker, { type PersonRole, type PickedPerson, type Viewer } from '@/components/groupExchanges/PersonPicker';
import BottomSheet from '@/components/ui/BottomSheet';
import Input from '@/components/ui/Input';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import type { AddGroupExchangePersonPayload, GroupExchange } from '@/lib/api/groupExchanges';
import { useTheme } from '@/lib/hooks/useTheme';
import { parseDecimalInput } from '@/lib/utils/decimal';

/**
 * Add someone to a saved exchange. Their hours, or their share of the effort, are asked for first:
 * nothing can change them afterwards, and a custom exchange with a person on no hours can never start.
 */
export default function AddPersonSheet({ viewer, visible, onClose, kind, usualHours, excludeIds, busy, error, onRetry, isRetrying, onAdd }: {
  viewer: Viewer | null;
  visible: boolean;
  onClose: () => void;
  kind: GroupExchange['split_type'];
  /** The session length, or the hours each helper spent: filled in, and can be changed. */
  usualHours: number;
  excludeIds: ReadonlySet<number>;
  busy: boolean;
  /** The exchange could not be read again. The page's own notice is hidden behind this sheet. */
  error: string | null;
  onRetry: () => void;
  isRetrying: boolean;
  onAdd: (person: PickedPerson, payload: AddGroupExchangePersonPayload) => void;
}) {
  const { t } = useTranslation(['exchanges', 'common']);
  const theme = useTheme();
  const asksHours = kind === 'workshop' || kind === 'team' || kind === 'custom';
  const asksWeight = kind === 'weighted';
  const starting = asksWeight ? '1' : asksHours && kind !== 'custom' && usualHours > 0 ? String(usualHours) : '';
  const [figure, setFigure] = useState(starting);
  useEffect(() => { if (visible) setFigure(starting); }, [visible, starting]);

  const number = parseDecimalInput(figure) ?? 0;
  const figureReady = !(asksHours || asksWeight) || (number >= 0.01 && number <= 999.99);

  function add(person: PickedPerson, role: PersonRole) {
    const payload: AddGroupExchangePersonPayload = { user_id: person.user_id, role };
    // The person a team helps shares the cost: they have no hours of their own.
    if (asksHours && !(kind === 'team' && role === 'receiver')) payload.hours = number;
    if (asksWeight) payload.weight = number;
    onAdd(person, payload);
  }

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={t('groupExchanges.detail.addPeople')}
      scrollable
      snapPoints={['90%']}
      childrenClassName="gap-4 pt-4"
      testID="group-exchange-add-person"
      headerActions={(
        <HeroButton variant="secondary" onPress={onClose}>
          <HeroButton.Label>{t('common:buttons.done')}</HeroButton.Label>
        </HeroButton>
      )}
    >
      <RefreshFailedNotice error={error} onRetry={onRetry} isRetrying={isRetrying} testID="group-exchange-add-person-stale" />
      {asksHours || asksWeight ? (
        <View className="gap-1">
          <Input
            label={t(asksWeight ? 'groupExchanges.detail.addPersonWeight' : 'groupExchanges.detail.addPersonHours')}
            helper={asksWeight ? t('groupExchanges.create.inputs.weightHint') : undefined}
            value={figure}
            onChangeText={setFigure}
            keyboardType="decimal-pad"
            testID="group-exchange-add-person-figure"
          />
          {figureReady ? null : (
            <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>
              {t(asksWeight ? 'groupExchanges.create.participantWeightInvalid' : 'groupExchanges.detail.addPersonHoursNeeded')}
            </Text>
          )}
        </View>
      ) : null}
      <PersonPicker viewer={viewer} excludeIds={excludeIds} onAdd={add} disabled={busy || !figureReady} />
    </BottomSheet>
  );
}
