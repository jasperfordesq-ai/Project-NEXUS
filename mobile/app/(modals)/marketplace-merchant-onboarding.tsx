// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, type Href } from 'expo-router';
import { Ionicons } from '@/components/ui/Icon';
import { Card as HeroCard, Surface, Text } from 'heroui-native';
import { Chip } from '@/components/ui/StatusChip';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import * as ImagePicker from 'expo-image-picker';
import { useTranslation } from 'react-i18next';

import EventDateTimeField from '@/components/events/EventDateTimeField';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import AppTopBar from '@/components/ui/AppTopBar';
import { useConfirm } from '@/components/ui/useConfirm';
import { useAppToast } from '@/components/ui/AppToast';
import ChoiceChips, { toOptions } from '@/components/ui/ChoiceChips';
import ErrorState from '@/components/ui/ErrorState';
import Input from '@/components/ui/Input';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import {
  completeMerchantOnboarding,
  getMerchantOnboardingStatus,
  saveMerchantOnboardingStep1,
  saveMerchantOnboardingStep2,
  saveMerchantOnboardingStep3,
  uploadMerchantOnboardingImage,
  type MerchantSellerProfile,
} from '@/lib/api/marketplace';
import { useMarketplaceSettings } from '@/lib/marketplace/useMarketplaceSettings';
import { useAuth } from '@/lib/hooks/useAuth';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';
import { withAlpha } from '@/lib/utils/color';
import { describeApiError } from '@/lib/api/describeApiError';
import { prepareImageForUpload } from '@/lib/media/prepareImageForUpload';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';
import AccentIcon from '@/components/ui/AccentIcon';
import { withRouteGate } from '@/components/withRouteGate';

type Step = 1 | 2 | 3 | 4;
type SellerType = 'private' | 'business';
type DayKey = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
type DayHours = { open: string; close: string };

