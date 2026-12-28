// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Platform, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, type Href } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { Spinner, Text } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import ListingPartialSaveNotice from '@/components/exchanges/ListingPartialSaveNotice';
import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import ChoiceChips, { toOptions } from '@/components/ui/ChoiceChips';
import FormActionFooter from '@/components/ui/FormActionFooter';
import { FieldErrorText, FormSection } from '@/components/ui/FormSection';
import { Ionicons } from '@/components/ui/Icon';
import Input from '@/components/ui/Input';
import KeyboardAvoidingView from '@/components/ui/KeyboardAvoidingView';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import RemoteImage from '@/components/ui/RemoteImage';
import TextArea from '@/components/ui/TextArea';
import { useConfirm } from '@/components/ui/useConfirm';
import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import {
  createExchange,
  generateExchangeDescription,
  getExchange,
  getExchangeCategories,
  updateExchange,
  type Exchange,
} from '@/lib/api/exchanges';
import {
  listingExtrasFailed,
  remainingListingExtras,
  saveListingExtras,
  type ListingExtras,
  type ListingExtrasResult,
} from '@/lib/exchanges/listingExtras';
import {
  emptyListing,
  isGenericListingTitle,
  isListingSavedAs,
  LISTING_FIELD_ORDER,
  LISTING_LIMITS,
  LISTING_SERVER_FIELDS,
  LISTING_SERVICE_TYPES,
  listingErrors,
  listingFormFrom,
  listingPayload,
  listingRules,
  skillsOf,
  type ListingField,
  type ListingFieldErrors,
  type ListingFormValues,
} from '@/lib/exchanges/listingForm';
import {
  equipmentLabelKeys,
  equipmentOptions,
  experienceLabelKeys,
  experienceOptions,
} from '@/lib/exchanges/serviceDetails';
import { markFeedStale } from '@/lib/feedRefreshSignal';
import * as Haptics from '@/lib/haptics';
import { useApi } from '@/lib/hooks/useApi';
import { getMe } from '@/lib/api/auth';
import { useAuth } from '@/lib/hooks/useAuth';
import { useScrollToFirstError } from '@/lib/hooks/useScrollToFirstError';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';
import { completeListingOperation, reserveListingOperation } from '@/lib/listingOperation';
import { markListingsStale } from '@/lib/listings/listingChanges';
import { prepareImageForUpload } from '@/lib/media/prepareImageForUpload';
import { aiDescriptionAvailable } from '@/lib/tenancy/aiDescriptions';
import { useBottomInset } from '@/lib/ui/rootInsets';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';

interface Photo {
  /** Picked just now, and not sent yet. */
  picked: string | null;
  /** The saved photo is to go. */
  isRemoved: boolean;
  alt: string;
}

export function ListingFormPage({ title, fallbackHref = '/(tabs)/exchanges', testID, children }: {
  title: string;
  fallbackHref?: Href;
  testID?: string;
  children: ReactNode;
}) {
  const { t } = useTranslation('common');
  const theme = useTheme();
  return (
    <SafeAreaView testID={testID} className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
      <AppTopBar title={title} backLabel={t('common:back')} fallbackHref={fallbackHref} />
      {children}
    </SafeAreaView>
  );
}

