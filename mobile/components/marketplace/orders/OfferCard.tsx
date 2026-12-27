// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { Card as HeroCard, Surface, Text } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import AccentIcon from '@/components/ui/AccentIcon';
import Avatar from '@/components/ui/Avatar';
import { Ionicons } from '@/components/ui/Icon';
import Input from '@/components/ui/Input';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import RemoteImage from '@/components/ui/RemoteImage';
import { Chip } from '@/components/ui/StatusChip';
import type { MarketplaceOffer } from '@/lib/api/marketplace';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { useMarketplaceSettings } from '@/lib/marketplace/useMarketplaceSettings';
import { useMessageSeller } from '@/lib/marketplace/useMessageSeller';
import { responsiveActionStyle } from '@/lib/layout/responsiveActions';
import { withAlpha } from '@/lib/utils/color';
import { dateLocale } from '@/lib/utils/dateLocale';
import { parseDecimalInput } from '@/lib/utils/decimal';
import { formatMarketplaceCurrency } from '@/lib/utils/marketplaceCurrency';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';

export type OfferMode = 'sent' | 'received';
export type OfferAction = 'accept' | 'decline' | 'withdraw' | 'acceptCounter';

/** What the server allows for the words sent with an offer. */
const MESSAGE_MAX = 500;

/**
 * The offer as it stands now. The server marks run-out offers a little later than they run out.
 * An item with several to sell, or whose first checkout was cancelled, is not 'reserved' while its
 * accepted offer waits to be paid, so only an older server is judged by that.
 */
function offerState(offer: MarketplaceOffer) {
  const hasRunOut = Boolean(offer.expires_at) && new Date(offer.expires_at as string).getTime() <= Date.now();
  const isUnpaid = offer.status === 'accepted' && (offer.can_pay ?? offer.listing?.status === 'reserved');
  // An item its owner marked as gone was handed over in person: that offer is done, not run out.
  const isTooLate = offer.status === 'accepted' && offer.can_pay === false && !offer.order_id && offer.listing?.status !== 'sold';
  const status = isTooLate || (hasRunOut && (isUnpaid || offer.status === 'pending' || offer.status === 'countered')) ? 'expired' : offer.status;
  return { status, isUnpaid: isUnpaid && status === 'accepted' };
}

/** Whether an accepted offer is paid in person, because the community or this seller takes no cards. */
export function isPaidInPerson(offer: MarketplaceOffer, { settings, isKnown }: ReturnType<typeof useMarketplaceSettings>): boolean {
  return (isKnown && !settings.card_payments) || offer.seller_accepts_cards === false;
}

function deadlineKey(status: string, isUnpaid: boolean, mode: OfferMode, cardsOff: boolean): string | null {
  if (isUnpaid && cardsOff) return mode === 'sent' ? 'offers.keptForYou' : 'offers.keptForBuyer';
  if (isUnpaid) return mode === 'sent' ? 'offers.payBy' : 'offers.buyerPaysBy';
  if (status === 'pending') return mode === 'received' ? 'offers.replyBy' : 'offers.openUntil';
  if (status === 'countered') return mode === 'sent' ? 'offers.replyBy' : 'offers.openUntil';
  return null;
}

