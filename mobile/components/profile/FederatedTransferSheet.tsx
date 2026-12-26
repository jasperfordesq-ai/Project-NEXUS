// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import AccentIcon from '@/components/ui/AccentIcon';
import { useAppToast } from '@/components/ui/AppToast';
import BottomSheet from '@/components/ui/BottomSheet';
import Input from '@/components/ui/Input';
import { Button } from '@/components/ui/NativeButton';
import { useConfirm } from '@/components/ui/useConfirm';
import UncertainSendNotice from '@/components/wallet/UncertainSendNotice';
import WalletReconciliationNotice from '@/components/wallet/WalletReconciliationNotice';
import { describeApiError } from '@/lib/api/describeApiError';
import { sendFederationTransaction } from '@/lib/api/federation';
import * as Haptics from '@/lib/haptics';
import { useTheme } from '@/lib/hooks/useTheme';
import type { MemberProfile } from '@/lib/profile/memberProfile';
import { parseDecimalInput } from '@/lib/utils/decimal';
import { completeWalletOperation, isUnresolvedWalletOperationError, reserveWalletOperation, settleFailedWalletOperation, type WalletOperation } from '@/lib/walletOperation';

const MAX_HOURS = 100;

/** A member of an outside partner is 'ext-3-55': as a number they would all be the same "null". */
const numericId = (id: number | string) => (/^\d+$/.test(String(id)) ? Number(id) : String(id));

/**
 * Send credits to a member of another community.
 *
 * Stays mounted while closed, so what was typed, and a transfer whose outcome is not known,
 * are still there when it is opened again.
 */
export default function FederatedTransferSheet({ visible, member, name, onClose, onComplete }: {
  visible: boolean;
  member: MemberProfile;
  name: string;
  onClose: () => void;
  onComplete: () => void;
}) {
  const { t } = useTranslation(['members', 'common']);
  const { t: tWallet } = useTranslation('wallet');
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [operationUnresolved, setOperationUnresolved] = useState(false);
  /** What was sent when no answer came back: those credits may have gone. */
  const [uncertainIntent, setUncertainIntent] = useState<string | null>(null);
  const submittingRef = useRef(false);
  const tenantId = member.timebank?.id ?? member.tenant_id;
  const hours = parseDecimalInput(amount) ?? Number.NaN;
  const intentOf = (sending: number, receiverTenantId: number | string) => JSON.stringify([numericId(member.id), numericId(receiverTenantId), sending, description.trim()]);
  const validHours = Number.isInteger(hours) && hours >= 1 && hours <= MAX_HOURS;

  /*
    🔴 Up to 100 hours once left the member's wallet on ONE tap. This cannot be undone from
    the app, so it is always confirmed first (audit 2026-09-07, G/F-4).
  */
  function submit() {
    if (!validHours) {
      showToast({ title: t('profile.transferValidationTitle'), description: t('profile.transferAmountRequired'), variant: 'warning' });
      return;
    }
    if (!description.trim()) {
      showToast({ title: t('profile.transferValidationTitle'), description: t('profile.transferDescriptionRequired'), variant: 'warning' });
      return;
    }
    if (!tenantId) {
      showToast({ title: t('profile.transferFailedTitle'), description: t('profile.transferFailedMessage'), variant: 'danger' });
      return;
    }
    confirm({
      title: t('profile.transferConfirmTitle'),
      message: t('profile.transferConfirmMessage', { count: hours, name, community: member.timebank?.name ?? member.tenant_name ?? '' }),
      confirmLabel: t('profile.sendCredits'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'primary',
      confirmTestID: 'federation-confirm-transfer',
      onConfirm: () => runTransfer(hours, tenantId),
    });
  }

  async function runTransfer(sending: number, receiverTenantId: number | string) {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    setOperationUnresolved(false);
    const intent = intentOf(sending, receiverTenantId);
    let operation: WalletOperation | null = null;
    try {
      const reason = description.trim();
      operation = await reserveWalletOperation('federation', intent);
      await sendFederationTransaction({
        idempotency_key: operation.key,
        receiver_id: member.id,
        receiver_tenant_id: receiverTenantId,
        amount: sending,
        description: reason,
      });
      await completeWalletOperation(operation);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setUncertainIntent(null);
      showToast(operation.uncertain
        ? { title: tWallet('actions.sentOnceTitle'), description: tWallet('actions.sentOnceMessage'), variant: 'success' }
        : { title: t('profile.transferSuccessTitle'), description: t('profile.transferSuccessMessage', { count: sending, name }), variant: 'success' });
      setAmount('');
      setDescription('');
      onComplete();
    } catch (error) {
      // A clear refusal sent nothing, so it must not block the same transfer a day later.
      const failure = operation ? await settleFailedWalletOperation(operation, error) : 'refused';
      setOperationUnresolved(isUnresolvedWalletOperationError(error));
      if (failure === 'uncertain') {
        setUncertainIntent(intent);
        showToast({ title: tWallet('actions.uncertainTitle'), description: tWallet('actions.uncertainSame'), variant: 'danger' });
        return;
      }
      showToast({ title: t('profile.transferFailedTitle'), description: describeApiError(error, t('profile.transferFailedMessage')), variant: 'danger' });
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  }

  return (
    <>
      <BottomSheet visible={visible} onClose={onClose} dismissible={!isSubmitting} scrollable title={t('profile.sendCreditsTo', { name })}>
        <View className="gap-3 p-4" testID="federation-transfer-sheet">
          <Input
            label={t('profile.amountHours')}
            placeholder={t('profile.amountPlaceholder')}
            value={amount}
            onChangeText={(value) => { setAmount(value); setOperationUnresolved(false); }}
            editable={!isSubmitting}
            keyboardType="number-pad"
            accessibilityLabel={t('profile.amountHours')}
          />
          <Input
            label={t('profile.transferDescription')}
            placeholder={t('profile.transferDescriptionPlaceholder')}
            value={description}
            onChangeText={(value) => { setDescription(value); setOperationUnresolved(false); }}
            editable={!isSubmitting}
            multiline
            style={{ minHeight: 80, textAlignVertical: 'top' }}
            accessibilityLabel={t('profile.transferDescription')}
          />
          {validHours ? <Text className="text-base" style={{ color: theme.text }}>{t('profile.transferSummary', { count: hours, name })}</Text> : null}
          {uncertainIntent && !operationUnresolved ? (
            <UncertainSendNotice isRepeat={Boolean(tenantId) && uncertainIntent === intentOf(hours, tenantId ?? '')} onReview={() => { onClose(); router.push('/(modals)/wallet'); }} />
          ) : null}
          {operationUnresolved ? (
            <WalletReconciliationNotice onReview={() => { onClose(); router.push('/(modals)/wallet'); }} />
          ) : null}
          <Button variant="primary" isDisabled={isSubmitting || operationUnresolved} onPress={submit} accessibilityState={{ busy: isSubmitting }} testID="federation-send-credits">
            {isSubmitting ? <Spinner size="sm" /> : <AccentIcon name="send-outline" size={18} />}
            <Button.Label>{t('profile.sendCredits')}</Button.Label>
          </Button>
        </View>
      </BottomSheet>
      {confirmDialog}
    </>
  );
}
