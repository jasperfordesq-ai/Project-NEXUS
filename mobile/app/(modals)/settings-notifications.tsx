// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';

import type { User } from '@/lib/api/auth';
import { describeApiError } from '@/lib/api/describeApiError';
import {
  getNotificationSettings,
  saveActivityEmailFrequency,
  saveListingsEmailFrequency,
  saveNotificationPreferences,
  type ActivityEmailFrequency,
  type ListingsEmailFrequency,
  type NotificationPreferences,
} from '@/lib/api/notificationPreferences';
import { useApi } from '@/lib/hooks/useApi';
import { useAuth } from '@/lib/hooks/useAuth';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { isRouteAllowed } from '@/lib/navigation/routeRequirements';
import {
  isPushPermissionGranted,
  registerForPushNotifications,
  unregisterPushNotifications,
} from '@/lib/notifications';
import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import ChoiceChips from '@/components/ui/ChoiceChips';
import ErrorState from '@/components/ui/ErrorState';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import { ChoiceRow, LinkRow, SettingsSection, SwitchRow } from '@/components/settings/SettingsList';

type SwitchKey = keyof NotificationPreferences;

const ACTIVITY_FREQUENCIES: readonly ActivityEmailFrequency[] = ['off', 'instant', 'daily', 'monthly'];
const LISTINGS_FREQUENCIES: readonly ListingsEmailFrequency[] = ['default', 'weekly', 'monthly', 'off'];

/**
 * Switches wait this long and then go together. The server takes ten saves a minute and the
 * page has more switches than that, so one request per tap would refuse somebody turning
 * most of their emails off.
 */
export const SAVE_DELAY_MS = 600;

