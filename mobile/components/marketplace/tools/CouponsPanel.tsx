// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Alert as HeroAlert, CloseButton, Spinner, Surface, Text } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { CouponToolCard, RedemptionRow } from '@/components/marketplace/tools/CouponCards';
import {
  COUPON_APPLIES_TO,
  COUPON_DISCOUNT_TYPES,
  COUPON_STATUSES,
  couponPayload,
  couponToForm,
  emptyCouponForm,
  type CouponFormState,
} from '@/components/marketplace/tools/couponForm';
import CouponScopePicker from '@/components/marketplace/tools/CouponScopePicker';
import QrScannerSheet from '@/components/marketplace/tools/QrScannerSheet';
import { FormInput, PanelCard, PanelList, ScanButton, WhenField, useOneRequest, useOpenInForm, type PanelProps } from '@/components/marketplace/tools/shared';
import AccentIcon from '@/components/ui/AccentIcon';
import { useAppToast } from '@/components/ui/AppToast';
import BottomSheet from '@/components/ui/BottomSheet';
import ChoiceChips, { toOptions } from '@/components/ui/ChoiceChips';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import { Ionicons } from '@/components/ui/Icon';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { useConfirm } from '@/components/ui/useConfirm';
import { describeApiError } from '@/lib/api/describeApiError';
import {
  createMerchantCoupon,
  deleteMerchantCoupon,
  getMerchantCouponRedemptions,
  getMerchantCoupons,
  redeemPublicMerchantCouponQr,
  updateMerchantCoupon,
  type MerchantCoupon,
  type MerchantCouponQrRedemptionResult,
  type MerchantCouponRedemption,
} from '@/lib/api/marketplace';
import { useApi } from '@/lib/hooks/useApi';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { couponDiscountLabel, couponTerms } from '@/lib/marketplace/coupons';
import { useReadableColour } from '@/lib/theme/accentForeground';
import { withAlpha } from '@/lib/utils/color';
import { dateLocale } from '@/lib/utils/dateLocale';
import { parseLocalDateTimeInput } from '@/lib/utils/dateTimeInput';
import { parseDecimalInput } from '@/lib/utils/decimal';

type CouponRouteMode = 'edit' | 'redemptions';

function couponRouteMode(value: string | string[] | undefined): CouponRouteMode | null {
  if (value === 'edit' || value === 'redemptions') return value;
  return null;
}

function routeCouponId(value: string | string[] | undefined): number | null {
  if (typeof value !== 'string') return null;
  const id = Number(value);
  return Number.isFinite(id) && id > 0 ? id : null;
}