const STEPS: Step[] = [1, 2, 3, 4];
const DAYS: DayKey[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const SELLER_TYPES: readonly SellerType[] = ['business', 'private'];
const DEFAULT_DAY_HOURS: DayHours = { open: '09:00', close: '18:00' };
/** What the server holds at most. */
const LIMITS = { businessName: 200, displayName: 100, registration: 100, bio: 2000 };
/** The time picker needs a day; only the clock is kept. */
const ANY_DAY = '2026-01-01T';

function defaultOpeningHours(): Record<DayKey, DayHours | null> {
  return {
    mon: { ...DEFAULT_DAY_HOURS },
    tue: { ...DEFAULT_DAY_HOURS },
    wed: { ...DEFAULT_DAY_HOURS },
    thu: { ...DEFAULT_DAY_HOURS },
    fri: { ...DEFAULT_DAY_HOURS },
    sat: null,
    sun: null,
  };
}

function MarketplaceMerchantOnboardingRoute() {
  return (
    <ModalErrorBoundary>
      <MarketplaceMerchantOnboardingScreen />
    </ModalErrorBoundary>
  );
}

function MarketplaceMerchantOnboardingScreen() {
  const { t } = useTranslation(['marketplace', 'common']);
  const { hasFeature } = useTenant();
  const { settings } = useMarketplaceSettings();
  const { user } = useAuth();
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const [step, setStep] = useState<Step>(1);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [badgeGranted, setBadgeGranted] = useState(false);
  const [sellerType, setSellerType] = useState<SellerType>('business');
  const [businessName, setBusinessName] = useState('');
  // Every member can read this name, so it starts without the surname.
  const [display, setDisplay] = useState(user?.first_name ?? '');
  const [bio, setBio] = useState(getUserBio(user));
  const [registration, setRegistration] = useState('');
  const [street, setStreet] = useState('');
  const [city, setCity] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [country, setCountry] = useState('');
  const [openingHours, setOpeningHours] = useState<Record<DayKey, DayHours | null>>(() => defaultOpeningHours());
  const [avatarUrl, setAvatarUrl] = useState(user?.avatar_url ?? '');
  const [coverImageUrl, setCoverImageUrl] = useState('');

  /*
    🔴 A four-step seller form — business name, bio, registration number, full address,
    opening hours — with nothing between a stray Back gesture and losing all of it. Every
    other multi-field form in the app already guards; this one and the mandatory onboarding
    wizard were the two that did not, and only this one can actually be left (the auth
    redirect bounces a member straight back to onboarding). Audit 2026-09-09, item 16.

    Compared against what was LOADED rather than against empty, so a seller returning to
    edit an existing profile is not told they have unsaved changes the moment it hydrates.
  */
  const formFingerprint = JSON.stringify([
    sellerType, businessName, display, bio, registration, street, city, postalCode, country, openingHours,
  ]);
  const baselineRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isLoading && baselineRef.current === null) baselineRef.current = formFingerprint;
  }, [formFingerprint, isLoading]);
  useUnsavedChangesGuard({
    isDirty: baselineRef.current !== null && formFingerprint !== baselineRef.current,
    isSaving,
    hasSaved: completed && !isEditing,
    confirm,
    title: t('common:unsavedChanges.title'),
    message: t('common:unsavedChanges.message'),
    discardLabel: t('common:unsavedChanges.discard'),
    cancelLabel: t('common:buttons.cancel'),
  });

  const load = useCallback(async () => {
    setIsLoading(true);
    setLoadFailed(false);
    try {
      const response = await getMerchantOnboardingStatus();
      hydrate(response.data.profile);
      setCompleted(Boolean(response.data.onboarding_completed));
    } catch {
      // A blank form here would write over the address and hours already saved.
      setLoadFailed(true);
    } finally {
      setIsLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { void load(); }, [load]);

  const isBusiness = settings.business_sellers && sellerType === 'business';
  const showForm = !completed || isEditing;
  const avatarPreview = resolveImageUrl(avatarUrl);
  const coverPreview = resolveImageUrl(coverImageUrl);

  function hydrate(profile: MerchantSellerProfile | null) {
    if (!profile) return;
    if (profile.seller_type === 'private' || profile.seller_type === 'business') setSellerType(profile.seller_type);
    setBusinessName(profile.business_name ?? '');
    setDisplay(profile.display_name ?? user?.first_name ?? '');
    setBio(profile.bio ?? getUserBio(user));
    setRegistration(profile.business_registration ?? '');
    setAvatarUrl(profile.avatar_url ?? user?.avatar_url ?? '');
    setCoverImageUrl(profile.cover_image_url ?? '');
    const address = parseRecord(profile.business_address);
    setStreet(address.street ?? '');
    setCity(address.city ?? '');
    setPostalCode(address.postal_code ?? '');
    setCountry(address.country ?? '');
    setOpeningHours(parseOpeningHours(profile.opening_hours));
  }

  /** A picture for the shop. The member's own photo is left alone. */
  async function pickPicture(kind: 'avatar' | 'cover_image') {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: kind === 'avatar' ? [1, 1] : [3, 1],
      quality: 0.88,
    });
    if (result.canceled || !result.assets[0]?.uri) return;
    setIsSaving(true);
    try {
      const prepared = await prepareImageForUpload(result.assets[0]);
      const response = await uploadMerchantOnboardingImage(kind, prepared.uri);
      if (kind === 'avatar') setAvatarUrl(response.data.url);
      else setCoverImageUrl(response.data.url);
    } catch (err) {
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('merchantOnboarding.pictureFailed')), variant: 'danger' });
    } finally {
      setIsSaving(false);
    }
  }

  function editDetails() {
    setStep(1);
    setIsEditing(true);
  }

  async function next() {
    if (isSaving) return;
    setIsSaving(true);
    try {
      if (step === 1) {
        if (!display.trim() || !bio.trim() || (isBusiness && !businessName.trim())) {
          showToast({ title: t('forms.validation'), description: t(isBusiness ? 'merchantOnboarding.step1Required' : 'merchantOnboarding.step1RequiredPrivate'), variant: 'warning' });
          return;
        }
        await saveMerchantOnboardingStep1({
          seller_type: isBusiness ? 'business' : 'private',
          business_name: isBusiness ? businessName.trim() : null,
          display_name: display.trim(),
          bio: bio.trim(),
          business_registration: (isBusiness && registration.trim()) || null,
        });
        setStep(2);
      } else if (step === 2) {
        const wrongDay = isBusiness && DAYS.find((day) => { const hours = openingHours[day]; return hours && hours.close === hours.open; });
        if (wrongDay) {
          showToast({ title: t('forms.validation'), description: t('merchantOnboarding.hoursOrder', { day: t(`merchantOnboarding.days.${wrongDay}`) }), variant: 'warning' });
          return;
        }
        await saveMerchantOnboardingStep2({
          business_address: {
            street: street.trim(),
            city: city.trim(),
            postal_code: postalCode.trim(),
            country: country.trim(),
          },
          ...(isBusiness ? { opening_hours: openingHours } : {}),
        });
        setStep(3);
      } else if (step === 3) {
        if (!avatarUrl.trim() && isBusiness) {
          showToast({ title: t('forms.validation'), description: t('merchantOnboarding.avatarRequired'), variant: 'warning' });
          return;
        }
        // A private seller without any photo simply goes on: the picture is not required of them.
        if (avatarUrl.trim()) {
          await saveMerchantOnboardingStep3({
            avatar_url: avatarUrl.trim(),
            cover_image_url: (isBusiness && coverImageUrl.trim()) || null,
          });
        }
        setStep(4);
      } else if (completed) {
        // Each step above has already been saved.
        baselineRef.current = formFingerprint;
        setIsEditing(false);
        showToast({ title: t('merchantOnboarding.detailsSaved'), variant: 'success' });
      } else {
        const response = await completeMerchantOnboarding();
        baselineRef.current = formFingerprint;
        setCompleted(true);
        setBadgeGranted(Boolean(response.data.badge_granted));
      }
    } catch (err) {
      showToast({
        title: t('common:errors.alertTitle'),
        description: describeApiError(err, t('merchantOnboarding.saveFailed')),
        variant: 'danger',
      });
    } finally {
      setIsSaving(false);
    }
  }

  function toggleDay(day: DayKey) {
    setOpeningHours((current) => ({
      ...current,
      [day]: current[day] ? null : { ...DEFAULT_DAY_HOURS },
    }));
  }

  function setDayTime(day: DayKey, field: keyof DayHours, value: string) {
    setOpeningHours((current) => {
      const existing = current[day] ?? { ...DEFAULT_DAY_HOURS };
      return {
        ...current,
        [day]: {
          ...existing,
          [field]: value,
        },
      };
    });
  }

  if (!hasFeature('marketplace')) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        <AppTopBar title={t('merchantOnboarding.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace' as Href} />
        <View className="flex-1 items-center justify-center px-6">
          <Text style={{ color: theme.textSecondary }}>{t('featureGate.description')}</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (isLoading) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        <AppTopBar title={t('merchantOnboarding.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace-my-listings' as Href} />
        <View className="flex-1 items-center justify-center"><LoadingSpinner /></View>
      </SafeAreaView>
    );
  }

  if (loadFailed) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        <AppTopBar title={t('merchantOnboarding.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace-my-listings' as Href} />
        <ErrorState title={t('merchantOnboarding.loadFailed')} onRetry={() => void load()} testID="marketplace-seller-setup-error" />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      <AppTopBar title={t('merchantOnboarding.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace-my-listings' as Href} />
      <ScrollView
        // iOS only: without it the keyboard covers the fields below. Android is already
        // covered by the manifest's windowSoftInputMode="adjustResize". Audit 2026-09-09.
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 132, gap: 12 }}>
        <HeroCard className="overflow-hidden rounded-panel p-0" style={{ borderWidth: 1, borderColor: theme.border }}>
          <View className="h-1.5" style={{ backgroundColor: !showForm ? theme.success : primary }} />
          <HeroCard.Body className="gap-3 p-4">
            <View className="flex-row items-start gap-3">
              <View
                className="h-12 w-12 items-center justify-center rounded-3xl"
                style={{ backgroundColor: withAlpha(!showForm ? theme.success : primary, 0.14), borderWidth: 1, borderColor: withAlpha(!showForm ? theme.success : primary, 0.2) }}
              >
                <Ionicons name={!showForm ? 'checkmark-circle-outline' : 'storefront-outline'} size={23} color={!showForm ? theme.success : primary} />
              </View>
              <View className="min-w-0 flex-1">
                {showForm ? null : (
                  <Text className="text-xl font-bold leading-7" style={{ color: theme.text }}>{t('merchantOnboarding.completeTitle')}</Text>
                )}
                <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{!showForm ? t('merchantOnboarding.completeSubtitle') : t('merchantOnboarding.subtitle')}</Text>
              </View>
            </View>
            <View className="flex-row flex-wrap gap-2">
              {showForm ? STEPS.map((item) => (
                <Chip key={item} size="sm" variant={item === step ? 'primary' : 'secondary'}>
                  <Chip.Label>{t('merchantOnboarding.stepLabel', { step: item })}</Chip.Label>
                </Chip>
              )) : null}
              {badgeGranted ? <Chip size="sm" variant="secondary"><Chip.Label>{t('merchantOnboarding.badgeGranted')}</Chip.Label></Chip> : null}
            </View>
          </HeroCard.Body>
        </HeroCard>

        {!showForm ? (
          <HeroCard className="rounded-panel p-0" style={{ borderWidth: 1, borderColor: theme.border }}>
            <HeroCard.Body className="gap-3 p-4">
              <HeroButton variant="primary" onPress={() => router.replace('/(modals)/marketplace-my-listings' as Href)}>
                <AccentIcon name="albums-outline" size={17} />
                <HeroButton.Label>{t('merchantOnboarding.goListings')}</HeroButton.Label>
              </HeroButton>
              <HeroButton variant="secondary" onPress={editDetails}>
                <Ionicons name="create-outline" size={17} color={primary} />
                <HeroButton.Label>{t('merchantOnboarding.editDetails')}</HeroButton.Label>
              </HeroButton>
              {settings.card_payments ? (
                <HeroButton variant="secondary" onPress={() => router.push('/(modals)/marketplace-stripe-onboarding' as Href)}>
                  <Ionicons name="card-outline" size={17} color={primary} />
                  <HeroButton.Label>{t('merchantOnboarding.stripeCta')}</HeroButton.Label>
                </HeroButton>
              ) : null}
            </HeroCard.Body>
          </HeroCard>
        ) : (
          <HeroCard className="rounded-panel p-0" style={{ borderWidth: 1, borderColor: theme.border }}>
            <HeroCard.Body className="gap-5 p-3.5">
              {step === 1 ? (
                <>
                  {settings.business_sellers ? (
                    <ChoiceChips
                      label={t('merchantOnboarding.sellerTypeLabel')}
                      options={toOptions(SELLER_TYPES, (value) => t(`merchantOnboarding.sellerType.${value}`))}
                      selected={sellerType}
                      onSelect={(value) => { if (value) setSellerType(value); }}
                    />
                  ) : null}
                  {isBusiness ? <FormInput label={t('merchantOnboarding.businessName')} value={businessName} onChangeText={setBusinessName} placeholder={t('merchantOnboarding.businessNamePlaceholder')} maxLength={LIMITS.businessName} /> : null}
                  <FormInput label={t('merchantOnboarding.displayName')} value={display} onChangeText={setDisplay} placeholder={t('merchantOnboarding.displayNamePlaceholder')} maxLength={LIMITS.displayName} helper={t('merchantOnboarding.displayNamePublic')} />
                  <FormInput label={t('merchantOnboarding.bio')} value={bio} onChangeText={setBio} placeholder={t('merchantOnboarding.bioPlaceholder')} maxLength={LIMITS.bio} multiline />
                  {isBusiness ? <FormInput label={t('merchantOnboarding.registration')} value={registration} onChangeText={setRegistration} placeholder={t('merchantOnboarding.registrationPlaceholder')} maxLength={LIMITS.registration} /> : null}
                </>
              ) : null}

              {step === 2 ? (
                <>
                  <FormInput label={t('merchantOnboarding.street')} value={street} onChangeText={setStreet} placeholder={t('merchantOnboarding.streetPlaceholder')} />
                  <FormInput label={t('merchantOnboarding.city')} value={city} onChangeText={setCity} placeholder={t('merchantOnboarding.cityPlaceholder')} />
                  <View className="flex-row gap-3">
                    <View className="min-w-0 flex-1"><FormInput label={t('merchantOnboarding.postalCode')} value={postalCode} onChangeText={setPostalCode} placeholder={t('merchantOnboarding.postalCodePlaceholder')} /></View>
                    <View className="min-w-0 flex-1"><FormInput label={t('merchantOnboarding.country')} value={country} onChangeText={setCountry} placeholder={t('merchantOnboarding.countryPlaceholder')} /></View>
                  </View>
                  {isBusiness ? (
                    <>
                      <Surface variant="secondary" className="rounded-panel-inner p-3" style={{ borderWidth: 1, borderColor: theme.border }}>
                        <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('merchantOnboarding.hoursHint')}</Text>
                      </Surface>
                      <View className="gap-3">
                        <Text className="text-xs font-bold uppercase" style={{ color: theme.textSecondary }}>{t('merchantOnboarding.openingHours')}</Text>
                        {DAYS.map((day) => (
                          <OpeningHoursRow
                            key={day}
                            day={day}
                            hours={openingHours[day]}
                            onToggle={() => toggleDay(day)}
                            onChange={(field, value) => setDayTime(day, field, value)}
                          />
                        ))}
                      </View>
                    </>
                  ) : null}
                </>
              ) : null}

              {step === 3 ? (
                <>
                  <View className="items-center gap-3 rounded-panel-inner p-4" style={{ borderWidth: 1, borderColor: theme.border, backgroundColor: withAlpha(primary, 0.05) }}>
                    <Surface variant="secondary" className="size-28 items-center justify-center overflow-hidden rounded-full p-0">
                      {avatarPreview ? <Image source={{ uri: avatarPreview }} className="h-full w-full" resizeMode="cover" /> : <Ionicons name="person-outline" size={34} color={primary} />}
                    </Surface>
                    <HeroButton variant="secondary" onPress={() => void pickPicture('avatar')} isDisabled={isSaving}>
                      <Ionicons name="camera-outline" size={17} color={primary} />
                      <HeroButton.Label>{t(avatarPreview ? 'merchantOnboarding.changeAvatar' : 'merchantOnboarding.pickAvatar')}</HeroButton.Label>
                    </HeroButton>
                  </View>
                  {isBusiness ? (
                    <View className="items-center gap-3 rounded-panel-inner p-4" style={{ borderWidth: 1, borderColor: theme.border }}>
                      {coverPreview ? <Image source={{ uri: coverPreview }} className="h-28 w-full rounded-panel-inner" resizeMode="cover" testID="seller-cover-preview" /> : null}
                      <HeroButton variant="secondary" onPress={() => void pickPicture('cover_image')} isDisabled={isSaving}>
                        <Ionicons name="image-outline" size={17} color={primary} />
                        <HeroButton.Label>{t(coverPreview ? 'merchantOnboarding.changeCover' : 'merchantOnboarding.pickCover')}</HeroButton.Label>
                      </HeroButton>
                    </View>
                  ) : null}
                  <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('merchantOnboarding.picturesHint')}</Text>
                </>
              ) : null}

              {step === 4 ? (
                <View className="gap-3">
                  <SummaryRow label={t('merchantOnboarding.displayName')} value={display} />
                  <SummaryRow label={t('merchantOnboarding.sellerTypeLabel')} value={t(`merchantOnboarding.sellerType.${isBusiness ? 'business' : 'private'}`)} />
                  <SummaryRow label={t('merchantOnboarding.locationLabel')} value={[city, country].filter(Boolean).join(', ') || t('merchantOnboarding.notSet')} />
                  <Surface variant="secondary" className="rounded-panel-inner p-3" style={{ borderWidth: 1, borderColor: theme.border }}>
                    <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('merchantOnboarding.reviewHint')}</Text>
                  </Surface>
                </View>
              ) : null}

              <View className="flex-row gap-2">
                {step > 1 ? (
                  <HeroButton className="flex-1" variant="secondary" onPress={() => setStep((step - 1) as Step)} isDisabled={isSaving}>
                    <Ionicons name="arrow-back-outline" size={17} color={primary} />
                    <HeroButton.Label>{t('common:back')}</HeroButton.Label>
                  </HeroButton>
                ) : null}
                <HeroButton className="flex-1" variant="primary" onPress={() => void next()} isDisabled={isSaving}>
                  <HeroButton.Label>{step < 4 ? t('merchantOnboarding.next') : t(completed ? 'merchantOnboarding.finishEditing' : 'merchantOnboarding.complete')}</HeroButton.Label>
                  <AccentIcon name="arrow-forward-outline" size={17} />
                </HeroButton>
              </View>
            </HeroCard.Body>
          </HeroCard>
        )}
      </ScrollView>
      {confirmDialog}
    </SafeAreaView>
  );
}

