// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useState } from 'react';
import { View } from 'react-native';
import { Alert as HeroAlert, CloseButton, Surface, Text } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import QrScannerSheet from '@/components/marketplace/tools/QrScannerSheet';
import {
  FormInput, PanelCard, PanelList, RowButton, ScanButton, ToolRow, WhenField, formatDateTime, formatDateTimeRange, useOneRequest, useOpenInForm,
  type PanelProps,
} from '@/components/marketplace/tools/shared';
import AccentIcon from '@/components/ui/AccentIcon';
import { useAppToast } from '@/components/ui/AppToast';
import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { Chip } from '@/components/ui/StatusChip';
import { useConfirm } from '@/components/ui/useConfirm';
import {
  createMarketplacePickupSlot,
  deleteMarketplacePickupSlot,
  getMarketplacePickupBookings,
  getMarketplacePickupSlots,
  scanMarketplacePickup,
  updateMarketplacePickupSlot,
  type MarketplacePickupBooking,
  type MarketplacePickupReservation,
  type MarketplacePickupSlot,
} from '@/lib/api/marketplace';
import { useApi } from '@/lib/hooks/useApi';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { useReadableColour } from '@/lib/theme/accentForeground';
import { withAlpha } from '@/lib/utils/color';
import { addHoursToInput, formatLocalDateTimeInput, nextWholeHourInput, parseLocalDateTimeInput } from '@/lib/utils/dateTimeInput';

const PICKUP_DEFAULT_CAPACITY = 4;
const PICKUP_MAX_CAPACITY = 1000;

function normalizePickupCapacity(value: string): number {
  const parsed = Number.parseInt(value.replace(/[\s,]/g, ''), 10);
  if (!Number.isFinite(parsed)) return PICKUP_DEFAULT_CAPACITY;
  return Math.min(PICKUP_MAX_CAPACITY, Math.max(1, parsed));
}

