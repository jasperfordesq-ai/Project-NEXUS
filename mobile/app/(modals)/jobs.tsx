// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useState, type ReactElement } from 'react';
import { View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import AlertsPanel from '@/components/jobs/hub/AlertsPanel';
import ApplicationsPanel from '@/components/jobs/hub/ApplicationsPanel';
import BrowsePanel from '@/components/jobs/hub/BrowsePanel';
import { openNewJob } from '@/components/jobs/hub/JobListView';
import MyJobsPanel from '@/components/jobs/hub/MyJobsPanel';
import SavedPanel from '@/components/jobs/hub/SavedPanel';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import AppTopBar from '@/components/ui/AppTopBar';
import { Choice, ChoiceStrip } from '@/components/ui/ChoiceStrip';
import { withRouteGate } from '@/components/withRouteGate';
import { useAuth } from '@/lib/hooks/useAuth';
import { useParamTab } from '@/lib/hooks/useParamTab';
import { useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { useJobSettings } from '@/lib/jobs/settings';

const TABS = ['browse', 'myApplications', 'myPostings', 'saved', 'alerts'] as const;
type JobsTab = (typeof TABS)[number];

/** Every spelling a link might use. An unknown one leaves the member where they are. */
const TAB_IN_LINK: Record<string, JobsTab> = {
  browse: 'browse',
  applications: 'myApplications',
  myApplications: 'myApplications',
  'my-applications': 'myApplications',
  postings: 'myPostings',
  myPostings: 'myPostings',
  'my-postings': 'myPostings',
  saved: 'saved',
  alerts: 'alerts',
  'job-alerts': 'alerts',
};
const resolveJobsTab = (raw: string | undefined): JobsTab | null => TAB_IN_LINK[raw ?? ''] ?? null;

function JobsScreen() {
  const { t } = useTranslation(['jobs', 'common']);
  const theme = useTheme();
  const settings = useJobSettings();
  const params = useLocalSearchParams<{ view?: string | string[]; tab?: string | string[] }>();
  const [chosen, setTab] = useParamTab<JobsTab>(params.view ?? params.tab, resolveJobsTab, 'browse');

  // The community can switch these off.
  const offered: Record<JobsTab, boolean> = {
    browse: true, myApplications: true, myPostings: settings.myJobsTab, saved: settings.savedTab, alerts: settings.alerts,
  };
  const tabs = TABS.filter((tab) => offered[tab]);
  const tab = offered[chosen] ? chosen : 'browse';

  // A tab is drawn when it is first opened, then kept: its search, rows and place are still there.
  const [opened, setOpened] = useState<JobsTab[]>([tab]);
  if (!opened.includes(tab)) setOpened([...opened, tab]);

  const browse = () => setTab('browse');
  const panels: Record<JobsTab, (isShown: boolean) => ReactElement> = {
    browse: (isShown) => <BrowsePanel isShown={isShown} />,
    myApplications: (isShown) => <ApplicationsPanel isShown={isShown} onBrowse={browse} />,
    myPostings: (isShown) => <MyJobsPanel isShown={isShown} />,
    saved: (isShown) => <SavedPanel isShown={isShown} onBrowse={browse} />,
    alerts: (isShown) => <AlertsPanel isShown={isShown} />,
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.bg }}>
      <AppTopBar
        title={t('title')}
        backLabel={t('common:back')}
        fallbackHref="/(tabs)/profile"
        rightAction={{ accessibilityLabel: t('createJob'), icon: 'add-outline', onPress: openNewJob }}
      />
      <View className="pb-2">
        <ChoiceStrip label={t('title')}>
          {tabs.map((value) => (
            <Choice key={value} testID={`jobs-tab-${value}`} label={t(`tabs.${value}`)} selected={value === tab} onPress={() => setTab(value)} />
          ))}
        </ChoiceStrip>
      </View>
      {tabs.filter((value) => opened.includes(value)).map((value) => (
        <View key={value} style={value === tab ? { flex: 1 } : { display: 'none' }}>{panels[value](value === tab)}</View>
      ))}
    </SafeAreaView>
  );
}

function JobsRoute() {
  const { user } = useAuth();
  const { tenant } = useTenant();
  // Another member or community starts afresh: no draft, filter or late answer is carried over.
  const identityKey = `${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}`;
  return <ModalErrorBoundary><JobsScreen key={identityKey} /></ModalErrorBoundary>;
}

export default withRouteGate(JobsRoute, 'jobs');
