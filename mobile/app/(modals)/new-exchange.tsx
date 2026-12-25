// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Platform, ScrollView, Text, type TextInput, View } from 'react-native';
import KeyboardAvoidingView from '@/components/ui/KeyboardAvoidingView';
import { useScrollToFirstError } from '@/lib/hooks/useScrollToFirstError';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useBottomInset } from '@/lib/ui/rootInsets';
import { router } from 'expo-router';
import { Ionicons } from '@/components/ui/Icon';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import * as Haptics from '@/lib/haptics';
import { useTranslation } from 'react-i18next';
import { markFeedStale } from '@/lib/feedRefreshSignal';
import { markListingsStale } from '@/lib/listings/listingChanges';
import { Card as HeroCard, Spinner } from 'heroui-native';
import { Chip } from '@/components/ui/StatusChip';
import { Button as HeroButton } from '@/components/ui/NativeButton';

import {
  createExchange,
  generateExchangeDescription,
  getExchangeCategories,
  type ExchangeCategory,
  type ExchangeType,
} from '@/lib/api/exchanges';
import { ApiResponseError } from '@/lib/api/client';
import { useApi } from '@/lib/hooks/useApi';
import { useAuth } from '@/lib/hooks/useAuth';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { aiDescriptionAvailable } from '@/lib/tenancy/aiDescriptions';
import { withAlpha } from '@/lib/utils/color';
import { describeApiError } from '@/lib/api/describeApiError';
import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import Input from '@/components/ui/Input';
import AccentIcon from '@/components/ui/AccentIcon';

import ListingPartialSaveNotice from '@/components/exchanges/ListingPartialSaveNotice';
import {
  listingExtrasFailed,
  remainingListingExtras,
  saveListingExtras,
  type ListingExtras,
  type ListingExtrasResult,
} from '@/lib/exchanges/listingExtras';
import {
  buildListingDescription,
  equipmentLabelKeys,
  equipmentOptions,
  experienceLabelKeys,
  experienceOptions,
  type EquipmentOption,
  type ExperienceOption,
} from '@/lib/exchanges/serviceDetails';
import { parseDecimalInput } from '@/lib/utils/decimal';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';
import { completeListingOperation, reserveListingOperation } from '@/lib/listingOperation';
import { prepareImageForUpload } from '@/lib/media/prepareImageForUpload';
import { useConfirm } from '@/components/ui/useConfirm';
import { withRouteGate } from '@/components/withRouteGate';
type ServiceType = 'physical_only' | 'remote_only' | 'hybrid' | 'location_dependent';

interface FieldErrors {
  title?: string;
  description?: string;
  category?: string;
  hours?: string;
}

const serviceTypes: ServiceType[] = ['hybrid', 'physical_only', 'remote_only', 'location_dependent'];
const MIN_LISTING_TITLE_LENGTH = 5;
const MIN_LISTING_DESCRIPTION_LENGTH = 20;
const MIN_LISTING_HOURS = 0.5;
const MAX_LISTING_HOURS = 100;

function NewExchangeModal() {
  return (
    <ModalErrorBoundary>
      <NewExchangeModalInner />
    </ModalErrorBoundary>
  );
}

