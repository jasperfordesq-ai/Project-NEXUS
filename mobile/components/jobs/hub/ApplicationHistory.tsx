// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { dayOfInstant } from '@/components/jobs/hub/applicationAnswer';
import ErrorState from '@/components/ui/ErrorState';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { getJobApplicationHistory, type JobApplication } from '@/lib/api/jobs';
import { useApi } from '@/lib/hooks/useApi';
import { useTheme } from '@/lib/hooks/useTheme';
import { applicationStatusLabel } from '@/lib/jobs/state';

/** Each step the application took, with its day. Asked for when it is opened. */
export default function ApplicationHistory({ application }: { application: JobApplication }) {
  const { t } = useTranslation('jobs');
  const theme = useTheme();
  const { data, isLoading, error, refresh } = useApi(() => getJobApplicationHistory(application.id), [application.id, application.status]);

  if (error && !data) return <ErrorState subtitle={error} onRetry={refresh} isRetrying={isLoading} />;
  if (!data) return <LoadingSpinner />;
  if (data.data.length === 0) return <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('applications.historyEmpty')}</Text>;
  return (
    <View className="gap-2 border-l-2 pl-3" style={{ borderColor: theme.border }}>
      {data.data.map((step) => (
        <View key={step.id} accessible>
          <Text className="text-sm font-semibold" style={{ color: theme.text }}>{applicationStatusLabel(step.to_status, t)}</Text>
          <Text className="text-xs" style={{ color: theme.textSecondary }}>{dayOfInstant(step.changed_at)}</Text>
        </View>
      ))}
    </View>
  );
}
