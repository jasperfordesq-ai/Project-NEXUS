// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Where a challenge and its ideas are. The rules are the website's
 * (react-frontend/src/pages/ideation/ideaParts.tsx), so both say the same thing.
 */

import type { IdeationCampaignStatus, IdeationIdeaStatus, IdeationOutcomeStatus, IdeationStatus } from '@/lib/api/ideation';
import { dateLocale } from '@/lib/utils/dateLocale';

export interface ChallengeStage {
  status: IdeationStatus;
  submission_deadline?: string | null;
  voting_deadline?: string | null;
}

type ChipColour = 'default' | 'success' | 'warning' | 'danger' | 'accent';

export const CHALLENGE_STATUS_COLOUR: Record<IdeationStatus, ChipColour> = {
  draft: 'default',
  open: 'success',
  voting: 'warning',
  evaluating: 'accent',
  closed: 'default',
  archived: 'default',
};

/** The two an organiser hands out. An ordinary idea carries no label at all. */
export const IDEA_STATUS_COLOUR: Partial<Record<IdeationIdeaStatus, ChipColour>> = {
  shortlisted: 'warning',
  winner: 'success',
  withdrawn: 'default',
  draft: 'default',
};

export const OUTCOME_STATUSES: readonly IdeationOutcomeStatus[] = ['not_started', 'in_progress', 'implemented', 'abandoned'];

export const OUTCOME_STATUS_COLOUR: Record<IdeationOutcomeStatus, ChipColour> = {
  not_started: 'default',
  in_progress: 'warning',
  implemented: 'success',
  abandoned: 'danger',
};

export const CAMPAIGN_STATUS_COLOUR: Record<IdeationCampaignStatus, ChipColour> = {
  draft: 'default',
  active: 'success',
  completed: 'accent',
  archived: 'default',
};

/** What an organiser may move a challenge to, as the server allows it. */
export const NEXT_STATUSES: Record<IdeationStatus, { to: IdeationStatus; labelKey: string }[]> = {
  draft: [{ to: 'open', labelKey: 'admin.set_open' }],
  open: [
    { to: 'voting', labelKey: 'admin.set_voting' },
    { to: 'evaluating', labelKey: 'admin.set_evaluating' },
    { to: 'closed', labelKey: 'admin.set_closed' },
  ],
  voting: [
    { to: 'evaluating', labelKey: 'admin.set_evaluating' },
    { to: 'closed', labelKey: 'admin.set_closed' },
  ],
  evaluating: [{ to: 'closed', labelKey: 'admin.set_closed' }],
  closed: [
    { to: 'open', labelKey: 'admin.reopen' },
    { to: 'archived', labelKey: 'admin.set_archived' },
  ],
  archived: [{ to: 'closed', labelKey: 'admin.unarchive' }],
};

/** Whole days until a deadline, counting today: 0 once it has passed, null when there is none. */
export function daysLeft(deadline: string | null | undefined, now = Date.now()): number | null {
  if (!deadline) return null;
  const time = Date.parse(deadline);
  return Number.isNaN(time) ? null : Math.max(0, Math.ceil((time - now) / 86_400_000));
}

/** The one line that matters on a card: how long there is to share an idea, or to vote. */
export function timeLeft(stage: ChallengeStage): { key: 'challenge.days_left_ideas' | 'support.days_left_short'; count: number } | null {
  const ideaDays = daysLeft(stage.submission_deadline);
  if (stage.status === 'open' && ideaDays) return { key: 'challenge.days_left_ideas', count: ideaDays };
  const voteDays = daysLeft(stage.voting_deadline);
  if ((stage.status === 'open' || stage.status === 'voting') && voteDays) return { key: 'support.days_left_short', count: voteDays };
  return null;
}

function votingIsOver(stage: ChallengeStage): boolean {
  return (stage.status !== 'open' && stage.status !== 'voting') || daysLeft(stage.voting_deadline) === 0;
}

function hasEnded(stage: ChallengeStage): boolean {
  return stage.status === 'closed' || stage.status === 'archived';
}

/** Share, vote, review, decision, results: 0 to 4, or null for a challenge nobody can see yet. */
export function challengeStep(stage: ChallengeStage, hasOutcome: boolean): number | null {
  if (stage.status === 'draft') return null;
  if (hasEnded(stage)) return hasOutcome ? 4 : 3;
  if (votingIsOver(stage)) return 2;
  if (stage.status === 'voting' || daysLeft(stage.submission_deadline) === 0) return 1;
  return 0;
}

export type IdeaNote = 'note_voting_until' | 'note_voting' | 'note_chosen' | 'note_closed' | 'note_review';

/** Shared, collecting support, review, decision, happening: and one sentence on what comes next. */
export function ideaStep(status: IdeationIdeaStatus, stage: ChallengeStage): { step: number; note: IdeaNote } {
  if (status === 'winner') return { step: 4, note: 'note_chosen' };
  if (hasEnded(stage)) return { step: 3, note: 'note_closed' };
  if (votingIsOver(stage)) return { step: 2, note: 'note_review' };
  return { step: 1, note: stage.voting_deadline ? 'note_voting_until' : 'note_voting' };
}

/** `evaluation_criteria` is stored as JSON text; older rows can hold plain text. */
export function parseCriteria(value: unknown): string[] {
  let list: unknown = value;
  if (typeof value === 'string') {
    try {
      list = JSON.parse(value);
    } catch {
      list = [value];
    }
  }
  return (Array.isArray(list) ? list : [list])
    .filter((item): item is string => typeof item === 'string' && item.trim() !== '');
}

/**
 * 🔴 A deadline is a time on the community's own clock, never on the phone's (24 Dec 2026).
 *
 * The server sends it with the community's offset ("2027-07-15T20:00:00+01:00"), so its first
 * sixteen characters ARE that clock. They are written out in UTC, which has no clock changes, so
 * a member abroad reads the same day and time as everybody else. The last minute of a day means
 * "the end of that day", so no time is shown for it.
 */
export function formatDeadline(deadline: string | null | undefined, style: 'short' | 'long' = 'long'): string | null {
  const wall = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?/.exec(deadline ?? '');
  if (!wall) return null;
  const [, day, time] = wall;
  const date = new Date(`${day}T${time ?? '00:00'}:00.000Z`);
  if (Number.isNaN(date.getTime())) return null;
  const words = date.toLocaleDateString(dateLocale(), style === 'short'
    ? { day: 'numeric', month: 'short', timeZone: 'UTC' }
    : { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  if (style === 'short' || !time || time === '23:59') return words;
  return `${words}, ${date.toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })}`;
}

/** What a member typed as an address: only a web address is ever opened or loaded. */
export function isWebAddress(url: string | null | undefined): url is string {
  return /^https?:\/\//i.test((url ?? '').trim());
}
