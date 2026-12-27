// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useRef, useState } from 'react';
import { Platform, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { Text } from 'heroui-native';
import * as ImagePicker from 'expo-image-picker';
import { randomUUID } from 'expo-crypto';
import { useTranslation } from 'react-i18next';

import ItemCategory, { useCategoryQuestions } from '@/components/marketplace/item/ItemCategory';
import ItemPhotos, { type ItemPhoto } from '@/components/marketplace/item/ItemPhotos';
import {
  changedPayload,
  deliveryChoices,
  emptyItem,
  ITEM_LIMITS,
  itemFrom,
  missingFields,
  needsAmount,
  priceChoices,
  toPayload,
  type ItemForm,
  type ItemPrice,
  type MissingField,
} from '@/components/marketplace/item/itemForm';
import { useUnfinishedItem } from '@/components/marketplace/item/useUnfinishedItem';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import { useAppToast } from '@/components/ui/AppToast';
import AppTopBar from '@/components/ui/AppTopBar';
import ChoiceChips, { toOptions } from '@/components/ui/ChoiceChips';
import DraftStorageWarning from '@/components/ui/DraftStorageWarning';
import ErrorState from '@/components/ui/ErrorState';
import FormActionFooter from '@/components/ui/FormActionFooter';
import { FormSection } from '@/components/ui/FormSection';
import { Ionicons } from '@/components/ui/Icon';
import Input from '@/components/ui/Input';
import KeyboardAvoidingView from '@/components/ui/KeyboardAvoidingView';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import TextArea from '@/components/ui/TextArea';
import Toggle from '@/components/ui/Toggle';
import { useConfirm } from '@/components/ui/useConfirm';
import { withRouteGate } from '@/components/withRouteGate';
import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import {
  createMarketplaceListing,
  deleteMarketplaceListingImage,
  deleteMarketplaceVideo,
  generateMarketplaceDescription,
  getMarketplaceListing,
  reorderMarketplaceImages,
  updateMarketplaceListing,
  uploadMarketplaceImages,
  uploadMarketplaceVideo,
  type MarketplaceCondition,
  type MarketplaceListingDetail,
  type MarketplaceVideoUpload,
} from '@/lib/api/marketplace';
import type { CreationDraftScope } from '@/lib/creationDraftStore';
import * as Haptics from '@/lib/haptics';
import { useAuth } from '@/lib/hooks/useAuth';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';
import { markMarketplaceStale } from '@/lib/marketplace/marketplaceChanges';
import { isForSale } from '@/lib/marketplace/price';
import { useMarketplaceCategories } from '@/lib/marketplace/useMarketplaceCategories';
import { useMarketplaceSettings } from '@/lib/marketplace/useMarketplaceSettings';
import {
  completeMarketplaceListingOperation,
  reserveMarketplaceListingOperation,
} from '@/lib/marketplaceListingOperation';
import { MARKETPLACE_MAX_EDGE, prepareImageForUpload } from '@/lib/media/prepareImageForUpload';
import { aiDescriptionAvailable } from '@/lib/tenancy/aiDescriptions';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';

const CURRENCIES = ['EUR', 'GBP', 'USD', 'CAD', 'AUD', 'NZD', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'JPY'];
const CONDITIONS: MarketplaceCondition[] = ['new', 'like_new', 'good', 'fair', 'poor'];
/** What a link may open the form with. */
const START_PRICES: ItemPrice[] = ['free', 'lend', 'fixed', 'negotiable', 'contact'];
const VIDEO_TYPES = ['video/mp4', 'video/webm', 'video/quicktime'];
const VIDEO_MAX_BYTES = 50 * 1024 * 1024;

type Task = () => Promise<unknown>;

const basename = (uri: string) => (uri.split('?')[0] ?? uri).split('/').pop() || 'marketplace-video.mp4';
/** Removing what is no longer there has worked: an earlier answer may have been lost on the way. */
const unlessGone = (removal: Promise<unknown>) => removal.catch((error: unknown) => {
  if (!(error instanceof ApiResponseError && error.status === 404)) throw error;
});
const noticeOf = (response: { meta?: Record<string, unknown> | null } | null | undefined) =>
  (typeof response?.meta?.notice === 'string' ? response.meta.notice : null);

function savedPhotos(listing: MarketplaceListingDetail): ItemPhoto[] {
  return (listing.images ?? []).map((image, index) => ({
    key: `saved-${image.id ?? index}`,
    id: image.id,
    uri: resolveImageUrl(image.thumbnail_url || image.url) ?? image.url,
    alt: image.alt_text ?? '',
  }));
}

function NewMarketplaceListingRoute() {
  const params = useLocalSearchParams<{ id?: string }>();
  const { user } = useAuth();
  const { tenant } = useTenant();
  return (
    <ModalErrorBoundary>
      <MarketplaceListingForm key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}:${params.id ?? 'new'}`} />
    </ModalErrorBoundary>
  );
}

/** Loads the item first when there is one, so the form always starts from what is saved. */
export function MarketplaceListingForm() {
  const { t } = useTranslation('marketplace');
  const theme = useTheme();
  const params = useLocalSearchParams<{ id?: string }>();
  const id = Number(params.id);
  const isEditing = Number.isInteger(id) && id > 0;
  const [saved, setSaved] = useState<MarketplaceListingDetail | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!isEditing) return undefined;
    let isCurrent = true;
    setHasFailed(false);
    getMarketplaceListing(id)
      .then(({ data }) => { if (isCurrent) setSaved(data); })
      .catch(() => { if (isCurrent) setHasFailed(true); });
    return () => { isCurrent = false; };
  }, [attempt, id, isEditing]);

  if (!isEditing || saved) return <ItemFormPage saved={saved} />;
  return (
    <FormPage title={t('forms.editTitle')}>
      <View className="flex-1 justify-center" style={{ backgroundColor: theme.bg }}>
        {hasFailed
          ? <ErrorState subtitle={t('forms.loadFailed')} onRetry={() => setAttempt((n) => n + 1)} testID="marketplace-form-error" />
          : <LoadingSpinner />}
      </View>
    </FormPage>
  );
}

function FormPage({ title, children }: { title: string; children: React.ReactNode }) {
  const { t } = useTranslation('common');
  const theme = useTheme();
  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
      <AppTopBar title={title} backLabel={t('back')} fallbackHref={'/(modals)/marketplace' as Href} />
      {children}
    </SafeAreaView>
  );
}

function ItemFormPage({ saved }: { saved: MarketplaceListingDetail | null }) {
  const { t } = useTranslation(['marketplace', 'common']);
  const params = useLocalSearchParams<{ price_type?: string }>();
  const { tenant } = useTenant();
  const { user } = useAuth();
  const { settings } = useMarketplaceSettings();
  const theme = useTheme();
  const primary = usePrimaryColor();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();

  // An unsupported or missing community currency stays empty: the server then uses its own.
  const communityCurrency = (tenant?.currency ?? '').trim().toUpperCase();
  const [start] = useState(() => {
    const currency = CURRENCIES.includes(communityCurrency) ? communityCurrency : '';
    const price = START_PRICES.find((type) => type === params.price_type);
    return {
      form: saved ? itemFrom(saved, currency) : emptyItem(price ?? 'free', currency),
      photos: saved ? savedPhotos(saved) : [],
      // Somebody who pressed "Give something away" is not asked again how they offer it.
      asksPrice: Boolean(saved) || !price || isForSale(price),
      // Each way into the form keeps its own unfinished item.
      draftName: `marketplace-item-${price ?? 'new'}`,
    };
  });
  const [typed, setTyped] = useState<ItemForm>(start.form);
  const [photos, setPhotos] = useState<ItemPhoto[]>(start.photos);
  const [video, setVideo] = useState<MarketplaceVideoUpload | null>(null);
  const [savedVideo, setSavedVideo] = useState(saved?.video_url ?? null);
  const [showMore, setShowMore] = useState(false);
  const [showMissing, setShowMissing] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [hasSubmitted, setHasSubmitted] = useState(false);
  const [unfinished, setUnfinished] = useState<{ id: number; tasks: Task[]; done: (isComplete: boolean) => void } | null>(null);
  const isBusy = useRef(false);
  const isMounted = useRef(true);
  useEffect(() => {
    isMounted.current = true;
    return () => { isMounted.current = false; };
  }, []);

  // What the community has switched off is never sent, even when the answer arrives late.
  const prices = priceChoices(settings, saved ? start.form.price : undefined);
  const price = prices.includes(typed.price) ? typed.price : 'fixed';
  const deliveries = deliveryChoices(price, settings, saved ? start.form.delivery : undefined);
  const mayBeBusiness = settings.business_sellers || start.form.sellerType === 'business';
  const form: ItemForm = {
    ...typed,
    price,
    delivery: deliveries.includes(typed.delivery) ? typed.delivery : 'pickup',
    sellerType: mayBeBusiness ? typed.sellerType : 'private',
  };
  const change = (part: Partial<ItemForm>) => setTyped((current) => ({ ...current, ...part }));

  const isDraft = saved?.status === 'draft';
  const forSale = isForSale(price);
  // Shipping options are always priced in the community's currency, and an order has only one.
  const isPostedInOtherCurrency = needsAmount(price) && (form.delivery === 'shipping' || form.delivery === 'both')
    && communityCurrency !== '' && form.currency !== '' && form.currency !== communityCurrency;
  const categories = useMarketplaceCategories();
  const questions = useCategoryQuestions(form.categoryId);
  const missing = missingFields(form, questions.fields)
    // An item that has all been claimed stands at 0; that is not a mistake in this edit.
    .filter((field) => field !== 'quantity' || !saved || form.quantity !== start.form.quantity);
  const missingNames = missing.map((field) => t(`forms.missing.${field}`)).join(', ');
  const errorFor = (field: MissingField, message = t('forms.fieldNeeded')) =>
    (showMissing && missing.includes(field) ? message : undefined);

  const snapshot = (item: ItemForm, pictures: ItemPhoto[]) => JSON.stringify([item, pictures.map(({ key, alt }) => [key, alt])]);
  const isDirty = snapshot(typed, photos) !== snapshot(start.form, start.photos) || video !== null || savedVideo !== (saved?.video_url ?? null);

  const tenantId = tenant?.id ?? tenant?.slug;
  const [draftScope] = useState<CreationDraftScope | null>(() => (saved || !tenantId || !user?.id ? null : {
    // 'post' is the store's kind for long texts: it keeps them in an encrypted file.
    kind: 'post', tenantId, userId: user.id, contextId: start.draftName,
  }));
  const draft = useUnfinishedItem({
    scope: draftScope,
    form: typed,
    isDirty: snapshot(typed, []) !== snapshot(start.form, []),
    onRestore: (kept) => change(kept),
  });

  useUnsavedChangesGuard({
    isDirty,
    isSaving: isSubmitting,
    hasSaved: hasSubmitted,
    confirm,
    title: t('forms.unsavedTitle'),
    message: t('forms.unsavedMessage'),
    discardLabel: t('forms.discard'),
    cancelLabel: t('common:buttons.cancel'),
    onDiscard: async () => { await draft.forget(); },
  });

  const warn = (description: string) => showToast({ title: t('forms.validation'), description, variant: 'warning' });

  /** The photos and the video, once the item itself is saved. Each can be tried again on its own. */
  function mediaTasks(id: number, onNotice: (notice: string | null) => void): Task[] {
    const kept = start.photos.filter((photo) => photos.some(({ key }) => key === photo.key));
    const keptIds = kept.map(({ id: photoId }) => photoId ?? 0);
    const ids = new Map(kept.map((photo, index) => [photo.key, keptIds[index]]));
    let hasTriedOrder = false;
    return [
      ...start.photos.flatMap((photo) => {
        const photoId = photo.id;
        return photoId && !kept.includes(photo) ? [() => unlessGone(deleteMarketplaceListingImage(id, photoId))] : [];
      }),
      ...photos.filter((photo) => !ids.has(photo.key)).map((photo) => {
        const operationKey = randomUUID();
        const alt = photo.alt.trim();
        return async () => {
          const response = alt
            ? await uploadMarketplaceImages(id, [photo.uri], operationKey, [alt])
            : await uploadMarketplaceImages(id, [photo.uri], operationKey);
          // The answer lists every photo of the item; the one just added has the highest number.
          ids.set(photo.key, Math.max(0, ...(response?.data ?? []).map((image) => image.id ?? 0)));
          onNotice(noticeOf(response));
        };
      }),
      async () => {
        const isRetry = hasTriedOrder;
        hasTriedOrder = true;
        const order = photos.map(({ key }) => ids.get(key) ?? 0);
        // The server wants every photo it holds, so this waits until each of them is there.
        if (order.includes(0)) throw new Error('A photo is still missing');
        // New photos go last, in the order they arrived. After a failure, ask what is really there.
        const onServer = isRetry
          ? ((await getMarketplaceListing(id)).data.images ?? []).map((image) => image.id ?? 0)
          : [...keptIds, ...order.filter((photoId) => !keptIds.includes(photoId)).sort((a, b) => a - b)];
        const wanted = [
          ...order.filter((photoId) => onServer.includes(photoId)),
          ...onServer.filter((photoId) => !order.includes(photoId)),
        ];
        if (wanted.join() !== onServer.join()) await reorderMarketplaceImages(id, wanted);
      },
      ...(video ? [async () => { onNotice(noticeOf(await uploadMarketplaceVideo(id, video))); }]
        : saved?.video_url && !savedVideo ? [() => unlessGone(deleteMarketplaceVideo(id))] : []),
    ];
  }

  async function run(tasks: Task[]): Promise<Task[]> {
    const failed: Task[] = [];
    for (const task of tasks) {
      try { await task(); } catch { failed.push(task); }
    }
    return failed;
  }

  async function submit(asDraft: boolean) {
    if (isBusy.current) return;
    // A draft only needs what the server needs to keep it.
    const stops = asDraft ? missing.filter((field) => field === 'title' || field === 'description') : missing;
    if (stops.length > 0) {
      setShowMissing(true);
      if (stops.includes('quantity') || (!start.asksPrice && (stops.includes('price') || stops.includes('credits')))) setShowMore(true);
      warn(t('forms.stillNeeded', { fields: stops.map((field) => t(`forms.missing.${field}`)).join(', ') }));
      return;
    }
    if (!asDraft && (questions.isLoading || questions.hasFailed)) {
      warn(t('forms.categoryFieldsUnavailable'));
      return;
    }

    isBusy.current = true;
    setIsSubmitting(true);
    try {
      const response = await save(asDraft);
      markMarketplaceStale();
      await draft.forget();
      // Another account may be signed in by now: nothing more is sent for this one.
      if (!isMounted.current) return;
      const id = response.data.id;
      let notice = noticeOf(response);
      const tasks = mediaTasks(id, (later) => { notice = later ?? notice; });
      const done = (isComplete: boolean) => {
        if (notice) showToast({ title: t('forms.saved'), description: notice, variant: 'default' });
        else if (asDraft) showToast({ title: t('forms.draftSaved'), description: t('forms.draftSavedHint'), variant: 'success' });
        else if (saved && isComplete) showToast({ title: t('forms.saved'), variant: 'success' });
        setHasSubmitted(true);
        // An edit was opened from the item or from the seller's own list: that page is still there.
        if (saved && router.canGoBack()) router.back();
        else router.replace({ pathname: '/(modals)/marketplace-detail', params: { id: String(id) } } as unknown as Href);
      };
      const failed = await run(tasks);
      markMarketplaceStale();
      if (!isMounted.current) return;
      if (failed.length > 0) {
        setUnfinished({ id, tasks: failed, done });
        return;
      }
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      done(true);
    } catch (error) {
      if (isMounted.current) {
        showToast({ title: t('common:errors.alertTitle'), description: describeApiError(error, t('forms.saveFailed')), variant: 'danger' });
      }
    } finally {
      isBusy.current = false;
      if (isMounted.current) setIsSubmitting(false);
    }
  }

  async function save(asDraft: boolean) {
    const status = asDraft ? 'draft' as const : 'active' as const;
    if (saved) {
      const alts = Object.fromEntries(photos.flatMap((photo) => {
        const before = start.photos.find(({ key }) => key === photo.key);
        return photo.id && before && before.alt !== photo.alt ? [[photo.id, photo.alt.trim() || null]] : [];
      }));
      return updateMarketplaceListing(saved.id, {
        ...changedPayload(toPayload(start.form), toPayload(form)),
        ...(Object.keys(alts).length > 0 ? { image_alt_texts: alts } : {}),
        // Only a draft can be put on show here; for anything else the state is not this form's to change.
        ...(isDraft ? { status } : {}),
      });
    }
    const payload = { ...toPayload(form), status };
    const operation = await reserveMarketplaceListingOperation(JSON.stringify(payload));
    const response = await createMarketplaceListing(payload, operation.key);
    await completeMarketplaceListingOperation(operation);
    return response;
  }

  async function retryMedia() {
    if (!unfinished || isBusy.current) return;
    isBusy.current = true;
    setIsSubmitting(true);
    try {
      const failed = await run(unfinished.tasks);
      if (!isMounted.current) return;
      if (failed.length > 0) setUnfinished({ ...unfinished, tasks: failed });
      else unfinished.done(true);
    } finally {
      isBusy.current = false;
      if (isMounted.current) setIsSubmitting(false);
    }
  }

  async function generateDescription() {
    const before = form.description;
    setIsGenerating(true);
    try {
      const { data } = await generateMarketplaceDescription({
        title: form.title.trim(),
        category: categories.categories.find(({ id }) => id === form.categoryId)?.name,
        condition: form.condition,
      });
      // Words typed in the meantime win.
      setTyped((current) => (current.description === before
        ? { ...current, description: data.description.slice(0, ITEM_LIMITS.description) } : current));
    } catch (error) {
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(error, t('forms.generateDescriptionFailed')), variant: 'danger' });
    } finally {
      setIsGenerating(false);
    }
  }

  async function addPhotos() {
    const room = settings.max_images - photos.length;
    if (room <= 0) {
      warn(t('forms.maxImagesReached', { max: settings.max_images }));
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'], allowsMultipleSelection: true, quality: 0.82, selectionLimit: room,
    });
    if (result.canceled) return;
    // 2048 rather than the 1600 default: people zoom into a photo of an item.
    const prepared = await Promise.all(result.assets.map((asset) => prepareImageForUpload(asset, { maxEdge: MARKETPLACE_MAX_EDGE })));
    const added = prepared.filter(({ uri }) => uri).map(({ uri }) => ({ uri, alt: '' }));
    setPhotos((current) => [
      ...current,
      ...added.map((photo, index) => ({ ...photo, key: `${photo.uri}#${current.length + index}` })),
    ].slice(0, settings.max_images));
  }

  async function pickVideo() {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['videos'], allowsMultipleSelection: false, quality: 0.82 });
    const asset = result.canceled ? null : result.assets[0];
    if (!asset?.uri) return;
    if (asset.mimeType && !VIDEO_TYPES.includes(asset.mimeType)) warn(t('forms.videoTypeError'));
    else if (asset.fileSize && asset.fileSize > VIDEO_MAX_BYTES) warn(t('forms.videoSizeError'));
    else setVideo({ uri: asset.uri, fileName: asset.fileName ?? basename(asset.uri), mimeType: asset.mimeType ?? null });
  }

  if (unfinished) {
    return (
      <FormPage title={t('forms.mediaSaveFailedTitle')}>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 16 }}>
          <Text accessibilityLiveRegion="polite" style={{ color: theme.text }}>{t('forms.mediaSaveFailedMessage')}</Text>
          <HeroButton isDisabled={isSubmitting} onPress={() => void retryMedia()}>
            <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>
          </HeroButton>
          <HeroButton variant="secondary" isDisabled={isSubmitting} onPress={() => unfinished.done(false)}>
            <HeroButton.Label>{saved ? t('common:buttons.done') : t('actions.viewListing', { title: form.title.trim() })}</HeroButton.Label>
          </HeroButton>
        </ScrollView>
        {confirmDialog}
      </FormPage>
    );
  }

  const pageTitle = saved ? t('forms.editTitle')
    : price === 'free' ? t('forms.giveTitle')
      : price === 'lend' ? t('forms.lendTitle') : t('forms.sellTitle');

  const pricing = (
    <View className="gap-4">
      <ChoiceChips
        label={t('forms.priceType')}
        options={toOptions(prices, (value) => t(`forms.offer.${value}`))}
        selected={price}
        onSelect={(value) => {
          if (!value) return;
          change({
            price: value,
            // Money and credits together only where the community allows it.
            credits: value === 'time_credits' || (value === 'fixed' && settings.hybrid_pricing) ? form.credits : '',
          });
        }}
        testID="marketplace-form-price"
      />
      {needsAmount(price) ? (
        <Input
          label={form.currency ? t('forms.priceIn', { currency: form.currency }) : t('forms.price')}
          accessibilityLabel={t('forms.price')}
          value={form.amount}
          onChangeText={(amount) => change({ amount })}
          placeholder={t('forms.pricePlaceholder')}
          keyboardType="decimal-pad"
          error={errorFor('price', t('forms.priceRequired'))}
        />
      ) : null}
      {price === 'time_credits' || (price === 'fixed' && (settings.hybrid_pricing || start.form.credits)) ? (
        <Input
          label={t('forms.timeCredits')}
          accessibilityLabel={t('forms.timeCredits')}
          helper={price === 'fixed' ? t('forms.timeCreditsToo') : undefined}
          value={form.credits}
          onChangeText={(credits) => change({ credits })}
          placeholder="1"
          keyboardType="decimal-pad"
          error={errorFor('credits', t('forms.creditsRequired'))}
        />
      ) : null}
    </View>
  );

  return (
    <FormPage title={pageTitle}>
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: theme.bg }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView
          style={{ flex: 1, backgroundColor: theme.bg }}
          contentContainerStyle={{ flexGrow: 1, padding: 16, paddingBottom: 48, gap: 12 }}
          keyboardShouldPersistTaps="handled"
        >
          <DraftStorageWarning visible={draft.hasFailed} />
          {draft.isRestored ? (
            <View className="gap-2 rounded-panel-inner p-3" style={{ borderWidth: 1, borderColor: theme.border }} testID="marketplace-form-restored">
              <Text className="text-sm leading-5" style={{ color: theme.text }}>{t('forms.restored')}</Text>
              <HeroButton size="sm" variant="secondary" style={{ minHeight: 44 }} onPress={() => { setTyped(start.form); draft.dismiss(); }}>
                <HeroButton.Label>{t('forms.startAgain')}</HeroButton.Label>
              </HeroButton>
            </View>
          ) : null}

          <FormSection title={t('forms.photos')} icon="images-outline">
            <ItemPhotos photos={photos} max={settings.max_images} onChange={setPhotos} onAdd={() => void addPhotos()} />
          </FormSection>

          <FormSection title={t('forms.about')} icon={price === 'free' ? 'gift-outline' : 'pricetag-outline'}>
            <Input
              label={t('forms.title')}
              accessibilityLabel={t('forms.title')}
              value={form.title}
              onChangeText={(title) => change({ title })}
              placeholder={price === 'lend' ? t('forms.lendTitlePlaceholder') : t('forms.titlePlaceholder')}
              maxLength={ITEM_LIMITS.title}
              error={errorFor('title')}
            />
            <TextArea
              label={t('forms.description')}
              accessibilityLabel={t('forms.description')}
              value={form.description}
              onChangeText={(description) => change({ description })}
              placeholder={t('forms.descriptionPlaceholder')}
              maxLength={ITEM_LIMITS.description}
              error={errorFor('description')}
            />
            {aiDescriptionAvailable(tenant, 'marketplace') ? (
              <HeroButton variant="secondary" onPress={() => void generateDescription()} isDisabled={isGenerating || !form.title.trim()}>
                <Ionicons name="sparkles-outline" size={16} color={primary} />
                <HeroButton.Label>{isGenerating ? t('forms.generatingDescription') : t('forms.generateDescription')}</HeroButton.Label>
              </HeroButton>
            ) : null}
            {start.asksPrice ? pricing : null}
            {price === 'lend' ? (
              <TextArea
                label={t('forms.loanTerms')}
                accessibilityLabel={t('forms.loanTerms')}
                helper={t('forms.loanTermsHint', { remaining: Math.max(0, ITEM_LIMITS.loanTerms - form.loanTerms.length) })}
                value={form.loanTerms}
                onChangeText={(loanTerms) => change({ loanTerms })}
                placeholder={t('forms.loanTermsPlaceholder')}
                maxLength={ITEM_LIMITS.loanTerms}
              />
            ) : null}
            <ItemCategory
              all={categories}
              categoryId={form.categoryId}
              questions={questions}
              answers={form.template}
              showMissing={showMissing}
              onCategory={(categoryId) => change({ categoryId, template: {} })}
              onAnswer={(key, value) => setTyped((current) => ({ ...current, template: { ...current.template, [key]: value } }))}
            />
            <ChoiceChips
              label={t('forms.condition')}
              options={toOptions(CONDITIONS, (value) => t(`condition.${value}`))}
              selected={form.condition}
              onSelect={(condition) => { if (condition) change({ condition }); }}
              testID="marketplace-form-condition"
            />
          </FormSection>

          <FormSection title={t('forms.handover')} icon="location-outline">
            <Input
              label={t('forms.location')}
              accessibilityLabel={t('forms.location')}
              value={form.location}
              onChangeText={(location) => change({ location })}
              placeholder={t('forms.locationPlaceholder')}
              maxLength={ITEM_LIMITS.location}
            />
            {deliveries.length > 1 ? (
              <ChoiceChips
                label={t('forms.delivery')}
                options={toOptions(deliveries, (value) => t(`delivery_method.${value}`))}
                selected={form.delivery}
                onSelect={(delivery) => { if (delivery) change({ delivery }); }}
                testID="marketplace-form-delivery"
              />
            ) : null}
            {price === 'lend' ? (
              <Text className="text-xs leading-5" style={{ color: theme.textSecondary }}>{t('forms.lendDeliveryHint')}</Text>
            ) : null}
            {isPostedInOtherCurrency ? (
              <Text accessibilityLiveRegion="polite" className="text-sm leading-5" style={{ color: theme.text }}>
                {t('forms.postageCurrency', { currency: communityCurrency })}
              </Text>
            ) : null}
          </FormSection>

          <HeroButton
            variant="secondary"
            onPress={() => setShowMore((isOpen) => !isOpen)}
            accessibilityState={{ expanded: showMore }}
            testID="marketplace-form-more"
          >
            <HeroButton.Label>{t('forms.moreOptions')}</HeroButton.Label>
            <Ionicons name={showMore ? 'chevron-up-outline' : 'chevron-down-outline'} size={16} color={primary} />
          </HeroButton>

          {showMore ? (
            <FormSection title={t('forms.moreOptions')} icon="options-outline">
              {start.asksPrice ? null : pricing}
              <Input
                label={t('forms.tagline')}
                accessibilityLabel={t('forms.tagline')}
                value={form.tagline}
                onChangeText={(tagline) => change({ tagline })}
                placeholder={t('forms.taglinePlaceholder')}
                maxLength={ITEM_LIMITS.tagline}
              />
              {forSale ? (
                <Toggle label={t('inventory.unlimited')} value={form.isUnlimited} onValueChange={(isUnlimited) => change({ isUnlimited })} />
              ) : null}
              {forSale && form.isUnlimited ? null : (
                <Input
                  label={t('forms.quantity')}
                  accessibilityLabel={t('forms.quantity')}
                  value={form.quantity}
                  onChangeText={(quantity) => change({ quantity })}
                  placeholder="1"
                  keyboardType="number-pad"
                  error={errorFor('quantity', t('forms.quantityRequired'))}
                />
              )}
              {forSale && !form.isUnlimited ? (
                <>
                  <Input
                    label={t('inventory.low_stock_threshold')}
                    accessibilityLabel={t('inventory.low_stock_threshold')}
                    value={form.lowStock}
                    onChangeText={(lowStock) => change({ lowStock })}
                    placeholder="5"
                    keyboardType="number-pad"
                  />
                  <Toggle label={t('inventory.oversold_protected')} value={form.isOversoldProtected} onValueChange={(isOversoldProtected) => change({ isOversoldProtected })} />
                </>
              ) : null}
              {needsAmount(price) ? (
                <ChoiceChips
                  label={t('forms.currency')}
                  options={toOptions(form.currency && !CURRENCIES.includes(form.currency) ? [form.currency, ...CURRENCIES] : CURRENCIES, (value) => value)}
                  selected={form.currency}
                  onSelect={(currency) => { if (currency) change({ currency }); }}
                  testID="marketplace-form-currency"
                />
              ) : null}
              {forSale && mayBeBusiness ? (
                <ChoiceChips
                  label={t('forms.sellerType')}
                  options={toOptions(['private', 'business'] as const, (value) => t(`sellerType.${value}`))}
                  selected={form.sellerType}
                  onSelect={(sellerType) => { if (sellerType) change({ sellerType }); }}
                  testID="marketplace-form-seller-type"
                />
              ) : null}
              <View className="gap-2">
                <Text className="text-sm font-semibold" style={{ color: theme.text }}>{t('forms.video')}</Text>
                <Text className="text-xs leading-5" style={{ color: theme.textSecondary }}>
                  {video ? `${t('forms.videoSelected')}: ${video.fileName ?? ''}`
                    : savedVideo ? `${t('forms.currentVideo')}: ${basename(savedVideo)}` : t('forms.videoHint')}
                </Text>
                <View className="flex-row flex-wrap gap-2">
                  <HeroButton size="sm" variant="secondary" style={{ minHeight: 44 }} onPress={() => void pickVideo()}>
                    <Ionicons name="videocam-outline" size={15} color={primary} />
                    <HeroButton.Label>{video || savedVideo ? t('forms.changeVideo') : t('forms.addVideo')}</HeroButton.Label>
                  </HeroButton>
                  {video || savedVideo ? (
                    <HeroButton size="sm" variant="danger-soft" style={{ minHeight: 44 }} onPress={() => { if (video) setVideo(null); else setSavedVideo(null); }}>
                      <HeroButton.Label>{t('forms.removeVideo')}</HeroButton.Label>
                    </HeroButton>
                  ) : null}
                </View>
              </View>
            </FormSection>
          ) : null}
        </ScrollView>
        <FormActionFooter
          title={missing.length > 0 ? t('forms.footerMissingTitle') : t('forms.footerReady')}
          subtitle={missing.length > 0 ? missingNames : settings.moderation && (!saved || isDraft) ? t('forms.footerApproval') : t('forms.footerSubtitle')}
          submitLabel={saved && !isDraft ? t('forms.update') : t('forms.publish')}
          secondaryLabel={!saved || isDraft ? t('forms.saveDraft') : undefined}
          onSecondary={() => void submit(true)}
          isSubmitting={isSubmitting}
          onSubmit={() => void submit(false)}
        />
      </KeyboardAvoidingView>
      {confirmDialog}
    </FormPage>
  );
}

export default withRouteGate(NewMarketplaceListingRoute, 'new-marketplace-listing');