/** A new offer or request, or a saved one being changed: the same form, so the two cannot drift apart. */
export default function ListingForm({ saved }: { saved: Exchange | null }) {
  const { t } = useTranslation('exchanges');
  const { tenant } = useTenant();
  const { user } = useAuth();
  const theme = useTheme();
  const primary = usePrimaryColor();
  const bottomInset = useBottomInset();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const name = saved ? 'edit-exchange' : 'new-exchange';

  const rules = listingRules(tenant);
  const [start] = useState(() => ({
    values: saved ? listingFormFrom(saved, t) : emptyListing(rules.types[0] ?? 'offer', ''),
    photo: { picked: null, isRemoved: false, alt: saved?.image_alt ?? '' } as Photo,
  }));
  const [typed, setTyped] = useState<ListingFormValues>(start.values);
  const [photo, setPhoto] = useState<Photo>(start.photo);
  const [errors, setErrors] = useState<ListingFieldErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [hasSaved, setHasSaved] = useState(false);
  /**
   * 🔴 The listing itself is saved, but its skills or its photo are not. From here on only
   * those may be sent again: posting the form once more makes a second listing.
   */
  const [unfinished, setUnfinished] = useState<{ id: number; result: ListingExtrasResult } | null>(null);
  const isBusy = useRef(false);
  const isMounted = useRef(true);
  const scroll = useRef<ScrollView>(null);
  const errorScroll = useScrollToFirstError<ListingField>(scroll);

  useEffect(() => {
    isMounted.current = true;
    return () => { isMounted.current = false; };
  }, []);

  // Somebody on the team may correct another member's listing. Its place is that member's, and
  // the server ignores it here, so this person's own is neither shown nor sent.
  const ownerId = saved ? saved.user_id ?? saved.user?.id : undefined;
  const isOthers = ownerId != null && user?.id != null && Number(ownerId) !== Number(user.id);
  /*
    🔴 Straight after signing in the app holds a short profile that leaves the location out. That is
    "not told", not "none": the form said "No location in your profile" to members who have one.
  */
  const sessionPlace = (user as { location?: string | null } | null)?.location;
  const [fetchedPlace, setFetchedPlace] = useState<string | null | undefined>(undefined);
  const mustAskPlace = !isOthers && !saved?.location && user?.id != null && sessionPlace === undefined;
  useEffect(() => {
    if (!mustAskPlace) return;
    let isCurrent = true;
    // Without an answer the form says nothing about it, and the server fills the place in.
    void getMe().then(({ data: me }) => { if (isCurrent) setFetchedPlace(me?.location ?? null); }).catch(() => undefined);
    return () => { isCurrent = false; };
  }, [mustAskPlace]);
  const profilePlace = sessionPlace === undefined ? fetchedPlace : sessionPlace;
  const isPlaceKnown = Boolean(saved?.location) || profilePlace !== undefined;
  const typeChoices = (['offer', 'request'] as const).filter((type) => rules.types.includes(type) || type === saved?.type);
  const values: ListingFormValues = {
    ...typed,
    // The community's settings may arrive after the form has opened.
    type: typeChoices.includes(typed.type) ? typed.type : typeChoices[0] ?? 'offer',
    place: saved?.location || (isOthers ? '' : profilePlace ?? ''),
  };
  const askedRules = isOthers || !isPlaceKnown ? { ...rules, needsPlace: false } : rules;

  const { data, isLoading: areCategoriesLoading, error: categoriesError, refresh: refreshCategories } = useApi(() => getExchangeCategories());
  const categories = data?.data ?? [];
  const categoryName = categories.find(({ id }) => id === values.categoryId)?.name
    ?? (values.categoryId && values.categoryId === saved?.category_id ? saved?.category_name : undefined);
  const missing = listingErrors(values, askedRules, t, saved ? start.values : null, categories.length > 0);
  const missingNames = LISTING_FIELD_ORDER.filter((field) => missing[field]).map((field) => t(`form.missing.${field}`)).join(', ');

  const savedPhoto = saved?.image_url && !photo.isRemoved ? resolveImageUrl(saved.image_url) : null;
  const shownPhoto = photo.picked ?? savedPhoto;
  const isDirty = JSON.stringify([typed, photo]) !== JSON.stringify([start.values, start.photo]);
  useUnsavedChangesGuard({
    isDirty: isDirty || unfinished !== null,
    isSaving: isSending,
    hasSaved,
    confirm,
    title: saved ? t('form.unsavedEditTitle') : t('form.unsavedTitle'),
    message: t('form.unsavedMessage'),
    discardLabel: t('form.discard'),
    cancelLabel: t('common:buttons.cancel'),
  });

  function change(part: Partial<ListingFormValues>, field?: ListingField) {
    setTyped((current) => ({ ...current, ...part }));
    if (field && errors[field]) setErrors((current) => ({ ...current, [field]: undefined }));
  }

  async function pickPhoto() {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.85, allowsMultipleSelection: false });
      const asset = result.canceled ? null : result.assets?.[0];
      if (!asset?.uri) return;
      const { uri } = await prepareImageForUpload(asset);
      // The old description was of the old photo.
      if (isMounted.current) setPhoto((current) => ({ ...current, picked: uri, alt: '' }));
    } catch (error) {
      showToast({ title: t('detail.actionFailedTitle'), description: describeApiError(error, t('detail.imagePickFailed')), variant: 'danger' });
    }
  }

  function removePhoto() {
    // Taking back a photo picked by mistake must not take the saved one with it.
    setPhoto(photo.picked
      ? { ...photo, picked: null, alt: photo.isRemoved ? '' : start.photo.alt }
      : { picked: null, isRemoved: true, alt: '' });
  }

  async function generateDescription() {
    const title = values.title.trim();
    if (!title || isGenerating) return;
    const before = values.description;
    setIsGenerating(true);
    try {
      const response = await generateExchangeDescription({ title, category: categoryName ?? '', type: values.type, notes: before.trim() });
      if (!isMounted.current) return;
      const generated = response.data?.description?.trim();
      if (!generated) return;
      // Words typed in the meantime win.
      setTyped((current) => (current.description === before ? { ...current, description: generated.slice(0, LISTING_LIMITS.description) } : current));
      setErrors((current) => ({ ...current, description: undefined }));
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (error) {
      if (!isMounted.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('detail.actionFailedTitle'), description: describeApiError(error, t('detail.aiGenerateFailed')), variant: 'danger' });
    } finally {
      if (isMounted.current) setIsGenerating(false);
    }
  }

  function showErrors(found: ListingFieldErrors) {
    setErrors(found);
    errorScroll.reveal(LISTING_FIELD_ORDER, found);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
  }

  /** The number of the saved listing, or null when the server did not say. */
  async function saveListing(): Promise<number | null> {
    const { location, ...payload } = listingPayload(values, askedRules, t);
    if (!saved) {
      const listing = { ...payload, ...(isPlaceKnown ? { location } : {}), type: values.type };
      // Kept before it is sent, so that after a restart or a lost answer the same listing is
      // recognised by the server and not made twice.
      const operation = await reserveListingOperation(JSON.stringify(listing));
      if (!isMounted.current) return null;
      const response = await createExchange(listing, operation.key);
      await completeListingOperation(operation);
      return response.data?.id ?? null;
    }
    const changes = {
      ...payload,
      ...(isOthers || !isPlaceKnown ? {} : { location }),
      // The description of a photo that is already there. A new photo takes its own with it.
      ...(photo.picked ? {} : { image_alt: photo.isRemoved ? null : photo.alt.trim() || null }),
    };
    try {
      await updateExchange(saved.id, changes);
    } catch (error) {
      if (!(error instanceof ApiResponseError) || error.status !== 0) throw error;
      // The answer was lost, not necessarily the save: look before saying it failed.
      const isThere = await getExchange(saved.id).then((response) => isListingSavedAs(response.data, changes), () => false);
      if (!isThere) throw error;
    }
    return saved.id;
  }

  function extras(): ListingExtras {
    const skills = rules.hasSkills ? skillsOf(values.skills) : [];
    return {
      // An empty list takes the saved skills away; a new listing has none to take.
      tags: rules.hasSkills && (saved || unfinished || skills.length > 0) ? skills : null,
      imageUri: photo.picked,
      imageAlt: photo.alt.trim() || null,
      removeImage: !photo.picked && photo.isRemoved && Boolean(saved?.image_url),
    };
  }

  async function submit() {
    if (!isMounted.current || isBusy.current || unfinished) return;
    setFailure(null);
    if (Object.keys(missing).length > 0) {
      showErrors(missing);
      return;
    }
    setErrors({});
    isBusy.current = true;
    setIsSending(true);
    try {
      const id = await saveListing();
      markFeedStale();
      markListingsStale();
      // Another account may be signed in by now: nothing more is sent for this one.
      if (!isMounted.current) return;
      if (id !== null) {
        const result = await saveListingExtras(id, extras());
        if (!isMounted.current) return;
        if (listingExtrasFailed(result)) {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
          setUnfinished({ id, result });
          return;
        }
      }
      finish(id);
    } catch (error) {
      if (!isMounted.current) return;
      const message = describeApiError(error, saved ? t('detail.editSaveFailed') : t('createError'));
      const field = error instanceof ApiResponseError && error.field ? LISTING_SERVER_FIELDS[error.field] : undefined;
      if (field) showErrors({ [field]: message });
      else {
        setFailure(message);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      }
    } finally {
      isBusy.current = false;
      if (isMounted.current) setIsSending(false);
    }
  }

  async function retryExtras() {
    if (!isMounted.current || !unfinished || isBusy.current) return;
    isBusy.current = true;
    setIsSending(true);
    try {
      const outstanding = remainingListingExtras(extras(), unfinished.result);
      const result = await saveListingExtras(unfinished.id, outstanding);
      if (!isMounted.current) return;
      if (listingExtrasFailed(result)) setUnfinished({ id: unfinished.id, result });
      else finish(unfinished.id);
    } finally {
      isBusy.current = false;
      if (isMounted.current) setIsSending(false);
    }
  }

  function finish(id: number | null) {
    if (!isMounted.current) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    if (saved) showToast({ title: t('detail.editSavedTitle'), description: t('detail.editSavedMessage'), variant: 'success' });
    setHasSaved(true);
    // On the next turn, once the "leave without saving?" question has been stood down.
    setTimeout(() => {
      if (!isMounted.current) return;
      const canGoBack = typeof router.canGoBack === 'function' && router.canGoBack();
      // An edit is opened from the listing itself, which is still there underneath.
      if ((saved || id === null) && canGoBack) router.back();
      else if (id === null) router.replace('/(tabs)/exchanges');
      // 🔴 `replace`, never `push`: from a form opened by a link, `push` does nothing at all, and
      // the member, left on the filled form, posts the listing again.
      else router.replace({ pathname: '/(modals)/exchange-detail', params: { id: String(id) } });
    }, 0);
  }

  const labels = <Label extends string>(keys: Record<Label, string>) => (value: Label) => t(`form.${keys[value]}`);
  const anchor = (field: ListingField) => <View ref={errorScroll.anchor(field)} collapsable={false} />;

  const skills = (
    <View>
      {anchor('skills')}
      <Input
        testID={`${name}-skills`}
        label={t('form.skills')}
        accessibilityLabel={t('form.skills')}
        helper={t('form.skillsHint')}
        value={values.skills}
        onChangeText={(text) => change({ skills: text }, 'skills')}
        placeholder={t('form.skillsPlaceholder')}
        autoCapitalize="none"
        error={errors.skills}
      />
    </View>
  );

  const picture = (
    <FormSection title={t('form.mediaSection')} icon="image-outline">
      {shownPhoto ? (
        <>
          <RemoteImage
            uri={shownPhoto}
            accessibilityLabel={photo.alt.trim() || t('form.mediaSection')}
            style={{ width: '100%', height: 180, borderRadius: 12 }}
          />
          <View className="flex-row flex-wrap gap-2">
            <HeroButton variant="secondary" style={{ flexGrow: 1 }} onPress={() => void pickPhoto()}>
              <Ionicons name="image-outline" size={17} color={primary} />
              <HeroButton.Label>{t('form.replaceImage')}</HeroButton.Label>
            </HeroButton>
            <HeroButton variant="danger-soft" style={{ flexGrow: 1 }} onPress={removePhoto} testID={`${name}-remove-photo`}>
              <Ionicons name="trash-outline" size={17} color={theme.error} />
              <HeroButton.Label>{t('form.removeImage')}</HeroButton.Label>
            </HeroButton>
          </View>
          <Input
            label={t('common:imageDescription.label')}
            accessibilityLabel={t('common:imageDescription.label')}
            value={photo.alt}
            onChangeText={(alt) => setPhoto((current) => ({ ...current, alt }))}
            maxLength={LISTING_LIMITS.imageAlt}
          />
        </>
      ) : (
        <HeroButton variant="secondary" onPress={() => void pickPhoto()}>
          <Ionicons name="image-outline" size={18} color={primary} />
          <HeroButton.Label>{t('form.addImage')}</HeroButton.Label>
        </HeroButton>
      )}
    </FormSection>
  );

  const categoryChoice = categories.length > 0 ? (
    <ChoiceChips
      label={t('category')}
      options={categories.map((category) => ({
        value: String(category.id), label: category.name, accessibilityLabel: t('categoryLabel', { name: category.name }),
      }))}
      selected={values.categoryId ? String(values.categoryId) : ''}
      allowDeselect={!rules.needsCategory}
      onSelect={(value) => change({ categoryId: value ? Number(value) : null }, 'category')}
      testID={`${name}-category`}
    />
  ) : areCategoriesLoading ? (
    <View className="flex-row items-center gap-2" testID={`${name}-categories-loading`}>
      <Spinner size="sm" />
      <Text className="min-w-0 flex-1 text-sm" style={{ color: theme.textSecondary }}>{t('form.categoriesLoading')}</Text>
    </View>
  ) : categoriesError ? (
    <View className="gap-2" testID={`${name}-categories-failed`}>
      <Text className="text-sm leading-5" style={{ color: theme.text }}>{t('form.categoriesFailed')}</Text>
      <HeroButton size="sm" variant="secondary" style={{ minHeight: 48 }} onPress={() => void refreshCategories()}>
        <HeroButton.Label>{t('form.categoriesRetry')}</HeroButton.Label>
      </HeroButton>
    </View>
  ) : rules.needsCategory ? (
    <Text className="text-sm leading-5" style={{ color: theme.text }} testID={`${name}-categories-empty`}>{t('form.categoriesEmpty')}</Text>
  ) : null;

  return (
    <ListingFormPage
      title={saved ? t('editTitle') : t('newExchange')}
      testID={`${name}-screen`}
      fallbackHref={saved ? { pathname: '/(modals)/exchange-detail', params: { id: String(saved.id) } } : undefined}
    >
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView
          ref={scroll}
          testID={`${name}-scroll`}
          style={{ flex: 1, backgroundColor: theme.bg }}
          contentContainerStyle={{ padding: 16, paddingBottom: 48, gap: 12 }}
          keyboardShouldPersistTaps="handled"
        >
          {unfinished ? (
            <>
              {/* Only what is still to be sent: anything else changed here would be lost without a word. */}
              {unfinished.result.tagsFailed ? skills : null}
              {unfinished.result.imageFailed ? picture : null}
            </>
          ) : (
            <>
              <FormSection title={t('form.basicsTitle')} icon="document-text-outline">
                {typeChoices.length > 1 ? (
                  <ChoiceChips
                    options={toOptions(typeChoices, (type) => t(type))}
                    selected={values.type}
                    onSelect={(type) => { if (type) change({ type }); }}
                    testID={`${name}-type`}
                  />
                ) : null}
                <View>
                  {anchor('title')}
                  <Input
                    testID={`${name}-title`}
                    label={t('titleLabel')}
                    accessibilityLabel={t('titleLabel')}
                    value={values.title}
                    onChangeText={(title) => change({ title }, 'title')}
                    placeholder={values.type === 'offer' ? t('offerPlaceholder') : t('requestPlaceholder')}
                    helper={isGenericListingTitle(values.title, categoryName) ? t('form.titleTooGenericHint') : undefined}
                    maxLength={LISTING_LIMITS.title}
                    error={errors.title}
                  />
                </View>
                <View>
                  {anchor('description')}
                  <TextArea
                    testID={`${name}-description`}
                    label={t('description')}
                    accessibilityLabel={t('description')}
                    value={values.description}
                    onChangeText={(description) => change({ description }, 'description')}
                    placeholder={t('descriptionPlaceholder')}
                    maxLength={Math.max(LISTING_LIMITS.description, start.values.description.length)}
                    error={errors.description}
                  />
                </View>
                {aiDescriptionAvailable(tenant, 'listings') ? (
                  <View className="gap-1">
                    <HeroButton variant="secondary" onPress={() => void generateDescription()} isDisabled={isGenerating || !values.title.trim()}>
                      {isGenerating ? <Spinner size="sm" /> : <Ionicons name="sparkles-outline" size={16} color={primary} />}
                      <HeroButton.Label>{isGenerating ? t('form.aiGenerating') : t('form.aiHelpWrite')}</HeroButton.Label>
                    </HeroButton>
                    {values.title.trim() ? null : (
                      <Text className="text-xs leading-5" style={{ color: theme.textSecondary }}>{t('form.aiEnterTitleFirst')}</Text>
                    )}
                  </View>
                ) : null}
                <View className="gap-4">
                  {anchor('category')}
                  {categoryChoice}
                  {errors.category ? <FieldErrorText message={errors.category} /> : null}
                </View>
                {rules.hasSkills ? skills : null}
                <View>
                  {anchor('hours')}
                  <Input
                    testID={`${name}-hours`}
                    label={t('timeCredits')}
                    accessibilityLabel={t('timeCredits')}
                    value={values.hours}
                    onChangeText={(hours) => change({ hours }, 'hours')}
                    placeholder={t('form.hoursPlaceholder')}
                    helper={rules.needsHours ? t('form.hoursHint') : t('form.hoursOptionalHint')}
                    keyboardType="decimal-pad"
                    error={errors.hours}
                  />
                </View>
              </FormSection>

              {picture}

              {rules.hasServiceType || !isOthers ? (
                <FormSection title={t('form.deliveryTitle')} icon="location-outline">
                  {rules.hasServiceType ? (
                    <ChoiceChips
                      label={t('form.serviceType')}
                      options={toOptions(LISTING_SERVICE_TYPES, (type) => t(`serviceType.${type}`))}
                      selected={values.serviceType}
                      onSelect={(serviceType) => { if (serviceType) change({ serviceType }); }}
                      testID={`${name}-service`}
                    />
                  ) : null}
                  {isOthers || !isPlaceKnown ? null : (
                    <View className="gap-1">
                      {anchor('place')}
                      <Text className="text-xs font-bold uppercase" style={{ color: theme.textSecondary }}>{t('form.location')}</Text>
                      <Text className="text-base" style={{ color: theme.text }} testID={`${name}-place`}>
                        {values.place || t('form.placeNone')}
                      </Text>
                      {values.place ? (
                        <Text className="text-xs leading-5" style={{ color: theme.textSecondary }}>{t('form.locationFromProfile')}</Text>
                      ) : null}
                      {errors.place ? (
                        <Text className="text-xs font-medium" style={{ color: theme.error }} accessibilityRole="alert">{errors.place}</Text>
                      ) : null}
                      {values.place ? null : (
                        <HeroButton size="sm" variant="secondary" className="self-start" style={{ minHeight: 48 }} onPress={() => router.push('/(modals)/edit-profile')}>
                          <HeroButton.Label>{t('form.placeAdd')}</HeroButton.Label>
                        </HeroButton>
                      )}
                    </View>
                  )}
                </FormSection>
              ) : null}

              <HeroButton
                variant="secondary"
                onPress={() => setShowDetails((isOpen) => !isOpen)}
                accessibilityState={{ expanded: showDetails }}
                testID={`${name}-details`}
              >
                <HeroButton.Label>{t('form.serviceDetailsToggle')}</HeroButton.Label>
                <Ionicons name={showDetails ? 'chevron-up-outline' : 'chevron-down-outline'} size={16} color={primary} />
              </HeroButton>
              {showDetails ? (
                <FormSection title={t('form.extraDetails')} icon="information-circle-outline">
                  <ChoiceChips
                    label={t('form.experienceLabel')}
                    options={toOptions(experienceOptions, labels(experienceLabelKeys))}
                    selected={values.experience as (typeof experienceOptions)[number] | ''}
                    allowDeselect
                    onSelect={(experience) => change({ experience })}
                    testID={`${name}-experience`}
                  />
                  <ChoiceChips
                    label={t('form.equipmentLabel')}
                    options={toOptions(equipmentOptions, labels(equipmentLabelKeys))}
                    selected={values.equipment as (typeof equipmentOptions)[number] | ''}
                    allowDeselect
                    onSelect={(equipment) => change({ equipment })}
                    testID={`${name}-equipment`}
                  />
                  <Input
                    label={t('form.accessibilityLabel')}
                    accessibilityLabel={t('form.accessibilityLabel')}
                    value={values.accessibility}
                    onChangeText={(accessibility) => change({ accessibility })}
                    placeholder={t('form.accessibilityPlaceholder')}
                    maxLength={Math.max(LISTING_LIMITS.accessibility, start.values.accessibility.length)}
                  />
                </FormSection>
              ) : null}
            </>
          )}
        </ScrollView>

        {unfinished ? (
          <View className="px-4 pt-3" style={{ paddingBottom: Math.max(12, bottomInset) }}>
            <ListingPartialSaveNotice
              tagsFailed={unfinished.result.tagsFailed}
              imageFailed={unfinished.result.imageFailed}
              isRetrying={isSending}
              onRetry={() => void retryExtras()}
              onContinue={() => finish(unfinished.id)}
              title={t('form.partialSaveTitle')}
              tags={t('form.partialSaveTags')}
              image={t('form.partialSaveImage')}
              retry={t('form.partialSaveRetry')}
              continueLabel={t('form.partialSaveContinue')}
            />
          </View>
        ) : (
          <>
            {/* Beside the button that was pressed: at the top of the form it could be out of sight. */}
            {failure ? (
              <Text className="px-4 py-2 text-sm font-medium" style={{ color: theme.error }} accessibilityRole="alert" testID={`${name}-failure`}>
                {failure}
              </Text>
            ) : null}
            <FormActionFooter
              testID={`${name}-footer`}
              title={missingNames ? t('form.footerMissing') : saved ? t('form.footerSaveReady') : t('form.footerPostReady')}
              subtitle={missingNames || (saved ? values.title.trim() : rules.isReviewed ? t('form.footerReviewed') : t('form.footerPostHint'))}
              submitLabel={saved ? t('detail.saveChanges') : values.type === 'offer' ? t('postOffer') : t('postRequest')}
              isSubmitting={isSending}
              onSubmit={() => void submit()}
            />
          </>
        )}
      </KeyboardAvoidingView>
      {confirmDialog}
    </ListingFormPage>
  );
}
