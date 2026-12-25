// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { TFunction } from 'i18next';

import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import type { GroupExchange, GroupExchangeStatus } from '@/lib/api/groupExchanges';
import { parseServerInstant } from '@/lib/feed/feedCard';
import { dateLocale } from '@/lib/utils/dateLocale';

type ChipColor = 'default' | 'accent' | 'success' | 'warning' | 'danger';

/** One map for the list and the detail page. The shared Chip's soft colours are contrast-checked. */
export const groupExchangeStatusColors: Record<GroupExchangeStatus, ChipColor> = {
  draft: 'default',
  pending_participants: 'default',
  pending_broker: 'warning',
  active: 'accent',
  pending_confirmation: 'warning',
  completed: 'success',
  cancelled: 'danger',
  disputed: 'danger',
};

/** The kind as a description. On the form the same kinds are instructions ("Type each person's hours"). */
const kindKeys: Partial<Record<string, string>> = {
  workshop: 'groupExchanges.split.workshop',
  team: 'groupExchanges.split.team',
  equal: 'groupExchanges.kindLabel.equal',
  weighted: 'groupExchanges.kindLabel.weighted',
  custom: 'groupExchanges.kindLabel.custom',
};

/** The kind's name, or null for one this version does not know: its stored value is never shown. */
export function groupExchangeKindLabel(t: TFunction, kind: GroupExchange['split_type'] | string): string | null {
  const key = kindKeys[kind];
  return key ? t(key) : null;
}

/** The server sends UTC with no zone; read as local time it named the wrong day near midnight. */
export function groupExchangeDate(value: string | null | undefined): string | null {
  return parseServerInstant(value)?.toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' }) ?? null;
}

/** Only a draft can be changed: later changes would undo everyone's confirmation without telling them. */
export function isGroupExchangeDraft(status: GroupExchangeStatus): boolean {
  return status === 'draft' || status === 'pending_participants';
}

/**
 * The server's reason, except where its wording cannot be shown: the safeguarding refusals are
 * written for messages ("before you can message this member") and are longer than
 * `describeApiError` allows, so a member read "Please check the details and try again".
 */
export function describeGroupExchangeError(error: unknown, t: TFunction, fallback: string): string {
  if (error instanceof ApiResponseError) {
    if (error.code === 'SAFEGUARDING_POLICY_UNAVAILABLE') return t('groupExchanges.errors.checkUnavailable');
    if (error.code === 'VETTING_REQUIRED' || error.code === 'SAFEGUARDING_CONTACT_RESTRICTED') {
      return t('groupExchanges.errors.needsCoordinator');
    }
    // The server words this one as if a coordinator could put it right. It must not hint at a block.
    if (error.code === 'BLOCKED') return t('groupExchanges.errors.notPossible');
  }
  return describeApiError(error, fallback);
}

let changes = 0;

/** Called after anything that changes an exchange, so the list knows its rows are out of date. */
export function markGroupExchangesChanged(): void { changes += 1; }
export function groupExchangeChanges(): number { return changes; }
