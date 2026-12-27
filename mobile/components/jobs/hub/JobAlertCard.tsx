// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, View } from 'react-native';
import { Card as HeroCard } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { dayOfInstant } from '@/components/jobs/hub/applicationAnswer';
import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { Chip } from '@/components/ui/StatusChip';
import type { JobAlert } from '@/lib/api/jobs';
import { useTheme } from '@/lib/hooks/useTheme';

function alertFacts(alert: JobAlert, t: (key: string) => string): string[] {
  return [
    alert.keywords?.trim(),
    alert.categories?.trim(),
    alert.location?.trim(),
    alert.type ? t(`filters.type.${alert.type}`) : null,
    alert.commitment ? t(`filters.commitment.${alert.commitment}`) : null,
    alert.is_remote_only ? t('card.remote') : null,
  ].filter((fact): fact is string => Boolean(fact));
}

/** What the member asked for first is what they know the alert by. */
export function alertName(alert: JobAlert, t: (key: string) => string): string {
  return alertFacts(alert, t)[0] ?? t('alerts.anyMatch');
}

interface JobAlertCardProps {
  alert: JobAlert;
  name: string;
  isBusy: boolean;
  onToggle: () => void;
  onDelete: () => void;
}

export default function JobAlertCard({ alert, name, isBusy, onToggle, onDelete }: JobAlertCardProps) {
  const { t } = useTranslation('jobs');
  const theme = useTheme();
  const rest = alertFacts(alert, t).slice(1).join(' · ');
  const toggleLabel = t(alert.is_active ? 'alerts.pause' : 'alerts.resume');
  const lastSent = alert.last_notified_at ? dayOfInstant(alert.last_notified_at) : null;

  return (
    <HeroCard
      variant="default"
      className="mb-2 rounded-panel p-0"
      style={{ borderWidth: 1, borderColor: theme.borderSubtle }}
      testID={`job-alert-${alert.id}`}
    >
      <View className="gap-1 p-3">
        <View className="flex-row flex-wrap items-start justify-between gap-2">
          <Text className="min-w-0 shrink text-base font-bold leading-6" style={{ color: theme.text }}>{name}</Text>
          <Chip size="sm" variant="soft" color={alert.is_active ? 'success' : 'warning'}>
            <Chip.Label style={{ color: alert.is_active ? theme.success : theme.warning }}>
              {t(alert.is_active ? 'alerts.active' : 'alerts.paused')}
            </Chip.Label>
          </Chip>
        </View>
        {rest ? <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{rest}</Text> : null}
        <Text className="text-xs leading-4" style={{ color: theme.textSecondary }}>
          {lastSent ? t('alerts.lastNotified', { date: lastSent }) : t('alerts.noMatches')}
        </Text>
        <View className="flex-row flex-wrap gap-2 pt-2">
          <HeroButton
            size="sm"
            variant="secondary"
            testID={`job-alert-toggle-${alert.id}`}
            accessibilityLabel={`${toggleLabel}: ${name}`}
            isDisabled={isBusy}
            onPress={onToggle}
            style={{ minHeight: 48 }}
          >
            <Ionicons name={alert.is_active ? 'pause-outline' : 'play-outline'} size={15} color={theme.textMuted} />
            <HeroButton.Label>{toggleLabel}</HeroButton.Label>
          </HeroButton>
          <HeroButton
            size="sm"
            variant="danger-soft"
            testID={`job-alert-delete-${alert.id}`}
            accessibilityLabel={`${t('alerts.delete')}: ${name}`}
            isDisabled={isBusy}
            onPress={onDelete}
            style={{ minHeight: 48 }}
          >
            <HeroButton.Label>{t('alerts.delete')}</HeroButton.Label>
          </HeroButton>
        </View>
      </View>
    </HeroCard>
  );
}