export default function PickupsPanel({ refreshNonce, onShowForm }: PanelProps) {
  const readable = useReadableColour();
  const { t } = useTranslation(['marketplace', 'common']);
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const primary = usePrimaryColor();
  const theme = useTheme();
  const [slotStart, setSlotStart] = useState('');
  const [slotEnd, setSlotEnd] = useState('');
  const [capacity, setCapacity] = useState(String(PICKUP_DEFAULT_CAPACITY));
  const [isRecurring, setIsRecurring] = useState(false);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingSlot, setEditingSlot] = useState<MarketplacePickupSlot | null>(null);
  const [qrCode, setQrCode] = useState('');
  const [lastScan, setLastScan] = useState<MarketplacePickupReservation | null>(null);
  const [isScannerVisible, setIsScannerVisible] = useState(false);
  const { isBusy, send } = useOneRequest();
  // Its own: a customer's code must not be dropped because a time is still being saved.
  const { isBusy: isScanning, send: sendScan } = useOneRequest();
  const openInForm = useOpenInForm(isFormOpen, confirm);
  const slots = useApi(() => getMarketplacePickupSlots(), [refreshNonce], { enabled: true });
  const bookings = useApi(() => getMarketplacePickupBookings(), [refreshNonce], { enabled: true });

  function resetSlotForm() {
    setSlotStart('');
    setSlotEnd('');
    setCapacity(String(PICKUP_DEFAULT_CAPACITY));
    setIsRecurring(false);
    setEditingSlot(null);
    setIsFormOpen(false);
  }

  function openSlotEditor(slot: MarketplacePickupSlot) {
    setEditingSlot(slot);
    setIsFormOpen(true);
    setSlotStart(formatLocalDateTimeInput(slot.slot_start));
    setSlotEnd(formatLocalDateTimeInput(slot.slot_end));
    setCapacity(String(slot.capacity ?? PICKUP_DEFAULT_CAPACITY));
    setIsRecurring(Boolean(slot.is_recurring));
    onShowForm(`${t('tools.pickups.editingTitle')}: ${formatDateTimeRange(slot.slot_start, slot.slot_end)}`);
  }

  /** The end moves with the start and keeps its distance; an hour while there is none yet. */
  function chooseStart(start: string) {
    const from = parseLocalDateTimeInput(slotStart);
    const until = parseLocalDateTimeInput(slotEnd);
    const hours = from && until ? (Date.parse(until) - Date.parse(from)) / 3_600_000 : 1;
    setSlotStart(start);
    setSlotEnd(addHoursToInput(start, hours > 0 ? hours : 1));
  }

  /** Fill both fields with a one-hour slot starting on the next whole hour. */
  function fillSlot(daysAhead: number) {
    const start = nextWholeHourInput(daysAhead);
    setSlotStart(start);
    setSlotEnd(addHoursToInput(start, 1));
  }

  async function saveSlot() {
    if (!slotStart.trim() || !slotEnd.trim()) return;
    const startIso = parseLocalDateTimeInput(slotStart);
    const endIso = parseLocalDateTimeInput(slotEnd);
    // The pickers cannot give anything else, so there is nothing to explain.
    if (!startIso || !endIso) return;
    if (new Date(endIso).getTime() <= new Date(startIso).getTime()) {
      showToast({
        title: t('common:errors.alertTitle'),
        description: t('tools.pickups.endBeforeStart'),
        variant: 'warning',
      });
      return;
    }
    /*
      🔴 The ISO instant, not the typed string. `Carbon::parse` reads a bare
      "2026-06-01 11:00" in the SERVER's time zone, so a seller in UTC+1 who edited a slot
      saved it an hour out. An instant with an offset cannot be misread.
    */
    const payload = {
      slot_start: startIso,
      slot_end: endIso,
      capacity: normalizePickupCapacity(capacity),
      is_recurring: isRecurring,
      recurring_pattern: isRecurring ? 'weekly' : null,
      is_active: editingSlot?.is_active ?? true,
    };
    await send(async () => {
      if (editingSlot) {
        await updateMarketplacePickupSlot(editingSlot.id, payload);
      } else {
        await createMarketplacePickupSlot(payload);
      }
      showToast({ title: t(isRecurring && !editingSlot?.is_recurring ? 'tools.pickups.savedWeekly' : 'tools.pickups.saved'), variant: 'success' });
      resetSlotForm();
      slots.refresh();
    }, t(editingSlot ? 'tools.pickups.updateFailed' : 'tools.pickups.slotFailed'));
  }

  /** From the camera or typed in: the code stays in its box until the server has taken it. */
  async function scan(token: string) {
    setIsScannerVisible(false);
    if (!token.trim()) return;
    await sendScan(async () => {
      setQrCode(token);
      const response = await scanMarketplacePickup(token.trim());
      setLastScan(response.data);
      setQrCode('');
      bookings.refresh();
    }, t('tools.pickups.scanFailed'));
  }

  /** Only a time nobody has booked: the server keeps the others, and the button says so. */
  function remove(slot: MarketplacePickupSlot) {
    confirm({
      title: t('tools.pickups.deleteTitle'),
      message: `${formatDateTimeRange(slot.slot_start, slot.slot_end)}\n${t('tools.pickups.deleteMessage')}`,
      confirmLabel: t('tools.delete'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      confirmTestID: 'pickup-slot-delete-confirm',
      onConfirm: () => send(async () => {
        await deleteMarketplacePickupSlot(slot.id);
        if (editingSlot?.id === slot.id) resetSlotForm();
        slots.refresh();
      }, t('tools.pickups.deleteFailed')),
    });
  }

  function toggleSlot(slot: MarketplacePickupSlot) {
    return send(async () => {
      await updateMarketplacePickupSlot(slot.id, { is_active: !slot.is_active });
      if (editingSlot?.id === slot.id) {
        setEditingSlot({ ...slot, is_active: !slot.is_active });
      }
      slots.refresh();
    }, t('tools.pickups.updateFailed'));
  }

  return (
    <PanelCard icon="calendar-number-outline" title={t('tools.pickups.title')} subtitle={t('tools.pickups.subtitle')}>
      {isFormOpen ? (
        <View className="gap-3">
          {editingSlot ? (
            <Surface variant="secondary" className="flex-row items-center gap-3 rounded-panel-inner p-3">
              <View className="size-10 items-center justify-center rounded-2xl" style={{ backgroundColor: withAlpha(primary, 0.14) }}>
                <Ionicons name="create-outline" size={18} color={primary} />
              </View>
              <View className="min-w-0 flex-1">
                <Text className="text-sm font-bold" style={{ color: theme.text }}>{t('tools.pickups.editingTitle')}</Text>
                <Text className="text-xs" style={{ color: theme.textSecondary }}>{formatDateTime(editingSlot.slot_start)}</Text>
              </View>
            </Surface>
          ) : null}
          <WhenField label={t('tools.pickups.start')} value={slotStart} onChange={chooseStart} testID="pickup-slot-start" />
          <WhenField label={t('tools.pickups.end')} value={slotEnd} onChange={setSlotEnd} testID="pickup-slot-end" />
          <View className="flex-row flex-wrap gap-2">
            <HeroButton size="sm" variant="secondary" testID="pickup-slot-quick-today" onPress={() => fillSlot(0)}>
              <HeroButton.Label>{t('tools.pickups.quickToday')}</HeroButton.Label>
            </HeroButton>
            <HeroButton size="sm" variant="secondary" testID="pickup-slot-quick-tomorrow" onPress={() => fillSlot(1)}>
              <HeroButton.Label>{t('tools.pickups.quickTomorrow')}</HeroButton.Label>
            </HeroButton>
          </View>
          <FormInput label={t('tools.pickups.capacityLabel')} value={capacity} onChangeText={setCapacity} placeholder={t('tools.pickups.capacityPlaceholder')} keyboardType="decimal-pad" />
          <HeroButton
            variant={isRecurring ? 'primary' : 'secondary'}
            onPress={() => setIsRecurring((current) => !current)}
            accessibilityRole="switch"
            accessibilityState={{ checked: isRecurring }}
          >
            <HeroButton.Label>{t('tools.pickups.recurringWeekly')}</HeroButton.Label>
          </HeroButton>
          <HeroButton variant="primary" onPress={saveSlot} isDisabled={isBusy || !slotStart.trim() || !slotEnd.trim()}>
            <HeroButton.Label>{editingSlot ? t('tools.pickups.updateSlot') : t('tools.pickups.createSlot')}</HeroButton.Label>
          </HeroButton>
          <HeroButton variant="secondary" onPress={resetSlotForm} isDisabled={isBusy} testID="pickup-slot-cancel">
            <HeroButton.Label>{t(editingSlot ? 'tools.pickups.cancelEdit' : 'common:buttons.cancel')}</HeroButton.Label>
          </HeroButton>
        </View>
      ) : (
        <HeroButton variant="primary" onPress={() => setIsFormOpen(true)} testID="pickup-slot-add">
          <AccentIcon name="add-outline" size={18} />
          <HeroButton.Label>{t('tools.pickups.createSlot')}</HeroButton.Label>
        </HeroButton>
      )}
      <QrScannerSheet
        visible={isScannerVisible}
        title={t('tools.pickups.scanCamera')}
        onClose={() => setIsScannerVisible(false)}
        onScanned={(token) => void scan(token)}
      />
      <PanelList
        isLoading={slots.isLoading}
        items={slots.data?.data ?? []}
        emptyTitle={t('tools.pickups.emptySlots')}
        error={slots.error}
        onRetry={slots.refresh}
        renderItem={(item: MarketplacePickupSlot) => (
          <PickupSlotToolCard
            key={item.id}
            item={item}
            isBusy={isBusy}
            onEdit={() => openInForm(() => openSlotEditor(item))}
            onToggle={() => void toggleSlot(item)}
            onDelete={() => void remove(item)}
          />
        )}
      />
      <Text accessibilityRole="header" className="text-base font-bold" style={{ color: theme.text }}>{t('tools.pickups.bookings')}</Text>
      <View className="gap-3">
        <FormInput label={t('tools.pickups.qr')} value={qrCode} onChangeText={setQrCode} placeholder={t('tools.pickups.qrPlaceholder')} />
        <ScanButton label={t('tools.pickups.scanCamera')} primary={primary} onPress={() => setIsScannerVisible(true)} />
        <HeroButton variant="secondary" onPress={() => void scan(qrCode)} isDisabled={isScanning || !qrCode.trim()}>
          <HeroButton.Label>{t('tools.pickups.scan')}</HeroButton.Label>
        </HeroButton>
        {lastScan ? (
          <HeroAlert status="success">
            <HeroAlert.Indicator />
            <HeroAlert.Content>
              <HeroAlert.Title>{t('tools.pickups.lastScan')}</HeroAlert.Title>
              <HeroAlert.Description>
                {t('tools.pickups.lastScanDetail', { order: lastScan.order_id, status: t(`pickup.status.${lastScan.status}`, { defaultValue: lastScan.status }) })}
              </HeroAlert.Description>
            </HeroAlert.Content>
            <CloseButton onPress={() => setLastScan(null)} iconProps={{ size: 16, color: readable(primary) }} />
          </HeroAlert>
        ) : null}
      </View>
      <PanelList
        isLoading={bookings.isLoading}
        items={bookings.data?.data ?? []}
        emptyTitle={t('tools.pickups.emptyReservations')}
        error={bookings.error}
        onRetry={bookings.refresh}
        renderItem={(item: MarketplacePickupBooking) => (
          <ToolRow
            key={item.id}
            icon="person-outline"
            title={item.listing_title || t('tools.pickups.order', { order: item.order_number ?? item.order_id })}
            subtitle={[
              item.buyer?.name,
              item.slot?.slot_start ? formatDateTimeRange(item.slot.slot_start, item.slot.slot_end) : null,
              t(`pickup.status.${item.status}`, { defaultValue: item.status }),
            ].filter(Boolean).join(' · ')}
          />
        )}
      />
      {confirmDialog}
    </PanelCard>
  );
}

