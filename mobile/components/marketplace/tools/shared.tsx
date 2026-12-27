// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useRef, useState } from 'react';
import type React from 'react';
import { View } from 'react-native';
import { Card as HeroCard, Surface, Text } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import EventDateTimeField from '@/components/events/EventDateTimeField';
import ErrorState from '@/components/ui/ErrorState';
import { Ionicons } from '@/components/ui/Icon';
import { useAppToast } from '@/components/ui/AppToast';
import Input from '@/components/ui/Input';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import type { ConfirmOptions } from '@/components/ui/useConfirm';
import { describeApiError } from '@/lib/api/describeApiError';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { withAlpha } from '@/lib/utils/color';
import { nextWholeHourInput } from '@/lib/utils/dateTimeInput';
import { dateLocale } from '@/lib/utils/dateLocale';

/**
 * 🔴 A pull-to-refresh gesture on the outer list cannot reach a panel's own `refresh()`,
 * because each tab owns its `useApi` call. The parent bumps this number instead, and every
 * panel carries it in its dependency list, so the visible tab refetches. The alternative —
 * lifting every panel's state into the hub — would be a much larger change for the
 * same member-visible result.
 */
export interface PanelProps {
  refreshNonce: number;
  /** Brings the top of the panel, where its form is, into view and says its title aloud. */
  onShowForm: (title: string) => void;
}

/** One request at a time. A second tap must not make a second collection time, or turn a confirmed pickup into an error. */
export function useOneRequest() {
  const { t } = useTranslation('common');
  const { show: showToast } = useAppToast();
  const isRunning = useRef(false);
  const [isBusy, setIsBusy] = useState(false);

  async function send(request: () => Promise<void>, failed: string) {
    if (isRunning.current) return;
    isRunning.current = true;
    setIsBusy(true);
    try {
      await request();
    } catch (err) {
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, failed), variant: 'danger' });
    } finally {
      isRunning.current = false;
      setIsBusy(false);
    }
  }

  return { isBusy, send };
}

