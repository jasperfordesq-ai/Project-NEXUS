// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { router, type Href } from 'expo-router';
import { CloseButton, Surface, Text } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import AccentIcon from '@/components/ui/AccentIcon';
import { useAppToast } from '@/components/ui/AppToast';
import BottomSheet from '@/components/ui/BottomSheet';
import ChoiceChips, { toOptions } from '@/components/ui/ChoiceChips';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import { Ionicons } from '@/components/ui/Icon';
import Input from '@/components/ui/Input';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import TextArea from '@/components/ui/TextArea';
import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import {
  addMarketplaceCollectionItem,
  getMarketplaceCollections,
  getMarketplaceOffers,
  makeMarketplaceOffer,
  reportMarketplaceListing,
  type MarketplaceCollection,
  type MarketplaceListingDetail,
} from '@/lib/api/marketplace';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { useReadableColour } from '@/lib/theme/accentForeground';
import { parseDecimalInput } from '@/lib/utils/decimal';

const OFFER_MESSAGE_MAX = 500;
const REPORT_REASONS = ['counterfeit', 'illegal', 'unsafe', 'misleading', 'discrimination', 'ip_violation', 'other'] as const;
type ReportReason = (typeof REPORT_REASONS)[number];

interface SheetProps {
  listing: MarketplaceListingDetail;
  visible: boolean;
  onClose: () => void;
}

function Sheet({ visible, onClose, title, snapPoints, children }: {
  visible: boolean;
  onClose: () => void;
  title: string;
  snapPoints: string[];
  children: ReactNode;
}) {
  const theme = useTheme();
  const readable = useReadableColour();
  const primary = usePrimaryColor();
  return (
    <BottomSheet visible={visible} onClose={onClose} snapPoints={snapPoints} scrollable>
      <Surface variant="default" className="gap-3 rounded-panel p-4">
        <View className="flex-row items-center justify-between gap-3">
          <Text className="min-w-0 flex-1 text-lg font-bold" style={{ color: theme.text }}>{title}</Text>
          <CloseButton onPress={onClose} iconProps={{ size: 20, color: readable(primary) }} />
        </View>
        {children}
      </Surface>
    </BottomSheet>
  );
}

function useMounted() {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  return mounted;
}

export function OfferSheet({ listing, visible, onClose, askingPrice, currency }: SheetProps & { askingPrice: string | null; currency: string }) {
  const { t } = useTranslation(['marketplace', 'common']);
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const [amountText, setAmountText] = useState('');
  const [message, setMessage] = useState('');
  const [isSending, setIsSending] = useState(false);
  const sending = useRef(false);
  const mounted = useMounted();

  async function send() {
    if (sending.current) return;
    // 🔴 This stripped commas before Number(): a German member's "12,50" was sent as 1250.
    const amount = parseDecimalInput(amountText);
    if (amount === null || !Number.isFinite(amount) || amount <= 0) {
      showToast({ title: t('forms.validation'), description: t('offers.amountRequired'), variant: 'warning' });
      return;
    }
    sending.current = true;
    setIsSending(true);
    const note = message.trim() || null;
    try {
      try {
        await makeMarketplaceOffer(listing.id, { amount, message: note });
      } catch (err) {
        // The answer was lost, so ask whether the offer arrived.
        if (!(err instanceof ApiResponseError) || err.status !== 0) throw err;
        const sent = await getMarketplaceOffers('sent').catch(() => null);
        const arrived = sent?.data.some((offer) => offer.listing?.id === listing.id
          && offer.status === 'pending' && Number(offer.amount) === amount && (offer.message ?? null) === note);
        if (!arrived) throw err;
      }
      if (!mounted.current) return;
      setAmountText('');
      setMessage('');
      onClose();
      showToast({
        title: t('offers.sent'),
        description: t('offers.sentHint'),
        variant: 'success',
        actionLabel: t('offers.viewMine'),
        onActionPress: () => router.push({ pathname: '/(modals)/marketplace-offers', params: { mode: 'sent' } } as unknown as Href),
      });
    } catch (err) {
      if (mounted.current) showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('offers.failed')), variant: 'danger' });
    } finally {
      sending.current = false;
      if (mounted.current) setIsSending(false);
    }
  }

  return (
    <Sheet visible={visible} onClose={onClose} title={t('offers.makeTitle')} snapPoints={['56%', '86%']}>
      {askingPrice ? <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('offers.askingPrice', { price: askingPrice })}</Text> : null}
      <Input
        label={t('offers.amountIn', { currency })}
        value={amountText}
        onChangeText={setAmountText}
        placeholder={t('offers.amountPlaceholder')}
        keyboardType="decimal-pad"
      />
      <TextArea
        label={t('offers.message')}
        value={message}
        onChangeText={setMessage}
        placeholder={t('offers.messagePlaceholder')}
        maxLength={OFFER_MESSAGE_MAX}
      />
      <HeroButton variant="primary" onPress={() => void send()} isDisabled={isSending} testID="marketplace-send-offer">
        <AccentIcon name="send-outline" size={17} />
        <HeroButton.Label>{t('offers.submit')}</HeroButton.Label>
      </HeroButton>
    </Sheet>
  );
}