function PickupSlotToolCard({
  item,
  isBusy,
  onEdit,
  onToggle,
  onDelete,
}: {
  item: MarketplacePickupSlot;
  isBusy: boolean;
  onEdit: () => void;
  onToggle: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation(['marketplace', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const isBooked = item.booked_count > 0;
  const time = formatDateTimeRange(item.slot_start, item.slot_end);
  const statusLabel = item.is_active ? t('tools.pickups.active') : t('tools.pickups.inactive');

  return (
    <Surface variant="secondary" className="gap-3 rounded-panel-inner p-3">
      <View className="flex-row items-start gap-3">
        <View className="size-10 items-center justify-center rounded-2xl" style={{ backgroundColor: withAlpha(primary, 0.14) }}>
          <Ionicons name="time-outline" size={18} color={primary} />
        </View>
        <View className="min-w-0 flex-1 gap-1">
          <Text className="text-sm font-semibold" style={{ color: theme.text }}>{time}</Text>
          <Text className="text-xs leading-4" style={{ color: theme.textSecondary }}>
            {t('tools.pickups.capacity', { booked: item.booked_count, capacity: item.capacity })}
          </Text>
        </View>
        <Chip size="sm" variant="secondary" color={item.is_active ? 'success' : 'default'}>
          <Chip.Label>{statusLabel}</Chip.Label>
        </Chip>
      </View>
      <View className="flex-row flex-wrap gap-2">
        <RowButton label={t('tools.pickups.edit')} rowName={time} isDisabled={isBusy} onPress={onEdit} />
        <RowButton label={t(item.is_active ? 'tools.pickups.pause' : 'tools.pickups.activate')} rowName={time} isDisabled={isBusy} onPress={onToggle} />
        <RowButton
          label={t('common:buttons.delete')}
          rowName={time}
          icon={<Ionicons name="trash-outline" size={16} color={theme.error} />}
          variant="danger-soft"
          isDisabled={isBusy || isBooked}
          onPress={onDelete}
        />
      </View>
      {isBooked ? <Text className="text-xs leading-4" style={{ color: theme.textSecondary }}>{t('tools.pickups.deleteBooked')}</Text> : null}
    </Surface>
  );
}
