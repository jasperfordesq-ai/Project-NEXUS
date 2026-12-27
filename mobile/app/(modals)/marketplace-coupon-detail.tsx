// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { RefreshControl, ScrollView, useWindowDimensions, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { Ionicons } from '@/components/ui/Icon';
import { Card as HeroCard, CloseButton, Surface, Text } from 'heroui-native';
import { Chip } from '@/components/ui/StatusChip';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import QRCode from 'react-native-qrcode-svg';

import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import BottomSheet from '@/components/ui/BottomSheet';
import Door from '@/components/ui/Door';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import {
  generatePublicMerchantCouponQr,
  getMarketplaceSeller,
  getPublicMerchantCoupon,
  type MerchantCouponQrPayload,
  type PublicMerchantCoupon,
} from '@/lib/api/marketplace';
import { useApi } from '@/lib/hooks/useApi';
import { couponDiscountLabel, couponTerms } from '@/lib/marketplace/coupons';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { responsiveActionStyle } from '@/lib/layout/responsiveActions';
import { withAlpha } from '@/lib/utils/color';
import { dateLocale } from '@/lib/utils/dateLocale';
import { describeApiError } from '@/lib/api/describeApiError';
import { useReadableColour } from '@/lib/theme/accentForeground';
import AccentIcon from '@/components/ui/AccentIcon';
import { withRouteGate } from '@/components/withRouteGate';

function MarketplaceCouponDetailRoute() {
  return (
    <ModalErrorBoundary>
      <MarketplaceCouponDetailScreen />
    </ModalErrorBoundary>
  );
}

function MarketplaceCouponDetailScreen() {
  const readable = useReadableColour();
  const { t } = useTranslation(['marketplace', 'common']);
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { hasFeature, tenant } = useTenant();
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const couponId = Number(id);
  const safeCouponId = Number.isFinite(couponId) && couponId > 0 ? couponId : null;
  const coupon = useApi(() => safeCouponId ? getPublicMerchantCoupon(safeCouponId) : Promise.reject(new Error(t('publicCoupons.notFound'))), [safeCouponId], { enabled: hasFeature('merchant_coupons') && Boolean(safeCouponId) });
  const [qr, setQr] = useState<MerchantCouponQrPayload | null>(null);
  const [isQrOpen, setIsQrOpen] = useState(false);
  const [isQrLoading, setIsQrLoading] = useState(false);
  const item = coupon.data?.data ?? null;
  const shopId = item?.seller_id ?? null;
  // The coupon knows only the shop's number; the shop itself says what it is called.
  const shop = useApi(() => getMarketplaceSeller(shopId ?? 0), [shopId], { enabled: shopId !== null });
  const shopName = shop.data?.data.display_name ?? null;

  function openShop() {
    router.push({ pathname: '/(modals)/marketplace-seller', params: { id: String(shopId) } } as unknown as Href);
  }

  /** The code goes in the box at checkout, so take it along to the shop it works in. */
  async function copyCode() {
    if (!item) return;
    try {
      await Clipboard.setStringAsync(item.code);
      showToast({ title: t('publicCoupons.copied'), description: t('publicCoupons.copiedHint'), variant: 'success' });
      if (shopId !== null) openShop();
    } catch {
      showToast({ title: t('publicCoupons.copyFailed'), variant: 'danger' });
    }
  }

  async function openQr() {
    if (!safeCouponId) return;
    setIsQrLoading(true);
    try {
      const response = await generatePublicMerchantCouponQr(safeCouponId);
      setQr(response.data);
      setIsQrOpen(true);
    } catch (err) {
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('publicCoupons.qrFailed')), variant: 'danger' });
    } finally {
      setIsQrLoading(false);
    }
  }

  if (!hasFeature('merchant_coupons')) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
        <AppTopBar title={t('publicCoupons.details')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace-coupons' as Href} />
        <View className="flex-1 justify-center px-4" style={{ flex: 1 }}>
          <EmptyState icon="ticket-outline" title={t('publicCoupons.unavailableTitle')} subtitle={t('publicCoupons.unavailableSubtitle')} />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
      <AppTopBar title={t('publicCoupons.details')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace-coupons' as Href} />
      {coupon.isLoading && !item ? (
        <View className="flex-1 justify-center py-16" style={{ flex: 1 }}>
          <LoadingSpinner />
        </View>
      ) : !item && coupon.error && coupon.errorStatus !== 404 ? (
        <View className="flex-1 justify-center px-4" style={{ flex: 1 }}>
          <ErrorState subtitle={coupon.error} onRetry={coupon.refresh} testID="marketplace-coupon-error" />
        </View>
      ) : !item ? (
        <View className="flex-1 justify-center px-4" style={{ flex: 1 }}>
          <EmptyState
            icon="ticket-outline"
            title={t('publicCoupons.notFound')}
            actionLabel={t('publicCoupons.backToCoupons')}
            onAction={() => router.replace('/(modals)/marketplace-coupons' as Href)}
          />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={{ gap: 12, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 132 }}
          refreshControl={<RefreshControl refreshing={coupon.isLoading} onRefresh={coupon.refresh} tintColor={primary} colors={[primary]} />}
          testID="marketplace-coupon-scroll"
        >
          <CouponDetailCard
            item={item}
            currency={tenant?.currency}
            onUseOnline={() => void copyCode()}
            onQr={openQr}
            isQrLoading={isQrLoading}
          />
          {shopName ? (
            <Door testID="marketplace-coupon-shop" icon="storefront-outline" label={t('publicCoupons.shop', { name: shopName })} onPress={openShop} />
          ) : null}
        </ScrollView>
      )}

      <BottomSheet visible={isQrOpen} onClose={() => setIsQrOpen(false)} snapPoints={['58%', '84%']}>
        <Surface variant="default" className="rounded-panel p-4">
            <View className="mb-4 flex-row items-center justify-between">
              <View className="min-w-0 flex-1">
                <Text className="text-lg font-bold" style={{ color: theme.text }}>{t('publicCoupons.showQr')}</Text>
                <Text className="text-xs" style={{ color: theme.textSecondary }}>{qr?.coupon_code ?? item?.code ?? ''}</Text>
              </View>
              <CloseButton onPress={() => setIsQrOpen(false)} iconProps={{ size: 20, color: readable(primary) }} />
            </View>
            {qr ? (
              <View className="items-center gap-3">
                <View
                  className="rounded-2xl bg-white p-2"
                  accessible
                  accessibilityRole="image"
                  accessibilityLabel={t('publicCoupons.qrAlt')}
                >
                  <QRCode value={qr.token} size={208} backgroundColor="#ffffff" color="#000000" />
                </View>
                <Text className="text-center text-sm" style={{ color: theme.textSecondary }}>{t('publicCoupons.scanAtCheckout')}</Text>
                <Text className="text-xs" style={{ color: theme.textSecondary }}>
                  {t('publicCoupons.qrExpires', { time: new Date(qr.expires_at).toLocaleTimeString(dateLocale()) })}
                </Text>
                <Surface variant="secondary" className="rounded-2xl px-3 py-2">
                  <Text className="font-mono text-xs" style={{ color: theme.text }}>{qr.token}</Text>
                </Surface>
              </View>
            ) : null}
        </Surface>
      </BottomSheet>
    </SafeAreaView>
  );
}

