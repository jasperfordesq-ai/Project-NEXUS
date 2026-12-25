// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { api } from '@/lib/api/client';
import { API_V2 } from '@/lib/constants';
import type { VolunteeringResponse } from '@/lib/api/volunteering';

/**
 * What `GET /v2/volunteering/organisations` and `/{id}` send, checked against the server on
 * 25 Dec 2026. Neither sends a location, a "verified" flag, or member or listing counts, all of
 * which this type used to offer and the screens used to draw.
 */
export interface Organisation {
  id: number;
  name: string;
  description: string | null;
  logo_url?: string | null;
  website: string | null;
  contact_email?: string | null;
  opportunity_count?: number;
  total_hours?: number;
  volunteer_count?: number;
  /** 0 when nobody has given a rating. */
  average_rating?: number | null;
  review_count?: number;
  /** Always approved or active: the server answers 404 for any other, also to its owner. */
  status?: string | null;
  created_at: string;
}

export interface OrganisationsResponse {
  data: Organisation[];
  meta: {
    has_more: boolean;
    cursor: string | null;
  };
}

export interface CreateOrganisationPayload {
  name: string;
  description: string;
  contact_email: string;
  website?: string;
  idempotency_key?: string;
}

/**
 * GET /api/v2/volunteering/organisations — list organisations for the current tenant.
 * Supports cursor-based pagination and optional full-text search.
 */
export function getOrganisations(
  cursor: string | null,
  search?: string,
): Promise<OrganisationsResponse> {
  return api.get<OrganisationsResponse>(`${API_V2}/volunteering/organisations`, {
    ...(cursor ? { cursor } : {}),
    ...(search ? { search } : {}),
  });
}

/**
 * GET /api/v2/volunteering/organisations/{id} — get a single organisation by ID.
 */
export function getOrganisation(id: number): Promise<{ data: Organisation }> {
  return api.get<{ data: Organisation }>(`${API_V2}/volunteering/organisations/${id}`);
}

/**
 * GET /api/v2/volunteering/opportunities — the open opportunities of one organisation,
 * as the website lists them on its page for the organisation.
 */
export function getOrganisationOpportunities(
  organisationId: number,
  cursor: string | null,
): Promise<VolunteeringResponse> {
  return api.get<VolunteeringResponse>(`${API_V2}/volunteering/opportunities`, {
    organization_id: String(organisationId),
    per_page: '50',
    ...(cursor ? { cursor } : {}),
  });
}

/**
 * POST /api/v2/volunteering/organisations — register a new volunteer organisation.
 */
export function createOrganisation(payload: CreateOrganisationPayload): Promise<{ data: Organisation }> {
  if (payload.idempotency_key) {
    return api.post<{ data: Organisation }>(`${API_V2}/volunteering/organisations`, payload, {
      headers: { 'Idempotency-Key': payload.idempotency_key },
    });
  }
  return api.post<{ data: Organisation }>(`${API_V2}/volunteering/organisations`, payload);
}