function parseRecord(value: MerchantSellerProfile['business_address']): Record<string, string> {
  if (!value) return {};
  if (typeof value === 'object') return value;
  try {
    const parsed = JSON.parse(value) as Record<string, string>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function parseOpeningHours(value: MerchantSellerProfile['opening_hours']): Record<DayKey, DayHours | null> {
  if (!value) return defaultOpeningHours();

  let parsed: unknown = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      return defaultOpeningHours();
    }
  }

  if (!isUnknownRecord(parsed)) return defaultOpeningHours();

  const fallback = defaultOpeningHours();
  return DAYS.reduce<Record<DayKey, DayHours | null>>((hours, day) => {
    const dayValue = parsed[day];
    if (dayValue === null) {
      hours[day] = null;
      return hours;
    }
    if (isUnknownRecord(dayValue) && isClock(dayValue.open) && isClock(dayValue.close)) {
      hours[day] = { open: dayValue.open, close: dayValue.close };
      return hours;
    }
    hours[day] = fallback[day];
    return hours;
  }, {} as Record<DayKey, DayHours | null>);
}

function isClock(value: unknown): value is string {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function isUnknownRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function getUserBio(user: unknown): string {
  const candidate = user as { bio?: string | null } | null;
  return candidate?.bio ?? '';
}

function FormInput({
  label,
  value,
  onChangeText,
  placeholder,
  helper,
  maxLength,
  multiline = false,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder: string;
  helper?: string;
  maxLength?: number;
  multiline?: boolean;
}) {
  const theme = useTheme();
  return (
    <View className="w-full">
      <Input
        label={label}
        helper={helper}
        containerClassName="mb-0 w-full"
        inputClassName={`w-full ${multiline ? 'min-h-28' : 'min-h-12'} text-sm`}
        style={{ color: theme.text, minHeight: multiline ? 112 : undefined, textAlignVertical: multiline ? 'top' : 'center' }}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={theme.textMuted}
        maxLength={maxLength}
        multiline={multiline}
      />
    </View>
  );
}

function OpeningHoursRow({
  day,
  hours,
  onToggle,
  onChange,
}: {
  day: DayKey;
  hours: DayHours | null;
  onToggle: () => void;
  onChange: (field: keyof DayHours, value: string) => void;
}) {
  const { t } = useTranslation('marketplace');
  const theme = useTheme();
  const isOpen = hours !== null;

  return (
    <Surface variant="secondary" className="gap-3 rounded-panel-inner p-3" style={{ borderWidth: 1, borderColor: theme.border }}>
      <View className="flex-row items-center justify-between gap-3">
        <View className="min-w-0 flex-1">
          <Text className="text-base font-semibold" style={{ color: theme.text }}>{t(`merchantOnboarding.days.${day}`)}</Text>
        </View>
        <HeroButton
          size="sm"
          variant={isOpen ? 'primary' : 'secondary'}
          onPress={onToggle}
          accessibilityLabel={`${t(`merchantOnboarding.days.${day}`)}: ${isOpen ? t('merchantOnboarding.open') : t('merchantOnboarding.closed')}`}
        >
          <HeroButton.Label>{isOpen ? t('merchantOnboarding.open') : t('merchantOnboarding.closed')}</HeroButton.Label>
        </HeroButton>
      </View>
      {isOpen ? (
        <View className="flex-row flex-wrap gap-3">
          {(['open', 'close'] as const).map((field) => (
            <View key={field} style={{ flexGrow: 1 }}>
              <EventDateTimeField
                timeOnly
                timeLabel={t(`merchantOnboarding.${field}Time`)}
                value={`${ANY_DAY}${hours[field]}`}
                onChange={(value) => onChange(field, value.slice(-5))}
                testID={`hours-${day}-${field}`}
              />
            </View>
          ))}
        </View>
      ) : null}
    </Surface>
  );
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  const theme = useTheme();
  return (
    <Surface variant="secondary" className="rounded-panel-inner p-3" style={{ borderWidth: 1, borderColor: theme.border }}>
      <Text className="text-xs font-bold uppercase" style={{ color: theme.textSecondary }}>{label}</Text>
      <Text className="mt-1 text-base font-semibold" style={{ color: theme.text }}>{value}</Text>
    </Surface>
  );
}

export default withRouteGate(MarketplaceMerchantOnboardingRoute, 'marketplace-merchant-onboarding');
