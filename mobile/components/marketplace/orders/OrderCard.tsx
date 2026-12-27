// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { ComponentProps } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { Card as HeroCard, Surface, Text } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import AccentIcon from '@/components/ui/AccentIcon';
import Avatar from '@/components/ui/Avatar';
import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import RemoteImage from '@/components/ui/RemoteImage';
import { Chip } from '@/components/ui/StatusChip';
import { useOpenExternalUrl } from '@/components/ui/useOpenExternalUrl';
import {
  canCancel,
  canReportProblem,
  hasOpenPickup,
  isCollected,
  orderStatusHint,
  orderStatusLabel,
  type OrderMode,
} from '@/components/marketplace/orders/orderWording';
import type { MarketplaceDeliveryAddress, MarketplaceOrder } from '@/lib/api/marketplace';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { responsiveActionStyle } from '@/lib/layout/responsiveActions';
import { useMessageSeller } from '@/lib/marketplace/useMessageSeller';
import { useReadableColour } from '@/lib/theme/accentForeground';
import { withAlpha } from '@/lib/utils/color';
import { dateLocale } from '@/lib/utils/dateLocale';
import { formatMarketplaceCurrency } from '@/lib/utils/marketplaceCurrency';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';

type IconName = ComponentProps<typeof Ionicons>['name'];

const STATUS_ICONS: Record<string, IconName> = {
  pending_payment: 'card-outline',
  paid: 'cube-outline',
  processing: 'cube-outline',
  shipped: 'car-outline',
  delivered: 'checkmark-circle-outline',
  completed: 'checkmark-circle-outline',
  disputed: 'alert-circle-outline',
  cancelled: 'close-circle-outline',
  refunded: 'close-circle-outline',
};

function addressLines(address: MarketplaceDeliveryAddress): string {
  return [address.name, address.line1, address.line2, address.city, address.region, address.postcode, address.country]
    .filter(Boolean)
    .join('\n');
}

export function orderHasRating(item: MarketplaceOrder, role: 'buyer' | 'seller'): boolean {
  return item.ratings?.some((rating) => rating.rater_role === role) ?? false;
}

