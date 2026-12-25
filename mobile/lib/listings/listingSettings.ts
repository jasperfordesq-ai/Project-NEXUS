// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { TenantConfig } from '@/lib/api/tenant';

/** A community can switch saving off; the server then refuses every save. Absent means on. */
export function listingSavingEnabled(tenant: Pick<TenantConfig, 'listing_config'> | null | undefined): boolean {
  return tenant?.listing_config?.['listing.enable_favourites'] !== false;
}
