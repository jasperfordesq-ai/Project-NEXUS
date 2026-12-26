// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, ScrollView, View, type TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { Card as HeroCard, Spinner, Text } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import * as Haptics from '@/lib/haptics';
import { updateAvatar, updateProfile, type UpdateProfilePayload } from '@/lib/api/profile';
import { getMe, type User } from '@/lib/api/auth';
import { ApiResponseError } from '@/lib/api/client';
import { clearVerificationBadgeCache, getUserVerificationBadges } from '@/lib/api/verification';
import { describeApiError } from '@/lib/api/describeApiError';
import { useAuth } from '@/lib/hooks/useAuth';
import { useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { useAccentForeground } from '@/lib/theme/accentForeground';
import { useScrollToFirstError } from '@/lib/hooks/useScrollToFirstError';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';
import { storage } from '@/lib/storage';
import { STORAGE_KEYS } from '@/lib/constants';
import { prepareImageForUpload } from '@/lib/media/prepareImageForUpload';
import { memberText } from '@/lib/utils/plainText';
import AccentIcon from '@/components/ui/AccentIcon';
import ActionSheet from '@/components/ui/ActionSheet';
import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import { useConfirm } from '@/components/ui/useConfirm';
import Avatar from '@/components/ui/Avatar';
import EmptyState from '@/components/ui/EmptyState';
import FormActionFooter from '@/components/ui/FormActionFooter';
import { Ionicons } from '@/components/ui/Icon';
import Input from '@/components/ui/Input';
import KeyboardAvoidingView from '@/components/ui/KeyboardAvoidingView';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import NativePressable from '@/components/ui/NativePressable';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import TextArea from '@/components/ui/TextArea';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import { withRouteGate } from '@/components/withRouteGate';

interface ProfileForm {
  firstName: string;
  lastName: string;
  organisationName: string;
  tagline: string;
  bio: string;
  avatarAlt: string;
  location: string;
  phone: string;
}
type Field = keyof ProfileForm;
type FieldErrors = Partial<Record<Field, string>>;

const FIELDS: readonly Field[] = ['avatarAlt', 'organisationName', 'firstName', 'lastName', 'tagline', 'bio', 'location', 'phone'];

const PAYLOAD_KEYS = {
  firstName: 'first_name',
  lastName: 'last_name',
  organisationName: 'organization_name',
  tagline: 'tagline',
  bio: 'bio',
  avatarAlt: 'avatar_alt',
  location: 'location',
  phone: 'phone',
} as const satisfies Record<Field, keyof UpdateProfilePayload>;

/**
 * The server's own limits (`UserService::validateProfileUpdate` and the column widths);
 * the tagline's is the accessible website's.
 *
 * 🔴 Never let a box hold less than what is already stored. `maxLength` cuts text the app
 * puts in, not only text the member types: at 500 for the bio, changing one letter of a
 * 1,394-character bio saved 499 of them (measured on Android 16, 26 Dec 2026). iPhone
 * refuses every edit instead. See `limitFor`.
 */
const LIMITS: Record<Field, number> = {
  firstName: 100,
  lastName: 100,
  organisationName: 255,
  tagline: 160,
  bio: 5000,
  avatarAlt: 255,
  location: 255,
  phone: 50,
};

/** The countdown under the bio appears only when the end is near. */
const BIO_COUNTDOWN_FROM = 200;

/** Android opens a long text at its end. Hold it at the start until the member taps in. */
const BIO_START = { start: 0, end: 0 };

/** The server counts digits and nothing else, so "ext 12" and "01/234 5678" are fine. */
const MIN_PHONE_DIGITS = 7;

function toForm(profile: Partial<User> | null): ProfileForm {
  return {
    firstName: profile?.first_name ?? '',
    lastName: profile?.last_name ?? '',
    organisationName: profile?.organization_name ?? '',
    tagline: profile?.tagline ?? '',
    bio: memberText(profile?.bio),
    avatarAlt: profile?.avatar_alt ?? '',
    location: profile?.location ?? '',
    phone: profile?.phone ?? '',
  };
}

/** Surrounding spaces are not a change: phone keyboards add one after a suggested word. */
function differs(a: ProfileForm, b: ProfileForm, field: Field): boolean {
  return a[field].trim() !== b[field].trim();
}

/** The user that arrives with sign-in has no bio, town or phone: blank there means unknown. */
function isFullProfile(user: Partial<User> | null): boolean {
  return Boolean(user && 'bio' in user && 'location' in user && 'phone' in user);
}

function EditProfileScreenInner() {
  const { t } = useTranslation(['profile', 'common']);
  const { user, refreshUser, captureSessionGuard } = useAuth();
  const accentForeground = useAccentForeground();
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();

  const [form, setForm] = useState<ProfileForm>(() => toForm(user as User | null));
  const [baseline, setBaseline] = useState<ProfileForm>(form);
  const formRef = useRef(form);
  const baselineRef = useRef(baseline);

  const [avatarUri, setAvatarUri] = useState<string | null>((user as User | null)?.avatar_url ?? null);
  const [isOrganisation, setIsOrganisation] = useState((user as User | null)?.profile_type === 'organisation');
  const [isNameLocked, setIsNameLocked] = useState(false);
  const [isReady, setIsReady] = useState(() => isFullProfile(user as User | null));
  const [isLoading, setIsLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [hasSaved, setHasSaved] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoSheetOpen, setPhotoSheetOpen] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [bioFocused, setBioFocused] = useState(false);

  const latestUserRef = useRef<User | null>(user as User | null);
  const photoChangedRef = useRef(false);
  const loadInFlightRef = useRef(true);
  const saveInFlightRef = useRef(false);
  const photoInFlightRef = useRef(false);
  const isMountedRef = useRef(true);
  const scrollRef = useRef<ScrollView>(null);
  const lastNameRef = useRef<TextInput>(null);
  const taglineRef = useRef<TextInput>(null);
  const bioRef = useRef<TextInput>(null);
  const phoneRef = useRef<TextInput>(null);
  const errorScroll = useScrollToFirstError<Field>(scrollRef);

  useEffect(() => {
    isMountedRef.current = true;
    return () => { isMountedRef.current = false; };
  }, []);

  const isDirty = FIELDS.some((field) => differs(form, baseline, field));

  const show = useCallback((nextForm: ProfileForm, nextBaseline: ProfileForm) => {
    formRef.current = nextForm;
    baselineRef.current = nextBaseline;
    setForm(nextForm);
    setBaseline(nextBaseline);
  }, []);

  /** Lock the names and put back the stored ones: a box emptied before the lock could never be refilled. */
  const lockName = useCallback(() => {
    const { firstName, lastName } = baselineRef.current;
    show({ ...formRef.current, firstName, lastName }, baselineRef.current);
    setErrors((current) => ({ ...current, firstName: undefined, lastName: undefined }));
    setIsNameLocked(true);
  }, [show]);

  function edit(field: Field, value: string) {
    show({ ...formRef.current, [field]: value }, baselineRef.current);
    setErrors((current) => (current[field] ? { ...current, [field]: undefined } : current));
  }

  /**
   * Take in what the server holds, field by field: a box the member has typed in keeps their
   * words, every other box shows the server's. All or nothing left boxes blank after one early
   * keystroke, and a member who believed their bio was empty then wrote over it.
   *
   * @param sent the form as it was submitted, when this is the reply to a save
   * @returns true when nothing the member typed is still waiting to be saved
   */
  const adopt = useCallback((profile: User, sent: ProfileForm = baselineRef.current): boolean => {
    const next = toForm(profile);
    const merged = { ...next };
    for (const field of FIELDS) {
      if (formRef.current[field] !== sent[field]) merged[field] = formRef.current[field];
    }
    show(merged, next);
    setAvatarUri(profile.avatar_url ?? null);
    setIsOrganisation(profile.profile_type === 'organisation');
    return !FIELDS.some((field) => differs(merged, next, field));
  }, [show]);

  /** Tell the rest of the app. The stored copy is best effort: it never undoes a saved change. */
  const shareUser = useCallback(async (next: User) => {
    latestUserRef.current = next;
    refreshUser(next);
    await storage.setJson(STORAGE_KEYS.USER_DATA, next).catch(() => undefined);
  }, [refreshUser]);

  useEffect(() => {
    let isCurrent = true;
    loadInFlightRef.current = true;
    setIsLoading(true);
    setLoadFailed(false);

    async function load() {
      try {
        const response = await getMe();
        if (!isCurrent) return;
        // A photo changed while this was on its way is newer than the answer.
        const profile = photoChangedRef.current
          ? {
            ...response.data,
            avatar_url: latestUserRef.current?.avatar_url ?? null,
            avatar_alt: latestUserRef.current?.avatar_alt ?? null,
          }
          : response.data;
        adopt(profile);
        setIsReady(true);
        await shareUser(profile);
      } catch {
        if (isCurrent) setLoadFailed(true);
      } finally {
        if (isCurrent) {
          loadInFlightRef.current = false;
          setIsLoading(false);
        }
      }
    }

    void load();
    return () => { isCurrent = false; };
  }, [adopt, loadAttempt, shareUser]);

  // The server ignores a new name from a member whose identity is verified, without an error.
  const userId = (user as User | null)?.id;
  useEffect(() => {
    if (!userId) return undefined;
    let isCurrent = true;
    // Asked afresh: the shared answer lasts until the app restarts, and a team can lift the lock.
    clearVerificationBadgeCache(userId);
    getUserVerificationBadges(userId)
      .then((badges) => {
        if (isCurrent && badges.some((badge) => badge.type === 'id_verified')) lockName();
      })
      // Left open when this fails: a refused name is still caught when the save is answered.
      .catch(() => undefined);
    return () => { isCurrent = false; };
  }, [lockName, userId]);

  useUnsavedChangesGuard({
    isDirty,
    isSaving: saving,
    hasSaved,
    confirm,
    title: t('edit.unsavedTitle'),
    message: t('edit.unsavedMessage'),
    discardLabel: t('edit.discard'),
    cancelLabel: t('common:buttons.cancel'),
  });

  // Leave only once the guard above has been told there is nothing left to protect.
  useEffect(() => {
    if (!hasSaved) return;
    if (typeof router.canGoBack !== 'function' || router.canGoBack()) router.back();
    else router.replace('/(tabs)/profile');
  }, [hasSaved]);

  function retryLoad() {
    if (loadInFlightRef.current || saveInFlightRef.current || photoInFlightRef.current) return;
    setLoadAttempt((attempt) => attempt + 1);
  }

  /** The photo is saved whether or not this page is still open, so the rest of the app must know. */
  async function takePhotoResult(avatarUrl: string | null, isSameSession: () => boolean) {
    if (isMountedRef.current) {
      photoChangedRef.current = true;
      // A description of the old photo does not describe the new one; the server clears it too.
      show({ ...formRef.current, avatarAlt: '' }, { ...baselineRef.current, avatarAlt: '' });
      setAvatarUri(avatarUrl);
      if (latestUserRef.current && isSameSession()) {
        await shareUser({ ...latestUserRef.current, avatar_url: avatarUrl, avatar_alt: null });
      }
      return;
    }
    // Once closed, this page's copy of the member may be older than the app's: ask instead.
    const fresh = isSameSession() ? await getMe().catch(() => null) : null;
    if (fresh && isSameSession()) await shareUser(fresh.data);
  }

  async function pickPhoto() {
    if (!isMountedRef.current || photoInFlightRef.current || saveInFlightRef.current) return;
    photoInFlightRef.current = true;
    setPhotoBusy(true);
    const isSameSession = captureSessionGuard();

    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.85,
        allowsMultipleSelection: false,
        // The server keeps a centred square, which can cut a face off a tall photo.
        allowsEditing: true,
        aspect: [1, 1],
      });
      if (!isMountedRef.current || result.canceled || !result.assets?.[0]?.uri) return;

      const prepared = await prepareImageForUpload(result.assets[0], { convertUnsupportedFormats: true });
      if (!isMountedRef.current) return;
      const response = await updateAvatar(prepared.uri);
      await takePhotoResult(withImageVersion(response.data.avatar_url), isSameSession);
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast({ title: t('edit.photoUpdated'), description: t('edit.photoUpdatedMessage'), variant: 'success' });
    } catch (error) {
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('uploadFailed'), description: describeApiError(error, t('uploadFailedMessage')), variant: 'danger' });
    } finally {
      photoInFlightRef.current = false;
      if (isMountedRef.current) setPhotoBusy(false);
    }
  }

  async function removePhoto() {
    if (!isMountedRef.current || photoInFlightRef.current || saveInFlightRef.current) return;
    photoInFlightRef.current = true;
    setPhotoBusy(true);
    const isSameSession = captureSessionGuard();
    try {
      await updateProfile({ avatar_url: null });
      await takePhotoResult(null, isSameSession);
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast({ title: t('edit.photoRemoved'), variant: 'success' });
    } catch (error) {
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('edit.removePhotoFailed'), description: describeApiError(error, t('edit.tryAgain')), variant: 'danger' });
    } finally {
      photoInFlightRef.current = false;
      if (isMountedRef.current) setPhotoBusy(false);
    }
  }

  /** Only what the member changed is checked, so an old value never blocks another field. */
  function validate(draft: ProfileForm, changed: readonly Field[]): FieldErrors {
    const found: FieldErrors = {};
    const isEmptied = (field: Field) => changed.includes(field) && !draft[field].trim();
    if (isEmptied('organisationName')) found.organisationName = t('edit.organisationNameRequired');
    if (isEmptied('firstName')) found.firstName = t('edit.firstNameRequired');
    // The server keeps the old surname when it is sent an empty one.
    if (isEmptied('lastName')) found.lastName = t('edit.lastNameRequired');
    const bioOver = draft.bio.trim().length - LIMITS.bio;
    if (changed.includes('bio') && bioOver > 0) found.bio = t('edit.bioTooLong', { count: bioOver });
    if (changed.includes('phone') && draft.phone.trim() && draft.phone.replace(/\D/g, '').length < MIN_PHONE_DIGITS) {
      found.phone = t('edit.phoneInvalid');
    }
    return found;
  }

  function showErrors(found: FieldErrors) {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    setErrors(found);
    errorScroll.reveal(FIELDS, found);
    const first = FIELDS.map((field) => found[field]).find(Boolean);
    if (first) AccessibilityInfo.announceForAccessibility(first);
  }

  async function handleSave() {
    if (!isMountedRef.current || saveInFlightRef.current || photoInFlightRef.current || loadInFlightRef.current) return;
    // One look at the boxes for the check, the request and the comparison with the reply. The
    // drawn `form` can be a keystroke behind, and that keystroke would be dropped as "saved".
    const sent = formRef.current;
    const changed = FIELDS.filter((field) => differs(sent, baselineRef.current, field));
    if (changed.length === 0) return;
    const found = validate(sent, changed);
    if (Object.keys(found).length > 0) {
      showErrors(found);
      return;
    }

    const payload: UpdateProfilePayload = {};
    for (const field of changed) payload[PAYLOAD_KEYS[field]] = sent[field].trim() as never;
    if (payload.avatar_alt === '') payload.avatar_alt = null;

    setErrors({});
    saveInFlightRef.current = true;
    setSaving(true);
    const isSameSession = captureSessionGuard();
    try {
      const response = await updateProfile(payload);
      // Laid over the profile already held: the reply leaves out what only GET /users/me works
      // out, and losing `can_create_events` brought back a button some members must not have.
      const saved: User = { ...latestUserRef.current, ...response.data };
      if (isSameSession()) await shareUser(saved);
      if (!isMountedRef.current) return;

      const isAllSaved = adopt(saved, sent);
      const isNameRefused = (['first_name', 'last_name'] as const)
        .some((key) => key in payload && (saved[key] ?? '').trim() !== payload[key]);
      if (isNameRefused) {
        lockName();
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        showToast({ title: t('edit.nameNotChanged'), description: t('edit.nameLocked'), variant: 'warning' });
        return;
      }
      // Something typed while the save was on its way is still unsaved: stay on the page.
      if (!isAllSaved) return;

      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast({ title: t('edit.saved'), description: t('edit.savedMessage'), variant: 'success' });
      setHasSaved(true);
    } catch (error: unknown) {
      if (!isMountedRef.current) return;
      if (error instanceof ApiResponseError && error.status === 422 && error.field === 'phone') {
        showErrors({ phone: t('edit.phoneInvalid') });
        return;
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('edit.saveError'), description: describeApiError(error, t('edit.tryAgain')), variant: 'danger' });
    } finally {
      saveInFlightRef.current = false;
      if (isMountedRef.current) setSaving(false);
    }
  }

  const limitFor = (field: Field) => Math.max(LIMITS[field], baseline[field].length);
  const firstError = FIELDS.map((field) => errors[field]).find(Boolean);
  const bioLeft = LIMITS.bio - form.bio.length;
  const photoLabel = avatarUri ? t('changePhoto') : t('edit.addPhoto');
  const field = (name: Field) => ({
    value: form[name],
    onChangeText: (value: string) => edit(name, value),
    error: errors[name],
    editable: !saving,
    maxLength: limitFor(name),
    style: { color: theme.text },
    placeholderTextColor: theme.textMuted,
    containerClassName: '',
  });

  // The footer always gives the reason when Save cannot be pressed.
  const footer = firstError
    ? { title: t('edit.checkForm'), subtitle: firstError }
    : photoBusy
      ? { title: t('edit.photoBusy'), subtitle: t('edit.waitHint') }
      : isLoading
        ? { title: t('edit.loadingProfile'), subtitle: t('edit.waitHint') }
        : isDirty
          ? { title: t('edit.unsavedTitle'), subtitle: t('edit.unsavedHint') }
          : { title: t('edit.noChanges'), subtitle: t('edit.noChangesHint') };

  return (
    <SafeAreaView testID="edit-profile-screen" className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
      <AppTopBar title={t('edit.title')} backLabel={t('common:buttons.back')} fallbackHref="/(tabs)/profile" />
      {!isReady ? (
        <View className="flex-1 items-center justify-center" style={{ flex: 1, backgroundColor: theme.bg }}>
          {loadFailed ? (
            <EmptyState
              testID="profile-load-error"
              icon="cloud-offline-outline"
              title={t('edit.loadFailed')}
              subtitle={t('edit.loadFailedHint')}
              actionLabel={t('common:buttons.retry')}
              onAction={retryLoad}
            />
          ) : (
            <LoadingSpinner />
          )}
        </View>
      ) : (
        <KeyboardAvoidingView
          style={{ flex: 1, backgroundColor: theme.bg }}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <ScrollView
            ref={scrollRef}
            testID="edit-profile-scroll"
            style={{ flex: 1, backgroundColor: theme.bg }}
            contentContainerStyle={{ flexGrow: 1, padding: 16, paddingBottom: 32, gap: 12 }}
            keyboardShouldPersistTaps="handled"
          >
            <RefreshFailedNotice
              testID="profile-load-error"
              error={loadFailed ? t('edit.loadFailed') : null}
              onRetry={retryLoad}
              isRetrying={isLoading}
            />

            <HeroCard className="rounded-panel p-0">
              <HeroCard.Body className="gap-4 p-4">
                <NativePressable
                  testID="edit-profile-photo"
                  className="self-center rounded-panel-inner px-4 py-2"
                  contentClassName="items-center gap-2"
                  accessibilityLabel={photoLabel}
                  accessibilityState={{ disabled: photoBusy || saving, busy: photoBusy }}
                  disabled={photoBusy || saving}
                  onPress={() => { if (avatarUri) setPhotoSheetOpen(true); else void pickPhoto(); }}
                  feedback="highlight"
                >
                  <View>
                    <Avatar
                      large
                      decorative
                      uri={avatarUri}
                      name={(isOrganisation && form.organisationName) || `${form.firstName} ${form.lastName}`.trim() || t('myProfile')}
                      size={96}
                    />
                    <View
                      className="absolute -bottom-1 -right-1 h-9 w-9 items-center justify-center rounded-full border-2 bg-accent"
                      style={{ borderColor: theme.surface }}
                    >
                      {photoBusy ? <Spinner size="sm" color={accentForeground} /> : <AccentIcon name="camera-outline" size={18} />}
                    </View>
                  </View>
                  <Text className="text-center text-sm font-semibold" style={{ color: theme.text }}>
                    {photoBusy ? t('edit.photoBusy') : photoLabel}
                  </Text>
                </NativePressable>
                {avatarUri ? (
                  <View ref={errorScroll.anchor('avatarAlt')} collapsable={false}>
                    <Input
                      {...field('avatarAlt')}
                      editable={!saving && !photoBusy}
                      label={t('edit.photoDescription')}
                      helper={t('edit.photoDescriptionHint')}
                      testID="profile-photo-description"
                    />
                  </View>
                ) : null}
              </HeroCard.Body>
            </HeroCard>

            <HeroCard className="rounded-panel p-0">
              <HeroCard.Body className="gap-5 p-4">
                {isOrganisation ? (
                  <View ref={errorScroll.anchor('organisationName')} collapsable={false}>
                    <Input {...field('organisationName')} label={t('edit.organisationName')} autoCapitalize="words" autoComplete="off" />
                  </View>
                ) : null}

                {isNameLocked ? (
                  <View className="flex-row items-start gap-2" testID="profile-name-locked">
                    <Ionicons name="lock-closed-outline" size={18} color={theme.textSecondary} style={{ marginTop: 1 }} />
                    <Text className="min-w-0 flex-1 text-sm leading-5" style={{ color: theme.textSecondary }}>{t('edit.nameLocked')}</Text>
                  </View>
                ) : null}

                <View ref={errorScroll.anchor('firstName')} collapsable={false}>
                  <Input
                    {...field('firstName')}
                    editable={!saving && !isNameLocked}
                    label={t('edit.firstName')}
                    autoCapitalize="words"
                    autoComplete="given-name"
                    returnKeyType="next"
                    submitBehavior="submit"
                    onSubmitEditing={() => lastNameRef.current?.focus()}
                  />
                </View>

                <View ref={errorScroll.anchor('lastName')} collapsable={false}>
                  <Input
                    {...field('lastName')}
                    ref={lastNameRef}
                    editable={!saving && !isNameLocked}
                    label={t('edit.lastName')}
                    helper={t('edit.teamOnly')}
                    autoCapitalize="words"
                    autoComplete="family-name"
                    returnKeyType="next"
                    submitBehavior="submit"
                    onSubmitEditing={() => taglineRef.current?.focus()}
                  />
                </View>

                <View ref={errorScroll.anchor('tagline')} collapsable={false}>
                  <Input
                    {...field('tagline')}
                    ref={taglineRef}
                    label={t('edit.tagline')}
                    helper={t('edit.taglineHint')}
                    returnKeyType="next"
                    submitBehavior="submit"
                    onSubmitEditing={() => bioRef.current?.focus()}
                  />
                </View>

                <View ref={errorScroll.anchor('bio')} collapsable={false}>
                  <TextArea
                    {...field('bio')}
                    ref={bioRef}
                    // Grows with the bio, then scrolls, so a long one is not read through a slot.
                    inputClassName="h-auto min-h-40"
                    numberOfLines={14}
                    style={{ color: theme.text, maxHeight: 320 }}
                    selection={Platform.OS === 'android' && !bioFocused ? BIO_START : undefined}
                    onFocus={() => setBioFocused(true)}
                    label={t('edit.aboutYou')}
                    placeholder={t('edit.aboutPlaceholder')}
                    helper={bioLeft < 0
                      ? t('edit.bioTooLong', { count: -bioLeft })
                      : bioLeft <= BIO_COUNTDOWN_FROM ? t('edit.bioHint', { count: bioLeft }) : undefined}
                  />
                </View>

                <View ref={errorScroll.anchor('location')} collapsable={false}>
                  <Input
                    {...field('location')}
                    label={t('edit.location')}
                    placeholder={t('edit.locationPlaceholder')}
                    helper={t('edit.locationHint')}
                    autoCapitalize="words"
                    returnKeyType="next"
                    submitBehavior="submit"
                    onSubmitEditing={() => phoneRef.current?.focus()}
                  />
                </View>

                <View ref={errorScroll.anchor('phone')} collapsable={false}>
                  <Input
                    {...field('phone')}
                    ref={phoneRef}
                    label={t('edit.phoneOptional')}
                    placeholder={t('edit.phonePlaceholder')}
                    helper={t('edit.teamOnly')}
                    keyboardType="phone-pad"
                    autoComplete="tel"
                  />
                </View>
              </HeroCard.Body>
            </HeroCard>
          </ScrollView>

          <FormActionFooter
            title={footer.title}
            subtitle={footer.subtitle}
            submitLabel={saving ? t('edit.saving') : t('edit.saveChanges')}
            isSubmitting={saving}
            isDisabled={!isDirty || isLoading || photoBusy}
            onSubmit={() => void handleSave()}
          />
        </KeyboardAvoidingView>
      )}
      <ActionSheet
        visible={photoSheetOpen}
        onClose={() => setPhotoSheetOpen(false)}
        title={t('changePhoto')}
        actions={[
          { label: t('edit.choosePhoto'), icon: 'image-outline', onPress: () => void pickPhoto() },
          {
            label: t('edit.removePhoto'),
            icon: 'trash-outline',
            destructive: true,
            onPress: () => confirm({
              title: t('edit.removePhotoTitle'),
              message: t('edit.removePhotoMessage'),
              confirmLabel: t('edit.removePhoto'),
              cancelLabel: t('common:buttons.cancel'),
              variant: 'danger',
              onConfirm: () => void removePhoto(),
            }),
          },
        ]}
      />
      {confirmDialog}
    </SafeAreaView>
  );
}

function withImageVersion(url: string): string {
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}v=${Date.now()}`;
}

function EditProfileScreen() {
  return (
    <ModalErrorBoundary>
      <EditProfileScreenInner />
    </ModalErrorBoundary>
  );
}

function EditProfileRoute() {
  const { user } = useAuth();
  const { tenant } = useTenant();
  // A session that ends while the page is open must not start it again for nobody.
  if (!user) return null;
  return <EditProfileScreen key={`${tenant?.id ?? tenant?.slug ?? 'tenant'}:${user.id}`} />;
}

export default withRouteGate(EditProfileRoute, 'edit-profile');
