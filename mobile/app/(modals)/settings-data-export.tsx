// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import ErrorState from '@/components/ui/ErrorState';
import { formatDecimal } from '@/lib/utils/decimal';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Card as HeroCard, Text } from 'heroui-native';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { useTranslation } from 'react-i18next';

import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import ChoiceChips from '@/components/ui/ChoiceChips';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import SourceRepositoryLink from '@/components/SourceRepositoryLink';
import { getDataExportHistory, requestDataExport, type DataExportFormat, type DataExportHistoryRow } from '@/lib/api/settings';
import { useTheme } from '@/lib/hooks/useTheme';
import { useTenant } from '@/lib/hooks/useTenant';
import { dateLocale } from '@/lib/utils/dateLocale';
import { describeApiError } from '@/lib/api/describeApiError';
import { mutationIdempotencyKey } from '@/lib/utils/idempotencyKey';
import { useAuth } from '@/lib/hooks/useAuth';

const FORMATS: readonly DataExportFormat[] = ['json', 'zip'];

function formatBytes(bytes: number | null): string {
  if (!bytes) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = value < 10 && unit > 0 ? 1 : 0;
  return `${formatDecimal(value, digits, digits)} ${units[unit]}`;
}

function formatDate(value: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(dateLocale(), { dateStyle: 'medium', timeStyle: 'short' });
}

function SettingsDataExportScreen() {
  const { t } = useTranslation(['settings', 'common']);
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const [format, setFormat] = useState<DataExportFormat>('json');
  const [history, setHistory] = useState<DataExportHistoryRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRequesting, setIsRequesting] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const requestInFlight = useRef(false);
  const requestAttempt = useRef<{ format: DataExportFormat; key: string } | null>(null);
  const isMountedRef = useRef(true);
  const historyVersionRef = useRef(0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => { isMountedRef.current = false; historyVersionRef.current += 1; };
  }, []);

  const loadHistory = useCallback(async () => {
    if (!isMountedRef.current) return;
    const version = ++historyVersionRef.current;
    const isCurrent = () => isMountedRef.current && version === historyVersionRef.current;
    setIsLoading(true);
    setLoadError(null);
    try {
      const nextHistory = await getDataExportHistory();
      if (!isCurrent()) return;
      setHistory(nextHistory);
    } catch (err) {
      if (!isCurrent()) return;
      // 🔴 S3-15: once the toast faded the member was told "No exports yet", which is a
      // different and much more alarming statement than "we could not check".
      setLoadError(describeApiError(err, t('dataExport.loadError')));
    } finally {
      if (isCurrent()) setIsLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  async function handleRequest() {
    if (!isMountedRef.current || requestInFlight.current) return;
    requestInFlight.current = true;
    if (!requestAttempt.current || requestAttempt.current.format !== format) {
      requestAttempt.current = { format, key: mutationIdempotencyKey('mobile-data-export') };
    }
    setIsRequesting(true);
    try {
      await requestDataExport(format, requestAttempt.current.key, { isActive: () => isMountedRef.current });
      if (!isMountedRef.current) return;
      requestAttempt.current = null;
      showToast({ title: t('dataExport.downloaded'), description: t('dataExport.downloadedBody'), variant: 'success' });
      await loadHistory();
    } catch (err) {
      if (!isMountedRef.current) return;
      showToast({ title: t('common:errors.generic'), description: describeApiError(err, t('dataExport.requestError')), variant: 'danger' });
    } finally {
      requestInFlight.current = false;
      if (isMountedRef.current) setIsRequesting(false);
    }
  }

  return (
    <ModalErrorBoundary>
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        <AppTopBar title={t('dataExport.title')} backLabel={t('common:buttons.back')} fallbackHref="/(modals)/settings" />
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40, gap: 12 }}>
          <HeroCard className="rounded-panel p-0">
            <HeroCard.Body className="gap-3 p-4">
              <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('dataExport.intro')}</Text>
              <ChoiceChips<DataExportFormat>
                label={t('dataExport.format.label')}
                options={FORMATS.map((value) => ({ value, label: t(`dataExport.format.${value}`), disabled: isRequesting }))}
                selected={format}
                onSelect={(value) => { if (value) setFormat(value); }}
                testID="export-format"
              />
              <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t(`dataExport.format.${format}Help`)}</Text>
              <HeroButton onPress={handleRequest} isDisabled={isRequesting}>
                <HeroButton.Label>{isRequesting ? t('dataExport.requesting') : t('dataExport.requestButton')}</HeroButton.Label>
              </HeroButton>
              <Text className="text-xs leading-4" style={{ color: theme.textSecondary }}>{t('dataExport.warning')}</Text>
            </HeroCard.Body>
          </HeroCard>

          <HeroCard className="rounded-panel p-0">
            <HeroCard.Body className="gap-2 p-4">
              <Text accessibilityRole="header" className="text-base font-bold" style={{ color: theme.text }}>{t('dataExport.history.title')}</Text>
              {isLoading ? (
                <LoadingSpinner />
              ) : loadError ? (
                <ErrorState subtitle={loadError} onRetry={() => void loadHistory()} isRetrying={isLoading} testID="data-export-history-error" />
              ) : history.length === 0 ? (
                <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('dataExport.history.empty')}</Text>
              ) : (
                history.map((row) => (
                  <View key={row.id} testID={`export-${row.id}`} className="flex-row flex-wrap items-center justify-between gap-x-3 py-1">
                    <Text className="text-sm" style={{ color: theme.text }}>{formatDate(row.requested_at)}</Text>
                    <Text className="text-xs" style={{ color: theme.textMuted }}>
                      {[row.format.toUpperCase(), formatBytes(row.file_size_bytes)].filter(Boolean).join(' · ')}
                    </Text>
                  </View>
                ))
              )}
            </HeroCard.Body>
          </HeroCard>

          <SourceRepositoryLink />
        </ScrollView>
      </SafeAreaView>
    </ModalErrorBoundary>
  );
}

export default function SettingsDataExportRoute() {
  const { user } = useAuth();
  const { tenant } = useTenant();
  return <SettingsDataExportScreen key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}`} />;
}
