// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useRef, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import AccentIcon from '@/components/ui/AccentIcon';
import { useAppToast } from '@/components/ui/AppToast';
import BottomSheet from '@/components/ui/BottomSheet';
import { Choice } from '@/components/ui/ChoiceStrip';
import { Ionicons } from '@/components/ui/Icon';
import { Button } from '@/components/ui/NativeButton';
import { describeApiError } from '@/lib/api/describeApiError';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { dateLocale } from '@/lib/utils/dateLocale';
import { shareWalletStatement, STATEMENT_PERIODS, statementRange, toDay, type StatementPeriod } from '@/lib/wallet/statement';

/** One end of the member's own dates. */
function DayField({ label, value, onChange, minimum, maximum, disabled, testID }: {
  label: string;
  value: Date;
  onChange: (value: Date) => void;
  minimum?: Date;
  maximum: Date;
  disabled: boolean;
  testID: string;
}) {
  const { t } = useTranslation('common');
  const primary = usePrimaryColor();
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const shown = value.toLocaleDateString(dateLocale(), { day: 'numeric', month: 'long', year: 'numeric' });
  return (
    <View className="gap-1.5">
      <Text className="text-sm font-semibold" style={{ color: theme.text }}>{label}</Text>
      <Button variant="secondary" style={{ minHeight: 48 }} isDisabled={disabled} onPress={() => setOpen((current) => !current)} accessibilityLabel={`${label}: ${shown}`} testID={testID}>
        <Ionicons name="calendar-outline" size={18} color={primary} />
        <Button.Label>{shown}</Button.Label>
      </Button>
      {open && !disabled ? (
        <>
          <DateTimePicker
            testID={`${testID}-picker`}
            value={value}
            mode="date"
            minimumDate={minimum}
            maximumDate={maximum}
            onChange={(event, picked) => {
              if (Platform.OS !== 'ios') setOpen(false);
              if (event.type === 'set' && picked) onChange(picked);
            }}
          />
          {Platform.OS === 'ios' ? (
            <Button variant="ghost" style={{ minHeight: 48 }} onPress={() => setOpen(false)}>
              <Button.Label>{t('buttons.done')}</Button.Label>
            </Button>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

/** Choose the dates, then share the statement the server prepares. */
export default function WalletStatementSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { t } = useTranslation(['wallet', 'common']);
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const [period, setPeriod] = useState<StatementPeriod>('thisMonth');
  const [start, setStart] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [end, setEnd] = useState(() => new Date());
  const [isPreparing, setIsPreparing] = useState(false);
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null);
  const preparingRef = useRef(false);
  /** Closing the sheet or leaving the wallet means the file must not appear any more. */
  const requestRef = useRef(0);
  useEffect(() => () => { requestRef.current += 1; }, []);

  function close() {
    requestRef.current += 1;
    preparingRef.current = false;
    setIsPreparing(false);
    setMessage(null);
    onClose();
  }

  async function share() {
    if (preparingRef.current) return;
    preparingRef.current = true;
    const request = ++requestRef.current;
    const isActive = () => request === requestRef.current;
    setIsPreparing(true);
    setMessage(null);
    try {
      const range = period === 'custom' ? { start: toDay(start), end: toDay(end) } : statementRange(period);
      const result = await shareWalletStatement(range, t('statement.title'), isActive);
      if (!isActive()) return;
      if (result === 'empty') setMessage({ text: t('statement.empty'), failed: false });
    } catch (error) {
      if (!isActive()) return;
      const reason = describeApiError(error, t('statement.failed'));
      setMessage({ text: reason, failed: true });
      showToast({ title: t('statement.failedTitle'), description: reason, variant: 'danger' });
    } finally {
      if (isActive()) {
        preparingRef.current = false;
        setIsPreparing(false);
      }
    }
  }

  const today = new Date();
  return (
    <BottomSheet
      visible={visible}
      onClose={close}
      scrollable
      title={t('statement.title')}
      testID="wallet-statement-sheet"
      footer={(
        <Button variant="primary" style={{ minHeight: 48 }} onPress={() => void share()} isDisabled={isPreparing} accessibilityState={{ busy: isPreparing, disabled: isPreparing }} testID="wallet-statement-share">
          {isPreparing ? <Spinner size="sm" /> : <AccentIcon name="share-outline" size={16} />}
          <Button.Label>{t(isPreparing ? 'statement.preparing' : 'statement.share')}</Button.Label>
        </Button>
      )}
    >
      <View className="gap-4 py-2">
        <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('statement.subtitle')}</Text>
        <View accessibilityRole="radiogroup" accessibilityLabel={t('statement.dates')} className="flex-row flex-wrap gap-2">
          {STATEMENT_PERIODS.map((option) => (
            <Choice
              key={option}
              label={t(`statement.period.${option}`)}
              selected={period === option}
              busy={isPreparing}
              onPress={() => { setPeriod(option); setMessage(null); }}
              testID={`wallet-statement-${option}`}
            />
          ))}
        </View>
        {period === 'custom' ? (
          <View className="gap-3">
            <DayField label={t('statement.from')} value={start} onChange={(day) => { setStart(day); setMessage(null); }} maximum={end} disabled={isPreparing} testID="wallet-statement-from" />
            <DayField label={t('statement.to')} value={end} onChange={(day) => { setEnd(day); setMessage(null); }} minimum={start} maximum={today} disabled={isPreparing} testID="wallet-statement-to" />
          </View>
        ) : null}
        {message ? (
          <Text accessibilityRole="alert" className="text-base leading-6" style={{ color: message.failed ? theme.error : theme.text }} testID="wallet-statement-message">{message.text}</Text>
        ) : null}
      </View>
    </BottomSheet>
  );
}
