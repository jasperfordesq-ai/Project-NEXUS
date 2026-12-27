// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { Card as HeroCard, Text } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { timeCreditsText } from '@/components/marketplace/orders/orderWording';
import AccentIcon from '@/components/ui/AccentIcon';
import Avatar from '@/components/ui/Avatar';
import BottomSheet from '@/components/ui/BottomSheet';
import ChoiceChips, { toOptions } from '@/components/ui/ChoiceChips';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import { Ionicons } from '@/components/ui/Icon';
import Input from '@/components/ui/Input';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { Chip } from '@/components/ui/StatusChip';
import Toggle from '@/components/ui/Toggle';
import { describeApiError } from '@/lib/api/describeApiError';
import {
  getMarketplaceDeliveryOffers,
  type MarketplaceDeliveryOffer,
  type MarketplaceOrder,
} from '@/lib/api/marketplace';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { responsiveActionStyle } from '@/lib/layout/responsiveActions';
import { withAlpha } from '@/lib/utils/color';
import { normalizeWebsiteUrl } from '@/lib/utils/openExternalUrl';

export type ProblemReason = 'not_received' | 'not_as_described' | 'damaged' | 'wrong_item' | 'other';
const PROBLEM_REASONS: ProblemReason[] = ['not_received', 'not_as_described', 'damaged', 'wrong_item', 'other'];
/** What the server takes as a tracking link: a whole web address, of at most this length. */
const TRACKING_URL_MAX = 500;
const WEB_ADDRESS = /^https?:\/\/[^\s/?#]+\.[^\s/?#]+\S*$/i;
const DELIVERY_STATUSES = new Set(['pending', 'accepted', 'declined', 'completed', 'cancelled']);

interface FormProps<T> {
  isSubmitting: boolean;
  onSubmit: (values: T) => void;
}

/** Each form is made anew for the order it is opened on, so nothing is carried over from the last one. */
export function OrderFormSheet({ order, title, onClose, children }: {
  order: MarketplaceOrder | null;
  title: string;
  onClose: () => void;
  children: (order: MarketplaceOrder) => React.ReactNode;
}) {
  return (
    <BottomSheet visible={order !== null} onClose={onClose} title={title} snapPoints={['60%', '90%']} scrollable>
      {order ? <View key={order.id} className="gap-3 py-4">{children(order)}</View> : null}
    </BottomSheet>
  );
}

function NoteInput({ label, value, onChangeText, placeholder, maxLength }: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder: string;
  maxLength: number;
}) {
  return (
    <Input
      label={label}
      inputClassName="w-full min-h-24 text-sm"
      style={{ textAlignVertical: 'top' }}
      value={value}
      onChangeText={onChangeText}
      placeholder={placeholder}
      maxLength={maxLength}
      multiline
    />
  );
}

export function ShipForm({ order, isSubmitting, onSubmit }: FormProps<{ tracking_number: string | null; tracking_url: string | null }> & { order: MarketplaceOrder }) {
  const { t } = useTranslation('marketplace');
  const theme = useTheme();
  const [number, setNumber] = useState(order.tracking_number ?? '');
  const [url, setUrl] = useState(order.tracking_url ?? '');
  const [isUrlWrong, setIsUrlWrong] = useState(false);

  function send() {
    const link = normalizeWebsiteUrl(url);
    const isWrong = link !== '' && (link.length > TRACKING_URL_MAX || !WEB_ADDRESS.test(link));
    setIsUrlWrong(isWrong);
    if (!isWrong) onSubmit({ tracking_number: number.trim() || null, tracking_url: link || null });
  }

  return (
    <>
      <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('orders.shipHint')}</Text>
      <Input label={t('orders.trackingNumber')} value={number} onChangeText={setNumber} placeholder={t('orders.trackingNumberPlaceholder')} maxLength={255} />
      <Input label={t('orders.trackingUrl')} value={url} onChangeText={setUrl} placeholder={t('orders.trackingUrlPlaceholder')} autoCapitalize="none" autoCorrect={false} keyboardType="url" maxLength={TRACKING_URL_MAX} error={isUrlWrong ? t('orders.trackingUrlInvalid') : undefined} />
      <HeroButton variant="primary" isDisabled={isSubmitting} onPress={send}>
        <AccentIcon name="car-outline" size={17} />
        <HeroButton.Label>{t('orders.confirmShipped')}</HeroButton.Label>
      </HeroButton>
    </>
  );
}