function CouponDetailCard({
  item,
  currency,
  onUseOnline,
  onQr,
  isQrLoading,
}: {
  item: PublicMerchantCoupon;
  currency?: string;
  onUseOnline: () => void;
  onQr: () => void;
  isQrLoading: boolean;
}) {
  const { t } = useTranslation('marketplace');
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const actionStyle = responsiveActionStyle(width, fontScale);
  // It needs two of an item, and checkout in the app always buys one.
  const isTwoForOne = item.discount_type === 'bogo';
  const terms = [t(`publicCoupons.status.${item.status}`), ...couponTerms(item, currency, t)];
  return (
    <HeroCard className="overflow-hidden rounded-panel p-0">
      <View className="h-1.5" style={{ backgroundColor: primary }} />
      <HeroCard.Body className="gap-4 p-4">
        <View className="flex-row items-start justify-between gap-3">
          <View className="size-13 items-center justify-center rounded-3xl" style={{ backgroundColor: withAlpha(primary, 0.14) }}>
            <Ionicons name="ticket-outline" size={25} color={primary} />
          </View>
          <Chip size="sm" variant="secondary" style={{ backgroundColor: withAlpha(theme.success, 0.15) }}>
            <Chip.Label style={{ color: theme.success }}>{couponDiscountLabel(item, currency, t)}</Chip.Label>
          </Chip>
        </View>
        <View className="gap-2">
          <Text className="text-2xl font-bold" style={{ color: theme.text }}>{item.title}</Text>
          {item.description ? <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{item.description}</Text> : null}
        </View>
        <Surface variant="secondary" className="rounded-2xl p-4">
          <Text className="text-xs font-bold uppercase" style={{ color: theme.textSecondary }}>{t('publicCoupons.code')}</Text>
          <Text className="font-mono text-2xl font-bold" style={{ color: theme.text }}>{item.code}</Text>
        </Surface>
        {item.valid_until ? (
          <Text className="text-sm" style={{ color: theme.textSecondary }}>
            {t('publicCoupons.validUntil', { date: new Date(item.valid_until).toLocaleDateString(dateLocale()) })}
          </Text>
        ) : null}
        {terms.length > 0 ? (
          <View className="flex-row flex-wrap gap-2">
            {terms.map((term) => (
              <Chip key={term} size="sm" variant="secondary">
                <Chip.Label>{term}</Chip.Label>
              </Chip>
            ))}
          </View>
        ) : null}
        {isTwoForOne ? <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('publicCoupons.bogoInPerson')}</Text> : null}
        <View className="flex-row flex-wrap gap-2">
          {isTwoForOne ? null : (
            <HeroButton className="flex-1" variant="primary" onPress={onUseOnline} style={actionStyle}>
              <AccentIcon name="copy-outline" size={16} />
              <HeroButton.Label numberOfLines={2}>{t('publicCoupons.useOnline')}</HeroButton.Label>
            </HeroButton>
          )}
          {item.status === 'active' ? (
            <HeroButton className="flex-1" variant="secondary" onPress={onQr} isDisabled={isQrLoading} style={actionStyle}>
              <Ionicons name="qr-code-outline" size={16} color={primary} />
              <HeroButton.Label numberOfLines={2}>{isQrLoading ? t('publicCoupons.generatingQr') : t('publicCoupons.redeemInStore')}</HeroButton.Label>
            </HeroButton>
          ) : null}
        </View>
      </HeroCard.Body>
    </HeroCard>
  );
}

export default withRouteGate(MarketplaceCouponDetailRoute, 'marketplace-coupon-detail');