export default function OfferCard({ offer, mode, isBusy, onAction, onCounter }: {
  offer: MarketplaceOffer;
  mode: OfferMode;
  /** True while an offer is being changed: a second tap used to look like a failure. */
  isBusy: boolean;
  onAction: (action: OfferAction, offer: MarketplaceOffer) => void;
  /** Answers whether the server took it, so that nothing typed is lost when it did not. */
  onCounter: (offer: MarketplaceOffer, amount: number, message: string | null) => Promise<boolean>;
}) {
  const { t } = useTranslation(['marketplace', 'common']);
  const { tenant } = useTenant();
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const actionStyle = responsiveActionStyle(width, fontScale);
  const [isCountering, setIsCountering] = useState(false);
  const isSent = mode === 'sent';
  const { status, isUnpaid } = offerState(offer);
  const listingId = offer.listing?.id;
  const currency = offer.currency || tenant?.currency || '';
  const person = isSent ? offer.seller : offer.buyer;
  const imageUrl = resolveImageUrl(offer.listing?.image?.thumbnail_url || offer.listing?.image?.url);
  // Without card payments an offer is paid in person: "Pay now" led to a page that could not take it.
  const cardsOff = isPaidInPerson(offer, useMarketplaceSettings());
  const messageSeller = useMessageSeller(isSent && listingId && offer.seller ? { id: listingId, is_own: false, user: offer.seller } as Parameters<typeof useMessageSeller>[0] : null);
  const deadline = deadlineKey(status, isUnpaid, mode, cardsOff);
  // An item that has gone, or is kept for somebody else, has no page for anybody but its owner.
  const canView = Boolean(listingId) && (!isSent || isUnpaid || !offer.listing?.status || offer.listing.status === 'active');
  const openItem = () => router.push({
    pathname: '/(modals)/marketplace-detail',
    params: {
      id: String(listingId),
      ...(isSent && isUnpaid ? { offer_id: String(offer.id), offer_amount: String(offer.amount) } : {}),
    },
  } as unknown as Href);
  const openOrder = () => router.push((offer.order_id
    ? { pathname: '/(modals)/marketplace-orders', params: { order_id: String(offer.order_id) } }
    : '/(modals)/marketplace-orders') as unknown as Href);

  const button = (label: string, onPress: () => void, variant: 'primary' | 'secondary' | 'danger' = 'secondary') => (
    <HeroButton key={label} className="flex-1" variant={variant} isDisabled={isBusy} onPress={onPress} style={actionStyle}>
      <HeroButton.Label numberOfLines={2}>{label}</HeroButton.Label>
    </HeroButton>
  );

  return (
    <HeroCard className="rounded-panel p-0" testID={`marketplace-offer-${offer.id}`}>
      <HeroCard.Body className="gap-3 p-4">
        <View className="flex-row items-start gap-3">
          <View className="h-16 w-16 items-center justify-center overflow-hidden rounded-panel-inner" style={{ backgroundColor: withAlpha(primary, 0.12) }}>
            {imageUrl
              ? <RemoteImage uri={imageUrl} className="h-full w-full" fallbackIcon="pricetag-outline" />
              : <Ionicons name="pricetag-outline" size={24} color={primary} />}
          </View>
          <View className="min-w-0 flex-1 gap-1">
            <Text className="text-base font-bold" style={{ color: theme.text }} numberOfLines={2}>{offer.listing?.title ?? t('offers.listing')}</Text>
            <View className="flex-row flex-wrap items-center gap-2">
              <Text className="text-sm font-semibold" style={{ color: theme.textSecondary }}>{formatMarketplaceCurrency(Number(offer.amount), currency)}</Text>
              <Chip size="sm" variant="secondary"><Chip.Label>{t(isSent && status === 'countered' ? 'offers.countered' : `offers.status.${status}`)}</Chip.Label></Chip>
            </View>
          </View>
        </View>
        {person ? (
          <View className="flex-row items-center gap-2">
            <Avatar uri={person.avatar_url ?? null} name={person.name} size={28} />
            <View className="min-w-0 flex-1">
              <Text className="text-xs" style={{ color: theme.textMuted }}>{t(isSent ? 'offers.sellerLabel' : 'offers.buyerLabel')}</Text>
              <Text className="text-sm font-semibold" style={{ color: theme.text }} numberOfLines={1}>{person.name}</Text>
            </View>
          </View>
        ) : null}
        {offer.message ? <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{offer.message}</Text> : null}
        {status === 'countered' && offer.counter_amount ? (
          <Surface variant="secondary" className="gap-1 rounded-panel-inner p-3">
            <Text className="text-xs font-bold" style={{ color: theme.textSecondary }}>{t('offers.countered')}</Text>
            <Text className="text-base font-bold" style={{ color: theme.text }}>{formatMarketplaceCurrency(Number(offer.counter_amount), currency)}</Text>
            {offer.counter_message ? <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{offer.counter_message}</Text> : null}
          </Surface>
        ) : null}
        {/*
          🔴 An accepted offer said "accepted" and stopped there; the buyer had to work out that no
          money had moved. Then it went on saying "Nothing has been paid yet" after they had paid:
          once there is an order, the item is no longer reserved, and the order tells the rest.
        */}
        {isSent && status === 'accepted' && (isUnpaid || offer.order_id || offer.can_pay === undefined) ? (
          <Surface variant="secondary" className="gap-2 rounded-panel-inner p-3" testID={isUnpaid ? `offer-accepted-pay-${offer.id}` : `offer-ordered-${offer.id}`}>
            <Text className="text-sm font-bold" style={{ color: theme.text }}>{t('offers.acceptedTitle')}</Text>
            <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t(!isUnpaid ? 'offers.orderedHint' : !cardsOff ? 'offers.acceptedHint' : messageSeller ? 'offers.acceptedNoCardHint' : 'messaging.inPerson')}</Text>
            {isUnpaid && cardsOff ? (
              messageSeller ? (
                <HeroButton variant="primary" onPress={messageSeller}>
                  <AccentIcon name="chatbubble-outline" size={16} />
                  <HeroButton.Label>{t('seller.message')}</HeroButton.Label>
                </HeroButton>
              ) : null
            ) : (
              <HeroButton variant="primary" onPress={isUnpaid ? openItem : openOrder}>
                <AccentIcon name={isUnpaid ? 'card-outline' : 'receipt-outline'} size={16} />
                <HeroButton.Label>{t(isUnpaid ? 'offers.payNow' : 'offers.viewOrders')}</HeroButton.Label>
              </HeroButton>
            )}
          </Surface>
        ) : null}
        {deadline && offer.expires_at ? (
          <Text className="text-sm font-semibold" style={{ color: theme.text }} testID={`marketplace-offer-deadline-${offer.id}`}>
            {t(deadline, { date: new Date(offer.expires_at).toLocaleString(dateLocale(), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) })}
          </Text>
        ) : null}
        {isCountering && status === 'pending' ? (
          <CounterForm
            isBusy={isBusy}
            onCancel={() => setIsCountering(false)}
            onSend={async (amount, message) => {
              if (await onCounter(offer, amount, message)) setIsCountering(false);
            }}
          />
        ) : null}
        <View className="flex-row flex-wrap gap-2">
          {!isSent && status === 'pending' ? (
            <>
              {button(t('offers.accept'), () => onAction('accept', offer), 'primary')}
              {isCountering ? null : button(t('offers.counter'), () => setIsCountering(true))}
              {button(t('offers.decline'), () => onAction('decline', offer), 'danger')}
            </>
          ) : null}
          {isSent && status === 'countered' ? button(t('offers.acceptCounter'), () => onAction('acceptCounter', offer), 'primary') : null}
          {isSent && (status === 'pending' || status === 'countered') ? button(t('offers.withdraw'), () => onAction('withdraw', offer), 'danger') : null}
          {/* Marked as gone by its owner. A buyer who did not get it can ask. */}
          {isSent && status === 'accepted' && !isUnpaid && offer.can_pay === false && !offer.order_id && messageSeller ? button(t('seller.message'), messageSeller) : null}
          {canView ? button(t('actions.view'), openItem) : null}
        </View>
        <Text className="text-xs" style={{ color: theme.textMuted }}>
          {t('offers.date', { date: new Date(offer.created_at).toLocaleDateString(dateLocale(), { dateStyle: 'medium' }) })}
        </Text>
      </HeroCard.Body>
    </HeroCard>
  );
}

