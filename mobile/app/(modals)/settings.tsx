// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, type Href } from 'expo-router';
import Constants from 'expo-constants';
import { ListGroup, Text } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { Ionicons } from '@/components/ui/Icon';
import * as Haptics from '@/lib/haptics';
import { api } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import { saveAccountLanguage, saveUserPreferences } from '@/lib/api/settings';
import { getTwoFactorStatus, type TwoFactorStatus } from '@/lib/api/twoFactor';
import type { User } from '@/lib/api/auth';
import { useApi } from '@/lib/hooks/useApi';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useAuth } from '@/lib/hooks/useAuth';
import { useTheme, useThemeController } from '@/lib/hooks/useTheme';
import type { ThemeMode } from '@/lib/theme/themeStore';
import { API_V2, IDENTITY_VERIFICATION_AVAILABLE_IN_APP } from '@/lib/constants';
import { SUPPORTED_LANGUAGES, changeLanguage } from '@/lib/i18n';
import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import ChoiceChips from '@/components/ui/ChoiceChips';
import ErrorState from '@/components/ui/ErrorState';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import SourceRepositoryLink from '@/components/SourceRepositoryLink';
import { ChoiceRow, InfoRow, LinkRow, SettingsSection, SwitchRow } from '@/components/settings/SettingsList';
import {
  biometricCapability,
  biometricFailureKey,
  isBiometricLockEnabled,
  setBiometricLockEnabled,
} from '@/lib/biometricLock';
import { scheduleDevMessagePush } from '@/lib/notifications';
import { withRouteGate } from '@/components/withRouteGate';

type PrivacyVisibility = 'public' | 'members' | 'connections';
const VISIBILITIES: readonly PrivacyVisibility[] = ['public', 'members', 'connections'];
const THEME_MODES: readonly ThemeMode[] = ['system', 'light', 'dark'];

interface PrivacyPrefs {
  privacy_profile: PrivacyVisibility;
  privacy_search: boolean;
}

interface PreferencesResponse {
  privacy: PrivacyPrefs;
  feed?: { prefers_chronological?: boolean };
}

/** Each language named in itself: the one label every speaker can read. */
const LANGUAGE_LABELS: Record<string, string> = {
  en: 'English',
  ga: 'Gaeilge',
  de: 'Deutsch',
  fr: 'Français',
  it: 'Italiano',
  pt: 'Português',
  es: 'Español',
};

function getPreferences(): Promise<{ data: PreferencesResponse }> {
  return api.get<{ data: PreferencesResponse }>(`${API_V2}/users/me/preferences`);
}

function savePrivacyPrefs(prefs: PrivacyPrefs): Promise<void> {
  return api.put<void>(`${API_V2}/users/me/preferences`, { privacy: prefs });
}