export default function CouponsPanel({ refreshNonce, onShowForm }: PanelProps) {
  const readable = useReadableColour();
  const { t } = useTranslation(['marketplace', 'common']);
  const { tenant } = useTenant();
  const currency = tenant?.currency ?? '';
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const primary = usePrimaryColor();
  const theme = useTheme();
  const params = useLocalSearchParams<{ couponId?: string; couponMode?: string }>();
  const targetCouponId = routeCouponId(params.couponId);
  const targetCouponMode = couponRouteMode(params.couponMode);
  const [form, setForm] = useState<CouponFormState>(emptyCouponForm);
  const [editingCoupon, setEditingCoupon] = useState<MerchantCoupon | null>(null);
  const [redemptionCoupon, setRedemptionCoupon] = useState<MerchantCoupon | null>(null);
  const [redemptions, setRedemptions] = useState<MerchantCouponRedemption[]>([]);
  const [redemptionsError, setRedemptionsError] = useState<string | null>(null);
  const [redeemToken, setRedeemToken] = useState('');
  const [lastQrRedemption, setLastQrRedemption] = useState<MerchantCouponQrRedemptionResult | null>(null);
  const [isLoadingRedemptions, setIsLoadingRedemptions] = useState(false);
  const { isBusy: isSavingCoupon, send: sendCoupon } = useOneRequest();
  const [isFormOpen, setIsFormOpen] = useState(false);
  const { isBusy: isRedeemingQr, send: sendQr } = useOneRequest();
  const openInForm = useOpenInForm(isFormOpen, confirm);
  const [isScannerVisible, setIsScannerVisible] = useState(false);
  const [handledRouteCouponKey, setHandledRouteCouponKey] = useState<string | null>(null);
  const coupons = useApi(() => getMerchantCoupons(), [refreshNonce], { enabled: true });

  function updateForm<K extends keyof CouponFormState>(key: K, value: CouponFormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  const openEdit = useCallback((coupon: MerchantCoupon) => {
    setEditingCoupon(coupon);
    setForm(couponToForm(coupon));
    setIsFormOpen(true);
    onShowForm(`${t('tools.coupons.editingTitle')}: ${coupon.title}`);
  }, [onShowForm, t]);

  function closeForm() {
    setEditingCoupon(null);
    setForm(emptyCouponForm);
    setIsFormOpen(false);
  }

  async function save() {
    if (!form.title.trim()) return;
    const fromIso = parseLocalDateTimeInput(form.validFrom);
    const untilIso = parseLocalDateTimeInput(form.validUntil);
    if (fromIso && untilIso && new Date(untilIso).getTime() <= new Date(fromIso).getTime()) {
      showToast({
        title: t('common:errors.alertTitle'),
        description: t('tools.coupons.untilBeforeFrom'),
        variant: 'warning',
      });
      return;
    }
    const value = Number(parseDecimalInput(form.discountValue));
    const isTooHigh = form.discountType === 'percent' && value > 100;
    if (form.discountType !== 'bogo' && (!(value > 0) || isTooHigh)) {
      showToast({ title: t('common:errors.alertTitle'), description: t(isTooHigh ? 'tools.coupons.percentTooHigh' : 'tools.coupons.valueInvalid'), variant: 'warning' });
      return;
    }
    if (form.appliesTo !== 'all_listings' && form.appliesToIds.length === 0) {
      showToast({
        title: t('common:errors.alertTitle'),
        description: t(form.appliesTo === 'listing_ids' ? 'tools.coupons.chooseItems' : 'tools.coupons.chooseCategories'),
        variant: 'warning',
      });
      return;
    }
    const payload = couponPayload(form, fromIso, untilIso);
    await sendCoupon(async () => {
      if (editingCoupon) {
        await updateMerchantCoupon(editingCoupon.id, payload);
      } else {
        await createMerchantCoupon(payload);
      }
      closeForm();
      coupons.refresh();
    }, t('tools.coupons.saveFailed'));
  }

  function remove(item: MerchantCoupon) {
    confirm({
      title: t('tools.coupons.deleteTitle'),
      message: t('tools.coupons.deleteMessage', { code: item.code }),
      confirmLabel: t('tools.delete'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      onConfirm: () => sendCoupon(async () => {
        await deleteMerchantCoupon(item.id);
        if (editingCoupon?.id === item.id) closeForm();
        coupons.refresh();
      }, t('tools.coupons.deleteFailed')),
    });
  }

  const latestRedemptions = useRef(0);
  const openRedemptions = useCallback(async (item: MerchantCoupon) => {
    const request = ++latestRedemptions.current;
    // A slow answer for one coupon must not appear under the name of the next.
    const isLatest = () => request === latestRedemptions.current;
    setRedemptionCoupon(item);
    setRedemptions([]);
    setRedemptionsError(null);
    setIsLoadingRedemptions(true);
    try {
      const response = await getMerchantCouponRedemptions(item.id);
      if (isLatest()) setRedemptions(response.data.items);
    } catch (err) {
      if (isLatest()) setRedemptionsError(describeApiError(err, t('tools.coupons.redemptionsFailed')));
    } finally {
      if (isLatest()) setIsLoadingRedemptions(false);
    }
  }, [t]);

  /** From the camera or typed in: the code stays in its box until the server has taken it. */
  async function redeem(scanned: string) {
    const token = scanned.trim();
    setIsScannerVisible(false);
    if (!token) return;
    await sendQr(async () => {
      setRedeemToken(token);
      const response = await redeemPublicMerchantCouponQr(token);
      setLastQrRedemption(response.data);
      setRedeemToken('');
      coupons.refresh();
      if (redemptionCoupon) void openRedemptions(redemptionCoupon);
    }, t('tools.coupons.qrRedeemFailed'));
  }

  useEffect(() => {
    if (!targetCouponId || !targetCouponMode) return;
    const routeKey = `${targetCouponMode}:${targetCouponId}`;
    if (handledRouteCouponKey === routeKey) return;

    const targetCoupon = (coupons.data?.data.items ?? []).find((item) => item.id === targetCouponId);
    if (!targetCoupon) return;

    setHandledRouteCouponKey(routeKey);
    if (targetCouponMode === 'edit') {
      setRedemptionCoupon(null);
      openEdit(targetCoupon);
      return;
    }
    void openRedemptions(targetCoupon);
  }, [coupons.data?.data.items, handledRouteCouponKey, openEdit, openRedemptions, targetCouponId, targetCouponMode]);

  const redeemedCoupon = lastQrRedemption?.coupon;

  return (
    <PanelCard icon="ticket-outline" title={t('tools.coupons.title')} subtitle={t('tools.coupons.subtitle')}>
      {isFormOpen ? (
        <View className="gap-3">
          {editingCoupon ? (
            <Surface variant="secondary" className="flex-row items-center gap-3 rounded-panel-inner p-3">
              <View className="size-10 items-center justify-center rounded-2xl" style={{ backgroundColor: withAlpha(primary, 0.14) }}>
                <Ionicons name="create-outline" size={18} color={primary} />
              </View>
              <View className="min-w-0 flex-1">
                <Text className="text-sm font-bold" style={{ color: theme.text }}>
                  {t('tools.coupons.editingTitle')}
                </Text>
                <Text className="font-mono text-xs" style={{ color: theme.textSecondary }}>
                  {editingCoupon.code}
                </Text>
              </View>
            </Surface>
          ) : null}
          <FormInput label={t('tools.coupons.code')} value={form.code} onChangeText={(value) => updateForm('code', value.toUpperCase())} placeholder={t('tools.coupons.codePlaceholder')} />
          <FormInput label={t('tools.coupons.name')} value={form.title} onChangeText={(value) => updateForm('title', value)} placeholder={t('tools.coupons.namePlaceholder')} />
          <FormInput label={t('tools.coupons.description')} value={form.description} onChangeText={(value) => updateForm('description', value)} placeholder={t('tools.coupons.descriptionPlaceholder')} multiline />
          <ChoiceChips
            label={t('tools.coupons.discountType')}
            options={toOptions(COUPON_DISCOUNT_TYPES, (value) => t(`tools.coupons.discountTypes.${value}`))}
            selected={form.discountType}
            onSelect={(value) => { if (value) updateForm('discountType', value); }}
          />
          {form.discountType === 'bogo' ? null : (
            <FormInput
              label={form.discountType === 'fixed' ? t('tools.coupons.valueFixed', { currency }) : t('tools.coupons.value')}
              value={form.discountValue}
              onChangeText={(value) => updateForm('discountValue', value)}
              placeholder={form.discountType === 'fixed' ? t('tools.coupons.valueFixedPlaceholder') : t('tools.coupons.valuePlaceholder')}
              keyboardType="decimal-pad"
            />
          )}
          <FormInput
            label={t('tools.coupons.minOrder', { currency })}
            value={form.minOrder}
            onChangeText={(value) => updateForm('minOrder', value)}
            placeholder={t('tools.coupons.minOrderPlaceholder')}
            keyboardType="decimal-pad"
          />
          <View className="flex-row gap-2">
            <View className="min-w-0 flex-1">
              <FormInput label={t('tools.coupons.maxUses')} value={form.maxUses} onChangeText={(value) => updateForm('maxUses', value)} placeholder={t('tools.coupons.maxUsesPlaceholder')} keyboardType="decimal-pad" />
            </View>
            <View className="min-w-0 flex-1">
              <FormInput label={t('tools.coupons.perMember')} value={form.maxUsesPerMember} onChangeText={(value) => updateForm('maxUsesPerMember', value)} placeholder={t('tools.coupons.perMemberPlaceholder')} keyboardType="decimal-pad" />
            </View>
          </View>
          <WhenField optional label={t('tools.coupons.validFrom')} value={form.validFrom} onChange={(value) => updateForm('validFrom', value)} testID="coupon-valid-from" />
          <WhenField optional label={t('tools.coupons.validUntil')} value={form.validUntil} onChange={(value) => updateForm('validUntil', value)} testID="coupon-valid-until" />
          <ChoiceChips
            label={t('tools.coupons.status')}
            options={toOptions(COUPON_STATUSES, (value) => t(`tools.coupons.statuses.${value}`))}
            selected={form.status}
            onSelect={(value) => { if (value) updateForm('status', value); }}
          />
          <ChoiceChips
            label={t('tools.coupons.appliesTo')}
            options={toOptions(COUPON_APPLIES_TO, (value) => t(`tools.coupons.applies.${value}`))}
            selected={form.appliesTo}
            onSelect={(value) => { if (value) setForm((current) => ({ ...current, appliesTo: value, appliesToIds: current.appliesTo === value ? current.appliesToIds : [] })); }}
          />
          {form.appliesTo !== 'all_listings' ? (
            <CouponScopePicker scope={form.appliesTo} selected={form.appliesToIds} onChange={(ids) => updateForm('appliesToIds', ids)} />
          ) : null}
          <HeroButton variant="primary" onPress={save} isDisabled={isSavingCoupon || !form.title.trim()}>
            {isSavingCoupon ? <Spinner size="sm" /> : null}
            <HeroButton.Label>{isSavingCoupon ? t('tools.coupons.saving') : editingCoupon ? t('tools.coupons.update') : t('tools.coupons.create')}</HeroButton.Label>
          </HeroButton>
          <HeroButton variant="secondary" onPress={closeForm} isDisabled={isSavingCoupon} testID="coupon-cancel">
            <HeroButton.Label>{t(editingCoupon ? 'tools.coupons.cancelEdit' : 'common:buttons.cancel')}</HeroButton.Label>
          </HeroButton>
        </View>
      ) : (
        <HeroButton variant="primary" onPress={() => setIsFormOpen(true)} testID="coupon-add">
          <AccentIcon name="add-outline" size={18} />
          <HeroButton.Label>{t('tools.coupons.create')}</HeroButton.Label>
        </HeroButton>
      )}
      <PanelList
        isLoading={coupons.isLoading}
        items={coupons.data?.data.items ?? []}
        emptyTitle={t('tools.coupons.empty')}
        error={coupons.error}
        onRetry={coupons.refresh}
        renderItem={(item: MerchantCoupon) => (
          <CouponToolCard
            key={item.id}
            item={item}
            currency={tenant?.currency}
            isBusy={isSavingCoupon}
            onEdit={() => openInForm(() => openEdit(item))}
            onRedemptions={() => void openRedemptions(item)}
            onDelete={() => void remove(item)}
          />
        )}
      />
      <Surface variant="secondary" className="gap-3 rounded-panel-inner p-3">
        <View className="flex-row items-start gap-3">
          <View className="size-10 items-center justify-center rounded-2xl" style={{ backgroundColor: withAlpha(primary, 0.14) }}>
            <Ionicons name="qr-code-outline" size={18} color={primary} />
          </View>
          <View className="min-w-0 flex-1">
            <Text className="text-sm font-bold" style={{ color: theme.text }}>{t('tools.coupons.qrRedeemTitle')}</Text>
            <Text className="text-xs leading-4" style={{ color: theme.textSecondary }}>{t('tools.coupons.qrRedeemHint')}</Text>
          </View>
        </View>
        <FormInput label={t('tools.coupons.qrToken')} value={redeemToken} onChangeText={setRedeemToken} placeholder={t('tools.coupons.qrTokenPlaceholder')} />
        <ScanButton label={t('tools.coupons.scanCamera')} primary={primary} onPress={() => setIsScannerVisible(true)} />
        <HeroButton variant="secondary" onPress={() => void redeem(redeemToken)} isDisabled={isRedeemingQr || !redeemToken.trim()}>
          {isRedeemingQr ? <Spinner size="sm" /> : null}
          <HeroButton.Label>{isRedeemingQr ? t('tools.coupons.redeemingQr') : t('tools.coupons.redeemQr')}</HeroButton.Label>
        </HeroButton>
        {lastQrRedemption ? (
          <HeroAlert status="success">
            <HeroAlert.Indicator />
            <HeroAlert.Content>
              <HeroAlert.Title>{t('tools.coupons.qrRedeemed')}</HeroAlert.Title>
              <HeroAlert.Description>
                {[
                  redeemedCoupon ? `${redeemedCoupon.title}: ${couponDiscountLabel(redeemedCoupon, tenant?.currency, t)}` : null,
                  ...(redeemedCoupon ? couponTerms(redeemedCoupon, tenant?.currency, t) : []),
                  t('tools.coupons.qrRedeemedDetail', {
                    date: lastQrRedemption.redeemed_at ? new Date(lastQrRedemption.redeemed_at).toLocaleString(dateLocale()) : t('tools.coupons.dateUnknown'),
                  }),
                ].filter(Boolean).join('\n')}
              </HeroAlert.Description>
            </HeroAlert.Content>
            <CloseButton onPress={() => setLastQrRedemption(null)} iconProps={{ size: 16, color: readable(primary) }} />
          </HeroAlert>
        ) : null}
      </Surface>

      <QrScannerSheet
        visible={isScannerVisible}
        title={t('tools.coupons.scanCamera')}
        onClose={() => setIsScannerVisible(false)}
        onScanned={(token) => void redeem(token)}
      />

      <BottomSheet visible={Boolean(redemptionCoupon)} onClose={() => setRedemptionCoupon(null)} snapPoints={['68%', '92%']} scrollable>
        <Surface variant="default" className="rounded-panel p-4">
            <View className="mb-4 flex-row items-center justify-between">
              <View className="min-w-0 flex-1">
                <Text className="text-lg font-bold" style={{ color: theme.text }}>{t('tools.coupons.redemptionsTitle')}</Text>
                <Text className="text-xs" style={{ color: theme.textSecondary }}>{redemptionCoupon?.title ?? ''}</Text>
              </View>
              <CloseButton onPress={() => setRedemptionCoupon(null)} iconProps={{ size: 20, color: readable(primary) }} />
            </View>
            {isLoadingRedemptions ? (
              <View className="py-10"><LoadingSpinner /></View>
            ) : redemptionsError && redemptionCoupon ? (
              <ErrorState subtitle={redemptionsError} onRetry={() => void openRedemptions(redemptionCoupon)} />
            ) : redemptions.length === 0 ? (
              <EmptyState icon="receipt-outline" title={t('tools.coupons.noRedemptions')} />
            ) : (
              <View style={{ gap: 10 }}>
                {redemptions.map((redemption) => (
                  <RedemptionRow key={redemption.id} redemption={redemption} currency={tenant?.currency} />
                ))}
              </View>
            )}
        </Surface>
      </BottomSheet>
      {confirmDialog}
    </PanelCard>
  );
}