function CounterForm({ isBusy, onCancel, onSend }: {
  isBusy: boolean;
  onCancel: () => void;
  onSend: (amount: number, message: string | null) => Promise<void>;
}) {
  const { t } = useTranslation(['marketplace', 'common']);
  const [amountText, setAmountText] = useState('');
  const [message, setMessage] = useState('');
  const [isAmountWrong, setIsAmountWrong] = useState(false);

  function send() {
    const amount = parseDecimalInput(amountText);
    const isWrong = amount === null || !Number.isFinite(amount) || amount <= 0;
    setIsAmountWrong(isWrong);
    if (!isWrong) void onSend(amount, message.trim() || null);
  }

  return (
    <Surface variant="secondary" className="gap-3 rounded-panel-inner p-3">
      <Input
        label={t('offers.counterAmount')}
        accessibilityLabel={t('offers.counterAmount')}
        placeholder={t('offers.amountPlaceholder')}
        keyboardType="decimal-pad"
        value={amountText}
        onChangeText={setAmountText}
        error={isAmountWrong ? t('offers.amountRequired') : undefined}
      />
      <Input
        label={t('offers.counterMessage')}
        accessibilityLabel={t('offers.counterMessage')}
        inputClassName="w-full min-h-20 text-sm"
        style={{ textAlignVertical: 'top' }}
        placeholder={t('offers.counterMessagePlaceholder')}
        multiline
        maxLength={MESSAGE_MAX}
        value={message}
        onChangeText={setMessage}
      />
      <View className="flex-row flex-wrap gap-2">
        <HeroButton className="flex-1" variant="secondary" onPress={onCancel}>
          <HeroButton.Label>{t('offers.cancelCounter')}</HeroButton.Label>
        </HeroButton>
        <HeroButton className="flex-1" variant="primary" isDisabled={isBusy} onPress={send}>
          <HeroButton.Label>{t('offers.sendCounter')}</HeroButton.Label>
        </HeroButton>
      </View>
    </Surface>
  );
}
