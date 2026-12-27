// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { api } from '@/lib/api/client';
import { API_V2 } from '@/lib/constants';

export interface TenantBranding {
  logo_url: string | null;
  primary_color: string;
  favicon_url: string | null;
  og_image_url: string | null;
}

/** The community's Jobs switches. Read them with `jobSettings` (lib/jobs/settings.ts), which knows the defaults. */
export interface JobConfig {
  'jobs.tab_saved'?: boolean;
  'jobs.tab_my_postings'?: boolean;
  'jobs.page_alerts'?: boolean;
  'jobs.page_kanban'?: boolean;
  'jobs.page_analytics'?: boolean;
  'jobs.allow_paid'?: boolean;
  'jobs.allow_volunteer'?: boolean;
  'jobs.allow_timebank'?: boolean;
  'jobs.require_salary'?: boolean;
  'jobs.require_cover_message'?: boolean;
  'jobs.enable_cv_upload'?: boolean;
  'jobs.enable_saved_profiles'?: boolean;
  'jobs.enable_interview_scheduling'?: boolean;
  'jobs.enable_offers'?: boolean;
  'jobs.enable_blind_hiring'?: boolean;
  'jobs.moderation_enabled'?: boolean;
  'jobs.enable_employer_branding'?: boolean;
  /** Days until a job closes when its closing date is left empty. 0 = it stays open. */
  'jobs.default_deadline_days'?: number;
  /** 🔴 EUR unless somebody changed it. For money use the job's own currency, then `TenantConfig.currency`. */
  'jobs.default_currency'?: string;
}

export type GroupTabKey =
  | 'tab_feed'
  | 'tab_discussion'
  | 'tab_members'
  | 'tab_events'
  | 'tab_files'
  | 'tab_announcements'
  | 'tab_qa'
  | 'tab_wiki'
  | 'tab_media'
  | 'tab_chatrooms'
  | 'tab_tasks'
  | 'tab_challenges'
  | 'tab_analytics'
  | 'tab_subgroups';

export type GroupTabConfig = Partial<Record<GroupTabKey, boolean>>;

/**
 * Whether each "Generate description" AI button may be offered in this community.
 *
 * The server decides every flag (feature switch, the community's own settings and
 * whether an AI provider is usable) and sends the result. The app does not work any of
 * it out again: a flag shows its button only when it is exactly `true`. A missing
 * object, a missing key or an older server that never sends it all mean hidden.
 * See `lib/tenancy/aiDescriptions.ts`.
 */
export interface AiDescriptionAvailability {
  listings?: boolean;
  jobs?: boolean;
  marketplace?: boolean;
}

export interface TenantConfig {
  translation?: { enabled?: boolean };
  /**
   * The community's numeric id.
   *
   * 🔴 The API has always sent this — `TenantBootstrapController::buildBootstrapData`
   * puts it first, on every one of the three return paths — and this interface simply did
   * not declare it, so nothing in the app could compare the community it is showing
   * against the one a session was issued for. That gap is the whole reason a
   * sub-community member signing in at their hub ended up refused on every request.
   */
  id: number;
  name: string;
  slug: string;
  /** Uppercase ISO 4217 payment currency resolved by the tenant bootstrap. */
  currency?: string;
  tagline: string | null;
  branding: TenantBranding;
  features: Record<string, boolean>;
  modules: Record<string, boolean>;
  volunteering_config?: Record<string, unknown>;
  /** The community's `listing.*` settings, e.g. `listing.enable_favourites`. */
  listing_config?: Record<string, unknown>;
  job_config?: JobConfig;
  /** Server-authoritative visibility for configured group sections. */
  group_tabs?: GroupTabConfig;
  /**
   * `true` while the community is paused for non-payment; absent otherwise. Members
   * see `CommunityPausedGate`'s screen instead of the app.
   */
  billing_paused?: boolean;
  /**
   * Who could join when these details were loaded, which may be hours ago. `closed` also
   * means "no room left". Absent from copies saved before the server sent it (24 December
   * 2026). Ask `useJoining`, not this.
   */
  joining?: 'open' | 'invite_only' | 'closed';
  /** Server-authoritative availability of the AI description buttons. Absent = hidden. */
  ai_descriptions?: AiDescriptionAvailability;
  config: {
    time_unit: string;
    time_unit_plural: string;
    footer_text: string | null;
  };
  /**
   * Public `general.*` tenant settings. `region` (ISO 3166-1 alpha-2) drives
   * date and number formatting — see lib/utils/regionStore. Absent when the
   * community has not set one, in which case the platform default applies.
   */
  settings?: {
    region?: string | null;
  } & Record<string, unknown>;
  /**
   * The community's own contact details, when it has published any.
   *
   * `TenantBootstrapController::buildContactData()` omits each field it has no
   * value for, so every one is optional and the whole object can be absent — a
   * community that has set nothing simply has no contact block. Surfaced on the
   * Contact screen so a member always has a route to their organisers even when
   * the form itself is refused.
   */
  contact?: {
    email?: string;
    phone?: string;
    address?: string;
    location?: string;
  } | null;
  supported_languages: string[];
  default_language: string;
}

export interface TenantListItem {
  id: number;
  slug: string;
  name: string;
  logo_url: string | null;
}

/** GET /api/v2/tenant/bootstrap — config & branding for the active tenant (from X-Tenant-Slug header) */
export function getTenantConfig(): Promise<{ data: TenantConfig }> {
  return api.get<{ data: TenantConfig }>(`${API_V2}/tenant/bootstrap`);
}

/**
 * The same bootstrap, for a community that is NOT the selected one, and without
 * changing anything that is stored.
 *
 * 🔴 This exists so the community picker can find out whether a community can be
 * loaded BEFORE it signs the member out. Switching community necessarily ends the
 * session — a token issued by one community is refused by another — and the picker
 * used to sign out first and discover the new community was unreachable second,
 * which cost the member their session and gave them nothing for it.
 *
 * Sent anonymously on purpose. Bootstrap is what the app calls on a fresh install
 * before anyone has signed in, so it needs no token; and sending the CURRENT
 * community's token while asking about a DIFFERENT one is the exact thing the
 * server answers with `403 "Token tenant does not match requested tenant"` — the
 * same trap that once made the community picker itself unloadable.
 */
export function getTenantConfigFor(slug: string): Promise<{ data: TenantConfig }> {
  return api.get<{ data: TenantConfig }>(`${API_V2}/tenant/bootstrap`, undefined, {
    anonymous: true,
    tenantSlug: slug,
  });
}

/**
 * GET /api/v2/tenants — public list of available tenants (for tenant picker)
 *
 * 🔴 Deliberately sent WITHOUT the stored token. This list is public, and sending a token
 * is what broke it: a member sitting in a community their account does not belong to gets
 * 403 on everything the token touches, so the picker — the only screen that could put them
 * back — could not load. Measured on a device on 2026-08-24. See `RequestOptions.anonymous`.
 */
export function listTenants(): Promise<{ data: TenantListItem[] }> {
  return api.get<{ data: TenantListItem[] }>(`${API_V2}/tenants`, undefined, { anonymous: true });
}
