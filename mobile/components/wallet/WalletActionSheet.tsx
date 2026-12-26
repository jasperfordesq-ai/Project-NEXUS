// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useMemo, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import AccentIcon from '@/components/ui/AccentIcon';
import { useAppToast } from '@/components/ui/AppToast';
import BottomSheet from '@/components/ui/BottomSheet';
import { Choice } from '@/components/ui/ChoiceStrip';
import { Ionicons } from '@/components/ui/Icon';
import Input from '@/components/ui/Input';
import { Button } from '@/components/ui/NativeButton';
import { useConfirm } from '@/components/ui/useConfirm';
import RecipientPicker, { recipientLabel } from '@/components/wallet/RecipientPicker';
import WalletReconciliationNotice from '@/components/wallet/WalletReconciliationNotice';
import { authenticatedApiIdentity } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import { getMember } from '@/lib/api/members';
import { donateWalletCredits, transferWalletCredits, type WalletUserSearchResult } from '@/lib/api/wallet';
import * as Haptics from '@/lib/haptics';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { withAlpha } from '@/lib/utils/color';
import { checkAmount, photoOf } from '@/lib/wallet/presentation';
import { useRecipientSearch } from '@/lib/wallet/useRecipientSearch';
import {
  completeWalletOperation,
  isUnresolvedWalletOperationError,
  releaseUnsentWalletOperation,
  reserveWalletOperation,
  settleFailedWalletOperation,
  type WalletOperation,
} from '@/lib/walletOperation';

type DonationTarget = 'community_fund' | 'user';

/** What opened the sheet: a new `id` each time, so the same link is never applied twice. */
export interface WalletActionRequest {
  id: number;
  recipientId?: string;
  donationTarget?: DonationTarget;
}

type Outcome =
  | { kind: 'refused'; reason: string }
  /** The credits may already have gone. `intent` is what was sent, so a changed form can be told apart. */
  | { kind: 'uncertain'; reason: string; intent: string }
  | { kind: 'unresolved' };

/**
 * Send credits to a member, or donate them.
 *
 * One of these is mounted for each action, and everything typed lives here rather than inside the
 * sheet. So a send can never inherit half a donation, and what was typed survives the sheet closing,
 * a failed refresh and a lost signal.
 */