function NewExchangeModalInner() {
  const { t } = useTranslation('exchanges');
  const primary = usePrimaryColor();
  const { tenant } = useTenant();
  // Hidden unless the server says this community may use it (see aiDescriptionAvailable).
  const canGenerateDescription = aiDescriptionAvailable(tenant, 'listings');
  const theme = useTheme();
  const bottomInset = useBottomInset();
  const { confirm, confirmDialog } = useConfirm();
  // Set the instant a save is confirmed, so the exit guard stands down for the
  // screen's own navigation to the created listing.
  const [hasSaved, setHasSaved] = useState(false);
  const { show: showToast } = useAppToast();
  const { user } = useAuth();
  const profileLocation = getProfileLocation(user);
  const descriptionRef = useRef<TextInput>(null);
  const hoursRef = useRef<TextInput>(null);
  const isMountedRef = useRef(true);
  const scrollRef = useRef<ScrollView>(null);
  const errorScroll = useScrollToFirstError<keyof FieldErrors>(scrollRef);
  useEffect(() => {
    isMountedRef.current = true;
    return () => { isMountedRef.current = false; };
  }, []);

  // 🔴 All four fields, not just `data`. Reading only `data` made a failed category
  // request look like "no categories": the picker (and even its required-field
  // error) vanished while the form still looked fillable, so a member could not
  // submit and was never told why (audit 2026-09-05, F02).
  const {
    data: categoriesData,
    isLoading: categoriesLoading,
    error: categoriesError,
    refresh: refreshCategories,
  } = useApi(() => getExchangeCategories());
  const categories: ExchangeCategory[] = categoriesData?.data ?? [];

  const [type, setType] = useState<ExchangeType>('offer');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [hours, setHours] = useState('1');
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [serviceType, setServiceType] = useState<ServiceType>('hybrid');
  const [skillTags, setSkillTags] = useState('');
  /**
   * 🔴 Audit 2026-09-06, F06. Set when the listing was CREATED but its skills or photo
   * were not saved. The screen stays put, holding the input that failed, and retries only
   * the failed write against `listingId` — never `createExchange`, which would post a
   * second listing.
   */
  const [partialSave, setPartialSave] = useState<
    { listingId: number; extras: ListingExtras; result: ListingExtrasResult } | null
  >(null);
  const [retryingExtras, setRetryingExtras] = useState(false);
  const retryingExtrasRef = useRef(false);
  const [experienceLevel, setExperienceLevel] = useState<ExperienceOption | ''>('');
  const [equipmentProvided, setEquipmentProvided] = useState<EquipmentOption | ''>('');
  const [accessibilityNotes, setAccessibilityNotes] = useState('');
  const [showServiceDetails, setShowServiceDetails] = useState(false);
  const [selectedImageUri, setSelectedImageUri] = useState<string | null>(null);
  const [imageAlt, setImageAlt] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [generatingDescription, setGeneratingDescription] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);

  // Anything the member has typed, chosen or attached beyond the defaults.
  const isDirty =
    title !== ''
    || description !== ''
    || hours !== '1'
    || categoryId !== null
    || skillTags !== ''
    || accessibilityNotes !== ''
    || experienceLevel !== ''
    || equipmentProvided !== ''
    || selectedImageUri !== null
    || type !== 'offer'
    || serviceType !== 'hybrid';
  // 🔴 A mistaken Back or Cancel used to drop a long description, tags and a chosen
  // image without a word (audit 2026-09-05, F05). Same guard as edit-profile.
  useUnsavedChangesGuard({
    // "Discard this listing?" would be untrue once it is posted.
    isDirty: isDirty && !partialSave,
    isSaving: submitting || retryingExtras,
    hasSaved,
    confirm,
    title: t('form.unsavedTitle'),
    message: t('form.unsavedMessage'),
    discardLabel: t('form.discard'),
    cancelLabel: t('common:buttons.cancel'),
  });

  const selectedCategoryName = categories.find((category) => category.id === categoryId)?.name ?? t('form.summaryNotSet');
  const isGenericTitle = isGenericListingTitle(title, selectedCategoryName);

  async function handlePickImage() {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.85,
        allowsMultipleSelection: false,
      });
      if (result.canceled || !result.assets?.[0]?.uri) return;
      const prepared = await prepareImageForUpload(result.assets[0]);
      if (!isMountedRef.current) return;
      setSelectedImageUri(prepared.uri);
      setImageAlt('');
    } catch {
      if (!isMountedRef.current) return;
      setError(t('detail.imagePickFailed'));
    }
  }

  async function handleGenerateDescription() {
    const trimmedTitle = title.trim();
    if (!trimmedTitle || generatingDescription) return;
    setGeneratingDescription(true);
    try {
      const response = await generateExchangeDescription({
        title: trimmedTitle,
        category: selectedCategoryName === t('form.summaryNotSet') ? '' : selectedCategoryName,
        type,
        notes: description.trim(),
      });
      if (!isMountedRef.current) return;
      const generated = response.data?.description?.trim();
      if (generated) {
        setDescription(current => current === description ? generated : current);
        if (fieldErrors.description) setFieldErrors((current) => ({ ...current, description: undefined }));
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      }
    } catch (err) {
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('detail.actionFailedTitle'), description: describeApiError(err, t('detail.aiGenerateFailed')), variant: 'danger' });
    } finally {
      if (isMountedRef.current) setGeneratingDescription(false);
    }
  }

  async function handleSubmit() {
    // 🔴 Once the listing exists, only the parts that failed may be sent again.
    if (!isMountedRef.current || submittingRef.current || partialSave) return;
    const trimmedTitle = title.trim();
    const trimmedDescription = description.trim();
    // Locale-aware: "1,5" is valid input for half the app's locales (audit F06).
    const parsedHours = parseDecimalInput(hours) ?? Number.NaN;
    const nextErrors: FieldErrors = {};

    if (!trimmedTitle) {
      nextErrors.title = t('validation.titleRequired');
    } else if (trimmedTitle.length < MIN_LISTING_TITLE_LENGTH) {
      nextErrors.title = t('validation.titleMinLength');
    }
    if (!trimmedDescription) {
      nextErrors.description = t('validation.descriptionRequired');
    } else if (trimmedDescription.length < MIN_LISTING_DESCRIPTION_LENGTH) {
      nextErrors.description = t('validation.descriptionMinLength');
    }
    if (!categoryId) {
      // Say which problem it is: the member has not chosen, or there is nothing to choose.
      nextErrors.category = categories.length > 0
        ? t('validation.categoryRequired')
        : t('validation.categoriesUnavailable');
    }
    if (!Number.isFinite(parsedHours)) {
      nextErrors.hours = t('validation.invalidCredits');
    } else if (parsedHours < MIN_LISTING_HOURS || parsedHours > MAX_LISTING_HOURS) {
      nextErrors.hours = t('validation.creditsRange');
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      errorScroll.reveal(['title', 'description', 'category', 'hours'], nextErrors);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      return;
    }

    const selectedCategoryId = categoryId;
    if (selectedCategoryId === null) {
      setFieldErrors({ category: t('validation.categoryRequired') });
      errorScroll.reveal(['category'], { category: true });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      return;
    }

    setFieldErrors({});
    setError(null);
    submittingRef.current = true;
    setSubmitting(true);
    let successDestination: Parameters<typeof router.push>[0] | null = null;
    // 🔴 Only a confirmed creation may leave this form. Before this flag existed the
    // navigation block below ran after the catch as well, so a rejected or timed-out
    // save showed its error for a frame and then threw away everything the member had
    // typed (audit 2026-09-05, F01, reproduced with a mocked rejection).
    let created = false;
    try {
      const createPayload = {
        title: trimmedTitle,
        description: buildListingDescription(trimmedDescription, {
          experience: experienceLevel,
          equipment: equipmentProvided,
          accessibility: accessibilityNotes,
        }, t),
        type,
        hours_estimate: parsedHours,
        category_id: selectedCategoryId,
        location: profileLocation,
        service_type: serviceType,
      } as const;
      // Persist before sending so an app restart or lost response reuses the same
      // server operation for the same unchanged listing content.
      const operation = await reserveListingOperation(JSON.stringify(createPayload));
      if (!isMountedRef.current) return;
      const createdResponse = await createExchange(createPayload, operation.key);
      await completeListingOperation(operation);
      markFeedStale();
      markListingsStale();
      if (!isMountedRef.current) return;
      created = true;
      const listingId = createdResponse.data?.id;
      if (listingId) {
        // The listing exists from here on. Its skills and photo are separate requests,
        // and this screen is the only place the member's input still lives if one fails.
        const tags = skillTags.split(',').map((tag) => tag.trim()).filter(Boolean);
        const extras: ListingExtras = {
          tags: tags.length > 0 ? tags : null,
          imageUri: selectedImageUri,
          imageAlt: imageAlt.trim() || null,
          removeImage: false,
        };
        const result = await saveListingExtras(listingId, extras);
        if (!isMountedRef.current) return;
        if (listingExtrasFailed(result)) {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
          setPartialSave({ listingId, extras, result });
          setSubmitting(false);
          return;
        }
        successDestination = { pathname: '/(modals)/exchange-detail', params: { id: String(listingId) } };
      } else {
        // No id came back, so there is nothing to land on — the else branch below leaves the form.
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setError(err instanceof ApiResponseError ? err.message : t('createError'));
    } finally {
      submittingRef.current = false;
      if (isMountedRef.current) setSubmitting(false);
    }

    // Failed: stay here with every field, tag and image intact, and the error visible.
    if (!created) return;
    setHasSaved(true);

    // 🔴 `replace`, not `push`, and it is the difference between working and silent.
    //
    // Measured on a device on 2026-08-22: posting a listing returned 201, the row was
    // written — and the member was left sitting on the filled form with no confirmation of
    // any kind. `router.push` from a screen that was opened as the deep-link ROOT does
    // nothing, and `router.back()` from a root has nothing to go back to, so both arms of
    // the old branch could no-op. The next thing a member does is tap the button again,
    // which posts a duplicate.
    //
    // `replace` lands on the created listing whether or not there is a back stack, and it is
    // also the right history: going "back" to a form whose contents have already been
    // posted is a duplicate-post trap in itself.
    if (successDestination) {
      setTimeout(() => { if (isMountedRef.current) router.replace(successDestination); }, 0);
    } else {
      setTimeout(() => {
        if (!isMountedRef.current) return;
        if (typeof router.canGoBack === 'function' && router.canGoBack()) router.back();
        else router.replace('/(tabs)/exchanges');
      }, 0);
    }
  }

  /** Open the listing that already exists. Nothing here re-posts it. */
  function leaveForListing(listingId: number) {
    if (!isMountedRef.current) return;
    setPartialSave(null);
    setHasSaved(true);
    setTimeout(() => {
      if (isMountedRef.current) router.replace({ pathname: '/(modals)/exchange-detail', params: { id: String(listingId) } });
    }, 0);
  }

  /**
   * Retry ONLY what failed, against the listing that was already created.
   * 🔴 `createExchange` must never appear here.
   */
  async function handleRetryExtras() {
    if (!isMountedRef.current || !partialSave || retryingExtrasRef.current) return;
    retryingExtrasRef.current = true;
    setRetryingExtras(true);
    try {
      const outstanding = remainingListingExtras(partialSave.extras, partialSave.result);
      const result = await saveListingExtras(partialSave.listingId, outstanding);
      if (!isMountedRef.current) return;
      if (listingExtrasFailed(result)) {
        setPartialSave({ listingId: partialSave.listingId, extras: outstanding, result });
        return;
      }
      leaveForListing(partialSave.listingId);
    } finally {
      retryingExtrasRef.current = false;
      if (isMountedRef.current) setRetryingExtras(false);
    }
  }

  return (
    <SafeAreaView
      testID="new-exchange-screen"
      className="flex-1 bg-background"
      style={{ flex: 1, backgroundColor: theme.bg }}
    >
      <AppTopBar title={t('newExchange')} backLabel={t('common:back')} fallbackHref="/(tabs)/exchanges" />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView
          ref={scrollRef}
          testID="new-exchange-scroll"
          style={{ flex: 1, backgroundColor: theme.bg }}
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 120, gap: 14 }}
          keyboardShouldPersistTaps="handled"
        >

          <HeroCard variant="default" className="overflow-hidden">
            <View style={{ height: 4, backgroundColor: primary }} />
            <HeroCard.Body className="gap-3 p-4">
              <View className="flex-row items-center gap-3">
                <View className="h-11 w-11 items-center justify-center rounded-full" style={{ backgroundColor: withAlpha(primary, 0.14) }}>
                  <Ionicons name="add-circle-outline" size={23} color={primary} />
                </View>
                <View className="flex-1">
                  <Text style={{ color: theme.text }} className="text-xl font-bold">{t('newExchange')}</Text>
                  <Text style={{ color: theme.textMuted }} className="mt-1 text-sm leading-5">{t('form.createIntro')}</Text>
                </View>
              </View>
              <View className="mt-2 flex-row gap-2">
                <SummaryTile label={t('form.summaryType')} value={type === 'offer' ? t('form.offerTitle') : t('form.requestTitle')} theme={theme} />
                <SummaryTile label={t('form.summaryCategory')} value={selectedCategoryName} theme={theme} />
              </View>
            </HeroCard.Body>
          </HeroCard>

          {error ? (
            <HeroCard variant="secondary">
              <HeroCard.Body className="p-4">
                <Text style={{ color: theme.error }} className="text-sm font-medium">{error}</Text>
              </HeroCard.Body>
            </HeroCard>
          ) : null}

          <FormSection title={t('form.basicsTitle')} icon="document-text-outline" primary={primary} theme={theme}>
            <View className="flex-row gap-2">
              {(['offer', 'request'] as ExchangeType[]).map((value) => (
                <HeroButton
                  key={value}
                  className="flex-1"
                  variant={type === value ? 'primary' : 'secondary'}
                  onPress={() => setType(value)}
                  accessibilityState={{ selected: type === value }}
                >
                  <HeroButton.Label>{t(value)}</HeroButton.Label>
                </HeroButton>
              ))}
            </View>

            <View ref={errorScroll.anchor('title')} collapsable={false} />
            <FieldLabel label={t('titleLabel')} theme={theme} />
            <Input
              testID="new-exchange-title"
              value={title}
              onChangeText={(value) => {
                setTitle(value);
                if (fieldErrors.title) setFieldErrors((current) => ({ ...current, title: undefined }));
              }}
              placeholder={type === 'offer' ? t('offerPlaceholder') : t('requestPlaceholder')}
              placeholderTextColor={theme.textMuted}
              returnKeyType="next"
              maxLength={255}
              onSubmitEditing={() => descriptionRef.current?.focus()}
              blurOnSubmit={false}
              style={inputStyle(theme, Boolean(fieldErrors.title))}
            />
            {fieldErrors.title ? <ErrorText message={fieldErrors.title} theme={theme} /> : null}
            {isGenericTitle ? (
              <Text className="rounded-2xl px-3 py-2 text-xs leading-5" style={{ color: theme.warning, backgroundColor: withAlpha(theme.warning, 0.12) }}>
                {t('form.titleTooGenericHint')}
              </Text>
            ) : null}

            <View ref={errorScroll.anchor('description')} collapsable={false} />
            <FieldLabel label={t('description')} theme={theme} />
            <Input
              testID="new-exchange-description"
              ref={descriptionRef}
              value={description}
              onChangeText={(value) => {
                setDescription(value);
                if (fieldErrors.description) setFieldErrors((current) => ({ ...current, description: undefined }));
              }}
              placeholder={t('descriptionPlaceholder')}
              placeholderTextColor={theme.textMuted}
              multiline
              textAlignVertical="top"
              maxLength={10000}
              returnKeyType="next"
              onSubmitEditing={() => hoursRef.current?.focus()}
              style={[inputStyle(theme, Boolean(fieldErrors.description)), { minHeight: 132, paddingTop: 14 }]}
            />
            {fieldErrors.description ? <ErrorText message={fieldErrors.description} theme={theme} /> : null}
            {canGenerateDescription ? (
              <View className="gap-2">
                <HeroButton variant="secondary" isDisabled={!title.trim() || generatingDescription} onPress={() => void handleGenerateDescription()}>
                  {generatingDescription ? <Spinner size="sm" /> : <Ionicons name="sparkles-outline" size={17} color={primary} />}
                  <HeroButton.Label>{generatingDescription ? t('form.aiGenerating') : t('form.aiHelpWrite')}</HeroButton.Label>
                </HeroButton>
                {!title.trim() ? (
                  <Text style={{ color: theme.textMuted }} className="text-xs leading-5">{t('form.aiEnterTitleFirst')}</Text>
                ) : null}
              </View>
            ) : null}
          </FormSection>

          <FormSection title={t('form.deliveryTitle')} icon="location-outline" primary={primary} theme={theme}>
            <ChoiceGroup
              label={t('form.serviceType')}
              values={serviceTypes}
              selected={serviceType}
              onSelect={(value) => value && setServiceType(value)}
              labelFor={(value) => t(`serviceType.${value}`)}
              primary={primary}
              theme={theme}
            />

            <FieldLabel label={t('form.location')} theme={theme} />
            <Input
              value={profileLocation}
              editable={false}
              placeholder={t('form.locationPlaceholder')}
              placeholderTextColor={theme.textMuted}
              style={inputStyle(theme)}
            />
            <Text style={{ color: theme.textMuted }} className="-mt-2 text-xs leading-5">{t('form.locationFromProfile')}</Text>

            <FieldLabel label={t('form.skills')} theme={theme} />
            <Input
              value={skillTags}
              onChangeText={setSkillTags}
              placeholder={t('form.skillsPlaceholder')}
              placeholderTextColor={theme.textMuted}
              style={inputStyle(theme)}
            />
          </FormSection>

          <FormSection title={t('form.serviceDetailsToggle')} icon="information-circle-outline" primary={primary} theme={theme}>
            <HeroButton variant="secondary" onPress={() => setShowServiceDetails((value) => !value)}>
              <Ionicons name={showServiceDetails ? 'chevron-up-outline' : 'chevron-down-outline'} size={17} color={primary} />
              <HeroButton.Label>{t('form.serviceDetailsToggle')}</HeroButton.Label>
            </HeroButton>
            <Text style={{ color: theme.textMuted }} className="text-sm leading-5">{t('form.extraDetailsHint')}</Text>
            {showServiceDetails ? (
              <>
                <ChoiceGroup
                  label={t('form.experienceLabel')}
                  values={experienceOptions}
                  selected={experienceLevel}
                  onSelect={setExperienceLevel}
                  labelFor={(value) => t(`form.${experienceLabelKeys[value]}`)}
                  primary={primary}
                  theme={theme}
                />
                <ChoiceGroup
                  label={t('form.equipmentLabel')}
                  values={equipmentOptions}
                  selected={equipmentProvided}
                  onSelect={setEquipmentProvided}
                  labelFor={(value) => t(`form.${equipmentLabelKeys[value]}`)}
                  primary={primary}
                  theme={theme}
                />
                <FieldLabel label={t('form.accessibilityLabel')} theme={theme} />
                <Input
                  value={accessibilityNotes}
                  onChangeText={setAccessibilityNotes}
                  placeholder={t('form.accessibilityPlaceholder')}
                  placeholderTextColor={theme.textMuted}
                  multiline
                  textAlignVertical="top"
                  maxLength={200}
                  style={[inputStyle(theme), { minHeight: 92, paddingTop: 14 }]}
                />
              </>
            ) : null}
          </FormSection>

          <FormSection title={t('form.mediaSection')} icon="image-outline" primary={primary} theme={theme}>
            <Text style={{ color: theme.textMuted }} className="text-sm leading-5">{t('form.mediaHint')}</Text>
            {selectedImageUri ? (
              <View className="overflow-hidden rounded-2xl border" style={{ borderColor: theme.border }}>
                <Image source={{ uri: selectedImageUri }} style={{ width: '100%', height: 180, backgroundColor: theme.surface }} contentFit="cover" />
                <View className="flex-row gap-2 p-3" style={{ backgroundColor: theme.surface }}>
                  <HeroButton className="flex-1" variant="secondary" onPress={() => void handlePickImage()}>
                    <Ionicons name="image-outline" size={17} color={primary} />
                    <HeroButton.Label>{t('form.replaceImage')}</HeroButton.Label>
                  </HeroButton>
                  <HeroButton className="flex-1" variant="danger-soft" onPress={() => { setSelectedImageUri(null); setImageAlt(''); }}>
                    <Ionicons name="trash-outline" size={17} color={theme.error} />
                    <HeroButton.Label>{t('form.removeImage')}</HeroButton.Label>
                  </HeroButton>
                </View>
              </View>
            ) : (
              <HeroButton variant="secondary" onPress={() => void handlePickImage()}>
                <Ionicons name="image-outline" size={18} color={primary} />
                <HeroButton.Label>{t('form.addImage')}</HeroButton.Label>
              </HeroButton>
            )}
            {selectedImageUri ? <Input label={t('common:imageDescription.label')} value={imageAlt} onChangeText={setImageAlt} maxLength={255} /> : null}
          </FormSection>

          <FormSection title={t('form.organiseTitle')} icon="albums-outline" primary={primary} theme={theme}>
            <View ref={errorScroll.anchor('category')} collapsable={false} />
            <FieldLabel label={t('category')} theme={theme} />
            {/*
              Four states, each said out loud: loading, loaded, failed (with a retry that
              keeps every other field), and genuinely empty. Collapsing them into "has
              categories / hasn't" is what hid the F02 dead end.
            */}
            {categoriesLoading ? (
              <View className="flex-row items-center gap-2" accessibilityLiveRegion="polite" testID="new-exchange-categories-loading">
                <Spinner size="sm" />
                <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('form.categoriesLoading')}</Text>
              </View>
            ) : categories.length > 0 ? (
              <View className="flex-row flex-wrap gap-2">
                {categories.map((category) => {
                  const selected = categoryId === category.id;
                  return (
                    <HeroButton
                      key={category.id}
                      size="sm"
                      variant={selected ? 'primary' : 'secondary'}
                      onPress={() => {
                        setCategoryId(category.id);
                        if (fieldErrors.category) setFieldErrors((current) => ({ ...current, category: undefined }));
                      }}
                      accessibilityLabel={t('categoryLabel', { name: category.name })}
                      accessibilityState={{ selected }}
                    >
                      <HeroButton.Label>{category.name}</HeroButton.Label>
                    </HeroButton>
                  );
                })}
              </View>
            ) : categoriesError ? (
              <View className="gap-2" accessibilityLiveRegion="polite" testID="new-exchange-categories-failed">
                <Text className="text-sm" style={{ color: theme.error }}>{t('form.categoriesFailed')}</Text>
                <HeroButton size="sm" variant="secondary" onPress={refreshCategories} accessibilityLabel={t('form.categoriesRetry')}>
                  <Ionicons name="refresh-outline" size={15} color={primary} />
                  <HeroButton.Label>{t('form.categoriesRetry')}</HeroButton.Label>
                </HeroButton>
              </View>
            ) : (
              <Text className="text-sm" style={{ color: theme.textSecondary }} testID="new-exchange-categories-empty">
                {t('form.categoriesEmpty')}
              </Text>
            )}
            {fieldErrors.category ? <ErrorText message={fieldErrors.category} theme={theme} /> : null}

            <View ref={errorScroll.anchor('hours')} collapsable={false} />
            <FieldLabel label={t('timeCredits')} theme={theme} />
            <Input
              testID="new-exchange-hours"
              ref={hoursRef}
              value={hours}
              onChangeText={(value) => {
                setHours(value);
                if (fieldErrors.hours) setFieldErrors((current) => ({ ...current, hours: undefined }));
              }}
              keyboardType="decimal-pad"
              placeholder={t('form.hoursPlaceholder')}
              placeholderTextColor={theme.textMuted}
              style={inputStyle(theme, Boolean(fieldErrors.hours))}
            />
            {fieldErrors.hours ? <ErrorText message={fieldErrors.hours} theme={theme} /> : null}

            <Chip color="default" size="sm" variant="soft">
              <Ionicons name="time-outline" size={12} color={theme.textMuted} />
              <Chip.Label>{t('form.hoursHint')}</Chip.Label>
            </Chip>
          </FormSection>
        </ScrollView>

        <View
          testID="new-exchange-footer"
          className="border-t px-4 pt-3"
          style={{ paddingBottom: Math.max(12, bottomInset + 12), backgroundColor: theme.surface, borderColor: theme.border }}
        >
          {/*
            In the footer, above the buttons, so it cannot be scrolled past: the listing
            exists and the member has a decision to make about what did not save with it.
          */}
          {partialSave ? (
            <View className="mb-3">
              <ListingPartialSaveNotice
                tagsFailed={partialSave.result.tagsFailed}
                imageFailed={partialSave.result.imageFailed}
                isRetrying={retryingExtras}
                onRetry={() => void handleRetryExtras()}
                onContinue={() => { if (!retryingExtrasRef.current) leaveForListing(partialSave.listingId); }}
                title={t('form.partialSaveTitle')}
                tags={t('form.partialSaveTags')}
                image={t('form.partialSaveImage')}
                retry={t('form.partialSaveRetry')}
                continueLabel={t('form.partialSaveContinue')}
              />
            </View>
          ) : null}
          {/* Posted already: the notice above has the two ways on. */}
          {partialSave ? null : (
            <View className="flex-row gap-3">
              <HeroButton className="flex-1" variant="secondary" isDisabled={submitting} onPress={() => router.back()}>
                <HeroButton.Label>{t('detail.cancel')}</HeroButton.Label>
              </HeroButton>
              <HeroButton testID="new-exchange-submit" className="flex-1" variant="primary" isDisabled={submitting} onPress={() => void handleSubmit()}>
                {submitting ? <Spinner size="sm" /> : <AccentIcon name="checkmark-outline" size={18} />}
                <HeroButton.Label>{type === 'offer' ? t('postOffer') : t('postRequest')}</HeroButton.Label>
              </HeroButton>
            </View>
          )}
        </View>
      </KeyboardAvoidingView>
      {confirmDialog}
    </SafeAreaView>
  );
}