export function CancelForm({ order, isSubmitting, onSubmit }: FormProps<string> & { order: MarketplaceOrder }) {
  const { t } = useTranslation('marketplace');
  const [reason, setReason] = useState('');
  return (
    <>
      <NoteInput label={t('orders.cancelReason')} value={reason} onChangeText={setReason} placeholder={t('orders.cancelReasonPlaceholder')} maxLength={500} />
      <HeroButton variant="danger" isDisabled={isSubmitting} onPress={() => onSubmit(reason.trim())}>
        <Ionicons name="close-circle-outline" size={17} color="#fff" />
        <HeroButton.Label>{t(order.given_away ? 'orders.collect.cancel' : 'orders.confirmCancel')}</HeroButton.Label>
      </HeroButton>
    </>
  );
}

export function RateForm({ isSubmitting, onSubmit }: FormProps<{ rating: number; comment: string | null; is_anonymous: boolean }>) {
  const { t } = useTranslation('marketplace');
  const primary = usePrimaryColor();
  const theme = useTheme();
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [isAnonymous, setIsAnonymous] = useState(false);
  return (
    <>
      <View accessibilityRole="radiogroup" accessibilityLabel={t('orders.rating')} className="flex-row flex-wrap gap-2">
        {[1, 2, 3, 4, 5].map((value) => (
          <HeroButton
            key={value}
            isIconOnly
            size="sm"
            variant={rating >= value ? 'primary' : 'secondary'}
            onPress={() => setRating(value)}
            accessibilityLabel={`${t('orders.rating')}: ${value}/5`}
            accessibilityState={{ selected: rating === value }}
            style={rating >= value ? { backgroundColor: theme.warning } : undefined}
          >
            <Ionicons name={rating >= value ? 'star' : 'star-outline'} size={17} color={rating >= value ? '#111827' : primary} />
          </HeroButton>
        ))}
      </View>
      <NoteInput label={t('orders.ratingComment')} value={comment} onChangeText={setComment} placeholder={t('orders.ratingCommentPlaceholder')} maxLength={1000} />
      <Toggle value={isAnonymous} onValueChange={setIsAnonymous} label={t('orders.anonymousRating')} />
      <HeroButton variant="primary" isDisabled={isSubmitting} onPress={() => onSubmit({ rating, comment: comment.trim() || null, is_anonymous: isAnonymous })}>
        <AccentIcon name="star-outline" size={17} />
        <HeroButton.Label>{t('orders.submitRating')}</HeroButton.Label>
      </HeroButton>
    </>
  );
}

export function ProblemForm({ isSubmitting, onSubmit }: FormProps<{ reason: ProblemReason; description: string }>) {
  const { t } = useTranslation('marketplace');
  const [reason, setReason] = useState<ProblemReason>('not_received');
  const [description, setDescription] = useState('');
  return (
    <>
      <ChoiceChips
        label={t('orders.disputeReason')}
        options={toOptions(PROBLEM_REASONS, (value) => t(`orders.disputeReasons.${value}`))}
        selected={reason}
        onSelect={(value) => { if (value) setReason(value); }}
      />
      <NoteInput label={t('orders.disputeDescription')} value={description} onChangeText={setDescription} placeholder={t('orders.disputeDescriptionPlaceholder')} maxLength={2000} />
      <HeroButton variant="primary" isDisabled={isSubmitting} onPress={() => onSubmit({ reason, description: description.trim() })}>
        <AccentIcon name="alert-circle-outline" size={17} />
        <HeroButton.Label>{t('orders.submitDispute')}</HeroButton.Label>
      </HeroButton>
    </>
  );
}

