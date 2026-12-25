// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useRef, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { EventLinkRow } from '@/components/events/EventSection';
import AccentIcon from '@/components/ui/AccentIcon';
import { Ionicons } from '@/components/ui/Icon';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { Chip } from '@/components/ui/StatusChip';
import { ApiResponseError } from '@/lib/api/client';
import { deleteEventReminders, getEventReminders, updateEventReminders, type EventReminderRule } from '@/lib/api/events';
import { isRefusalStatus } from '@/lib/api/refusal';
import { useApi } from '@/lib/hooks/useApi';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';

const REMINDER_OPTIONS = [60, 1440, 10080] as const;

/**
 * One line saying when the member will be reminded, which opens the settings. Shown only to
 * people who are going: the server refuses it to anybody else.
 */
export default function EventReminders({ eventId }: { eventId: number }) {
  const { t } = useTranslation(['events', 'common']);
  const theme = useTheme();
  const primary = usePrimaryColor();
  const remindersApi = useApi(() => getEventReminders(eventId), [eventId]);
  const preferences = remindersApi.data?.data ?? null;
  const onRefresh = remindersApi.refresh;
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [enabled, setEnabled] = useState(true);
  const [rules, setRules] = useState<EventReminderRule[]>([]);
  const [channels, setChannels] = useState({ email: true, in_app: true, web_push: true, fcm: true });
  const [custom, setCustom] = useState('');
  const savingRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => () => {
    isMountedRef.current = false;
  }, []);

  useEffect(() => {
    if (!preferences) return;
    setEnabled(preferences.overrides.reminders_enabled ?? preferences.resolved.reminders_enabled);
    setRules(preferences.rules.length > 0
      ? preferences.rules
      : preferences.limits.default_offsets_minutes.map((offset) => ({
        offset_minutes: offset,
        enabled: true,
        email_enabled: null,
        in_app_enabled: null,
        web_push_enabled: null,
        fcm_enabled: null,
        realtime_enabled: null,
      })));
    setChannels({
      email: preferences.overrides.email_enabled ?? preferences.resolved.channels.email,
      in_app: preferences.overrides.in_app_enabled ?? preferences.resolved.channels.in_app,
      web_push: preferences.overrides.web_push_enabled ?? preferences.resolved.channels.web_push,
      fcm: preferences.overrides.fcm_enabled ?? preferences.resolved.channels.fcm,
    });
  }, [preferences]);

  const selected = new Set(rules.filter((rule) => rule.enabled).map((rule) => rule.offset_minutes));

  function toggleReminder(minutes: number) {
    setRules((current) => selected.has(minutes)
      ? current.filter((rule) => rule.offset_minutes !== minutes)
      : [...current, {
        offset_minutes: minutes,
        enabled: true,
        email_enabled: null,
        in_app_enabled: null,
        web_push_enabled: null,
        fcm_enabled: null,
        realtime_enabled: null,
      }].sort((left, right) => right.offset_minutes - left.offset_minutes));
  }

  function addCustom() {
    if (!preferences) return;
    const minutes = Number(custom);
    if (!Number.isInteger(minutes)
      || minutes < preferences.limits.minimum_offset_minutes
      || minutes > preferences.limits.maximum_offset_minutes) {
      setMessage(t('reminders.customBounds', {
        min: preferences.limits.minimum_offset_minutes,
        max: preferences.limits.maximum_offset_minutes,
      }));
      return;
    }
    if (!selected.has(minutes) && rules.length >= preferences.limits.maximum_rules) {
      setMessage(t('reminders.ruleLimit', { count: preferences.limits.maximum_rules }));
      return;
    }
    if (!selected.has(minutes)) toggleReminder(minutes);
    setCustom('');
    setMessage(null);
  }

  async function save() {
    if (!preferences || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setMessage(null);
    try {
      await updateEventReminders(
        eventId,
        {
          expected_revision: preferences.revision,
          overrides: {
            ...preferences.overrides,
            reminders_enabled: enabled,
            cadence: enabled ? 'instant' : preferences.overrides.cadence,
            email_enabled: channels.email,
            in_app_enabled: channels.in_app,
            web_push_enabled: channels.web_push,
            fcm_enabled: channels.fcm,
          },
          rules: rules.map((rule) => ({
            offset_minutes: rule.offset_minutes,
            enabled: rule.enabled,
            email_enabled: rule.email_enabled,
            in_app_enabled: rule.in_app_enabled,
            web_push_enabled: rule.web_push_enabled,
            fcm_enabled: rule.fcm_enabled,
            realtime_enabled: rule.realtime_enabled,
          })),
        },
      );
      if (!isMountedRef.current) return;
      setMessage(t('reminders.saved'));
      onRefresh();
    } catch (requestError) {
      if (!isMountedRef.current) return;
      if (requestError instanceof ApiResponseError && requestError.status === 409) {
        setMessage(t('reminders.conflictRefreshed'));
        onRefresh();
      } else {
        setMessage(t('reminders.error'));
      }
    } finally {
      savingRef.current = false;
      if (isMountedRef.current) setSaving(false);
    }
  }

  async function reset() {
    if (!preferences || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      await deleteEventReminders(eventId, preferences.revision);
      if (!isMountedRef.current) return;
      setMessage(t('reminders.resetSuccess'));
      onRefresh();
    } catch (requestError) {
      if (!isMountedRef.current) return;
      if (requestError instanceof ApiResponseError && requestError.status === 409) {
        setMessage(t('reminders.conflictRefreshed'));
        onRefresh();
      } else {
        setMessage(t('reminders.error'));
      }
    } finally {
      savingRef.current = false;
      if (isMountedRef.current) setSaving(false);
    }
  }

  // A community can switch reminders off; trying again cannot bring them back.
  if (!preferences && isRefusalStatus(remindersApi.errorStatus)) return null;

  const optionLabel = (minutes: number) => (REMINDER_OPTIONS.includes(minutes as typeof REMINDER_OPTIONS[number])
    ? t(`reminders.option.${minutes}`)
    : t('reminders.customValue', { count: minutes }));
  // From what is saved, not from choices that are still being made below.
  const saved = !preferences ? []
    : preferences.rules.length > 0
      ? preferences.rules.filter((rule) => rule.enabled).map((rule) => rule.offset_minutes)
      : preferences.limits.default_offsets_minutes;
  const summary = !preferences ? null
    : !(preferences.overrides.reminders_enabled ?? preferences.resolved.reminders_enabled) ? t('reminders.disabled')
      : saved.length > 0 ? [...saved].sort((left, right) => right - left).map(optionLabel).join(', ') : t('reminders.none');

  return (
    <View testID="event-reminders">
      <EventLinkRow
        icon="notifications-outline"
        title={t('reminders.title')}
        detail={summary}
        onPress={() => setOpen((current) => !current)}
        expanded={open}
        trailingIcon={open ? 'chevron-up' : 'chevron-down'}
        testID="event-reminders-toggle"
      />
      {open ? <View className="gap-3 pb-1">
        <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>
          {t('reminders.subtitle')}
        </Text>
        {remindersApi.isLoading && !preferences ? (
          <LoadingSpinner />
        ) : remindersApi.error && !preferences ? (
          <View className="gap-2">
            <Text className="text-sm text-danger">{t('reminders.loadError')}</Text>
            <HeroButton variant="secondary" size="sm" onPress={onRefresh}>
              <HeroButton.Label>{t('common:actions.retry')}</HeroButton.Label>
            </HeroButton>
          </View>
        ) : preferences ? (
          <View className="gap-3">
            <HeroButton
              size="sm"
              variant={enabled ? 'primary' : 'secondary'}
              isDisabled={saving}
              onPress={() => setEnabled((current) => !current)}
              accessibilityRole="switch"
              accessibilityState={{ checked: enabled, busy: saving }}
            >
              {enabled
                ? <AccentIcon name="notifications" size={15} />
                : <Ionicons name="notifications-off-outline" size={15} color={primary} />}
              <HeroButton.Label>{enabled ? t('reminders.enabled') : t('reminders.disabled')}</HeroButton.Label>
            </HeroButton>
            <Text className="text-sm font-semibold" style={{ color: theme.text }}>{t('reminders.timing')}</Text>
            <View className="flex-row flex-wrap gap-2">
            {REMINDER_OPTIONS.map((minutes) => {
              const selectedOption = selected.has(minutes);
              return (
                <HeroButton
                  key={minutes}
                  size="sm"
                  variant={selectedOption ? 'primary' : 'secondary'}
                  isDisabled={saving || !enabled}
                  onPress={() => toggleReminder(minutes)}
                  accessibilityLabel={t(`reminders.option.${minutes}`)}
                  accessibilityState={{ selected: selectedOption, busy: saving }}
                >
                  {selectedOption
                    ? <AccentIcon name="notifications" size={15} />
                    : <Ionicons name="notifications-outline" size={15} color={primary} />}
                  <HeroButton.Label>{t(`reminders.option.${minutes}`)}</HeroButton.Label>
                </HeroButton>
              );
            })}
            </View>
            <View className="flex-row items-center gap-2">
              <TextInput
                className="min-h-12 flex-1 rounded-xl border border-border px-3"
                style={{ color: theme.text }}
                value={custom}
                onChangeText={setCustom}
                keyboardType="number-pad"
                placeholder={t('reminders.customMinutes')}
                placeholderTextColor={theme.textSecondary}
                editable={!saving && enabled}
                accessibilityLabel={t('reminders.customMinutes')}
              />
              <HeroButton size="sm" variant="secondary" isDisabled={saving || !enabled} onPress={addCustom}>
                <HeroButton.Label>{t('reminders.addCustom')}</HeroButton.Label>
              </HeroButton>
            </View>
            {rules.filter((rule) => !REMINDER_OPTIONS.includes(rule.offset_minutes as typeof REMINDER_OPTIONS[number])).map((rule) => (
              <Chip
                key={rule.offset_minutes}
                color="accent"
                variant="secondary"
                disabled={saving || !enabled}
                onPress={() => toggleReminder(rule.offset_minutes)}
                accessibilityLabel={t('reminders.removeCustom', { count: rule.offset_minutes })}
              >
                <Chip.Label>{t('reminders.customValue', { count: rule.offset_minutes })}</Chip.Label>
                <Ionicons name="close" size={14} color={primary} />
              </Chip>
            ))}
            <Text className="text-sm font-semibold" style={{ color: theme.text }}>{t('reminders.channels')}</Text>
            <View className="flex-row flex-wrap gap-2">
              {(Object.keys(channels) as (keyof typeof channels)[]).map((channel) => (
                <HeroButton
                  key={channel}
                  size="sm"
                  variant={channels[channel] ? 'primary' : 'secondary'}
                  isDisabled={saving || !enabled}
                  onPress={() => setChannels((current) => ({ ...current, [channel]: !current[channel] }))}
                  accessibilityState={{ selected: channels[channel] }}
                >
                  <HeroButton.Label>{t(`reminders.channel.${channel}`)}</HeroButton.Label>
                </HeroButton>
              ))}
            </View>
            <View className="flex-row flex-wrap gap-2">
              <HeroButton className="grow" variant="primary" isDisabled={saving} onPress={() => void save()}>
                <HeroButton.Label>{t('reminders.save')}</HeroButton.Label>
              </HeroButton>
              <HeroButton className="grow" variant="secondary" isDisabled={saving} onPress={() => void reset()}>
                <HeroButton.Label>{t('reminders.reset')}</HeroButton.Label>
              </HeroButton>
            </View>
          </View>
        ) : null}
        {message ? (
          <Text className="text-sm" style={{ color: theme.textSecondary }} accessibilityLiveRegion="polite">{message}</Text>
        ) : null}
      </View> : null}
    </View>
  );
}