function FormSection({
  title,
  icon,
  primary,
  theme,
  children,
}: {
  title: string;
  icon: keyof typeof Ionicons.glyphMap;
  primary: string;
  theme: ReturnType<typeof useTheme>;
  children: ReactNode;
}) {
  return (
    <HeroCard variant="default">
      <HeroCard.Body className="gap-4 p-4">
        <View className="flex-row items-center gap-2">
          <View className="h-8 w-8 items-center justify-center rounded-full" style={{ backgroundColor: withAlpha(primary, 0.12) }}>
            <Ionicons name={icon} size={17} color={primary} />
          </View>
          <Text style={{ color: theme.text }} className="flex-1 text-base font-bold">{title}</Text>
        </View>
        {children}
      </HeroCard.Body>
    </HeroCard>
  );
}

function SummaryTile({ label, value, theme }: { label: string; value: string; theme: ReturnType<typeof useTheme> }) {
  return (
    <View className="flex-1 rounded-2xl border px-3 py-3" style={{ backgroundColor: theme.surface, borderColor: theme.border }}>
      <Text style={{ color: theme.textMuted }} className="text-xs font-semibold uppercase">{label}</Text>
      <Text style={{ color: theme.text }} className="mt-1 text-sm font-semibold" numberOfLines={1}>{value}</Text>
    </View>
  );
}

