// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { api } from '@/lib/api/client';
import { API_V2 } from '@/lib/constants';

/** The switches `GET/PUT /v2/users/me/notifications` holds, by the server's own names. */
export interface NotificationPreferences {
  push_enabled: boolean;
  push_campaigns_opted_in: boolean;
  email_messages: boolean;
  email_connections: boolean;
  email_events: boolean;
  email_listings: boolean;
  email_transactions: boolean;
  email_reviews: boolean;
  email_gamification_milestones: boolean;
  email_gamification_digest: boolean;
  email_digest: boolean;
  email_org_payments: boolean;
  email_org_transfers: boolean;
  email_org_membership: boolean;
  email_org_admin: boolean;
  federation_notifications_enabled: boolean;
}

export type ActivityEmailFrequency = 'off' | 'instant' | 'daily' | 'monthly';
export type ListingsEmailFrequency = 'default' | 'weekly' | 'monthly' | 'off';

export interface ListingsEmailSetting {
  frequency: ListingsEmailFrequency;
  community_default: Exclude<ListingsEmailFrequency, 'default'>;
}

export interface NotificationSettings {
  preferences: NotificationPreferences;
  activity: ActivityEmailFrequency;
  listings: ListingsEmailSetting;
}

/** Everything the page shows. One failure fails it all, so no switch is drawn from a guess. */
export async function getNotificationSettings(): Promise<NotificationSettings> {
  const [preferences, activity, listings] = await Promise.all([
    api.get<{ data: NotificationPreferences }>(`${API_V2}/users/me/notifications`),
    api.get<{ data: { global_frequency?: ActivityEmailFrequency | 'weekly' } }>(`${API_V2}/notifications/settings`),
    api.get<{ data: ListingsEmailSetting }>(`${API_V2}/users/me/listings-digest`),
  ]);
  return {
    preferences: preferences.data,
    // An old choice the server now sends monthly; both websites show it that way too.
    activity: activity.data.global_frequency === 'weekly' ? 'monthly' : activity.data.global_frequency ?? 'off',
    listings: listings.data,
  };
}

export function saveNotificationPreferences(changes: Partial<NotificationPreferences>): Promise<void> {
  return api.put<void>(`${API_V2}/users/me/notifications`, changes);
}

export function saveActivityEmailFrequency(frequency: ActivityEmailFrequency): Promise<void> {
  return api.post<void>(`${API_V2}/notifications/settings`, { context_type: 'global', context_id: 0, frequency });
}

export function saveListingsEmailFrequency(frequency: ListingsEmailFrequency): Promise<void> {
  return api.put<void>(`${API_V2}/users/me/listings-digest`, { frequency });
}
