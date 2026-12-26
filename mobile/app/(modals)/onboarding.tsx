// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  BackHandler,
  Image,
  Platform,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { Card as HeroCard } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import KeyboardAvoidingView from '@/components/ui/KeyboardAvoidingView';
import Button from '@/components/ui/Button';
import Checkbox from '@/components/ui/Checkbox';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import NativePressable from '@/components/ui/NativePressable';
import Input from '@/components/ui/Input';
import TextArea from '@/components/ui/TextArea';
import { useAppToast } from '@/components/ui/AppToast';
import { getMe, type User } from '@/lib/api/auth';
import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import {
  completeOnboarding,
  getOnboardingCategories,
  getOnboardingConfig,
  getOnboardingStatus,
  getSafeguardingOptions,
  saveSafeguardingPreferences,
  type OnboardingCategory,
  type OnboardingConfiguration,
  type OnboardingStep,
  type OnboardingStepSlug,
  type SafeguardingOption,
} from '@/lib/api/onboarding';
import { updateAvatar, updateProfile } from '@/lib/api/profile';
import { STORAGE_KEYS } from '@/lib/constants';
import { useAuth } from '@/lib/hooks/useAuth';
import { useScrollToEndOnKeyboard } from '@/lib/hooks/useScrollToEndOnKeyboard';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { storage } from '@/lib/storage';
import { prepareImageForUpload } from '@/lib/media/prepareImageForUpload';
import { useOpenExternalUrl } from '@/components/ui/useOpenExternalUrl';
import TwoFactorEnrolment, { type TwoFactorEnrolmentStage } from '@/components/security/TwoFactorEnrolment';
import { getTwoFactorStatus } from '@/lib/api/twoFactor';
import { welcomeStepsMustBeFinished, welcomeStepsSwitchedOn } from '@/lib/tenancy/welcomeSteps';
import { useReadableColour } from '@/lib/theme/accentForeground';

const DEFAULT_STEPS: OnboardingStep[] = [
  { slug: 'welcome', label_code: 'welcome', required: false },
  { slug: 'profile', label_code: 'profile', required: true },
  { slug: 'interests', label_code: 'interests', required: false },
  { slug: 'skills', label_code: 'skills', required: false },
  { slug: 'safeguarding', label_code: 'safeguarding', required: false },
  { slug: 'confirm', label_code: 'confirm', required: false },
];

/*
  🔴 'security' ("Protect your account", November 2026) is known but deliberately NOT in
  DEFAULT_STEPS. The server only sends it when the community allows two-factor, the setting
  is on and the member has a password of their own — the fallback list cannot know any of
  that, so it must never invent the step.
*/
const KNOWN_STEPS = new Set<OnboardingStepSlug>([...DEFAULT_STEPS.map((step) => step.slug), 'security']);

function toggleId(values: number[], id: number): number[] {
  return values.includes(id) ? values.filter((value) => value !== id) : [...values, id];
}

function parseSelectOptions(raw?: string | null): { value: string; label: string }[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((option): option is { value: string; label: string } => (
      typeof option === 'object' && option !== null &&
      typeof (option as { value?: unknown }).value === 'string' &&
      typeof (option as { label?: unknown }).label === 'string'
    ));
  } catch {
    return [];
  }
}

