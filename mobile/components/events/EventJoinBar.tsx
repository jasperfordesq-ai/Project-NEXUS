// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, useWindowDimensions, View } from 'react-native';
import { Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import AccentIcon from '@/components/ui/AccentIcon';
import { Ionicons } from '@/components/ui/Icon';
import { Button } from '@/components/ui/NativeButton';
import type { CanonicalEvent, EventRelationship } from '@/lib/api/events';
import { eventStanding } from '@/lib/events/eventState';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { useBottomInset } from '@/lib/ui/rootInsets';

type IoniconName = React.ComponentProps<typeof Ionicons>['name'];

export interface EventJoinActions {
  going: () => void;
  /** Interested on or off. Offered only while the member holds nothing it could cost them. */
  interested: () => void;
  leave: () => void;
  joinWaitlist: () => void;
  leaveWaitlist: () => void;
  acceptOffer: () => void;
}

/** Whether there is anything at all for this member to answer or give up. */
export function hasJoinBar(event: CanonicalEvent, relationship: EventRelationship): boolean {
  if (event.series.recurrence?.is_template || event.schedule.state === 'ended' || event.schedule.state === 'completed') return false;
  const { registration, engagement } = relationship;
  if (registration.state === 'invited') return false;
  return registration.can_register || registration.can_withdraw || registration.can_join_waitlist
    || registration.can_leave_waitlist || registration.state === 'offered' || engagement.can_change;
}

/**
 * The bar at the foot of an event. Once the member holds something (a place, a request, a
 * turn on the waiting list) it says so and offers only the way out of it.
 *
 * 🔴 "Interested" used to stand beside "Going" at all times, and pressing it gave up a held
 * place, a request or a turn on the waiting list without a word.
 */
export default function EventJoinBar({ relationship, busy, actions }: {
  relationship: EventRelationship;
  busy: boolean;
  actions: EventJoinActions;
}) {
  const { t } = useTranslation('events');
  const theme = useTheme();
  const bottomInset = useBottomInset();
  const { registration, engagement } = relationship;
  const standing = eventStanding({ relationship });
  const offerStacked = useStacked(t('detail.acceptOffer'), t('detail.declineOffer'));
  const answerStacked = useStacked(registration.can_register ? t('going') : t('detail.joinWaitlist'), t('interested'));

  let content: React.ReactNode;
  if (standing === 'offered') {
    content = (
      <View className="gap-3" accessibilityLiveRegion="polite">
        <View className="gap-1">
          <Text className="font-semibold" style={{ color: theme.text }}>{t('detail.offerTitle')}</Text>
          <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('detail.offerDescription')}</Text>
        </View>
        <View className={offerStacked ? 'gap-3' : 'flex-row gap-3'}>
          <BarButton stacked={offerStacked} label={t('detail.acceptOffer')} icon="checkmark-circle-outline" primary busy={busy} onPress={actions.acceptOffer} testID="event-accept-offer" />
          {registration.can_leave_waitlist ? (
            <BarButton stacked={offerStacked} label={t('detail.declineOffer')} icon="close-circle-outline" busy={busy} onPress={actions.leaveWaitlist} testID="event-decline-offer" />
          ) : null}
        </View>
      </View>
    );
  } else if (standing === 'going') {
    content = (
      <Holding
        icon="checkmark-circle" colour={theme.success} title={t('page.youAreGoing')}
        action={registration.can_withdraw ? { label: t('page.giveUp'), onPress: actions.leave, testID: 'event-give-up' } : null}
        busy={busy}
      />
    );
  } else if (standing === 'pending') {
    content = (
      <Holding
        icon="hourglass-outline" colour={theme.warning} title={t('standing.pending')} detail={t('page.pendingHint')}
        action={registration.can_withdraw ? { label: t('page.cancelRequest'), onPress: actions.leave, testID: 'event-cancel-request' } : null}
        busy={busy}
      />
    );
  } else if (standing === 'waitlisted') {
    content = (
      <Holding
        icon="hourglass-outline" colour={theme.warning}
        title={registration.waitlist_position ? t('detail.onWaitlistPosition', { position: registration.waitlist_position }) : t('standing.waitlisted')}
        action={registration.can_leave_waitlist ? { label: t('detail.leaveWaitlist'), onPress: actions.leaveWaitlist, testID: 'event-leave-waitlist' } : null}
        busy={busy}
      />
    );
  } else {
    content = (
      <View className={answerStacked ? 'gap-3' : 'flex-row gap-3'}>
        {registration.can_register ? (
          <BarButton stacked={answerStacked} label={t('going')} icon="checkmark-circle-outline" primary busy={busy} onPress={actions.going} testID="event-going-action" />
        ) : registration.can_join_waitlist ? (
          <BarButton stacked={answerStacked} label={t('detail.joinWaitlist')} icon="hourglass-outline" primary busy={busy} onPress={actions.joinWaitlist} testID="event-join-waitlist" />
        ) : null}
        {engagement.can_change ? (
          <BarButton
            stacked={answerStacked} label={t('interested')} icon={standing === 'interested' ? 'star' : 'star-outline'} selected={standing === 'interested'}
            busy={busy} onPress={actions.interested} testID="event-interested-action"
          />
        ) : null}
      </View>
    );
  }

  return (
    <View
      testID="event-rsvp-footer"
      style={{
        backgroundColor: theme.bg, borderTopWidth: 1, borderTopColor: theme.border,
        paddingHorizontal: 16, paddingTop: 12, paddingBottom: Math.max(12, bottomInset + 8),
      }}
    >
      {content}
    </View>
  );
}

