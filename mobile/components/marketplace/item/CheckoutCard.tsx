// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { ComponentProps, ReactNode } from 'react';
import { View } from 'react-native';
import { Card as HeroCard, Text } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import {
  ADDRESS_FIELDS,
  type AddressField,
  type FulfilmentChoice,
  type ItemCheckout,
  type PaymentMethod,
} from '@/components/marketplace/item/useItemCheckout';
import AccentIcon from '@/components/ui/AccentIcon';
import { Ionicons } from '@/components/ui/Icon';
import Input from '@/components/ui/Input';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import TextArea from '@/components/ui/TextArea';
import type { MarketplacePickupSlotOption, MarketplaceShippingOption } from '@/lib/api/marketplace';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { dateLocale } from '@/lib/utils/dateLocale';
import { formatMarketplaceCurrency } from '@/lib/utils/marketplaceCurrency';

const ADDRESS_LINE_MAX = 200;
const DELIVERY_NOTES_MAX = 500;

const AUTOFILL: Record<AddressField, ComponentProps<typeof Input>['autoComplete']> = {
  name: 'name',
  line1: 'address-line1',
  line2: 'address-line2',
  city: 'postal-address-locality',
  region: 'postal-address-region',
  postcode: 'postal-code',
  country: 'country',
};

/**
 * How the item reaches the member, how it is paid for, and what it comes to. A free item that is
 * simply collected has nothing to choose, so it gets no card at all.
 */
export default function CheckoutCard({ checkout, isFree, sellerName }: { checkout: ItemCheckout; isFree: boolean; sellerName: string }) {
  const { t } = useTranslation('marketplace');
  const theme = useTheme();
  const { method, fulfilment } = checkout;
  const offersChoice = checkout.supportsShipping || checkout.fulfilments.includes('community');
  if (isFree && !offersChoice && checkout.slots.length === 0 && !checkout.slotsFailed && !checkout.slotsAllTaken) return null;

  return (
    <HeroCard className="mb-3 rounded-panel p-0">
      <HeroCard.Body className="gap-4 p-4">
        <Text accessibilityRole="header" className="text-base font-bold" style={{ color: theme.text }}>
          {t(isFree ? 'claim.howTitle' : 'checkout.title')}
        </Text>

        {checkout.methods.length > 1 ? (
          <Group label={t('checkout.paymentMethodLabel')}>
            {checkout.methods.map((option: PaymentMethod) => (
              <Option
                key={option}
                icon={option === 'cash' ? 'card-outline' : 'time-outline'}
                label={option === 'cash'
                  ? t('checkout.payWithMoney', { amount: checkout.priceText })
                  : t('checkout.payWithTimeCredits', { count: checkout.credits, replace: { count: checkout.creditsText } })}
                isChosen={method === option}
                onPress={() => checkout.chooseMethod(option)}
                testID={option === 'cash' ? 'marketplace-payment-cash' : 'marketplace-payment-time-credits'}
              />
            ))}
          </Group>
        ) : null}

        {offersChoice ? (
          <Group label={isFree ? undefined : t('checkout.deliveryTitle')} name={t('checkout.deliveryTitle')}>
            {checkout.fulfilments.map((option) => (
              <Option
                key={option}
                icon={option === 'pickup' ? 'location-outline' : option === 'community' ? 'people-outline' : 'cube-outline'}
                label={option === 'pickup' ? t('checkout.collectMyself')
                  : option === 'community' ? t('checkout.askNeighbour')
                    : shippingLabel(checkout.shippingOptions, option)}
                isChosen={fulfilment === option}
                onPress={() => checkout.chooseFulfilment(option)}
                testID={option === 'pickup' ? 'marketplace-fulfilment-pickup'
                  : option === 'community' ? 'marketplace-fulfilment-community'
                    : `marketplace-shipping-option-${option.slice('shipping:'.length)}`}
              />
            ))}
            {!checkout.supportsShipping ? null
              : checkout.shippingState === 'loading' ? <Text style={{ color: theme.textSecondary }}>{t('checkout.shippingLoading')}</Text>
                : checkout.shippingState === 'failed' ? <LoadFailed text={t('checkout.shippingLoadFailed')} onRetry={checkout.askAgain} testID="marketplace-shipping-retry" />
                  : checkout.shippingOptions.length === 0 ? (
                    <Text style={{ color: theme.textSecondary }}>
                      {t(checkout.isShippingInOtherCurrency ? 'checkout.shippingOtherCurrency' : 'checkout.shippingUnavailable')}
                    </Text>
                  ) : null}
            {fulfilment === 'community' ? (
              <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('checkout.neighbourHint')}</Text>
            ) : null}
          </Group>
        ) : null}

        {checkout.slots.length > 0 ? (
          <Group label={t('pickup.chooseSlot')}>
            {checkout.slots.map((slot) => (
              <Option
                key={slot.id}
                icon="calendar-outline"
                label={slotLabel(slot, t('pickup.slotFallback', { id: slot.id }))}
                isChosen={checkout.slotId === slot.id}
                onPress={() => checkout.toggleSlot(slot.id)}
                testID={`marketplace-pickup-slot-${slot.id}`}
              />
            ))}
          </Group>
        ) : null}

        {checkout.slotsFailed ? (
          <LoadFailed text={t('pickup.loadFailed')} onRetry={checkout.askAgain} testID="marketplace-pickup-retry" />
        ) : checkout.slotsAllTaken ? (
          <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('pickup.allTaken', { name: sellerName })}</Text>
        ) : null}

        {checkout.needsAddress ? (
          <View className="gap-3" testID="marketplace-delivery-address">
            <View className="gap-1">
              <Text accessibilityRole="header" className="text-sm font-semibold" style={{ color: theme.text }}>{t('address.title')}</Text>
              <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('address.hint')}</Text>
            </View>
            {ADDRESS_FIELDS.map((field) => (
              <Input
                key={field}
                label={t(`address.${field}`)}
                value={checkout.address[field] ?? ''}
                onChangeText={(value) => checkout.setAddressField(field, value)}
                error={field === 'line1' && checkout.addressMissing ? t('address.required') : undefined}
                autoComplete={AUTOFILL[field]}
                maxLength={ADDRESS_LINE_MAX}
                testID={`marketplace-address-${field}`}
              />
            ))}
            <TextArea
              label={t('address.notes')}
              value={checkout.deliveryNotes}
              onChangeText={checkout.setDeliveryNotes}
              maxLength={DELIVERY_NOTES_MAX}
              testID="marketplace-address-notes"
            />
          </View>
        ) : null}

        {/* 🔴 What the member is about to pay, before they pay it (audit 2026-09-07, D/F-1). */}
        {isFree ? null : (
          <View className="gap-1 rounded-panel-inner p-3" style={{ backgroundColor: theme.borderSubtle }} testID="marketplace-checkout-summary">
            {method === 'cash' ? (
              <>
                <SummaryRow label={t('checkout.summaryItem')} value={checkout.priceText} />
                {checkout.shippingText ? <SummaryRow label={t('checkout.summaryShipping')} value={checkout.shippingText} /> : null}
                {checkout.discountText ? <SummaryRow label={t('checkout.summaryDiscount')} value={checkout.discountText} /> : null}
              </>
            ) : null}
            <SummaryRow label={t('checkout.summaryTotal')} value={checkout.totalLabel} isTotal testID="marketplace-checkout-total" />
          </View>
        )}

        {checkout.couponsOn ? (
          <View className="flex-row gap-2">
            <Input
              containerClassName="min-w-0 flex-1"
              label={t('checkout.coupon')}
              value={checkout.couponCode}
              onChangeText={checkout.setCouponCode}
              placeholder={t('checkout.couponPlaceholder')}
              autoCapitalize="characters"
              autoCorrect={false}
            />
            <HeroButton
              className="self-end"
              variant="secondary"
              onPress={() => void checkout.applyCoupon()}
              isDisabled={checkout.isBusy || checkout.couponApplied || !checkout.couponCode.trim()}
            >
              <HeroButton.Label>{checkout.couponApplied ? t('checkout.applied') : t('checkout.apply')}</HeroButton.Label>
            </HeroButton>
          </View>
        ) : null}
      </HeroCard.Body>
    </HeroCard>
  );
}