/** Editing a row fills the form, so a form that is already open is asked about first. */
export function useOpenInForm(isFormOpen: boolean, confirm: (options: ConfirmOptions) => void) {
  const { t } = useTranslation(['marketplace', 'common']);
  return (open: () => void) => {
    if (!isFormOpen) return open();
    confirm({
      title: t('forms.unsavedTitle'),
      message: t('forms.unsavedMessage'),
      confirmLabel: t('forms.discard'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      onConfirm: open,
    });
  };
}

/** A button under a row. It is read out with the row's name, and moves to a new line instead of breaking its words. */
export function RowButton({ label, rowName, icon, variant = 'secondary', isDisabled, onPress }: {
  label: string;
  rowName: string;
  /** Shown in place of the words. */
  icon?: React.ReactNode;
  variant?: React.ComponentProps<typeof HeroButton>['variant'];
  isDisabled?: boolean;
  onPress: () => void;
}) {
  return (
    <HeroButton
      className="h-auto"
      size="sm"
      variant={variant}
      isIconOnly={Boolean(icon)}
      isDisabled={isDisabled}
      onPress={onPress}
      accessibilityLabel={`${label}: ${rowName}`}
      style={icon ? { minHeight: 48, minWidth: 48 } : { minHeight: 48, flexGrow: 1, maxWidth: '100%' }}
    >
      {icon ?? <HeroButton.Label>{label}</HeroButton.Label>}
    </HeroButton>
  );
}

export function PanelCard({
  icon,
  title,
  subtitle,
  children,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  const primary = usePrimaryColor();
  const theme = useTheme();
  return (
    <HeroCard className="rounded-panel p-0">
      <HeroCard.Body className="gap-4 p-4">
        <View className="flex-row items-start gap-3">
          <View className="size-12 items-center justify-center rounded-3xl" style={{ backgroundColor: withAlpha(primary, 0.14) }}>
            <Ionicons name={icon} size={23} color={primary} />
          </View>
          <View className="min-w-0 flex-1">
            <Text className="text-lg font-bold" style={{ color: theme.text }}>{title}</Text>
            <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{subtitle}</Text>
          </View>
        </View>
        {children}
      </HeroCard.Body>
    </HeroCard>
  );
}

function EmptyNote({ text }: { text: string }) {
  const theme = useTheme();
  return <Text className="py-2 text-sm" style={{ color: theme.textSecondary }}>{text}</Text>;
}

/** What a panel holds: still loading, could not be loaded, nothing yet, or the rows. */
export function PanelList<T>({ isLoading, items, emptyTitle, renderItem, error, onRetry }: {
  isLoading: boolean;
  items: T[];
  emptyTitle: string;
  renderItem: (item: T) => React.ReactNode;
  /** The last failure, if any. Shown above rows that are now out of date. */
  error: string | null;
  onRetry: () => void;
}) {
  if (items.length === 0) {
    if (isLoading) return <LoadingSpinner />;
    if (error) return <ErrorState subtitle={error} onRetry={onRetry} />;
    return <EmptyNote text={emptyTitle} />;
  }
  return (
    <View className="gap-2">
      <RefreshFailedNotice error={error} onRetry={onRetry} isRetrying={isLoading} />
      {items.map(renderItem)}
    </View>
  );
}

export function ToolRow({
  icon,
  title,
  subtitle,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  title: string;
  subtitle?: string | null;
}) {
  const primary = usePrimaryColor();
  const theme = useTheme();
  return (
    <Surface variant="secondary" className="flex-row items-center gap-3 rounded-panel-inner p-3">
      <View className="size-10 items-center justify-center rounded-2xl" style={{ backgroundColor: withAlpha(primary, 0.14) }}>
        <Ionicons name={icon} size={18} color={primary} />
      </View>
      <View className="min-w-0 flex-1">
        <Text className="text-sm font-semibold" style={{ color: theme.text }}>{title}</Text>
        {subtitle ? <Text className="text-xs leading-4" style={{ color: theme.textSecondary }}>{subtitle}</Text> : null}
      </View>
    </Surface>
  );
}

export function FormInput({
  label,
  value,
  onChangeText,
  placeholder,
  keyboardType = 'default',
  multiline = false,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder: string;
  keyboardType?: 'default' | 'decimal-pad';
  multiline?: boolean;
}) {
  const theme = useTheme();
  return (
    <View className="gap-2">
      <Text className="text-xs font-bold uppercase" style={{ color: theme.textSecondary }}>{label}</Text>
      <Input
        className={`${multiline ? 'min-h-24' : 'min-h-12'} text-sm`}
        style={{ color: theme.text, textAlignVertical: multiline ? 'top' : 'center' }}
        placeholder={placeholder}
        placeholderTextColor={theme.textMuted}
        value={value}
        onChangeText={onChangeText}
        keyboardType={keyboardType}
        multiline={multiline}
        accessibilityLabel={label}
      />
    </View>
  );
}

/** A day and a time, chosen with the phone's own pickers and kept as `YYYY-MM-DD HH:mm`. */
export function WhenField({ label, value, onChange, optional = false, testID }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Offers a way back to no date at all. */
  optional?: boolean;
  testID: string;
}) {
  const { t } = useTranslation(['common', 'event_communications']);
  // Where the picker opens, held still while the member is choosing.
  const [startFrom] = useState(() => nextWholeHourInput(1).replace(' ', 'T'));
  return (
    <View className="gap-1">
      <EventDateTimeField
        dateLabel={label}
        timeLabel={t('event_communications:schedule_time')}
        value={value.replace(' ', 'T')}
        startFrom={startFrom}
        onChange={(next) => onChange(next.replace('T', ' '))}
        testID={testID}
      />
      {optional && value ? (
        <HeroButton
          size="sm"
          variant="ghost"
          style={{ alignSelf: 'flex-start', minHeight: 44 }}
          accessibilityLabel={`${t('common:clear')}: ${label}`}
          onPress={() => onChange('')}
          testID={`${testID}-clear`}
        >
          <HeroButton.Label>{t('common:clear')}</HeroButton.Label>
        </HeroButton>
      ) : null}
    </View>
  );
}

export function ScanButton({ label, primary, onPress }: { label: string; primary: string; onPress: () => void }) {
  return (
    <HeroButton
      className="min-h-11 flex-row items-center justify-center gap-2 rounded-panel-inner border px-4"
      accessibilityLabel={label}
      onPress={onPress}
      variant="secondary"
      style={{
        borderColor: withAlpha(primary, 0.24),
        backgroundColor: withAlpha(primary, 0.08),
      }}
    >
      <Ionicons name="scan-outline" size={16} color={primary} />
      <HeroButton.Label className="text-sm font-bold" style={{ color: primary }}>{label}</HeroButton.Label>
    </HeroButton>
  );
}

/** `27 Dec, 19:00 – 20:00`, or both days when it runs past midnight. */
export function formatDateTimeRange(from: string, until: string | null | undefined): string {
  if (!until) return formatDateTime(from);
  const end = new Date(until);
  const isSameDay = new Date(from).toDateString() === end.toDateString();
  return `${formatDateTime(from)} – ${isSameDay ? end.toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' }) : formatDateTime(until)}`;
}

export function formatDateTime(value: string): string {
  if (!value) return '';
  return new Date(value).toLocaleString(dateLocale(), {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
