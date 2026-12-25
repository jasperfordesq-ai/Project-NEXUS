// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { CanonicalEvent } from '@/lib/api/events';

/** Where a member stands with an event. A place comes before an interest: both can be held. */
export type EventStanding = 'going' | 'pending' | 'waitlisted' | 'offered' | 'interested';

export function eventStanding(event: Pick<CanonicalEvent, 'relationship'>): EventStanding | null {
  switch (event.relationship.registration.state) {
    case 'confirmed': return 'going';
    case 'pending': return 'pending';
    case 'waitlisted': return 'waitlisted';
    case 'offered': return 'offered';
    default: return event.relationship.engagement.state === 'interested' ? 'interested' : null;
  }
}

/** Words for each standing, in the `events` wording file, and the chip colour it is drawn in. */
export const STANDING_CHIP: Record<EventStanding, { labelKey: string; color: 'success' | 'warning' | 'default'; icon: 'checkmark-circle-outline' | 'hourglass-outline' | 'ticket-outline' | 'star-outline' }> = {
  going: { labelKey: 'going', color: 'success', icon: 'checkmark-circle-outline' },
  pending: { labelKey: 'standing.pending', color: 'warning', icon: 'hourglass-outline' },
  waitlisted: { labelKey: 'standing.waitlisted', color: 'warning', icon: 'hourglass-outline' },
  offered: { labelKey: 'detail.offerAvailable', color: 'success', icon: 'ticket-outline' },
  interested: { labelKey: 'interested', color: 'default', icon: 'star-outline' },
};

/** The state of the event itself, when it is not simply coming up. Null when there is nothing to say. */
export function eventStateChip(event: Pick<CanonicalEvent, 'schedule'>): { labelKey: string; color: 'success' | 'warning' | 'danger' | 'default' } | null {
  const { publication_state: publication, operational_state: operational, state, end_at: endAt } = event.schedule;
  if (publication === 'draft') return { labelKey: 'draft', color: 'default' };
  if (publication === 'pending_review') return { labelKey: 'pendingReview', color: 'warning' };
  if (operational === 'cancelled') return { labelKey: 'cancelled', color: 'danger' };
  if (operational === 'postponed') return { labelKey: 'postponed', color: 'warning' };
  if (operational === 'completed') return { labelKey: 'completed', color: 'default' };
  if (publication === 'archived') return { labelKey: 'archived', color: 'default' };
  // 🔴 An event with no end is "ongoing" to the server for ever once it has begun.
  if (state === 'ongoing' && endAt) return { labelKey: 'onNow', color: 'success' };
  return null;
}

/** Whether there is still something to join: published, going ahead and not over. */
export function eventIsOpen(event: Pick<CanonicalEvent, 'schedule'>): boolean {
  return event.schedule.publication_state === 'published'
    && (event.schedule.state === 'upcoming' || event.schedule.state === 'ongoing');
}

/** 🔴 Only an explicit `false` means no: the field is newer than some saved profiles. */
export function mayCreateEvents(user: unknown): boolean {
  return (user as { can_create_events?: boolean } | null | undefined)?.can_create_events !== false;
}

/** Whether the viewer has anything to do on the organiser's page of this event. */
export function mayManageEvent(event: Pick<CanonicalEvent, 'permissions'>): boolean {
  const may = event.permissions;
  return may.edit || may.cancel || may.manage_people || may.check_in || may.manage_staff || may.manage_registration
    || may.manage_agenda || may.broadcast || may.manage_finance || may.reconcile_tickets;
}

const REPEATS = new Set(['daily', 'weekly', 'monthly', 'yearly']);

/** Wording key for how often a repeating event comes round, or null when it does not repeat. */
export function eventRepeatsKey(event: Pick<CanonicalEvent, 'series'>): string | null {
  const recurrence = event.series.recurrence;
  if (!recurrence) return null;
  const frequency = recurrence.frequency?.toLowerCase() ?? '';
  return `repeats.${REPEATS.has(frequency) ? frequency : 'other'}`;
}

/** What organisers type as the "place" of an event that has none. */
const NO_PLACE = /^(online|virtual|zoom|teams|en ligne|en línea|on-?line|ar líne)( event| meeting)?$/i;

/**
 * In person, online, or both. The server says "both" as soon as an online event has any words
 * for its place, so one placed at "Online" was offered directions to "Online".
 */
export function eventAttendance(event: Pick<CanonicalEvent, 'online_access' | 'location'>): CanonicalEvent['online_access']['mode'] {
  const { mode } = event.online_access;
  const { label, latitude, longitude } = event.location;
  if (mode !== 'hybrid' || (latitude !== null && longitude !== null)) return mode;
  return NO_PLACE.test(label?.trim() ?? '') ? 'online' : mode;
}