function Group({ label, name, children }: { label?: string; name?: string; children: ReactNode }) {
  const theme = useTheme();
  return (
    <View className="gap-2" accessibilityRole="radiogroup" accessibilityLabel={label ?? name}>
      {label ? <Text className="text-sm font-semibold" style={{ color: theme.textSecondary }}>{label}</Text> : null}
      {children}
    </View>
  );
}

/** One choice to a line, so a long label or large text wraps instead of being cut. */
function Option({ icon, label, isChosen, onPress, testID }: {
  icon: ComponentProps<typeof Ionicons>['name'];
  label: string;
  isChosen: boolean;
  onPress: () => void;
  testID: string;
}) {
  const primary = usePrimaryColor();
  return (
    <HeroButton
      variant={isChosen ? 'primary' : 'secondary'}
      className="justify-start"
      style={{ minHeight: 48 }}
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked: isChosen, selected: isChosen }}
      testID={testID}
    >
      {isChosen ? <AccentIcon name={icon} size={17} /> : <Ionicons name={icon} size={17} color={primary} />}
      <HeroButton.Label className="min-w-0 shrink">{label}</HeroButton.Label>
    </HeroButton>
  );
}

function LoadFailed({ text, onRetry, testID }: { text: string; onRetry: () => void; testID: string }) {
  const { t } = useTranslation('common');
  const theme = useTheme();
  return (
    <View className="gap-2">
      <Text accessibilityRole="alert" className="text-sm leading-5" style={{ color: theme.error }}>{text}</Text>
      <HeroButton variant="secondary" className="self-start" style={{ minHeight: 48 }} onPress={onRetry} testID={testID}>
        <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>
      </HeroButton>
    </View>
  );
}

function SummaryRow({ label, value, isTotal = false, testID }: { label: string; value: string; isTotal?: boolean; testID?: string }) {
  const theme = useTheme();
  const style = { color: isTotal ? theme.text : theme.textSecondary };
  return (
    <View className="flex-row flex-wrap items-center justify-between gap-x-3" testID={testID}>
      <Text className={isTotal ? 'text-sm font-bold' : 'text-sm'} style={style}>{label}</Text>
      <Text className={isTotal ? 'text-base font-bold' : 'text-sm'} style={style}>{value}</Text>
    </View>
  );
}

function slotLabel(slot: MarketplacePickupSlotOption, fallback: string): string {
  const start = slot.slot_start ? new Date(slot.slot_start) : null;
  if (!start || Number.isNaN(start.getTime())) return fallback;
  return start.toLocaleString(dateLocale(), { dateStyle: 'medium', timeStyle: 'short' });
}

function shippingLabel(options: MarketplaceShippingOption[], choice: FulfilmentChoice): string {
  const option = options.find(({ id }) => choice === `shipping:${id}`);
  if (!option) return '';
  // The same symbol style as the item price and the total (audit 2026-09-07, D/F-18).
  return `${option.courier_name} · ${formatMarketplaceCurrency(Number(option.price) || 0, option.currency)}`;
}