/** Offers from members to bring the item. The buyer chooses; the seller may look. */
export function DeliveryOffers({ order, canManage, isSubmitting, onAction }: {
  order: MarketplaceOrder;
  canManage: boolean;
  isSubmitting: boolean;
  /** Asks first; `onDone` follows only when it has happened. */
  onAction: (offer: MarketplaceDeliveryOffer, action: 'accept' | 'confirm' | 'cancel', onDone: () => void) => void;
}) {
  const { t } = useTranslation('marketplace');
  const [offers, setOffers] = useState<MarketplaceDeliveryOffer[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (isCurrent: () => boolean = () => true) => {
    setError(null);
    try {
      const response = await getMarketplaceDeliveryOffers(order.id);
      if (isCurrent()) setOffers(response.data);
    } catch (err) {
      if (isCurrent()) setError(describeApiError(err, t('orders.deliveryOffersLoadFailed')));
    }
    // `t` changes identity on every render in some hosts; the order is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order.id]);

  useEffect(() => {
    let current = true;
    void load(() => current);
    return () => { current = false; };
  }, [load]);

  if (error) return <ErrorState subtitle={error} onRetry={() => void load()} />;
  if (!offers) return <View className="py-10"><LoadingSpinner /></View>;
  if (offers.length === 0) {
    return <EmptyState icon="car-outline" title={t('orders.deliveryOffersEmpty')} subtitle={t('orders.deliveryOffersEmptyHint')} />;
  }
  // Every helper who is accepted is paid, so there is one at most.
  // Once it has been delivered, only paying the helper is left.
  const isOnItsWay = order.status === 'paid' || order.status === 'shipped';
  const hasHelper = offers.some(({ status }) => status === 'accepted' || status === 'completed');
  return (
    <>
      {offers.map((offer) => (
        <DeliveryOfferCard
          key={offer.id}
          offer={offer}
          canManage={canManage}
          canAccept={canManage && isOnItsWay && !hasHelper}
          canChange={canManage && isOnItsWay}
          isSubmitting={isSubmitting}
          onAccept={() => onAction(offer, 'accept', () => void load())}
          onConfirm={() => onAction(offer, 'confirm', () => void load())}
          onCancel={() => onAction(offer, 'cancel', () => void load())}
        />
      ))}
    </>
  );
}

function DeliveryOfferCard({
  offer,
  canManage,
  canAccept,
  canChange,
  isSubmitting,
  onAccept,
  onConfirm,
  onCancel,
}: {
  offer: MarketplaceDeliveryOffer;
  canManage: boolean;
  canAccept: boolean;
  canChange: boolean;
  isSubmitting: boolean;
  onAccept: () => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation('marketplace');
  const theme = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const actionStyle = responsiveActionStyle(width, fontScale);
  const delivererName = offer.deliverer?.name?.trim() || t('orders.deliveryUnknown');
  const avatarUri = offer.deliverer?.avatar_url ?? null;
  const isVerified = Boolean(offer.deliverer?.is_verified);
  return (
    <HeroCard className="rounded-panel p-0" style={{ borderWidth: 1, borderColor: theme.border }}>
      <HeroCard.Body className="gap-3 p-3.5">
        <View className="flex-row items-start gap-3">
          <Avatar uri={avatarUri} name={delivererName} size={40} />
          <View className="min-w-0 flex-1">
            <View className="flex-row flex-wrap items-center gap-2">
              <Text className="min-w-0 flex-1 text-base font-bold" style={{ color: theme.text }} numberOfLines={1}>{delivererName}</Text>
              {isVerified ? (
                <Chip size="sm" variant="secondary" style={{ backgroundColor: withAlpha(theme.success, 0.14) }}>
                  <Ionicons name="shield-checkmark-outline" size={12} color={theme.success} />
                  <Chip.Label style={{ color: theme.success }}>{t('orders.deliveryVerified')}</Chip.Label>
                </Chip>
              ) : null}
            </View>
            <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>
              {timeCreditsText(offer.time_credits, t)}
              {offer.estimated_minutes ? ` - ${t('orders.deliveryEstimate', { count: offer.estimated_minutes })}` : ''}
            </Text>
          </View>
          <Chip size="sm" variant="secondary"><Chip.Label>{t(`orders.deliveryStatus.${DELIVERY_STATUSES.has(offer.status) ? offer.status : 'unknown'}`)}</Chip.Label></Chip>
        </View>
        {offer.notes ? (
          <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{offer.notes}</Text>
        ) : null}
        <View className="flex-row flex-wrap gap-2">
          {canAccept && offer.status === 'pending' ? (
            <HeroButton className="flex-1" size="md" variant="primary" isDisabled={isSubmitting} onPress={onAccept} style={actionStyle}>
              <AccentIcon name="checkmark-circle-outline" size={14} />
              <HeroButton.Label numberOfLines={2}>{t('orders.acceptDeliveryOffer')}</HeroButton.Label>
            </HeroButton>
          ) : null}
          {canManage && offer.status === 'accepted' ? (
            <HeroButton className="flex-1" size="md" variant="primary" isDisabled={isSubmitting} onPress={onConfirm} style={[actionStyle, { backgroundColor: theme.success }]}>
              <AccentIcon name="flag-outline" size={14} />
              <HeroButton.Label numberOfLines={2}>{t('orders.confirmDeliveryOffer')}</HeroButton.Label>
            </HeroButton>
          ) : null}
          {canChange && offer.status === 'accepted' ? (
            <HeroButton className="flex-1" size="md" variant="secondary" isDisabled={isSubmitting} testID={`marketplace-helper-change-${offer.deliverer_id}`} onPress={onCancel} style={actionStyle}>
              <HeroButton.Label numberOfLines={2}>{t('orders.helper.cancelAction')}</HeroButton.Label>
            </HeroButton>
          ) : null}
          {!canManage && ['pending', 'accepted'].includes(offer.status) ? (
            <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('orders.deliveryBuyerDecides')}</Text>
          ) : null}
        </View>
      </HeroCard.Body>
    </HeroCard>
  );
}