function SettingsScreen() {
  const { t, i18n } = useTranslation(['settings', 'common']);
  const currentLanguage = (i18n?.language ?? 'en').split('-')[0];
  const [choosingLanguage, setChoosingLanguage] = useState(false);
  const { user, refreshUser } = useAuth();
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const { mode: themeMode, setMode: setThemeMode } = useThemeController();
  const { hasModule } = useTenant();

  function selectThemeMode(nextMode: ThemeMode) {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setThemeMode(nextMode);
  }

  /**
   * The app changes at once. The account is told as well, because the server writes emails
   * and notifications in the language IT holds: until 28 Dec 2026 a member could read the
   * app in Irish and still be written to in English.
   */
  async function selectLanguage(code: string) {
    if (code === currentLanguage) return;
    void Haptics.selectionAsync();
    await changeLanguage(code);
    try {
      await saveAccountLanguage(code);
    } catch {
      // A community may not offer every language the app has. The app keeps the choice.
      if (isMountedRef.current) showToast({ title: t('language.accountNotChanged'), variant: 'warning' });
    }
  }

  function open(route: string) {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    router.push(route as Href);
  }

  /*
    Journey 1.6 — unlocking the app with a fingerprint. Kept entirely on the device: the
    switch is only offered when the phone has biometrics enrolled, and turning it ON has
    to pass the check first, so nobody can enable a lock they cannot then satisfy.
  */
  const [biometricUsable, setBiometricUsable] = useState(false);
  const [biometricLockOn, setBiometricLockOn] = useState(false);
  const [biometricBusy, setBiometricBusy] = useState(false);
  const biometricInFlight = useRef(false);
  const isMountedRef = useRef(true);
  /*
    Read from the module flag rather than from storage, and kept in step by subscribing:
    `lib/haptics.ts` is called from render callbacks and plain functions all over the app,
    so the flag is the source of truth and this switch is a view of it.
  */
  const [hapticsOn, setHapticsOn] = useState(() => Haptics.hapticsEnabled());
  useEffect(() => Haptics.subscribeToHaptics(setHapticsOn), []);
  useEffect(() => {
    isMountedRef.current = true;
    return () => { isMountedRef.current = false; };
  }, []);
  const toggleHaptics = useCallback(async () => {
    const next = !Haptics.hapticsEnabled();
    // Fire BEFORE switching off, so turning it on confirms itself and turning it off is
    // the last thing the member feels.
    if (next) await Haptics.setHapticsEnabled(true);
    await Haptics.selectionAsync();
    if (!next) await Haptics.setHapticsEnabled(false);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [capability, enabled] = await Promise.all([
        biometricCapability(),
        // Do not display an unreadable security setting as disabled.
        isBiometricLockEnabled().catch(() => null),
      ]);
      if (cancelled) return;
      setBiometricUsable(enabled !== null && (capability.usable || enabled));
      if (enabled !== null) setBiometricLockOn(enabled);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function toggleBiometricLock() {
    if (biometricInFlight.current) return;
    biometricInFlight.current = true;
    const next = !biometricLockOn;
    setBiometricBusy(true);
    try {
      const result = await setBiometricLockEnabled(next, t('biometricLock.prompt'));
      if (!isMountedRef.current) return;
      if (!result.ok) {
        // Say which of the phone's answers it was, rather than a generic failure.
        showToast({
          title: t(`biometricLock.errors.${biometricFailureKey(result.reason ?? 'failed')}`),
          variant: result.reason === 'cancelled' ? 'warning' : 'danger',
        });
        return;
      }
      setBiometricLockOn(next);
    } finally {
      biometricInFlight.current = false;
      if (isMountedRef.current) setBiometricBusy(false);
    }
  }

  /*
    Two-factor authentication (November 2026). Read on every visit, because the member may
    have just turned it on in the screen this row opens. `null` means "not known": the row
    still shows, with a neutral description, rather than claiming on or off.
  */
  const [twoFactor, setTwoFactor] = useState<TwoFactorStatus | null>(null);
  // Back from the screen the row opens, the old answer may be the wrong one: the row said
  // "Off" beside "now on" until the status answered (7 November 2026). Only that screen
  // can change it, so only that return forgets it; any other keeps the row steady.
  const returningFromTwoFactor = useRef(false);
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      if (returningFromTwoFactor.current) {
        returningFromTwoFactor.current = false;
        setTwoFactor(null);
      }
      void getTwoFactorStatus()
        .then((next) => { if (!cancelled) setTwoFactor(next); })
        .catch(() => { if (!cancelled) setTwoFactor(null); });
      return () => { cancelled = true; };
    }, []),
  );
  const showTwoFactorRow = !(twoFactor && !twoFactor.enabled && !twoFactor.enrollment_allowed);

  const { data: preferencesData, isLoading: isLoadingPreferences, error: preferencesError, refresh: refreshPreferences } = useApi(() => getPreferences());
  const [privacyPrefs, setPrivacyPrefs] = useState<PrivacyPrefs | null>(null);
  const [latestFirst, setLatestFirst] = useState<boolean | null>(null);
  const [savingPrivacy, setSavingPrivacy] = useState(false);
  const [savingFeed, setSavingFeed] = useState(false);
  // A disabled prop is one render behind a tap; this ref closes that window.
  const privacyWriteInFlight = useRef(false);
  const constants = Constants as typeof Constants & { default?: typeof Constants };
  const appVersion = Constants.expoConfig?.version ?? constants.default?.expoConfig?.version ?? t('unknownVersion');

  const currentPrivacy = privacyPrefs ?? preferencesData?.data?.privacy ?? null;
  const currentLatestFirst = latestFirst ?? preferencesData?.data?.feed?.prefers_chronological ?? false;

  async function toggleLatestFirst() {
    if (savingFeed) return;
    const next = !currentLatestFirst;
    setLatestFirst(next);
    setSavingFeed(true);
    try {
      await saveUserPreferences({ feed: { prefers_chronological: next } });
      // The home feed reads this from the signed-in member.
      if (user) refreshUser({ ...user, prefers_chronological_feed: next } as User);
    } catch (err) {
      if (!isMountedRef.current) return;
      setLatestFirst(!next);
      showToast({ title: t('common:errors.generic'), description: describeApiError(err, t('saveError')), variant: 'danger' });
    } finally {
      if (isMountedRef.current) setSavingFeed(false);
    }
  }

  async function updatePrivacy(nextPrefs: PrivacyPrefs) {
    if (!currentPrivacy || privacyWriteInFlight.current) return;
    privacyWriteInFlight.current = true;
    setPrivacyPrefs(nextPrefs);
    setSavingPrivacy(true);
    try {
      await savePrivacyPrefs(nextPrefs);
    } catch (err) {
      if (!isMountedRef.current) return;
      setPrivacyPrefs(currentPrivacy);
      showToast({ title: t('common:errors.generic'), description: describeApiError(err, t('privacy.saveError')), variant: 'danger' });
    } finally {
      privacyWriteInFlight.current = false;
      if (isMountedRef.current) setSavingPrivacy(false);
    }
  }

  const privacyDisabled = isLoadingPreferences || savingPrivacy || !currentPrivacy;

  return (
    <ModalErrorBoundary>
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        <AppTopBar title={t('title')} backLabel={t('common:buttons.back')} fallbackHref="/(tabs)/profile" />
        <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40, gap: 20 }}>
          <SettingsSection title={t('account')}>
            <LinkRow label={t('editProfile')} icon="create-outline" tone={primary} onPress={() => open('/(modals)/edit-profile')} />
            <LinkRow
              label={t('linkedAccounts.title')}
              description={t('linkedAccounts.settingsHint')}
              icon="people-circle-outline"
              tone={primary}
              onPress={() => open('/(modals)/settings-linked-accounts')}
            />
            {/*
              🔴 Absent, not disabled, while identity verification is off for Play's payments
              policy (IDENTITY_VERIFICATION_AVAILABLE_IN_APP): a row that opens a screen saying
              "you cannot do this here" advertises a paid feature the app may not sell.
            */}
            {IDENTITY_VERIFICATION_AVAILABLE_IN_APP ? (
              <LinkRow label={t('identity.page_title')} icon="id-card-outline" tone={primary} onPress={() => open('/(modals)/verify-identity')} />
            ) : null}
          </SettingsSection>

          <SettingsSection title={t('signInSecurity')}>
            <LinkRow label={t('changePassword')} icon="key-outline" tone={primary} onPress={() => open('/(modals)/change-password')} />
            {/*
              Absent when the community does not allow two-factor and the member does not have
              it. Turning it off and new backup codes stay on the website for now.
            */}
            {showTwoFactorRow ? (
              <LinkRow
                label={t('twoFactor.title')}
                description={twoFactor === null
                  ? t('twoFactor.settingsHint')
                  : twoFactor.enabled ? t('twoFactor.settingsHintOn') : t('twoFactor.settingsHintOff')}
                icon="shield-half-outline"
                tone={twoFactor?.enabled ? theme.success : primary}
                onPress={() => {
                  returningFromTwoFactor.current = true;
                  open('/(modals)/settings-two-factor');
                }}
              />
            ) : null}
            {/* Absent, not disabled, when the phone has nothing enrolled. */}
            {biometricUsable ? (
              <SwitchRow
                label={t('biometricLock.title')}
                description={t('biometricLock.hint')}
                value={biometricLockOn}
                onToggle={() => void toggleBiometricLock()}
                disabled={biometricBusy}
              />
            ) : null}
          </SettingsSection>

          <SettingsSection>
            <LinkRow
              label={t('notificationSettings.title')}
              description={t('notificationSettings.hint')}
              icon="notifications-outline"
              tone={primary}
              onPress={() => open('/(modals)/settings-notifications')}
              testID="settings-notifications-row"
            />
          </SettingsSection>

          <SettingsSection title={t('privacy.title')}>
            {preferencesError ? (
              <ErrorState subtitle={preferencesError} onRetry={refreshPreferences} isRetrying={isLoadingPreferences} testID="settings-privacy-error" />
            ) : null}
            {/* No choice is drawn as chosen until the server has said which one is. */}
            {!preferencesError ? (
              <ChoiceRow
                label={t('privacy.profileVisibility')}
                description={currentPrivacy ? t(`privacy.visibility.${currentPrivacy.privacy_profile}`) : undefined}
              >
                <ChoiceChips<PrivacyVisibility>
                  options={VISIBILITIES.map((value) => ({ value, label: t(`privacy.visibilityShort.${value}`), disabled: privacyDisabled }))}
                  selected={currentPrivacy?.privacy_profile}
                  onSelect={(value) => {
                    if (value && currentPrivacy) void updatePrivacy({ ...currentPrivacy, privacy_profile: value });
                  }}
                  testID="settings-visibility"
                />
              </ChoiceRow>
            ) : null}
            {!preferencesError ? (
              <SwitchRow
                label={t('privacy.searchIndexing')}
                value={currentPrivacy?.privacy_search ?? true}
                onToggle={() => {
                  if (currentPrivacy) void updatePrivacy({ ...currentPrivacy, privacy_search: !currentPrivacy.privacy_search });
                }}
                disabled={privacyDisabled}
              />
            ) : null}
            <LinkRow label={t('blockedUsers.title')} icon="ban-outline" tone={primary} onPress={() => open('/(modals)/settings-blocked-users')} />
            <LinkRow
              label={t('safeguarding.title')}
              description={t('safeguarding.settingsHint')}
              icon="shield-checkmark-outline"
              tone={primary}
              onPress={() => open('/(modals)/settings-safeguarding')}
            />
            <LinkRow label={t('dataExport.title')} icon="download-outline" tone={primary} onPress={() => open('/(modals)/settings-data-export')} />
          </SettingsSection>

          <SettingsSection title={t('appSection')}>
            <ChoiceRow label={t('appearance.title')}>
              <ChoiceChips<ThemeMode>
                options={THEME_MODES.map((value) => ({ value, label: t(`appearance.mode.${value}`) }))}
                selected={themeMode}
                onSelect={(value) => { if (value) selectThemeMode(value); }}
                testID="settings-theme"
              />
            </ChoiceRow>
            <ListGroup.Item
              onPress={() => setChoosingLanguage((shown) => !shown)}
              accessibilityRole="button"
              accessibilityLabel={`${t('language.title')}. ${LANGUAGE_LABELS[currentLanguage] ?? currentLanguage}`}
              accessibilityState={{ expanded: choosingLanguage }}
              className="active:opacity-60"
              testID="settings-language"
            >
              <ListGroup.ItemContent>
                <ListGroup.ItemTitle>{t('language.title')}</ListGroup.ItemTitle>
              </ListGroup.ItemContent>
              <ListGroup.ItemSuffix className="flex-row items-center gap-2">
                <Text className="text-sm text-muted-foreground">{LANGUAGE_LABELS[currentLanguage] ?? currentLanguage}</Text>
                <Ionicons name={choosingLanguage ? 'chevron-up-outline' : 'chevron-down-outline'} size={16} color={theme.textMuted} />
              </ListGroup.ItemSuffix>
            </ListGroup.Item>
            {choosingLanguage ? (
              <ChoiceRow label={t('language.choose')} description={t('language.hint')}>
                <ChoiceChips<string>
                  options={SUPPORTED_LANGUAGES.map((code) => ({ value: code, label: LANGUAGE_LABELS[code] ?? code }))}
                  selected={currentLanguage}
                  onSelect={(code) => { if (code) void selectLanguage(code); }}
                  testID="settings-language"
                />
              </ChoiceRow>
            ) : null}
            <LinkRow
              label={t('translation.title')}
              icon="language-outline"
              tone={primary}
              onPress={() => open('/(modals)/settings-translation')}
            />
            {hasModule('feed') && !preferencesError ? (
              <SwitchRow
                label={t('translation.latestFeed')}
                value={currentLatestFirst}
                onToggle={() => void toggleLatestFirst()}
                disabled={isLoadingPreferences || savingFeed || !preferencesData}
              />
            ) : null}
            <SwitchRow label={t('haptics.title')} value={hapticsOn} onToggle={() => void toggleHaptics()} />
          </SettingsSection>

          <SettingsSection title={t('about')}>
            <InfoRow label={t('version')} value={appVersion} />
            <InfoRow label={t('license')} value="AGPL-3.0-or-later" />
            {__DEV__ && (
              /*
                Development builds only (never in a store build). An emulator cannot receive a
                real push, so this schedules a local "new message" notification with the
                production data shape eight seconds out: kill the app, tap it, and the cold-start
                path a member's phone takes can be walked. Deliberately untranslated.
              */
              <HeroButton size="sm" variant="secondary" onPress={() => { void scheduleDevMessagePush('674'); }}>
                <HeroButton.Label>DEV: schedule a test message push (8 s)</HeroButton.Label>
              </HeroButton>
            )}
          </SettingsSection>

          {/*
            🔴 Google Play requires an app that lets people create an account to let them delete
            it in the app. Last and on its own; a mis-tap costs nothing, because the next screen
            needs the keyword AND the password.
          */}
          <SettingsSection>
            <LinkRow
              label={t('deleteAccount.title')}
              icon="trash-outline"
              tone={theme.error}
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                router.push('/(modals)/settings-delete-account' as Href);
              }}
            />
          </SettingsSection>

          <SourceRepositoryLink />
        </ScrollView>
      </SafeAreaView>
    </ModalErrorBoundary>
  );
}

function SettingsRoute() {
  const { user } = useAuth();
  const { tenant } = useTenant();
  return <SettingsScreen key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}`} />;
}

export default withRouteGate(SettingsRoute, 'settings');
