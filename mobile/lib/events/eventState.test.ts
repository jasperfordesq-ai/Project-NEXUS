// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { CanonicalEvent } from '@/lib/api/events';
import { eventAttendance, eventIsOpen, eventRepeatsKey, eventStanding, eventStateChip, mayCreateEvents, mayManageEvent } from './eventState';

const shared = require('../../../contracts/events/v2/event-list-response.json').data[0] as CanonicalEvent;
const scheduled = (over: object) => ({ schedule: { ...shared.schedule, publication_state: 'published', operational_state: 'scheduled', state: 'upcoming', ...over } }) as CanonicalEvent;
const standing = (registration: string | null, engagement: string | null = null) => eventStanding({
  relationship: { ...shared.relationship, registration: { ...shared.relationship.registration, state: registration }, engagement: { ...shared.relationship.engagement, state: engagement } },
} as CanonicalEvent);

describe('eventStanding', () => {
  it('puts a place before an interest, as a member can have both', () => {
    expect(standing('confirmed', 'interested')).toBe('going');
    expect(standing('pending')).toBe('pending');
    expect(standing('waitlisted')).toBe('waitlisted');
    expect(standing('offered')).toBe('offered');
    expect(standing('cancelled', 'interested')).toBe('interested');
    expect(standing('cancelled')).toBeNull();
  });
});

describe('eventStateChip', () => {
  it.each([
    [{}, null],
    [{ publication_state: 'draft' }, 'draft'],
    [{ publication_state: 'pending_review' }, 'pendingReview'],
    [{ operational_state: 'cancelled' }, 'cancelled'],
    [{ operational_state: 'postponed' }, 'postponed'],
    [{ operational_state: 'completed' }, 'completed'],
    [{ publication_state: 'archived' }, 'archived'],
    [{ state: 'ongoing', end_at: '2099-01-01T00:00:00Z' }, 'onNow'],
    // With no end time the server calls it "ongoing" for ever.
    [{ state: 'ongoing', end_at: null }, null],
  ])('%j reads %s', (over, key) => {
    expect(eventStateChip(scheduled(over))?.labelKey ?? null).toBe(key);
  });
});

describe('what can be done with an event', () => {
  it('can be joined only while it is published and not over', () => {
    expect(eventIsOpen(scheduled({}))).toBe(true);
    expect(eventIsOpen(scheduled({ state: 'ongoing' }))).toBe(true);
    expect(eventIsOpen(scheduled({ publication_state: 'draft' }))).toBe(false);
    expect(eventIsOpen(scheduled({ state: 'cancelled' }))).toBe(false);
  });

  it('takes only a plain no as a no to making events', () => {
    expect(mayCreateEvents({ can_create_events: false })).toBe(false);
    expect(mayCreateEvents({ can_create_events: true })).toBe(true);
    expect(mayCreateEvents({})).toBe(true);
    expect(mayCreateEvents(null)).toBe(true);
  });

  it('opens the organiser page to a helper with a single job', () => {
    const none = Object.fromEntries(Object.keys(shared.permissions).map((key) => [key, false])) as unknown as CanonicalEvent['permissions'];
    expect(mayManageEvent({ permissions: none })).toBe(false);
    expect(mayManageEvent({ permissions: { ...none, check_in: true } })).toBe(true);
  });

  it('says how often it comes round, and nothing for an event that does not', () => {
    const series = (frequency: string | null) => ({ series: { recurrence: { frequency } } }) as unknown as CanonicalEvent;
    expect(eventRepeatsKey({ series: { recurrence: null } } as unknown as CanonicalEvent)).toBeNull();
    expect(eventRepeatsKey(series('WEEKLY'))).toBe('repeats.weekly');
    expect(eventRepeatsKey(series('custom'))).toBe('repeats.other');
  });
});

describe('eventAttendance', () => {
  const at = (mode: string, label: string | null, latitude: number | null = null) => eventAttendance({
    online_access: { ...shared.online_access, mode }, location: { ...shared.location, label, latitude, longitude: latitude },
  } as CanonicalEvent);

  it('does not take the word "Online" for a place', () => {
    expect(at('hybrid', ' Online ')).toBe('online');
    expect(at('hybrid', 'En línea')).toBe('online');
    expect(at('hybrid', 'Community hall')).toBe('hybrid');
    expect(at('hybrid', 'Online', 51.5)).toBe('hybrid');
    expect(at('in_person', 'Online')).toBe('in_person');
  });
});