export function ReportSheet({ listing, visible, onClose }: SheetProps) {
  const { t } = useTranslation(['marketplace', 'common']);
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const [reason, setReason] = useState<ReportReason>('misleading');
  const [description, setDescription] = useState('');
  const [isSending, setIsSending] = useState(false);
  const sending = useRef(false);
  const mounted = useMounted();

  async function send() {
    if (sending.current) return;
    if (!description.trim()) {
      showToast({ title: t('forms.validation'), description: t('detail.reportRequired'), variant: 'warning' });
      return;
    }
    sending.current = true;
    setIsSending(true);
    try {
      await reportMarketplaceListing(listing.id, { reason, description: description.trim() });
      if (!mounted.current) return;
      setReason('misleading');
      setDescription('');
      onClose();
      showToast({
        title: t('detail.reportSubmittedTitle'),
        description: t('detail.reportSubmittedHint'),
        variant: 'success',
        actionLabel: t('detail.seeMyReports'),
        onActionPress: () => router.push('/(modals)/marketplace-reports' as Href),
      });
    } catch (err) {
      if (mounted.current) showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.reportFailed')), variant: 'danger' });
    } finally {
      sending.current = false;
      if (mounted.current) setIsSending(false);
    }
  }

  return (
    <Sheet visible={visible} onClose={onClose} title={t('detail.reportTitle')} snapPoints={['70%', '92%']}>
      <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('detail.reportHint')}</Text>
      <ChoiceChips
        label={t('detail.reportReason')}
        options={toOptions(REPORT_REASONS, (value) => t(`detail.reportReasons.${value}`))}
        selected={reason}
        onSelect={(value) => { if (value) setReason(value); }}
        testID="marketplace-report-reason"
      />
      <TextArea
        label={t('detail.reportDescription')}
        value={description}
        onChangeText={setDescription}
        placeholder={t('detail.reportDescriptionPlaceholder')}
      />
      <HeroButton variant="danger" onPress={() => void send()} isDisabled={isSending} testID="marketplace-send-report">
        <Ionicons name="flag-outline" size={17} color="#fff" />
        <HeroButton.Label>{t('detail.reportSubmit')}</HeroButton.Label>
      </HeroButton>
    </Sheet>
  );
}

export function CollectionSheet({ listing, visible, onClose }: SheetProps) {
  const { t } = useTranslation(['marketplace', 'common']);
  const primary = usePrimaryColor();
  const { show: showToast } = useAppToast();
  const [collections, setCollections] = useState<MarketplaceCollection[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [isAdding, setIsAdding] = useState(false);

  // Asked for each time it opens: a collection may have been made in between.
  useEffect(() => {
    if (!visible) return undefined;
    let isCurrent = true;
    setError(null);
    getMarketplaceCollections()
      .then((response) => { if (isCurrent) setCollections(response.data); })
      .catch((err) => { if (isCurrent) setError(describeApiError(err, t('collections.unableToLoad'))); });
    return () => { isCurrent = false; };
  }, [attempt, t, visible]);

  async function add(collection: MarketplaceCollection) {
    setIsAdding(true);
    try {
      await addMarketplaceCollectionItem(collection.id, listing.id);
      onClose();
      showToast({ title: t('collections.addedTitle'), description: t('collections.addedHint', { name: collection.name }), variant: 'success' });
    } catch (err) {
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('collections.addFailed')), variant: 'danger' });
    } finally {
      setIsAdding(false);
    }
  }

  return (
    <Sheet visible={visible} onClose={onClose} title={t('collections.addTitle')} snapPoints={['58%', '86%']}>
      {error ? (
        <ErrorState subtitle={error} onRetry={() => setAttempt((n) => n + 1)} />
      ) : collections === null ? (
        <View className="py-8"><LoadingSpinner /></View>
      ) : collections.length === 0 ? (
        <EmptyState
          icon="folder-open-outline"
          title={t('collections.empty')}
          subtitle={t('collections.emptyHint')}
          actionLabel={t('collections.manage')}
          onAction={() => { onClose(); router.push('/(modals)/marketplace-collections' as Href); }}
        />
      ) : collections.map((collection) => (
        <HeroButton key={collection.id} variant="secondary" onPress={() => void add(collection)} isDisabled={isAdding}>
          <Ionicons name="folder-outline" size={17} color={primary} />
          <HeroButton.Label>{collection.name}</HeroButton.Label>
        </HeroButton>
      ))}
    </Sheet>
  );
}