function FieldLabel({ label, theme }: { label: string; theme: ReturnType<typeof useTheme> }) {
  return <Text style={{ color: theme.textMuted }} className="text-xs font-semibold uppercase">{label}</Text>;
}

function ErrorText({ message, theme }: { message: string; theme: ReturnType<typeof useTheme> }) {
  return <Text style={{ color: theme.error }} className="-mt-2 text-xs font-medium">{message}</Text>;
}

function ChoiceGroup<T extends string>({
  label,
  values,
  selected,
  onSelect,
  labelFor,
  primary,
  theme,
}: {
  label: string;
  values: readonly T[];
  selected: string;
  onSelect: (value: T | '') => void;
  labelFor: (value: T) => string;
  primary: string;
  theme: ReturnType<typeof useTheme>;
}) {
  return (
    <View className="gap-2">
      <FieldLabel label={label} theme={theme} />
      <View className="flex-row flex-wrap gap-2">
        {values.map((value) => {
          const selectedValue = selected === value;
          return (
            <HeroButton
              key={value}
              size="sm"
              variant={selectedValue ? 'primary' : 'secondary'}
              onPress={() => onSelect(selectedValue ? '' : value)}
              accessibilityState={{ selected: selectedValue }}
            >
              <HeroButton.Label>{labelFor(value)}</HeroButton.Label>
            </HeroButton>
          );
        })}
      </View>
    </View>
  );
}

function inputStyle(theme: ReturnType<typeof useTheme>, invalid = false) {
  return {
    backgroundColor: theme.surface,
    borderColor: invalid ? theme.error : theme.border,
    borderRadius: 14,
    borderWidth: 1,
    color: theme.text,
    fontSize: 16,
    paddingHorizontal: 14,
    paddingVertical: 13,
  };
}

function isGenericListingTitle(title: string, categoryName: string): boolean {
  const normalizedTitle = title.trim().toLowerCase();
  const normalizedCategory = categoryName.trim().toLowerCase();
  if (!normalizedTitle || normalizedTitle.length < 3 || !normalizedCategory) return false;
  const stripped = normalizedTitle
    .replace(/^(i can help with|help with|looking for help with|need help with)\s+/i, '')
    .trim();
  return normalizedTitle === normalizedCategory || stripped === normalizedCategory;
}

function getProfileLocation(user: unknown): string {
  if (user && typeof user === 'object' && 'location' in user) {
    return String((user as { location?: string | null }).location ?? '');
  }
  return '';
}

export default withRouteGate(NewExchangeModal, 'new-exchange');
