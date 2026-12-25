// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { ComponentProps } from 'react';

import { getEvent } from '@/lib/api/events';
import { getExchange } from '@/lib/api/exchanges';
import { getJobDetail } from '@/lib/api/jobs';
import { getMarketplaceListing } from '@/lib/api/marketplace';
import type { Message } from '@/lib/api/messages';
import { getOpportunity } from '@/lib/api/volunteering';
import type { Ionicons } from '@/components/ui/Icon';

interface ContextConfig {
  icon: ComponentProps<typeof Ionicons>['name'];
  labelKey: string;
  pathname: string;
  load: (id: number) => Promise<{ data?: { title?: string | null } | null }>;
}

/**
 * What a conversation can be about. `marketplace` is the phone's own: the server stores the
 * type as it is sent, and the websites show no card for one they do not know.
 */
export const THREAD_CONTEXTS = {
  listing: { icon: 'list-outline', labelKey: 'context.type.listing', pathname: '/(modals)/exchange-detail', load: getExchange },
  event: { icon: 'calendar-outline', labelKey: 'context.type.event', pathname: '/(modals)/event-detail', load: getEvent },
  job: { icon: 'briefcase-outline', labelKey: 'context.type.job', pathname: '/(modals)/job-detail', load: getJobDetail },
  volunteering: { icon: 'heart-outline', labelKey: 'context.type.volunteering', pathname: '/(modals)/volunteering-detail', load: getOpportunity },
  marketplace: { icon: 'storefront-outline', labelKey: 'context.type.marketplace', pathname: '/(modals)/marketplace-detail', load: (id: number) => getMarketplaceListing(id) },
} as const satisfies Record<string, ContextConfig>;

export type ThreadContextType = keyof typeof THREAD_CONTEXTS;
export type ThreadContext = { type: ThreadContextType; id: number };

export function parsePositiveInt(value: number | string | null | undefined): number | undefined {
  if (value == null) return undefined;
  const parsed = typeof value === 'number' ? value : Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

export function resolveThreadContext(
  listingId: number | undefined,
  contextType: string | undefined,
  contextId: number | undefined,
): ThreadContext | null {
  if (listingId) return { type: 'listing', id: listingId };
  if (!contextType || !contextId || !isThreadContextType(contextType)) return null;
  return { type: contextType, id: contextId };
}

export function resolveMessageThreadContext(messages: readonly Message[] | undefined): ThreadContext | null {
  for (const message of messages ?? []) {
    const context = resolveThreadContext(
      parsePositiveInt(message.listing_id),
      message.context_type ?? undefined,
      parsePositiveInt(message.context_id),
    );
    if (context) return context;
  }
  return null;
}

function isThreadContextType(value: string): value is ThreadContextType {
  return Object.prototype.hasOwnProperty.call(THREAD_CONTEXTS, value);
}
