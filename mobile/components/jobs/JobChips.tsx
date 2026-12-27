// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useTranslation } from 'react-i18next';

import { Chip } from '@/components/ui/StatusChip';
import { useTheme } from '@/lib/hooks/useTheme';
import { applicationStatusLabel, jobState, jobStateLabel, JOB_STATE_TONE, statusTone, type JobTone } from '@/lib/jobs/state';
import { useReadableAccent } from '@/lib/theme/accentForeground';

function ToneChip({ label, tone, testID }: { label: string; tone: JobTone; testID?: string }) {
  const theme = useTheme();
  const accent = useReadableAccent();
  const wordColours: Record<JobTone, string> = {
    success: theme.success, warning: theme.warning, danger: theme.error, accent, default: theme.textSecondary,
  };
  const wordColour = wordColours[tone];
  return (
    <Chip size="sm" variant={tone === 'default' ? 'secondary' : 'soft'} color={tone} testID={testID}>
      <Chip.Label style={{ color: wordColour }}>{label}</Chip.Label>
    </Chip>
  );
}

/** Where the job stands: Live, Draft, Waiting for approval, Not approved, Closed, Filled, Expired. */
export function JobStateChip({ job }: { job: Parameters<typeof jobState>[0] }) {
  const { t } = useTranslation('jobs');
  const state = jobState(job);
  return <ToneChip label={jobStateLabel(state, t)} tone={JOB_STATE_TONE[state]} testID="job-state" />;
}

/** The status of an application, in words. `label` replaces them, for an interview or an offer. */
export function JobStatusChip({ status, label }: { status: string; label?: string }) {
  const { t } = useTranslation('jobs');
  return <ToneChip label={label ?? applicationStatusLabel(status, t)} tone={statusTone(status)} testID="job-status" />;
}