/** Large text or a narrow phone: words and buttons go under each other, or words break mid-way. */
function useStacked(...labels: string[]): boolean {
  const { fontScale, width } = useWindowDimensions();
  // Two buttons share the width: about sixteen letters each before a label takes two lines.
  return fontScale > 1.15 || width < 360 || labels.some((label) => label.length > 16);
}

function Holding({ icon, colour, title, detail, action, busy }: {
  icon: IoniconName;
  colour: string;
  title: string;
  detail?: string;
  action: { label: string; onPress: () => void; testID: string } | null;
  busy: boolean;
}) {
  const theme = useTheme();
  const isNarrow = useStacked();
  // A long label in another language leaves no room for the words beside it.
  const stacked = isNarrow || (action?.label.length ?? 0) > 18;
  return (
    <View className={stacked ? 'gap-3' : 'flex-row items-center gap-3'}>
      <View className="flex-row items-center gap-2" style={stacked ? undefined : { flex: 1 }} accessibilityLiveRegion="polite">
        <Ionicons name={icon} size={22} color={colour} />
        <View className="min-w-0 flex-1">
          <Text className="text-base font-semibold" style={{ color: theme.text }}>{title}</Text>
          {detail ? <Text className="text-sm" style={{ color: theme.textSecondary }}>{detail}</Text> : null}
        </View>
      </View>
      {action ? (
        <Button variant="secondary" isDisabled={busy} onPress={action.onPress} accessibilityState={{ busy }} testID={action.testID}>
          {busy ? <Spinner size="sm" /> : null}
          <Button.Label>{action.label}</Button.Label>
        </Button>
      ) : null}
    </View>
  );
}

function BarButton({ stacked, label, icon, primary: isPrimary = false, selected, busy, onPress, testID }: {
  stacked: boolean;
  label: string;
  icon: IoniconName;
  primary?: boolean;
  selected?: boolean;
  busy: boolean;
  onPress: () => void;
  testID: string;
}) {
  const colour = usePrimaryColor();
  return (
    <Button
      testID={testID}
      style={stacked ? undefined : { flex: 1 }}
      variant={isPrimary ? 'primary' : 'secondary'}
      isDisabled={busy}
      onPress={onPress}
      accessibilityLabel={label}
      accessibilityState={selected === undefined ? { busy } : { busy, selected }}
    >
      {isPrimary ? <AccentIcon name={icon} size={18} /> : <Ionicons name={icon} size={18} color={colour} />}
      <Button.Label>{label}</Button.Label>
    </Button>
  );
}
