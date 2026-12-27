// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';
import { router, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { useAppToast } from '@/components/ui/AppToast';
import { useConfirm } from '@/components/ui/useConfirm';
import { describeApiError } from '@/lib/api/describeApiError';
import {
  confirmMarketplacePayment,
  createMarketplaceOrder,
  createMarketplacePaymentIntent,
  getMarketplaceListingPickupSlots,
  getMarketplaceSellerShippingOptions,
  validateMarketplaceCoupon,
  type MarketplaceDeliveryAddress,
  type MarketplaceListingDetail,
  type MarketplacePickupSlotOption,
  type MarketplaceShippingOption,
} from '@/lib/api/marketplace';
import * as Haptics from '@/lib/haptics';
import { useAuth } from '@/lib/hooks/useAuth';
import { useTenant } from '@/lib/hooks/useTenant';
import { markMarketplaceStale } from '@/lib/marketplace/marketplaceChanges';
import { marketplacePriceLabel } from '@/lib/marketplace/price';
import { useMarketplaceSettings } from '@/lib/marketplace/useMarketplaceSettings';
import { useMessagingOn } from '@/lib/marketplace/useMessageSeller';
import {
  acknowledgeMarketplaceCheckout,
  reserveMarketplaceCheckout,
  reviseMarketplaceCheckout,
  type CheckoutOperation,
  type CheckoutPayload,
} from '@/lib/marketplaceCheckoutOperation';
import { isFinalCheckoutRefusal } from '@/lib/marketplaceCheckoutRefusal';
import { presentMarketplacePayment } from '@/lib/payments/marketplacePayment';
import { formatDecimal } from '@/lib/utils/decimal';
import { formatMarketplaceCurrency } from '@/lib/utils/marketplaceCurrency';
import { openExternalUrl } from '@/lib/utils/openExternalUrl';

export type FulfilmentChoice = 'pickup' | 'community' | `shipping:${number}`;
export type PaymentMethod = 'cash' | 'time_credits' | 'free';
export const ADDRESS_FIELDS = ['name', 'line1', 'line2', 'city', 'region', 'postcode', 'country'] as const;
export type AddressField = (typeof ADDRESS_FIELDS)[number];

/** Whether this member can take the item here, and how they could pay for it. */
export function paymentMethodsFor(
  listing: MarketplaceListingDetail,
  acceptedOfferAmount: number | null,
  cardPaymentsOn: boolean,
): PaymentMethod[] {
  // By card only where both the community and this seller can take one: it could only be refused.
  const card = cardPaymentsOn && listing.seller_accepts_cards === true;
  if (acceptedOfferAmount !== null) return card && acceptedOfferAmount > 0 ? ['cash'] : [];
  if (listing.price_type === 'free') return ['free'];
  // The server sells nothing else directly: negotiable and contact items refuse an order,
  // whatever they cost in time credits.
  if (listing.price_type !== 'fixed') return [];
  return [
    ...(card && Number(listing.price ?? 0) > 0 ? ['cash' as const] : []),
    ...(Number(listing.time_credit_price ?? 0) > 0 ? ['time_credits' as const] : []),
  ];
}

/** What the member had chosen on an earlier try; collecting is the usual choice anyway. */
function earlierFulfilment(payload?: CheckoutPayload): FulfilmentChoice | null {
  if (payload?.shipping_option_id) return `shipping:${payload.shipping_option_id}`;
  return payload?.shipping_method === 'community_delivery' ? 'community' : null;
}

export function useItemCheckout({ listing, isOwner, acceptedOfferId, acceptedOfferAmount, revision, onUncertain, onOrdered, onRefused }: {
  listing: MarketplaceListingDetail;
  isOwner: boolean;
  acceptedOfferId: number | null;
  acceptedOfferAmount: number | null;
  /** An earlier try whose result is unknown, being corrected under its original key. */
  revision: CheckoutOperation | null;
  onUncertain: () => void;
  /** The server made the order: there is nothing left to correct. */
  onOrdered: () => void;
  /** The server said no and nothing was bought: the item may have changed. */
  onRefused: () => void;
}) {
  const { t } = useTranslation(['marketplace', 'common']);
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const { user } = useAuth();
  const { tenant, hasFeature } = useTenant();
  const { settings } = useMarketplaceSettings();
  const messagingOn = useMessagingOn();

  const isOfferCheckout = acceptedOfferId !== null && acceptedOfferAmount !== null;
  const methods = paymentMethodsFor(listing, isOfferCheckout ? acceptedOfferAmount : null, settings.card_payments);
  // An accepted offer is this member's to finish, though the item is off the lists for everybody else.
  const canTake = !isOwner && (isOfferCheckout
    ? ['active', 'reserved'].includes(listing.status)
    : listing.status === 'active' && listing.is_available !== false);
  const canBuy = canTake && methods.length > 0;

  const [chosenMethod, setChosenMethod] = useState<PaymentMethod | null>(revision?.payload.payment_method ?? null);
  const method = chosenMethod && methods.includes(chosenMethod) ? chosenMethod : methods[0] ?? 'free';

  const [slots, setSlots] = useState<MarketplacePickupSlotOption[]>([]);
  // Waiting from the first moment: starting as ready left Buy open until the question was sent,
  // and a press in between was lost, or sent an order without its collection time.
  const [slotsState, setSlotsState] = useState<'ready' | 'loading' | 'failed'>('loading');
  const [slotsAllTaken, setSlotsAllTaken] = useState(false);
  const [chosenSlotId, setSlotId] = useState<number | null>(revision?.payload.pickup_slot_id ?? null);
  const [allShipping, setAllShipping] = useState<MarketplaceShippingOption[]>([]);
  // Without a seller there is nobody to ask, so there is nothing to wait for.
  const [shippingState, setShippingState] = useState<'ready' | 'loading' | 'failed'>(() => (listing.user?.id ? 'loading' : 'ready'));
  // Counted up to ask for the collection times and the postage again.
  const [asked, setAsked] = useState(0);
  const askAgain = () => setAsked((count) => count + 1);
  const [chosenFulfilment, setChosenFulfilment] = useState<FulfilmentChoice | null>(() => earlierFulfilment(revision?.payload));
  const [couponCode, setCouponCode] = useState(revision?.payload.coupon_code ?? '');
  const [couponApplied, setCouponApplied] = useState(false);
  /*
    🔴 The server tells us what the coupon is worth and the app threw it away, so a member
    saw "Applied" and no figure (audit 2026-09-07, D/F-1). Cleared whenever the code, the
    delivery choice or the payment method changes, because the discount was checked against those.
  */
  const [couponDiscount, setCouponDiscount] = useState<number | null>(null);
  const couponCheck = useRef(0);
  const [address, setAddress] = useState<Partial<Record<AddressField, string>>>(revision?.payload.delivery_address ?? {});
  const [deliveryNotes, setDeliveryNotes] = useState(revision?.payload.delivery_notes ?? '');
  const [addressMissing, setAddressMissing] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const submitting = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const supportsPickup = Boolean(listing.local_pickup || listing.delivery_method === 'pickup');
  useEffect(() => {
    if (!canBuy || !supportsPickup) return undefined;
    let current = true;
    setSlotsState('loading');
    getMarketplaceListingPickupSlots(listing.id, acceptedOfferId)
      .then((response) => {
        if (!current) return;
        setSlots(response.data);
        setSlotsAllTaken(response.meta?.all_taken === true);
        setSlotsState('ready');
      })
      .catch(() => { if (current) setSlotsState('failed'); });
    return () => { current = false; };
  }, [acceptedOfferId, asked, canBuy, listing.id, supportsPickup]);

  const supportsShipping = listing.delivery_method === 'shipping' || listing.delivery_method === 'both';
  const sellerUserId = listing.user?.id;
  useEffect(() => {
    if (!canBuy || !supportsShipping || !sellerUserId) return undefined;
    let current = true;
    setShippingState('loading');
    getMarketplaceSellerShippingOptions(sellerUserId)
      .then((response) => {
        if (!current) return;
        setAllShipping(response.data.filter((option) => option.is_active !== false));
        setShippingState('ready');
      })
      .catch(() => { if (current) setShippingState('failed'); });
    return () => { current = false; };
  }, [asked, canBuy, sellerUserId, supportsShipping]);

  const currency = listing.price_currency || tenant?.currency || undefined;
  // The server refuses postage in another currency than the item's.
  const ownCurrencyShipping = allShipping.filter((option) => (
    !currency || !option.currency || option.currency.toUpperCase() === currency.toUpperCase()
  ));
  // Postage is money: only an order paid by card can carry it.
  const shippingOptions = method === 'cash' ? ownCurrencyShipping
    : ownCurrencyShipping.filter((option) => Number(option.price ?? 0) <= 0);
  const supportsCommunity = listing.delivery_method === 'community_delivery' && settings.community_delivery;
  const fulfilments: FulfilmentChoice[] = [
    ...(supportsPickup ? ['pickup' as const] : []),
    ...(supportsCommunity ? ['community' as const] : []),
    ...shippingOptions.map((option) => `shipping:${option.id}` as const),
  ];
  const usualShipping = shippingOptions.find((option) => option.is_default) ?? shippingOptions[0];
  const usualFulfilment: FulfilmentChoice | null = supportsPickup ? 'pickup'
    : supportsCommunity ? 'community'
      : usualShipping ? `shipping:${usualShipping.id}` : null;
  const fulfilment = chosenFulfilment && fulfilments.includes(chosenFulfilment) ? chosenFulfilment : usualFulfilment;
  const shippingOption = shippingOptions.find((option) => fulfilment === `shipping:${option.id}`) ?? null;
  const fulfilmentReady = fulfilment !== null || (!supportsShipping && !supportsCommunity);
  const isCollected = fulfilment === 'pickup';
  const needsSlot = isCollected && slotsState !== 'failed' && slots.length > 0;
  const slotId = needsSlot && slots.some(({ id }) => id === chosenSlotId) ? chosenSlotId : null;
  const needsAddress = fulfilment !== null && fulfilment !== 'pickup';

  const price = isOfferCheckout ? acceptedOfferAmount : Number(listing.price ?? 0);
  const credits = Number(listing.time_credit_price ?? 0);
  const creditsText = formatDecimal(credits, 2);
  const creditsLabel = marketplacePriceLabel({ ...listing, price: null, price_type: 'fixed' }, t, currency);
  const shippingCost = shippingOption ? Number(shippingOption.price) || 0 : 0;
  const discount = couponApplied && couponDiscount !== null ? couponDiscount : 0;
  const totalLabel = method === 'free' ? t('common.free')
    : method === 'time_credits' ? creditsLabel
      : formatMarketplaceCurrency(Math.max(0, price + shippingCost - discount), currency);
  const couponsOn = !isOfferCheckout && method === 'cash' && hasFeature('merchant_coupons');

  const forgetCoupon = useCallback(() => {
    couponCheck.current += 1;
    setCouponApplied(false);
    setCouponDiscount(null);
  }, []);
  // The discount was worked out for this price, postage and way to pay.
  const shippingOptionId = shippingOption?.id;
  useEffect(() => { forgetCoupon(); }, [forgetCoupon, method, price, shippingOptionId]);

  function warn(description: string) {
    showToast({ title: t('common:errors.alertTitle'), description, variant: 'warning' });
  }

  function openOrder(orderId: number) {
    // In place of the item: it may be gone by now, and Back would land on "no longer here".
    router.replace({ pathname: '/(modals)/marketplace-orders', params: { mode: 'purchases', order_id: String(orderId) } } as unknown as Href);
  }

  function deliveryAddress(): MarketplaceDeliveryAddress | null {
    const filled = Object.fromEntries(
      ADDRESS_FIELDS.map((field) => [field, address[field]?.trim() ?? '']).filter(([, value]) => value),
    ) as Partial<MarketplaceDeliveryAddress>;
    return filled.line1 ? { ...filled, line1: filled.line1 } : null;
  }

  function buildPayload(): CheckoutPayload {
    const notes = deliveryNotes.trim();
    const sendTo = needsAddress ? deliveryAddress() : null;
    return {
      listing_id: listing.id,
      ...(isOfferCheckout ? { offer_id: acceptedOfferId } : {}),
      quantity: 1,
      ...(shippingOption ? { shipping_option_id: shippingOption.id } : {}),
      ...(fulfilment === 'community' ? { shipping_method: 'community_delivery' as const } : {}),
      // The server refuses the word "pickup" for an item that never said it can be collected.
      ...(fulfilment === 'pickup' && listing.local_pickup ? { shipping_method: 'pickup' as const } : {}),
      ...(slotId !== null ? { pickup_slot_id: slotId } : {}),
      ...(sendTo ? { delivery_address: sendTo } : {}),
      ...(sendTo && notes ? { delivery_notes: notes } : {}),
      ...(couponsOn && couponApplied && couponCode.trim() ? { coupon_code: couponCode.trim().toUpperCase() } : {}),
      payment_method: method,
    };
  }

  /*
    🔴 A time-credit or free checkout has no payment sheet, so the tap on "Buy" WAS the
    purchase: the server debits the wallet as the order is created. One mis-tap spent a
    member's credits with nothing to confirm (audit 2026-09-07, D/F-2). A card purchase
    keeps its single tap, because the Stripe sheet is itself the confirmation.
  */
  function start() {
    if (submitting.current || !canBuy) return;
    if (!fulfilmentReady) return warn(t(shippingState === 'failed' ? 'checkout.shippingLoadFailed' : 'checkout.deliveryRequired'));
    if (isCollected && slotsState === 'failed') return warn(t('pickup.loadFailed'));
    if (needsSlot && slotId === null) return warn(t('checkout.slotRequired'));
    if (needsAddress && !deliveryAddress()) {
      setAddressMissing(true);
      return warn(t('address.required'));
    }
    if (couponsOn && couponCode.trim() && !couponApplied) return warn(t('checkout.couponNotApplied'));
    if (method === 'cash') {
      void complete();
      return;
    }
    const isClaim = method === 'free';
    confirm({
      title: isClaim ? t('claim.confirmTitle') : t('checkout.confirmPurchaseTitle'),
      message: isClaim
        ? t('checkout.confirmFree', { title: listing.title })
        : t('checkout.confirmTimeCredits', { count: credits, title: listing.title, replace: { count: creditsText } }),
      confirmLabel: isClaim ? t('claim.action') : t('detail.buyNow'),
      cancelLabel: t('common:buttons.cancel'),
      confirmTestID: 'marketplace-confirm-purchase',
      onConfirm: () => void complete(),
    });
  }

  function sayDone() {
    if (method !== 'free') {
      showToast({ title: t('checkout.paymentCompleteTitle'), description: t('checkout.paymentCompleteHint'), variant: 'success' });
      return;
    }
    const name = listing.user?.name ?? t('common.seller');
    showToast({
      title: t('claim.reserved'),
      description: needsAddress ? t('claim.sending', { name })
        : messagingOn ? t('claim.arrange', { name }) : t('messaging.inPerson'),
      variant: 'success',
    });
  }

  /**
   * 🔴 How each try ends, and whether its retry key is kept. The key is what stops the server
   * making a second order, so it is dropped only when the end is certain:
   *
   * | end                                                        | key     | the member sees     |
   * |------------------------------------------------------------|---------|---------------------|
   * | the key could not be stored first                          | none    | the item; not sent  |
   * | an unfinished try was found stored                         | kept    | the recovery page   |
   * | refused for good, on the first try                         | dropped | the item + reason   |
   * | refused for good, but the key could not be dropped         | kept    | the recovery page   |
   * | refused while correcting an uncertain earlier try          | kept    | the recovery page   |
   * | no answer, 5xx, or an answer that is not final             | kept    | the recovery page   |
   * | an answer without an order in it                           | kept    | the recovery page   |
   * | the member left, or changed account, before the answer     | kept    | nothing             |
   * | ordered, nothing (more) to pay                             | dropped | their order         |
   * | ordered and paid by card, confirmed                        | dropped | their order         |
   * | ordered, card not taken, or taken but not confirmed        | kept    | their order         |
   */
  async function complete() {
    if (submitting.current) return;
    submitting.current = true;
    setIsBusy(true);
    try {
      await order();
    } catch (err) {
      if (mounted.current) {
        showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.orderFailed')), variant: 'danger' });
      }
    } finally {
      submitting.current = false;
      if (mounted.current) setIsBusy(false);
    }
  }

  async function order() {
    const payload = buildPayload();
    const identity = { userId: user?.id ?? 0, tenantSlug: tenant?.slug ?? '' };
    // Throws before anything is sent when the key cannot be stored.
    const reserved = revision
      ? { operation: await reviseMarketplaceCheckout(identity, revision, payload), recovered: false }
      : await reserveMarketplaceCheckout(identity, payload);
    if (!mounted.current) return;
    if (reserved.recovered) {
      onUncertain();
      return;
    }
    const { operation } = reserved;

    let response: Awaited<ReturnType<typeof createMarketplaceOrder>>;
    try {
      response = await createMarketplaceOrder({ ...operation.payload, idempotency_key: operation.key });
    } catch (err) {
      if (!mounted.current) return;
      let isOver = false;
      if (revision === null && isFinalCheckoutRefusal(err)) {
        isOver = await acknowledgeMarketplaceCheckout(operation).then(() => true, () => false);
        if (!mounted.current) return;
      }
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.orderFailed')), variant: 'danger' });
      if (isOver) {
        // The last collection time may have gone, or the coupon run out.
        forgetCoupon();
        askAgain();
        onRefused();
      } else onUncertain();
      return;
    }
    if (!mounted.current) return;

    const orderId = Number(response.data?.id);
    const orderNumber = response.data?.order_number;
    if (!Number.isInteger(orderId) || orderId <= 0 || !orderNumber) {
      showToast({ title: t('common:errors.alertTitle'), description: t('detail.orderFailed'), variant: 'danger' });
      onUncertain();
      return;
    }
    markMarketplaceStale();
    onOrdered();
    if (response.data.requires_payment === false || response.data.status === 'paid') {
      // This purchase is finished; the next one is a different purchase and must claim its
      // own key, or the server replays this order instead of creating one (D/F-4). If the key
      // cannot be dropped, the next press opens this order again rather than buying twice.
      await acknowledgeMarketplaceCheckout(operation).catch(() => undefined);
      if (!mounted.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      sayDone();
      openOrder(orderId);
      return;
    }
    await pay(orderId, orderNumber, operation);
  }

  async function pay(orderId: number, orderNumber: string, operation: CheckoutOperation) {
    const paused = (description: string) => {
      showToast({ title: t('checkout.paymentRecoveryTitle'), description, variant: 'danger' });
      openOrder(orderId);
    };
    const pausedHint = t('checkout.paymentRecoveryHint', { order: orderNumber });
    let payment: Awaited<ReturnType<typeof createMarketplacePaymentIntent>>;
    try {
      payment = await createMarketplacePaymentIntent(orderId);
    } catch (err) {
      if (mounted.current) paused(describeApiError(err, pausedHint));
      return;
    }
    if (!mounted.current) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    if (payment.data.checkout_url) {
      // F-445: the checkout URL goes through the app's one validating opener — never straight
      // to Linking.openURL, which would hand a javascript:, data:, file: or content: URL to
      // whatever app claims that scheme.
      if (await openExternalUrl(payment.data.checkout_url) !== 'opened' && mounted.current) paused(pausedHint);
      return;
    }
    if (!payment.data.client_secret) {
      paused(pausedHint);
      return;
    }
    const result = await presentMarketplacePayment({
      clientSecret: payment.data.client_secret,
      merchantDisplayName: t('checkout.merchantDisplayName'),
      tenantSlug: tenant?.slug,
    });
    if (!mounted.current) return;
    if (result.status === 'completed' && payment.data.payment_intent_id) {
      /*
        🔴 The card has been charged by this point. If our confirm call then fails, the member
        used to be told "Payment failed" and could pay a second time (audit 2026-09-07, D/F-3).
        The webhook completes the order either way, so say what is true.
      */
      try {
        await confirmMarketplacePayment(payment.data.payment_intent_id);
        await acknowledgeMarketplaceCheckout(operation).catch(() => undefined);
        if (!mounted.current) return;
        showToast({ title: t('checkout.paymentCompleteTitle'), description: t('checkout.paymentCompleteHint'), variant: 'success' });
      } catch {
        if (!mounted.current) return;
        showToast({ title: t('checkout.paymentTakenTitle'), description: t('checkout.paymentTakenHint', { order: orderNumber }), variant: 'warning' });
      }
      openOrder(orderId);
      return;
    }
    if (result.status === 'failed') {
      showToast({ title: t('common:errors.alertTitle'), description: result.message || t('checkout.paymentSheetFailed'), variant: 'danger' });
      openOrder(orderId);
      return;
    }
    if (result.status === 'canceled') {
      // 🔴 They closed the sheet: say the order is waiting, and take them to it (D/F-4).
      showToast({ title: t('checkout.paymentCancelledTitle'), description: t('checkout.paymentCancelledHint', { order: orderNumber }), variant: 'default' });
      openOrder(orderId);
      return;
    }
    showToast({ title: t('checkout.openedTitle'), description: t('checkout.clientSecretHint'), variant: 'default' });
  }

  async function applyCoupon() {
    const code = couponCode.trim().toUpperCase();
    if (!code || isBusy) return;
    forgetCoupon();
    const check = couponCheck.current;
    setIsBusy(true);
    try {
      const validated = await validateMarketplaceCoupon({
        code,
        listing_id: listing.id,
        ...(shippingOption ? { shipping_option_id: shippingOption.id } : {}),
      });
      // Changed while the answer was travelling: it is about other choices.
      if (!mounted.current || check !== couponCheck.current) return;
      const worth = Number(validated.data?.discount_amount ?? 0);
      setCouponDiscount(Number.isFinite(worth) && worth > 0 ? worth : null);
      setCouponApplied(true);
      showToast({ title: t('checkout.couponAppliedTitle'), description: t('checkout.couponAppliedHint'), variant: 'success' });
    } catch (err) {
      if (!mounted.current || check !== couponCheck.current) return;
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('checkout.invalidCoupon')), variant: 'danger' });
    } finally {
      if (mounted.current) setIsBusy(false);
    }
  }

  return {
    canBuy,
    // Buy waits until it is known which times, or which postage, there are to choose from.
    isBusy: isBusy || (isCollected && slotsState === 'loading') || (!fulfilmentReady && shippingState === 'loading'),
    start,
    confirmDialog,
    methods,
    method,
    chooseMethod: setChosenMethod,
    priceText: formatMarketplaceCurrency(price, currency),
    creditsText,
    credits,
    fulfilments,
    fulfilment,
    chooseFulfilment: (next: FulfilmentChoice) => {
      setChosenFulfilment(next);
      if (next !== 'pickup') setSlotId(null);
    },
    supportsShipping,
    shippingState,
    shippingOptions,
    isShippingInOtherCurrency: allShipping.length > 0 && ownCurrencyShipping.length === 0,
    askAgain,
    slots: needsSlot ? slots : [],
    slotsFailed: isCollected && slotsState === 'failed',
    slotsAllTaken: isCollected && slotsState === 'ready' && slots.length === 0 && slotsAllTaken,
    slotId,
    toggleSlot: (id: number) => setSlotId((current) => (current === id ? null : id)),
    needsAddress,
    address,
    setAddressField: (field: AddressField, value: string) => {
      setAddress((current) => ({ ...current, [field]: value }));
      if (field === 'line1') setAddressMissing(false);
    },
    addressMissing,
    deliveryNotes,
    setDeliveryNotes,
    shippingText: shippingCost > 0 ? formatMarketplaceCurrency(shippingCost, currency) : null,
    discountText: discount > 0 ? `-${formatMarketplaceCurrency(discount, currency)}` : null,
    totalLabel,
    couponsOn,
    couponCode,
    setCouponCode: (value: string) => { setCouponCode(value); forgetCoupon(); },
    couponApplied,
    applyCoupon,
  };
}

export type ItemCheckout = ReturnType<typeof useItemCheckout>;