export default function WalletActionSheet({ action, visible, request, balance, maxTransfer, onClose, onComplete, onRefresh, onReviewHistory, onSendingChange, onUncertainChange }: {
  action: 'transfer' | 'donate';
  visible: boolean;
  request: WalletActionRequest | null;
  /** Null while it is not known. The server has the last word either way. */
  balance: number | null;
  /** The community's limit for one transfer to a member, when the server says. */
  maxTransfer: number | null;
  onClose: () => void;
  onComplete: () => void;
  /** Re-read the wallet without closing the form, after an outcome nobody can be sure of. */
  onRefresh: () => void;
  onReviewHistory: () => void;
  onSendingChange: (sending: boolean) => void;
  /** Whether this form holds a send nobody had an answer to, so it must stay possible to open. */
  onUncertainChange: (uncertain: boolean) => void;
}) {
  const { t } = useTranslation(['wallet', 'common']);
  const theme = useTheme();
  const primary = usePrimaryColor();
  const { hasModule } = useTenant();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const finder = useRecipientSearch();

  const [donationTarget, setDonationTarget] = useState<DonationTarget>('community_fund');
  const [recipient, setRecipient] = useState<WalletUserSearchResult | null>(null);
  const [isResolving, setIsResolving] = useState(false);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<{ recipient?: string; amount?: string }>({});
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const isTransfer = action === 'transfer';
  const needsRecipient = isTransfer || donationTarget === 'user';
  const submittingRef = useRef(false);
  const mountedRef = useRef(true);
  /** Whoever the member chooses by hand must not be replaced by a late answer about a link's recipient. */
  const recipientVersionRef = useRef(0);
  const fromLinkRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; recipientVersionRef.current += 1; };
  }, []);

  /** Any change makes an earlier refusal out of date, but credits that may have gone stay mentioned. */
  function edited(field?: 'recipient' | 'amount') {
    if (field) setErrors((current) => ({ ...current, [field]: undefined }));
    setOutcome((current) => (current?.kind === 'uncertain' ? current : null));
  }

  function chooseRecipient(user: WalletUserSearchResult | null) {
    recipientVersionRef.current += 1;
    fromLinkRef.current = false;
    setIsResolving(false);
    setRecipient(user);
    edited('recipient');
  }

  /*
    🔴 A link (nexus://wallet?to=999&name=Alice) names the recipient, and the name in it is whatever
    the link's author typed. Only the server's own name for that number is ever shown (B/F-02).
  */
  function resolveLinkedRecipient(recipientId: string) {
    const version = ++recipientVersionRef.current;
    const id = Number(recipientId);
    setRecipient(null);
    edited('recipient');
    if (!Number.isSafeInteger(id) || id <= 0) {
      setIsResolving(false);
      setErrors((current) => ({ ...current, recipient: t('actions.recipientUnresolved') }));
      return;
    }
    fromLinkRef.current = true;
    setIsResolving(true);
    getMember(id).then(({ data: member }) => {
      if (version !== recipientVersionRef.current) return;
      setRecipient({
        id: member.id,
        name: member.name?.trim() || member.first_name?.trim() || t('actions.memberFallback'),
        avatar: photoOf(member),
      });
      setIsResolving(false);
    }).catch(() => {
      if (version !== recipientVersionRef.current) return;
      setIsResolving(false);
      setErrors((current) => ({ ...current, recipient: t('actions.recipientUnresolved') }));
      showToast({ title: t('actions.validationTitle'), description: t('actions.recipientUnresolved'), variant: 'warning' });
    });
  }

  const appliedRequestRef = useRef<number | null>(null);
  useEffect(() => {
    if (!request || appliedRequestRef.current === request.id) return;
    appliedRequestRef.current = request.id;
    if (submittingRef.current) return;
    if (request.donationTarget) setDonationTarget(request.donationTarget);
    if (request.recipientId) resolveLinkedRecipient(request.recipientId);
    // Applied once, when it arrives. Everything it calls reads the current render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);

  const limit = needsRecipient ? maxTransfer : null;
  const checked = checkAmount(amount, { balance, max: limit });
  /*
    🔴 Do not reorder or rename: this text decides which stored key a retry reuses, including keys
    stored by earlier versions of the app.
  */
  const intent = useMemo(() => JSON.stringify(isTransfer
    ? [recipient?.id ?? '', checked.amount, note.trim()]
    : [donationTarget, donationTarget === 'user' ? recipient?.id ?? '' : '', checked.amount, note.trim()]),
  [checked.amount, donationTarget, isTransfer, note, recipient?.id]);

  /*
    🔴 The same details again, after an attempt nobody had an answer to. If the credits did go, the
    refreshed balance no longer covers them, so checking it here would refuse the one request that
    can settle the question. The stored key makes it safe, and the server has the last word.
  */
  const isRepeat = outcome?.kind === 'uncertain' && outcome.intent === intent;

  const isUncertain = outcome?.kind === 'uncertain';
  useEffect(() => { onUncertainChange(isUncertain); }, [isUncertain, onUncertainChange]);

  function close() {
    if (submittingRef.current) {
      showToast({ title: t('actions.stillSending'), variant: 'warning' });
      return;
    }
    // The person a link named was that link's choice: opening the form again starts clean. Kept while
    // the credits may already have gone, because only the same details are safe to send again.
    if (fromLinkRef.current && outcome?.kind !== 'uncertain') chooseRecipient(null);
    setErrors({});
    setOutcome((current) => (current?.kind === 'refused' ? null : current));
    onClose();
  }

  function submit() {
    if (submittingRef.current) return;
    const problems = {
      recipient: needsRecipient && (!recipient || isResolving) ? t('actions.validationRecipient') : undefined,
      amount: checked.problem && !isRepeat
        ? t(`actions.${checked.problem}`, { hours: t('hoursAmount', { count: checked.problem === 'validationLimit' ? limit ?? 0 : balance ?? 0 }) })
        : undefined,
    };
    setErrors(problems);
    const firstProblem = problems.recipient ?? problems.amount;
    if (firstProblem) {
      showToast({ title: t('actions.validationTitle'), description: firstProblem, variant: 'warning' });
      return;
    }
    // 🔴 Moving credits cannot be undone, so it takes a second tap that names who and how much (B/F-02).
    const name = needsRecipient && recipient ? recipientLabel(recipient) : null;
    const hours = t('hoursAmount', { count: checked.amount });
    confirm({
      title: t(isTransfer ? 'actions.confirmTransferTitle' : 'actions.confirmDonationTitle'),
      message: t(isTransfer ? 'actions.confirmTransferMessage' : name ? 'actions.confirmDonationMessage' : 'actions.confirmFundMessage', { hours, name }),
      confirmLabel: t(isTransfer ? 'actions.sendNow' : 'actions.donateNow'),
      cancelLabel: t('common:buttons.cancel'),
      confirmTestID: 'wallet-confirm-submit',
      onConfirm: () => void send(hours, name),
    });
  }

  async function send(hours: string, name: string | null) {
    if (submittingRef.current || !mountedRef.current) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    onSendingChange(true);
    setOutcome(null);

    const sending = { amount: checked.amount, note: note.trim(), to: recipient?.id ?? '' };
    let identity: Awaited<ReturnType<typeof authenticatedApiIdentity>> | null = null;
    /** Still the member who asked. Someone else signing in must not be told about these credits. */
    const mayReport = async () => {
      if (mountedRef.current) return true;
      if (!identity) return false;
      return identity.assertCurrent().then(() => true, () => false);
    };
    let operation: WalletOperation | null = null;
    let asked = false;
    try {
      identity = await authenticatedApiIdentity().catch(() => null);
      operation = await reserveWalletOperation(isTransfer ? 'transfer' : 'donation', intent);
      if (!mountedRef.current) {
        await releaseUnsentWalletOperation(operation);
        return;
      }
      asked = true;
      if (isTransfer) {
        await transferWalletCredits({ recipient: sending.to, amount: sending.amount, description: sending.note, idempotency_key: operation.key });
      } else {
        await donateWalletCredits({
          recipient_type: donationTarget,
          recipient_id: donationTarget === 'user' ? sending.to : undefined,
          amount: sending.amount,
          message: sending.note,
          idempotency_key: operation.key,
        });
      }
    } catch (error) {
      const unresolved = isUnresolvedWalletOperationError(error);
      const failure = asked && operation ? await settleFailedWalletOperation(operation, error) : 'refused';
      const uncertain = failure === 'uncertain';
      const reason = describeApiError(error, t('actions.mutationFailedMessage'));
      if (await mayReport()) {
        showToast({
          title: t(uncertain ? 'actions.uncertainTitle' : 'actions.mutationFailedTitle'),
          description: uncertain ? t('actions.uncertainSame') : reason,
          variant: 'danger',
        });
      }
      if (mountedRef.current) {
        setOutcome(unresolved ? { kind: 'unresolved' } : uncertain ? { kind: 'uncertain', reason, intent } : { kind: 'refused', reason });
        onRefresh();
      }
      finish();
      return;
    }

    // From here the credits have moved. Nothing below may be reported as a failure.
    await completeWalletOperation(operation).catch(() => undefined);
    void Promise.resolve(Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)).catch(() => undefined);
    if (await mayReport()) {
      showToast({
        title: t(isTransfer ? 'actions.transferSuccessTitle' : 'actions.donationSuccessTitle'),
        description: t(isTransfer ? 'actions.transferSuccessMessage' : name ? 'actions.donationSuccessMessage' : 'actions.fundSuccessMessage', { hours, name }),
        variant: 'success',
      });
    }
    finish();
    if (!mountedRef.current) return;
    chooseRecipient(null);
    finder.setQuery('');
    setDonationTarget('community_fund');
    setAmount('');
    setNote('');
    setErrors({});
    setOutcome(null);
    onComplete();
  }

  function finish() {
    submittingRef.current = false;
    if (!mountedRef.current) return;
    setIsSubmitting(false);
    onSendingChange(false);
  }

  const nothingToSend = balance !== null && balance <= 0 && !outcome && !isSubmitting;
  const unresolved = outcome?.kind === 'unresolved';
  const noteLabel = t(isTransfer ? 'actions.description' : 'actions.message');

  const leaveFor = (href: Href) => { close(); router.push(href); };

  return (
    <>
      <BottomSheet
        visible={visible}
        onClose={close}
        dismissible={!isSubmitting}
        scrollable
        title={t(isTransfer ? 'actions.transferTitle' : 'actions.donateTitle')}
        testID={`wallet-${action}-sheet`}
        footer={nothingToSend ? undefined : (
          <View className="flex-row flex-wrap gap-2">
            <Button variant="secondary" style={{ flexGrow: 1, minHeight: 48 }} onPress={close} isDisabled={isSubmitting} testID="wallet-action-cancel">
              <Button.Label>{t('common:buttons.cancel')}</Button.Label>
            </Button>
            <Button
              variant="primary"
              style={{ flexGrow: 1, minHeight: 48 }}
              onPress={submit}
              isDisabled={isSubmitting || unresolved || (needsRecipient && isResolving)}
              accessibilityState={{ busy: isSubmitting, disabled: isSubmitting || unresolved || (needsRecipient && isResolving) }}
              testID="wallet-action-submit"
            >
              {isSubmitting ? <Spinner size="sm" /> : <AccentIcon name={isTransfer ? 'send-outline' : 'heart-outline'} size={16} />}
              <Button.Label>{t(isSubmitting ? 'actions.sending' : isTransfer ? 'actions.sendNow' : 'actions.donateNow')}</Button.Label>
            </Button>
          </View>
        )}
      >
        {nothingToSend ? (
          <View className="gap-3 py-2" testID="wallet-nothing-to-send">
            <Text className="text-base font-semibold" style={{ color: theme.text }}>{t('actions.noCreditsTitle')}</Text>
            <Text className="text-base leading-6" style={{ color: theme.textSecondary }}>{t('actions.noCreditsBody')}</Text>
            {hasModule('listings') ? (
              <Button variant="primary" style={{ minHeight: 48 }} onPress={() => leaveFor('/(tabs)/exchanges' as Href)}>
                <Button.Label>{t('browseOffers')}</Button.Label>
              </Button>
            ) : null}
            <Button variant="secondary" style={{ minHeight: 48 }} onPress={() => leaveFor({ pathname: '/(modals)/help-guide', params: { section: 'wallet' } } as unknown as Href)}>
              <Ionicons name="help-circle-outline" size={16} color={primary} />
              <Button.Label>{t('links.help')}</Button.Label>
            </Button>
          </View>
        ) : (
          <View className="gap-4 py-2">
            <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t(isTransfer ? 'actions.transferSubtitle' : 'actions.donateSubtitle')}</Text>

            {isTransfer ? null : (
              <View className="gap-2">
                <Text className="text-sm font-semibold" style={{ color: theme.text }}>{t('actions.donateTo')}</Text>
                <View accessibilityRole="radiogroup" accessibilityLabel={t('actions.donateTo')} className="flex-row flex-wrap gap-2">
                  <Choice label={t('actions.communityFundOption')} selected={donationTarget === 'community_fund'} busy={isSubmitting} onPress={() => { setDonationTarget('community_fund'); chooseRecipient(null); }} testID="wallet-donate-fund" />
                  <Choice label={t('actions.memberOption')} selected={donationTarget === 'user'} busy={isSubmitting} onPress={() => { setDonationTarget('user'); edited(); }} testID="wallet-donate-member" />
                </View>
              </View>
            )}

            {needsRecipient ? (
              <RecipientPicker
                finder={finder}
                recipient={recipient}
                isResolving={isResolving}
                disabled={isSubmitting}
                error={errors.recipient}
                onChoose={chooseRecipient}
                onChange={() => chooseRecipient(null)}
              />
            ) : null}

            <View className="gap-1.5">
              <Input
                label={t('actions.amount')}
                containerClassName="mb-0"
                placeholder={t('actions.amountPlaceholder')}
                value={amount}
                onChangeText={(value) => { setAmount(value); edited('amount'); }}
                editable={!isSubmitting}
                keyboardType="decimal-pad"
                error={errors.amount}
                testID="wallet-amount"
              />
              {balance !== null ? <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('actions.available', { hours: t('hoursAmount', { count: balance }) })}</Text> : null}
              {/* A limit above what the member has tells them nothing. */}
              {limit !== null && (balance === null || limit < balance) ? <Text className="text-sm" style={{ color: theme.textSecondary }} testID="wallet-limit">{t('actions.limit', { hours: t('hoursAmount', { count: limit }) })}</Text> : null}
            </View>

            <Input
              label={noteLabel}
              containerClassName="mb-0"
              style={{ minHeight: 80, textAlignVertical: 'top' }}
              placeholder={t(isTransfer ? 'actions.descriptionPlaceholder' : 'actions.messagePlaceholder')}
              value={note}
              onChangeText={(value) => { setNote(value); edited(); }}
              editable={!isSubmitting}
              multiline
              testID="wallet-note"
            />

            {unresolved ? <WalletReconciliationNotice onReview={() => { close(); onReviewHistory(); }} /> : null}
            {outcome?.kind === 'refused' ? (
              <Text accessibilityRole="alert" className="text-base leading-6" style={{ color: theme.error }} testID="wallet-action-error">{outcome.reason}</Text>
            ) : null}
            {outcome?.kind === 'uncertain' ? (
              <View accessibilityRole="alert" className="gap-2 rounded-panel-inner p-4" style={{ borderWidth: 1, borderColor: withAlpha(theme.warning, 0.45) }} testID="wallet-uncertain">
                <Text className="text-base font-bold" style={{ color: theme.text }}>{t('actions.uncertainTitle')}</Text>
                <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{outcome.reason}</Text>
                <Text className="text-sm leading-5" style={{ color: theme.text }}>
                  {t(isRepeat ? 'actions.uncertainSame' : 'actions.uncertainChanged')}
                </Text>
                <Button size="sm" variant="secondary" className="self-start" style={{ minHeight: 48 }} onPress={() => { close(); onReviewHistory(); }} testID="wallet-uncertain-review">
                  <Ionicons name="receipt-outline" size={16} color={primary} />
                  <Button.Label>{t('actions.reviewHistory')}</Button.Label>
                </Button>
              </View>
            ) : null}
          </View>
        )}
      </BottomSheet>
      {confirmDialog}
    </>
  );
}