function NotificationSettingsScreen() {
  const { t } = useTranslation(['settings', 'common']);
  const primary = usePrimaryColor();
  const { show: showToast } = useAppToast();
  const { user } = useAuth();
  const { tenant, hasFeature, hasModule } = useTenant();
  const { data, isLoading, error, refresh } = useApi(() => getNotificationSettings());

  /** What the member changed here, over what the server sent. */
  const [changes, setChanges] = useState<Partial<NotificationPreferences>>({});
  const [activity, setActivity] = useState<ActivityEmailFrequency | null>(null);
  const [listings, setListings] = useState<ListingsEmailFrequency | null>(null);
  const [savingChoice, setSavingChoice] = useState(false);
  const [devicePushAllowed, setDevicePushAllowed] = useState(false);
  const [savingPush, setSavingPush] = useState(false);
  const pushInFlight = useRef(false);
  const unsaved = useRef<Partial<NotificationPreferences>>({});
  /** What the server has accepted from this page: a failed save goes back to this. */
  const accepted = useRef<Partial<NotificationPreferences>>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMounted = useRef(true);

  const saved = data?.preferences ?? null;
  const isOn = (key: SwitchKey): boolean => changes[key] ?? saved?.[key] ?? false;

  const reportFailure = useCallback((reason: unknown) => {
    if (!isMounted.current) return;
    showToast({ title: t('common:errors.generic'), description: describeApiError(reason, t('saveError')), variant: 'danger' });
  }, [showToast, t]);

  const saveNow = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const batch = unsaved.current;
    unsaved.current = {};
    if (Object.keys(batch).length === 0) return;
    try {
      await saveNotificationPreferences(batch);
      accepted.current = { ...accepted.current, ...batch };
    } catch (reason) {
      if (!isMounted.current) return;
      // Put back what was not saved, unless it has been switched again since.
      setChanges((current) => {
        const next = { ...current };
        for (const key of Object.keys(batch) as SwitchKey[]) {
          if (key in unsaved.current) continue;
          if (key in accepted.current) next[key] = accepted.current[key];
          else delete next[key];
        }
        return next;
      });
      reportFailure(reason);
    }
  }, [reportFailure]);

  const saveNowRef = useRef(saveNow);
  useEffect(() => { saveNowRef.current = saveNow; }, [saveNow]);
  useEffect(() => {
    isMounted.current = true;
    void isPushPermissionGranted().then((granted) => {
      if (isMounted.current) setDevicePushAllowed(granted);
    });
    return () => {
      isMounted.current = false;
      // Leaving straight after a tap must not lose it.
      void saveNowRef.current();
    };
  }, []);

  function toggle(key: SwitchKey) {
    if (!saved) return;
    const next = !isOn(key);
    setChanges((current) => ({ ...current, [key]: next }));
    unsaved.current = { ...unsaved.current, [key]: next };
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { void saveNow(); }, SAVE_DELAY_MS);
  }

  async function toggleDevicePush() {
    if (!saved || pushInFlight.current) return;
    pushInFlight.current = true;
    setSavingPush(true);
    try {
      if (isOn('push_enabled') && devicePushAllowed) {
        await saveNotificationPreferences({ push_enabled: false });
        await unregisterPushNotifications();
        if (!isMounted.current) return;
        setChanges((current) => ({ ...current, push_enabled: false }));
        setDevicePushAllowed(false);
        return;
      }

      const result = await registerForPushNotifications(true);
      if (!isMounted.current) return;
      if (result !== 'registered') {
        // Say which it was: "permission needed" sent people to a system setting that was
        // never the problem when the network had failed.
        const kind = result === 'failed' ? 'registerFailed' : result === 'unavailable' ? 'unavailable' : 'permissionNeeded';
        showToast({
          title: t(`push.${kind}`),
          description: t(`push.${kind}Hint`),
          variant: result === 'failed' ? 'danger' : 'warning',
        });
        return;
      }
      await saveNotificationPreferences({ push_enabled: true });
      if (!isMounted.current) return;
      setChanges((current) => ({ ...current, push_enabled: true }));
      setDevicePushAllowed(true);
    } catch (reason) {
      reportFailure(reason);
    } finally {
      pushInFlight.current = false;
      if (isMounted.current) setSavingPush(false);
    }
  }

  async function choose(apply: () => void, undo: () => void, save: () => Promise<void>) {
    if (savingChoice) return;
    apply();
    setSavingChoice(true);
    try {
      await save();
    } catch (reason) {
      if (isMounted.current) undo();
      reportFailure(reason);
    } finally {
      if (isMounted.current) setSavingChoice(false);
    }
  }

  const shownActivity = activity ?? data?.activity ?? 'off';
  const shownListings = listings ?? data?.listings.frequency ?? 'default';
  const communityDefault = data?.listings.community_default ?? 'monthly';
  const isOrganisation = (user as User | null)?.profile_type === 'organisation'
    && hasFeature('volunteering') && hasFeature('organisations');

  function emailSwitch(key: SwitchKey, labelKey: string, shown: boolean) {
    return shown ? <SwitchRow key={key} label={t(labelKey)} value={isOn(key)} onToggle={() => toggle(key)} /> : null;
  }

  return (
    <ModalErrorBoundary>
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        <AppTopBar title={t('notificationSettings.title')} backLabel={t('common:buttons.back')} fallbackHref="/(modals)/settings" />
        {!data ? (
          isLoading ? <LoadingSpinner /> : (
            <ErrorState subtitle={error ?? undefined} onRetry={refresh} isRetrying={isLoading} testID="notification-settings-error" />
          )
        ) : (
          <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40, gap: 20 }}>
            <SettingsSection title={t('pushNotifications')}>
              <SwitchRow
                label={t('push.device')}
                value={isOn('push_enabled') && devicePushAllowed}
                onToggle={() => void toggleDevicePush()}
                disabled={savingPush}
              />
              <SwitchRow label={t('push.promotions')} value={isOn('push_campaigns_opted_in')} onToggle={() => toggle('push_campaigns_opted_in')} />
            </SettingsSection>

            <SettingsSection title={t('emailNotifications')}>
              {emailSwitch('email_messages', 'email.messages', hasModule('messages'))}
              {emailSwitch('email_connections', 'email.connections', hasFeature('connections'))}
              {emailSwitch('email_events', 'email.events', hasFeature('events'))}
              {emailSwitch('email_listings', 'email.listings', hasModule('listings'))}
              {emailSwitch('email_transactions', 'email.transactions', hasModule('wallet'))}
              {emailSwitch('email_reviews', 'email.reviews', hasFeature('reviews'))}
              {emailSwitch('email_gamification_milestones', 'email.achievements', hasFeature('gamification'))}
            </SettingsSection>

            <SettingsSection title={t('summaries.title')}>
              {emailSwitch('email_digest', 'summaries.community', true)}
              {emailSwitch('email_gamification_digest', 'summaries.achievements', hasFeature('gamification'))}
              {hasModule('listings') ? (
                <ChoiceRow label={t('summaries.listings')}>
                  <ChoiceChips<ListingsEmailFrequency>
                    options={LISTINGS_FREQUENCIES.map((value) => ({
                      value,
                      label: value === 'default'
                        ? t('summaries.communityChoice', { frequency: t(`summaries.frequency.${communityDefault}`) })
                        : t(`summaries.frequency.${value}`),
                      disabled: savingChoice,
                    }))}
                    selected={shownListings}
                    onSelect={(value) => {
                      if (value) void choose(() => setListings(value), () => setListings(shownListings), () => saveListingsEmailFrequency(value));
                    }}
                    testID="listings-email"
                  />
                </ChoiceRow>
              ) : null}
              {hasFeature('groups') ? (
                <ChoiceRow label={t('summaries.groups')} description={t('summaries.groupsHint')}>
                  <ChoiceChips<ActivityEmailFrequency>
                    options={ACTIVITY_FREQUENCIES.map((value) => ({ value, label: t(`summaries.frequency.${value}`), disabled: savingChoice }))}
                    selected={shownActivity}
                    onSelect={(value) => {
                      if (value) void choose(() => setActivity(value), () => setActivity(shownActivity), () => saveActivityEmailFrequency(value));
                    }}
                    testID="activity-email"
                  />
                </ChoiceRow>
              ) : null}
            </SettingsSection>

            {isOrganisation ? (
              <SettingsSection title={t('organisationEmails.title')}>
                {emailSwitch('email_org_payments', 'organisationEmails.payments', true)}
                {emailSwitch('email_org_transfers', 'organisationEmails.transfers', true)}
                {emailSwitch('email_org_membership', 'organisationEmails.membership', true)}
                {emailSwitch('email_org_admin', 'organisationEmails.admin', true)}
              </SettingsSection>
            ) : null}

            {hasFeature('federation') ? (
              <SettingsSection>
                {emailSwitch('federation_notifications_enabled', 'notificationSettings.partners', true)}
              </SettingsSection>
            ) : null}

            {isRouteAllowed(tenant, 'match-preferences') ? (
              <SettingsSection>
                <LinkRow
                  label={t('notificationSettings.matches')}
                  icon="sparkles-outline"
                  tone={primary}
                  onPress={() => router.push('/(modals)/match-preferences' as Href)}
                />
              </SettingsSection>
            ) : null}
          </ScrollView>
        )}
      </SafeAreaView>
    </ModalErrorBoundary>
  );
}

export default function NotificationSettingsRoute() {
  const { user } = useAuth();
  const { tenant } = useTenant();
  return <NotificationSettingsScreen key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}`} />;
}
