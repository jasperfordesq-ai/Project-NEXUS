// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';

import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import ChoiceChips from '@/components/ui/ChoiceChips';
import ErrorState from '@/components/ui/ErrorState';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import SourceRepositoryLink from '@/components/SourceRepositoryLink';
import { ChoiceRow, SettingsSection, SwitchRow } from '@/components/settings/SettingsList';
import { SUPPORTED_LANGUAGES } from '@/lib/i18n';
import { getUserPreferences, saveUserPreferences, type UserPreferences } from '@/lib/api/settings';
import { useTenant } from '@/lib/hooks/useTenant';
import { useAuth } from '@/lib/hooks/useAuth';
import { describeApiError } from '@/lib/api/describeApiError';

interface Choices {
  autoTranslate: boolean;
  /** A language picked on the website may be one the app does not offer; it is left alone. */
  target: string;
}

/** Each change is saved as it is made. */
function SettingsTranslationScreen() {
  const { t, i18n } = useTranslation(['settings', 'common']);
  const translate = useRef(t);
  translate.current = t;
  const { show: showToast } = useAppToast();
  const appLanguage = (i18n.resolvedLanguage || i18n.language || 'en').slice(0, 2);
  const [choices, setChoices] = useState<Choices | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const saveInFlight = useRef(false);
  const isMountedRef = useRef(true);
  const loadVersionRef = useRef(0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => { isMountedRef.current = false; loadVersionRef.current += 1; };
  }, []);

  const load = useCallback(async () => {
    const version = ++loadVersionRef.current;
    const isCurrent = () => isMountedRef.current && version === loadVersionRef.current;
    setIsLoading(true);
    setLoadError(null);
    try {
      const { translation } = await getUserPreferences();
      if (!isCurrent()) return;
      setChoices({
        autoTranslate: Boolean(translation?.auto_translate_ugc),
        target: translation?.auto_translate_target_locale || appLanguage,
      });
    } catch (err) {
      // 🔴 S3-16: never draw the defaults after a failed load. One tap would then save them
      // over what the member had actually chosen.
      if (isCurrent()) setLoadError(describeApiError(err, translate.current('translation.loadError')));
    } finally {
      if (isCurrent()) setIsLoading(false);
    }
  }, [appLanguage]);

  useEffect(() => { void load(); }, [load]);

  async function save(next: Choices, translation: NonNullable<UserPreferences['translation']>) {
    if (!choices || saveInFlight.current) return;
    const before = choices;
    saveInFlight.current = true;
    setChoices(next);
    setIsSaving(true);
    try {
      // Only what changed, so nothing else the account holds is written over.
      await saveUserPreferences({ translation });
    } catch (err) {
      if (!isMountedRef.current) return;
      setChoices(before);
      showToast({ title: t('common:errors.generic'), description: describeApiError(err, t('translation.saveError')), variant: 'danger' });
    } finally {
      saveInFlight.current = false;
      if (isMountedRef.current) setIsSaving(false);
    }
  }

  return (
    <ModalErrorBoundary>
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        <AppTopBar title={t('translation.title')} backLabel={t('common:buttons.back')} fallbackHref="/(modals)/settings" />
        <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40, gap: 12 }}>
          {isLoading ? (
            <LoadingSpinner />
          ) : loadError || !choices ? (
            <ErrorState subtitle={loadError ?? undefined} onRetry={() => void load()} isRetrying={isLoading} testID="translation-settings-error" />
          ) : (
            <SettingsSection>
              <SwitchRow
                label={t('translation.autoTranslate')}
                description={t('translation.autoTranslateHint')}
                value={choices.autoTranslate}
                onToggle={() => {
                  const autoTranslate = !choices.autoTranslate;
                  void save(
                    { ...choices, autoTranslate },
                    autoTranslate
                      ? { auto_translate_ugc: true, auto_translate_target_locale: choices.target }
                      : { auto_translate_ugc: false },
                  );
                }}
                disabled={isSaving}
              />
              {choices.autoTranslate ? (
                <ChoiceRow label={t('translation.targetLocale')}>
                  <ChoiceChips<string>
                    options={SUPPORTED_LANGUAGES.map((value) => ({ value, label: t(`translation.locales.${value}`), disabled: isSaving }))}
                    selected={choices.target}
                    onSelect={(target) => {
                      if (target) void save({ ...choices, target }, { auto_translate_target_locale: target });
                    }}
                    testID="translation-target"
                  />
                </ChoiceRow>
              ) : null}
            </SettingsSection>
          )}

          <SourceRepositoryLink />
        </ScrollView>
      </SafeAreaView>
    </ModalErrorBoundary>
  );
}

export default function SettingsTranslationRoute() {
  const { user } = useAuth();
  const { tenant } = useTenant();
  return <SettingsTranslationScreen key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}`} />;
}