function OnboardingScreenInner() {
  const readable = useReadableColour();
  const { t } = useTranslation(['onboarding', 'common']);
  const translateRef = useRef(t);
  translateRef.current = t;
  const { user, refreshUser } = useAuth();
  const { tenant } = useTenant();
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const openExternal = useOpenExternalUrl();
  const mountedRef = useRef(true);

  const [configuration, setConfiguration] = useState<OnboardingConfiguration | null>(null);
  const [categories, setCategories] = useState<OnboardingCategory[]>([]);
  const [safeguardingOptions, setSafeguardingOptions] = useState<SafeguardingOption[]>([]);
  const [profile, setProfile] = useState<Partial<User>>(user as Partial<User>);
  const [bio, setBio] = useState((user as Partial<User> | null)?.bio ?? '');
  // 🔴 Set once from the server's own `location_missing` on /users/me and kept for the whole
  // visit, so the field does not vanish when the member goes Back after saving. Only an explicit
  // `true` counts: an absent value is "we were not told", never "missing".
  const [locationMissing, setLocationMissing] = useState(false);
  const [location, setLocation] = useState('');
  const [interests, setInterests] = useState<number[]>([]);
  const [offers, setOffers] = useState<number[]>([]);
  const [needs, setNeeds] = useState<number[]>([]);
  const [safeguardingSelections, setSafeguardingSelections] = useState<Record<number, boolean>>({});
  const [safeguardingSelectValues, setSafeguardingSelectValues] = useState<Record<number, string>>({});
  const [stepIndex, setStepIndex] = useState(0);
  // Set when the community made the safeguarding step required and the member
  // tried to move on without choosing anything. The server refuses to finish in
  // that case (SAFEGUARDING_REQUIRED), so the screen says so on the step itself.
  const [safeguardingAnswerMissing, setSafeguardingAnswerMissing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // "Protect your account": hidden when two-factor is already on or not allowed here;
  // `enrolling` shows the set-up inline; `securityDone` once it has been turned on.
  const [securityHidden, setSecurityHidden] = useState(false);
  const [securityEnrolling, setSecurityEnrolling] = useState(false);
  const [securityDone, setSecurityDone] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const steps = useMemo(() => {
    const configured = (configuration?.steps ?? [])
      .filter((step) => KNOWN_STEPS.has(step.slug))
      .filter((step) => !(step.slug === 'security' && securityHidden));
    return configured.length > 0 ? configured : DEFAULT_STEPS;
  }, [configuration?.steps, securityHidden]);
  const currentStep = steps[Math.min(stepIndex, Math.max(steps.length - 1, 0))];
  const minBioLength = Number(configuration?.config.bio_min_length ?? 10);
  const tenantName = tenant?.name ?? t('community_fallback');

  // The community's choice on Admin → Welcome steps. Switched off: this screen shows
  // nothing and sends the member on. Optional: the member may leave at any point.
  // Compulsory (and whenever the app has not been told): no way out, as before.
  const stepsSwitchedOff = !welcomeStepsSwitchedOn(tenant?.settings);
  const stepsCompulsory = welcomeStepsMustBeFinished(tenant?.settings);
  const leave = useCallback(() => { router.replace('/(tabs)/home'); }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [configResult, status, categoriesResult, fullProfile] = await Promise.all([
        getOnboardingConfig(),
        getOnboardingStatus(),
        getOnboardingCategories(),
        getMe(),
      ]);
      const hasSafeguardingStep = configResult.steps.some((step) => step.slug === 'safeguarding');
      const options = hasSafeguardingStep ? await getSafeguardingOptions() : [];
      // Ask before showing "Protect your account": a member who already has two-factor on,
      // or whose community does not allow it, skips straight past. If the check itself
      // fails the step stays — it is optional, and "Not now" always moves on.
      const hasSecurityStep = configResult.steps.some((step) => step.slug === 'security');
      const hideSecurity = hasSecurityStep
        ? await getTwoFactorStatus()
          .then((twoFactor) => twoFactor.enabled === true || twoFactor.enrollment_allowed === false)
          .catch(() => false)
        : false;
      if (!mountedRef.current) return;

      if (status.onboarding_completed) {
        const completedUser = { ...fullProfile.data, onboarding_completed: true };
        refreshUser(completedUser);
        await storage.setJson(STORAGE_KEYS.USER_DATA, completedUser);
        if (!mountedRef.current) return;
        router.replace('/(tabs)/home');
        return;
      }

      setSecurityHidden(hideSecurity);
      setConfiguration(configResult);
      setCategories(categoriesResult);
      setSafeguardingOptions(options);
      setProfile(fullProfile.data);
      setBio(fullProfile.data.bio ?? '');
      const missingLocation = fullProfile.data.location_missing === true;
      setLocationMissing(missingLocation);
      setLocation('');
      setInterests(status.interests.filter((item) => item.interest_type === 'interest').map((item) => item.category_id));
      setOffers(status.interests.filter((item) => item.interest_type === 'skill_offer').map((item) => item.category_id));
      setNeeds(status.interests.filter((item) => item.interest_type === 'skill_need').map((item) => item.category_id));
      setSafeguardingSelections(Object.fromEntries(options.map((option) => [option.id, false])));

      // Preserve the web journey for an older account that already supplied the
      // mandatory profile fields: do not make them repeat Welcome and Profile.
      const profileStepIndex = configResult.steps.findIndex((step) => step.slug === 'profile');
      const configuredMinimum = Number(configResult.config.bio_min_length ?? 10);
      if (
        profileStepIndex >= 0 &&
        !missingLocation &&
        fullProfile.data.avatar_url &&
        (fullProfile.data.bio?.trim().length ?? 0) >= configuredMinimum
      ) {
        setStepIndex(Math.min(profileStepIndex + 1, configResult.steps.length - 1));
      }
    } catch (error) {
      if (!mountedRef.current) return;
      setLoadError(describeApiError(error, translateRef.current('toast_something_went_wrong')));
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [refreshUser]);

  useEffect(() => {
    if (stepsSwitchedOff) {
      leave();
      return;
    }
    void load();
  }, [leave, load, stepsSwitchedOff]);

  // The app starts from its saved copy of the community settings and fetches the fresh
  // copy a moment later. If the saved copy said "compulsory" the root navigator opened
  // this screen; when the fresh copy says the steps are now optional, the member never
  // chose to be here, so go Home. Only from the first step, so nobody loses answers
  // (found on the emulator, 13 Nov 2026). Opened by choice under "optional", the setting
  // never changes from compulsory, so the member stays.
  const wasCompulsoryRef = useRef(stepsCompulsory);
  useEffect(() => {
    const becameOptional = wasCompulsoryRef.current && !stepsCompulsory;
    wasCompulsoryRef.current = stepsCompulsory;
    if (becameOptional && stepIndex === 0) leave();
  }, [leave, stepIndex, stepsCompulsory]);

  useEffect(() => {
    if (!currentStep) return;
    AccessibilityInfo.announceForAccessibility(
      t('aria_step_progress', { step: stepIndex + 1, total: steps.length }),
    );
  }, [currentStep, stepIndex, steps.length, t]);

  const goNext = useCallback(() => {
    setStepIndex((value) => Math.min(value + 1, steps.length - 1));
  }, [steps.length]);

  const goBack = useCallback(() => {
    setStepIndex((value) => Math.max(value - 1, 0));
  }, []);

  // Android's Back button. Left alone it closed the wizard, and the app then reopened it
  // from the start (emulator walk, 7 November 2026). Now it leaves the two-factor set-up
  // if that is open, otherwise steps back; on the first step it stays put — unless the
  // community has made the steps optional, when Back on the first step leaves them.
  const stepIndexRef = useRef(0);
  useEffect(() => { stepIndexRef.current = stepIndex; }, [stepIndex]);
  const securityEnrollingRef = useRef(false);
  useEffect(() => { securityEnrollingRef.current = securityEnrolling; }, [securityEnrolling]);
  // Which stage the two-factor set-up is on. On 'codes' two-factor is already on and the
  // backup codes are shown once, so Back must not drop them: "I have saved them" moves on.
  const securityStageRef = useRef<TwoFactorEnrolmentStage>('password');
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (busy) return true;
      if (securityEnrollingRef.current) {
        if (securityStageRef.current !== 'codes') setSecurityEnrolling(false);
        return true;
      }
      if (stepIndexRef.current === 0 && !stepsCompulsory) {
        leave();
        return true;
      }
      goBack();
      return true;
    });
    return () => subscription.remove();
  }, [busy, goBack, leave, stepsCompulsory]);

  // When the two-factor code box gets focus the keyboard opens over the Verify button
  // below it (emulator, 7 Nov 2026). Once the keyboard is up and the view has shrunk,
  // scroll to the end, where the set-up's buttons are. Shared with Settings → Two-factor.
  const { scrollRef, bringEndIntoView } = useScrollToEndOnKeyboard();

  const pickAvatar = useCallback(async () => {
    if (busy) return;
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.85,
        allowsMultipleSelection: false,
      });
      if (!mountedRef.current) return;
      const asset = result.canceled ? null : result.assets?.[0];
      if (!asset?.uri) return;
      setBusy(true);
      const prepared = await prepareImageForUpload(asset, { convertUnsupportedFormats: true });
      if (!mountedRef.current) return;
      const response = await updateAvatar(prepared.uri);
      if (!mountedRef.current) return;
      const nextProfile = { ...profile, avatar_url: response.data.avatar_url };
      setProfile(nextProfile);
      refreshUser(nextProfile as User);
      await storage.setJson(STORAGE_KEYS.USER_DATA, nextProfile);
      if (!mountedRef.current) return;
      showToast({ title: t('toast_photo_uploaded'), description: t('toast_photo_uploaded_desc'), variant: 'success' });
    } catch (error) {
      if (!mountedRef.current) return;
      showToast({ title: t('toast_upload_failed'), description: describeApiError(error, t('toast_upload_failed_desc')), variant: 'danger' });
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [busy, profile, refreshUser, showToast, t]);

  const saveProfile = useCallback(async () => {
    const avatarRequired = configuration?.config.avatar_required !== false;
    const bioRequired = configuration?.config.bio_required !== false;
    if (avatarRequired && !profile.avatar_url) {
      showToast({ title: t('toast_photo_required'), description: t('toast_photo_required_desc'), variant: 'danger' });
      return;
    }
    if (bioRequired && bio.trim().length < minBioLength) {
      showToast({
        title: t('toast_bio_required'),
        description: t('toast_bio_required_desc', { min: minBioLength }),
        variant: 'danger',
      });
      return;
    }
    const place = location.trim();
    // Asked firmly here, never forced by the server: required-ness is this screen's job alone.
    if (locationMissing && place === '') {
      showToast({ title: t('toast_location_required'), description: t('toast_location_required_desc'), variant: 'danger' });
      return;
    }
    setBusy(true);
    try {
      const response = await updateProfile(locationMissing ? { bio: bio.trim(), location: place } : { bio: bio.trim() });
      if (!mountedRef.current) return;
      // A place was just accepted, so it is no longer missing even if the reply omits the flag.
      // The reply leaves out what only GET /users/me works out (`can_create_events`), so it is
      // laid over the profile already held instead of replacing it.
      const saved = {
        ...profile,
        ...response.data,
        ...(locationMissing ? { location_missing: response.data.location_missing ?? false } : {}),
      };
      setProfile(saved);
      refreshUser(saved);
      await storage.setJson(STORAGE_KEYS.USER_DATA, saved);
      if (!mountedRef.current) return;
      goNext();
    } catch (error) {
      if (!mountedRef.current) return;
      // The server's English is never shown for a place it refused: our own translated words.
      const refusedLocation = error instanceof ApiResponseError && error.status === 422 && error.field === 'location';
      showToast({
        title: t('toast_save_failed'),
        description: refusedLocation ? t('toast_location_invalid_desc') : describeApiError(error, t('toast_save_failed_desc')),
        variant: 'danger',
      });
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [bio, configuration?.config.avatar_required, configuration?.config.bio_required, goNext, location, locationMissing, minBioLength, profile, refreshUser, showToast, t]);

  const toggleSafeguarding = useCallback((option: SafeguardingOption) => {
    setSafeguardingAnswerMissing(false);
    setSafeguardingSelections((previous) => {
      if (option.option_key === 'none_apply') {
        const cleared = Object.fromEntries(safeguardingOptions.map((item) => [item.id, false]));
        cleared[option.id] = !previous[option.id];
        return cleared;
      }
      const noneApply = safeguardingOptions.find((item) => item.option_key === 'none_apply');
      return {
        ...previous,
        ...(noneApply ? { [noneApply.id]: false } : {}),
        [option.id]: !previous[option.id],
      };
    });
    if (option.option_key === 'none_apply') setSafeguardingSelectValues({});
  }, [safeguardingOptions]);

  const saveSafeguarding = useCallback(async () => {
    const unmet = safeguardingOptions.filter((option) => {
      if (!option.is_required) return false;
      return option.option_type === 'select'
        ? !safeguardingSelectValues[option.id]
        : option.option_type === 'checkbox' && !safeguardingSelections[option.id];
    });
    if (unmet.length > 0) {
      showToast({
        title: t('safeguarding.required'),
        description: t('safeguarding.required_respond', { items: unmet.map((option) => option.label).join(', ') }),
        variant: 'danger',
      });
      return;
    }

    const preferences = [
      ...safeguardingOptions
        .filter((option) => option.option_type === 'checkbox' && safeguardingSelections[option.id])
        .map((option) => ({ option_id: option.id, value: '1' })),
      ...safeguardingOptions
        .filter((option) => option.option_type === 'select' && safeguardingSelectValues[option.id])
        .map((option) => ({ option_id: option.id, value: safeguardingSelectValues[option.id] ?? '' })),
    ];
    if (preferences.length === 0) {
      const stepRequired = steps.find((step) => step.slug === 'safeguarding')?.required === true;
      if (stepRequired) {
        setSafeguardingAnswerMissing(true);
        return;
      }
      goNext();
      return;
    }

    setBusy(true);
    try {
      await saveSafeguardingPreferences(preferences);
      if (!mountedRef.current) return;
      showToast({ title: t('safeguarding.confirmation.title'), description: t('safeguarding.confirmation.who_can_see_body'), variant: 'success' });
      goNext();
    } catch (error) {
      if (!mountedRef.current) return;
      showToast({ title: t('safeguarding.save_failed'), description: describeApiError(error, t('safeguarding.try_again')), variant: 'danger' });
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [goNext, safeguardingOptions, safeguardingSelections, safeguardingSelectValues, showToast, steps, t]);

  const finish = useCallback(async () => {
    setBusy(true);
    try {
      const result = await completeOnboarding({ interests, offers, needs });
      if (!mountedRef.current) return;
      const response = await getMe();
      if (!mountedRef.current) return;
      const completedUser = { ...response.data, onboarding_completed: true };
      refreshUser(completedUser);
      await storage.setJson(STORAGE_KEYS.USER_DATA, completedUser);
      if (!mountedRef.current) return;
      showToast({
        title: t('toast_welcome_aboard'),
        description: result.listings_created > 0
          ? t('toast_listings_created', { count: result.listings_created })
          : t('toast_profile_all_set'),
        variant: 'success',
      });
      router.replace('/(tabs)/home');
    } catch (error) {
      if (!mountedRef.current) return;
      if (error instanceof ApiResponseError && error.code === 'SAFEGUARDING_REQUIRED') {
        // The community needs a safeguarding answer the member has not given:
        // show the server's own words and take them back to that step.
        showToast({ title: t('safeguarding.answer_needed_title'), description: describeApiError(error, t('safeguarding.answer_missing')), variant: 'danger' });
        const safeguardingIndex = steps.findIndex((step) => step.slug === 'safeguarding');
        if (safeguardingIndex >= 0) setStepIndex(safeguardingIndex);
        return;
      }
      showToast({ title: t('toast_setup_failed'), description: describeApiError(error, t('toast_something_went_wrong')), variant: 'danger' });
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [interests, needs, offers, refreshUser, showToast, steps, t]);

  if (stepsSwitchedOff) return null;
  if (loading) return <LoadingSpinner fullScreen />;
  if (loadError) {
    return (
      <View className="flex-1 items-center justify-center gap-4 bg-background p-6">
        <Text accessibilityRole="alert" className="text-center text-base text-danger">{loadError}</Text>
        <Button onPress={() => void load()}>{t('common:buttons.retry')}</Button>
      </View>
    );
  }
  if (!currentStep) return null;

  const progressLabel = t('aria_step_progress', { step: stepIndex + 1, total: steps.length });

  return (
    // The screen has no header (fullScreenModal), so without the top inset the "Get
    // Started" heading sat under the status bar on every step (emulator, 7 Nov 2026).
    // `className` does nothing on this app's SafeAreaView: style only.
    <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1, backgroundColor: theme.bg }}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        // Android only. The manifest's adjustResize no longer resizes an edge-to-edge
        // window (Android 15+), so the keyboard covered the two-factor code box and its
        // button. iOS is handled by the ScrollView's automaticallyAdjustKeyboardInsets.
        behavior={Platform.OS === 'android' ? 'height' : undefined}
        enabled={Platform.OS === 'android'}
      >
      <ScrollView
        ref={scrollRef}
        automaticallyAdjustKeyboardInsets contentContainerStyle={{ padding: 20, paddingBottom: 48 }} keyboardShouldPersistTaps="handled">
        <View className="mb-5 gap-2">
          <Text accessibilityRole="header" className="text-center text-2xl font-bold text-foreground">{t('page_title')}</Text>
          <Text className="text-center text-sm text-muted-foreground">{t('subtitle')}</Text>
          <Text accessibilityLiveRegion="polite" className="text-center text-sm font-semibold" style={{ color: readable(primary) }}>
            {progressLabel} · {t(`step_${currentStep.slug}`)}
          </Text>
          <View accessibilityRole="progressbar" accessibilityValue={{ min: 1, max: steps.length, now: stepIndex + 1 }} className="h-2 overflow-hidden rounded-full bg-default-100">
            <View className="h-full rounded-full" style={{ backgroundColor: primary, width: `${((stepIndex + 1) / steps.length) * 100}%` }} />
          </View>
          {/* Only where the community has made the steps optional. Nothing is recorded:
              the member can come back to them from the Profile tab. */}
          {!stepsCompulsory ? (
            <Button testID="onboarding-skip-for-now" variant="ghost" size="sm" onPress={leave} disabled={busy}>
              {t('skip_for_now')}
            </Button>
          ) : null}
        </View>

        {currentStep.slug === 'welcome' ? (
          <HeroCard className="rounded-panel">
            <HeroCard.Body className="gap-4 p-5">
              <Text accessibilityRole="header" className="text-xl font-bold text-foreground">{t('welcome_title', { name: tenantName })}</Text>
              <Text className="text-base leading-6 text-muted-foreground">{configuration?.config.welcome_text || t('welcome_description')}</Text>
              {[['benefit_earn_title', 'benefit_earn_desc'], ['benefit_community_title', 'benefit_community_desc'], ['benefit_skills_title', 'benefit_skills_desc']].map(([title, description]) => (
                <View key={title} className="gap-1 rounded-panel-inner bg-default-50 p-3">
                  <Text className="font-semibold text-foreground">{t(title)}</Text>
                  <Text className="text-sm leading-5 text-muted-foreground">{t(description)}</Text>
                </View>
              ))}
            </HeroCard.Body>
          </HeroCard>
        ) : null}

        {currentStep.slug === 'profile' ? (
          <HeroCard className="rounded-panel">
            <HeroCard.Body className="gap-4 p-5">
              <Text accessibilityRole="header" className="text-xl font-bold text-foreground">{t('profile_title')}</Text>
              <Text className="text-sm leading-5 text-muted-foreground">{t('profile_description')}</Text>
              <View className="items-center gap-3">
                {profile.avatar_url ? <Image source={{ uri: profile.avatar_url }} className="h-24 w-24 rounded-full" accessibilityLabel={t('validation_photo')} /> : <View className="h-24 w-24 rounded-full bg-default-100" />}
                <Button variant="outline" onPress={() => void pickAvatar()} isLoading={busy} accessibilityLabel={t('aria_upload_photo')}>
                  {profile.avatar_url ? t('change_photo') : t('choose_photo')}
                </Button>
              </View>
              <TextArea
                label={t('bio_label')}
                value={bio}
                onChangeText={setBio}
                placeholder={t('bio_placeholder')}
                maxLength={2000}
                accessibilityLabel={t('bio_label')}
              />
              <Text className="text-xs text-muted-foreground">{t('bio_min_chars', { min: minBioLength, current: bio.trim().length })}</Text>
              {locationMissing ? (
                <Input
                  testID="onboarding-location-input"
                  label={t('location_label')}
                  accessibilityLabel={t('location_label')}
                  value={location}
                  onChangeText={setLocation}
                  placeholder={t('location_placeholder')}
                  autoCapitalize="words"
                  autoComplete="postal-address-locality"
                  returnKeyType="done"
                  maxLength={255}
                  editable={!busy}
                  containerClassName="mb-0"
                />
              ) : null}
            </HeroCard.Body>
          </HeroCard>
        ) : null}

        {currentStep.slug === 'interests' ? (
          <CategoryStep title={t('interests_title')} description={t('interests_description')} categories={categories} selected={interests} setSelected={setInterests} primary={primary} emptyText={t('no_categories_available')} />
        ) : null}

        {currentStep.slug === 'skills' ? (
          <View className="gap-4">
            <CategoryStep title={t('skills_offer_title')} description={t('skills_offer_description')} categories={categories} selected={offers} setSelected={setOffers} primary={primary} emptyText={t('no_categories_available')} />
            <CategoryStep title={t('skills_need_title')} description={t('skills_need_description')} categories={categories} selected={needs} setSelected={setNeeds} primary={primary} emptyText={t('no_categories_available')} />
          </View>
        ) : null}

        {currentStep.slug === 'safeguarding' ? (
          <HeroCard className="rounded-panel">
            <HeroCard.Body className="gap-4 p-5">
              <Text accessibilityRole="header" className="text-xl font-bold text-foreground">{t('safeguarding_title')}</Text>
              <Text className="text-sm leading-5 text-muted-foreground">{configuration?.config.safeguarding_intro_text || t('safeguarding_intro')}</Text>
              <View className="rounded-panel-inner border border-primary/30 bg-primary/5 p-3">
                <Text className="text-xs leading-5 text-muted-foreground">{t('safeguarding_gdpr_notice')}</Text>
              </View>
              {safeguardingOptions.length === 0 ? <Text className="text-sm text-muted-foreground">{t('safeguarding.empty')}</Text> : null}
              {safeguardingOptions.map((option) => (
                <View key={option.id} className="gap-2 rounded-panel-inner border border-default-200 p-3">
                  {option.option_type === 'checkbox' ? (
                    <Checkbox checked={!!safeguardingSelections[option.id]} onPress={() => toggleSafeguarding(option)} label={`${option.label}${option.is_required ? ' *' : ''}`} accessibilityLabel={option.label} />
                  ) : (
                    <Text className="font-semibold text-foreground">{option.label}{option.is_required ? ' *' : ''}</Text>
                  )}
                  {option.description ? <Text className="text-sm leading-5 text-muted-foreground">{option.description}</Text> : null}
                  <SafeguardingEffects effects={option.effects} heading={t('safeguarding.what_this_does')} optionId={option.id} />
                  {option.option_type === 'select' ? parseSelectOptions(option.select_options).map((choice) => {
                    const selected = safeguardingSelectValues[option.id] === choice.value;
                    return (
                      <NativePressable
                        key={choice.value}
                        accessibilityRole="radio"
                        accessibilityLabel={choice.label}
                        accessibilityState={{ selected }}
                        onPress={() => {
                          setSafeguardingAnswerMissing(false);
                          setSafeguardingSelectValues((values) => ({ ...values, [option.id]: choice.value }));
                        }}
                        className="rounded-panel-inner border p-3"
                        style={{ borderColor: selected ? primary : theme.border }}
                      >
                        <Text className="text-foreground">{choice.label}</Text>
                      </NativePressable>
                    );
                  }) : null}
                  {option.help_url ? <Button variant="ghost" size="sm" onPress={() => void openExternal(option.help_url)}>{t('safeguarding.learn_more')}</Button> : null}
                </View>
              ))}
              {safeguardingAnswerMissing ? (() => {
                const noneApply = safeguardingOptions.find((option) => option.option_key === 'none_apply');
                return (
                  <View testID="safeguarding-answer-missing" accessibilityRole="alert" accessibilityLiveRegion="assertive" className="rounded-panel-inner border border-danger bg-danger/10 p-3">
                    <Text className="text-sm font-semibold text-danger">
                      {noneApply
                        ? t('safeguarding.answer_missing_with_none', { none: noneApply.label })
                        : t('safeguarding.answer_missing')}
                    </Text>
                  </View>
                );
              })() : null}
            </HeroCard.Body>
          </HeroCard>
        ) : null}

        {currentStep.slug === 'security' ? (
          <HeroCard className="rounded-panel">
            <HeroCard.Body className="gap-4 p-5">
              <Text accessibilityRole="header" className="text-xl font-bold text-foreground">{t('security_title')}</Text>
              {securityDone ? (
                <Text testID="onboarding-security-done" accessibilityLiveRegion="polite" className="text-base font-semibold text-success">{t('security_done')}</Text>
              ) : securityEnrolling ? (
                <TwoFactorEnrolment
                  accountLabel={(profile as Partial<User>)?.email ?? (user as Partial<User> | null)?.email ?? null}
                  // Straight on to the next step, as the website does; it took a second
                  // Continue on a "now on" card. Back still shows that card.
                  onDone={() => { setSecurityEnrolling(false); setSecurityDone(true); goNext(); }}
                  onCancel={() => setSecurityEnrolling(false)}
                  onStageChange={(stage) => { securityStageRef.current = stage; }}
                  onFieldFocus={bringEndIntoView}
                />
              ) : (
                <>
                  <Text className="text-base leading-6 text-muted-foreground">{t('security_intro')}</Text>
                  {/* Name the kind of app before they start, not only at the key screen. */}
                  <Text className="text-sm leading-5 text-muted-foreground">{t('settings:twoFactor.screen.needApp')}</Text>
                  <Text className="text-sm leading-5 text-muted-foreground">{t('security_optional')}</Text>
                  <Button testID="onboarding-security-setup" fullWidth onPress={() => setSecurityEnrolling(true)}>{t('security_set_up')}</Button>
                </>
              )}
            </HeroCard.Body>
          </HeroCard>
        ) : null}

        {currentStep.slug === 'confirm' ? (
          <HeroCard className="rounded-panel">
            <HeroCard.Body className="gap-4 p-5">
              <Text accessibilityRole="header" className="text-xl font-bold text-foreground">{t('confirm_title')}</Text>
              {/* Only rows for steps this wizard asked: "Your Interests" showed in
                  communities with no interests step (emulator, 7 Nov 2026). */}
              {steps.some((step) => step.slug === 'interests') ? (
                <Summary title={t('summary_interests')} values={interests} categories={categories} empty={t('none_selected')} />
              ) : null}
              {steps.some((step) => step.slug === 'skills') ? (
                <>
                  <Summary title={t('summary_offers')} values={offers} categories={categories} empty={t('none_selected')} />
                  <Summary title={t('summary_needs')} values={needs} categories={categories} empty={t('none_selected')} />
                </>
              ) : null}
              <Button testID="onboarding-complete" fullWidth onPress={() => void finish()} isLoading={busy}>{t('complete_setup')}</Button>
              {/* The last step had no way back except Android's own Back button. */}
              {stepIndex > 0 ? (
                <Button testID="onboarding-confirm-back" fullWidth variant="outline" onPress={goBack} disabled={busy}>{t('back')}</Button>
              ) : null}
            </HeroCard.Body>
          </HeroCard>
        ) : null}

        {currentStep.slug !== 'confirm' && !(currentStep.slug === 'security' && securityEnrolling) ? (
          <View className="mt-5 flex-row gap-3">
            {stepIndex > 0 ? <Button variant="outline" onPress={goBack} disabled={busy}>{t('back')}</Button> : null}
            <View className="flex-1">
              <Button
                testID="onboarding-next"
                fullWidth
                // "Not now" is the quiet choice: two full blue buttons made it look like
                // the main one (it is wider than "Set it up").
                variant={currentStep.slug === 'security' && !securityDone ? 'outline' : undefined}
                onPress={() => {
                  if (currentStep.slug === 'profile') void saveProfile();
                  else if (currentStep.slug === 'safeguarding') void saveSafeguarding();
                  else goNext();
                }}
                isLoading={busy}
              >
                {currentStep.slug === 'welcome'
                  ? t('lets_get_started')
                  : currentStep.slug === 'security'
                    // "Not now" only moves on: it never finishes onboarding or records anything.
                    ? (securityDone ? t('security_continue') : t('security_not_now'))
                    : t('next')}
              </Button>
            </View>
          </View>
        ) : null}
      </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function CategoryStep({
  title,
  description,
  categories,
  selected,
  setSelected,
  primary,
  emptyText,
}: {
  title: string;
  description: string;
  categories: OnboardingCategory[];
  selected: number[];
  setSelected: (next: number[]) => void;
  primary: string;
  emptyText: string;
}) {
  const theme = useTheme();
  return (
    <HeroCard className="rounded-panel">
      <HeroCard.Body className="gap-3 p-5">
        <Text accessibilityRole="header" className="text-xl font-bold text-foreground">{title}</Text>
        <Text className="text-sm leading-5 text-muted-foreground">{description}</Text>
        {categories.length === 0 ? <Text className="text-sm text-muted-foreground">{emptyText}</Text> : categories.map((category) => {
          const isSelected = selected.includes(category.id);
          return (
            <NativePressable
              key={category.id}
              accessibilityRole="checkbox"
              accessibilityLabel={category.name}
              accessibilityState={{ checked: isSelected }}
              onPress={() => setSelected(toggleId(selected, category.id))}
              className="rounded-panel-inner border p-3"
              style={{ borderColor: isSelected ? primary : theme.border }}
            >
              <Text className="font-medium text-foreground">{isSelected ? '✓ ' : ''}{category.name}</Text>
            </NativePressable>
          );
        })}
      </HeroCard.Body>
    </HeroCard>
  );
}

function Summary({ title, values, categories, empty }: { title: string; values: number[]; categories: OnboardingCategory[]; empty: string }) {
  const names = values.map((id) => categories.find((category) => category.id === id)?.name).filter(Boolean);
  return (
    <View className="gap-1 rounded-panel-inner bg-default-50 p-3">
      <Text className="font-semibold text-foreground">{title}</Text>
      <Text className="text-sm text-muted-foreground">{names.length > 0 ? names.join(', ') : empty}</Text>
    </View>
  );
}

/**
 * What choosing a safeguarding option really does, in the server's own words
 * (already translated). Older servers send no `effects`, so render nothing then.
 */
function SafeguardingEffects({ effects, heading, optionId }: { effects?: string[]; heading: string; optionId: number }) {
  const lines = (effects ?? []).filter((line) => typeof line === 'string' && line.trim() !== '');
  if (lines.length === 0) return null;
  return (
    <View testID={`safeguarding-effects-${optionId}`} className="gap-1 rounded-panel-inner bg-default-50 p-3">
      <Text accessibilityRole="header" className="text-sm font-semibold text-foreground">{heading}</Text>
      {lines.map((line, index) => (
        <View key={index} className="flex-row gap-2" accessible accessibilityLabel={line}>
          <Text className="text-sm leading-5 text-muted-foreground" importantForAccessibility="no">{'•'}</Text>
          <Text className="min-w-0 flex-1 text-sm leading-5 text-muted-foreground">{line}</Text>
        </View>
      ))}
    </View>
  );
}

export default function OnboardingScreen() {
  const { user } = useAuth();
  const { tenant } = useTenant();
  return <ModalErrorBoundary><OnboardingScreenInner key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}`} /></ModalErrorBoundary>;
}