export default function OrderCard({
  item,
  mode,
  highlighted,
  isSubmitting,
  onUse,
  onShip,
  onCollected,
  onConfirmDelivery,
  onContinuePayment,
  onCancel,
  onRate,
  onReport,
  onDeliveryOffers,
}: {
  item: MarketplaceOrder;
  mode: OrderMode;
  highlighted: boolean;
  isSubmitting: boolean;
  /** Before anything one of its buttons does. */
  onUse: () => void;
  onShip: () => void;
  onCollected: () => void;
  onConfirmDelivery: () => void;
  onContinuePayment: () => void;
  onCancel: () => void;
  onRate: () => void;
  onReport: () => void;
  onDeliveryOffers: () => void;
}) {
  const readable = useReadableColour();
  const { t } = useTranslation('marketplace');
  const { tenant } = useTenant();
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const actionStyle = responsiveActionStyle(width, fontScale);
  const openExternal = useOpenExternalUrl();
  const isBuyer = mode === 'purchases';
  const { status } = item;
  const collected = isCollected(item);
  const openPickup = hasOpenPickup(item);
  const counterparty = isBuyer ? item.seller : item.buyer;
  const name = counterparty?.name?.trim() || t('orders.deliveryUnknown');
  const isClosed = status === 'cancelled' || status === 'refunded';
  const message = useMessageSeller(item.listing && !isClosed
    ? { id: item.listing.id, is_own: false, user: counterparty ?? null }
    : null);
  /**
   * 🔴 An order paid in time credits has a cash total of zero, so printing the cash total
   * showed the buyer "€0.00" for something they had just paid two credits for. Measured on
   * a device on 2026-08-22 (marketplace_orders 34 and 35, `time_credits_used` 2.00). Show
   * what was actually spent.
   */
  const timeCreditsUsed = Number(item.time_credits_used ?? 0);
  const cashTotal = Number(item.total_price ?? 0);
  const total = timeCreditsUsed > 0 && cashTotal <= 0
    ? t('orders.totalTimeCredits', { count: timeCreditsUsed })
    : item.given_away || item.payment_method === 'free'
      ? t('common.free')
      : formatMarketplaceCurrency(cashTotal, item.currency || tenant?.currency || '');
  const counterpartyLabel = item.given_away
    ? t(isBuyer ? 'orders.collect.giver' : 'orders.collect.claimer')
    : t(isBuyer ? 'orders.sellerLabel' : 'orders.buyerLabel');
  const imageUrl = resolveImageUrl(item.listing?.image?.url);
  const day = (value?: string | null) => value ? new Date(value).toLocaleDateString(dateLocale()) : null;
  const orderDate = day(item.created_at);
  const completesOn = status === 'delivered' ? day(item.auto_complete_at) : null;
  const statusColor = {
    pending: theme.warning,
    pending_payment: theme.warning,
    paid: primary,
    processing: primary,
    shipped: primary,
    delivered: theme.success,
    completed: theme.success,
    disputed: theme.error,
  }[status] ?? theme.textSecondary;
  const canManageCommunityDelivery = item.listing?.delivery_method === 'community_delivery'
    && ['paid', 'processing', 'shipped', 'delivered'].includes(status);
  // A sold item's page is closed to everybody but its owner.
  const canView = Boolean(item.listing?.id) && (!isBuyer || !item.listing?.status || item.listing.status === 'active');
  const showsAddress = !isBuyer && ['paid', 'shipped'].includes(status);

  const plainIcon = { secondary: primary, danger: '#fff' };
  const button = (label: string, icon: IconName, onPress: () => void, variant: 'primary' | 'secondary' | 'danger' = 'secondary', testID?: string) => (
    <HeroButton key={label} testID={testID} className="flex-1" size="md" variant={variant} isDisabled={isSubmitting} onPress={() => { onUse(); onPress(); }} style={actionStyle}>
      {variant === 'primary' ? <AccentIcon name={icon} size={14} /> : <Ionicons name={icon} size={14} color={plainIcon[variant]} />}
      <HeroButton.Label testID={testID ? `${testID}-label` : undefined} numberOfLines={2}>{label}</HeroButton.Label>
    </HeroButton>
  );
  const note = (label: string, icon: IconName, color: string = theme.textMuted) => (
    <Chip key={label} className="flex-1" size="md" variant="secondary" style={actionStyle}>
      <Ionicons name={icon} size={14} color={color} />
      <Chip.Label>{label}</Chip.Label>
    </Chip>
  );

  return (
    <HeroCard
      className="overflow-hidden rounded-panel p-0"
      style={{ borderWidth: highlighted ? 2 : 1, borderColor: highlighted ? primary : theme.border }}
      testID={`marketplace-order-card-${item.id}`}
    >
      <HeroCard.Body className="gap-3 p-3.5">
        <View className="flex-row gap-3">
          <View
            className="h-20 w-20 items-center justify-center overflow-hidden rounded-panel-inner"
            style={{ backgroundColor: withAlpha(primary, 0.12), borderWidth: 1, borderColor: withAlpha(primary, 0.16) }}
          >
            {imageUrl ? (
              <RemoteImage uri={imageUrl} className="h-full w-full" fallbackIcon="bag-handle-outline" />
            ) : (
              <Ionicons name="bag-handle-outline" size={28} color={primary} />
            )}
          </View>
          <View className="min-w-0 flex-1 gap-2">
            <View>
              <Text className="text-base font-bold" style={{ color: theme.text }} numberOfLines={2}>{item.listing?.title ?? item.order_number}</Text>
              <Text className="text-sm font-semibold" style={{ color: theme.textSecondary }}>{total}</Text>
            </View>
            {counterparty ? (
              <View className="flex-row items-center gap-2">
                <Avatar uri={counterparty.avatar_url ?? null} name={counterparty.name} size={28} />
                <View className="min-w-0 flex-1">
                  <Text className="text-xs" style={{ color: theme.textMuted }}>{counterpartyLabel}</Text>
                  <Text className="text-sm font-semibold" style={{ color: theme.text }} numberOfLines={1}>{counterparty.name}</Text>
                </View>
              </View>
            ) : null}
          </View>
        </View>
        <Surface variant="secondary" className="flex-row items-start gap-3 rounded-panel-inner p-3" style={{ borderWidth: 1, borderColor: theme.border }}>
          <View className="h-9 w-9 items-center justify-center rounded-2xl" style={{ backgroundColor: withAlpha(statusColor, 0.14) }}>
            <Ionicons
              name={collected && ['paid', 'shipped'].includes(status) ? 'bag-check-outline' : STATUS_ICONS[status] ?? 'information-circle-outline'}
              size={17}
              color={statusColor}
            />
          </View>
          <View className="min-w-0 flex-1 gap-1">
            <Text className="text-sm font-bold" style={{ color: readable(statusColor) }}>{orderStatusLabel(item, t)}</Text>
            <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>
              {orderStatusHint(item, mode, name, message !== null, t)}
            </Text>
            {completesOn ? (
              <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('orders.completesOn', { date: completesOn })}</Text>
            ) : null}
            {status === 'cancelled' && item.cancellation_reason ? (
              <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('orders.cancelledBecause', { reason: item.cancellation_reason })}</Text>
            ) : null}
          </View>
        </Surface>
        {showsAddress && item.delivery_address ? (
          <View testID={`marketplace-order-address-${item.id}`}>
            <Text className="text-xs" style={{ color: theme.textMuted }}>{t('orders.sendTo')}</Text>
            <Text selectable className="text-sm leading-5" style={{ color: theme.text }}>{addressLines(item.delivery_address)}</Text>
          </View>
        ) : null}
        {showsAddress && item.delivery_notes ? (
          <View>
            <Text className="text-xs" style={{ color: theme.textMuted }}>{t('orders.deliveryNotes')}</Text>
            <Text selectable className="text-sm leading-5" style={{ color: theme.text }}>{item.delivery_notes}</Text>
          </View>
        ) : null}
        {item.tracking_number || item.tracking_url ? (
          <View className="flex-row flex-wrap items-center gap-2">
            {item.tracking_number ? (
              <Text selectable className="text-xs" style={{ color: theme.textSecondary }}>
                {t('orders.tracking', { number: item.tracking_number })}
              </Text>
            ) : null}
            {item.tracking_url ? (
              <HeroButton size="sm" variant="secondary" onPress={() => void openExternal(item.tracking_url)}>
                <Ionicons name="open-outline" size={14} color={primary} />
                <HeroButton.Label>{t('orders.track')}</HeroButton.Label>
              </HeroButton>
            ) : null}
          </View>
        ) : null}
        <View className="flex-row flex-wrap gap-2">
          {isBuyer && status === 'pending_payment' ? button(t('orders.continuePayment'), 'card-outline', onContinuePayment, 'primary', 'marketplace-order-action-continue-payment') : null}
          {openPickup ? (isBuyer
            ? button(t('orders.collect.showCode'), 'qr-code-outline', () => router.push('/(modals)/marketplace-pickups' as Href), 'primary')
            : button(t('orders.collect.scanCode'), 'qr-code-outline', () => router.push('/(modals)/marketplace-pickup-scan' as Href), 'primary')
          ) : null}
          {message ? button(t('orders.message'), 'chatbubble-outline', message, collected && status === 'paid' && !openPickup ? 'primary' : 'secondary', `marketplace-order-message-${item.id}`) : null}
          {collected && (status === 'paid' || (isBuyer && status === 'shipped')) ? button(t('orders.collect.markCollected'), 'checkmark-circle-outline', onCollected, status === 'shipped' ? 'primary' : 'secondary') : null}
          {isBuyer && !collected && status === 'paid' ? note(t('orders.waitingShipment'), 'cube-outline') : null}
          {isBuyer && !collected && status === 'shipped' ? button(t('orders.confirmDelivery'), 'checkmark-circle-outline', onConfirmDelivery, 'primary') : null}
          {!isBuyer && !collected && status === 'paid' ? button(t('orders.markShipped'), 'car-outline', onShip, 'primary') : null}
          {!isBuyer && status === 'completed' && orderHasRating(item, 'buyer') ? note(t('orders.buyerRated'), 'star', theme.success) : null}
          {isBuyer && status === 'completed' ? (orderHasRating(item, 'buyer')
            ? note(t('orders.rated'), 'star', theme.success)
            : button(t('orders.rate'), 'star-outline', onRate)
          ) : null}
          {canManageCommunityDelivery ? button(t('orders.deliveryOffers'), 'people-outline', onDeliveryOffers) : null}
          {canView ? button(t('actions.view'), 'open-outline', () => router.push({ pathname: '/(modals)/marketplace-detail', params: { id: String(item.listing?.id) } } as unknown as Href)) : null}
          {canCancel(item) ? button(t(item.given_away ? 'orders.collect.cancel' : 'orders.cancel'), 'close-circle-outline', onCancel, 'danger') : null}
          {/* A seller who cannot send a paid order has this and nothing else: only a free order can be cancelled by then. */}
          {canReportProblem(item) && (isBuyer || (status === 'paid' && !canCancel(item))) ? button(t('orders.dispute'), 'alert-circle-outline', onReport) : null}
        </View>
        <Text className="text-xs" style={{ color: theme.textMuted }}>
          {[t('orders.number', { number: item.order_number }), orderDate, item.quantity > 1 ? t('orders.quantity', { count: item.quantity }) : null].filter(Boolean).join(' · ')}
        </Text>
      </HeroCard.Body>
    </HeroCard>
  );
}
