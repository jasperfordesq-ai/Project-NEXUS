// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

'use strict';

/**
 * Which community does a session that has just been issued belong to?
 *
 * Laravel deliberately lets a member of a sub-community sign in at its parent
 * (AuthController::login, "sub-community members"), but the token is issued for
 * the member's OWN community and a refresh is refused for any other. Storing the
 * address's community therefore signed those members out after about fifteen
 * minutes. The website and the phone app make the same correction; the phone's
 * is mobile/lib/tenancy/signInTenant.ts.
 *
 * 🔴 Two kinds of account may stay signed in to a community that is not their
 * own, and must be left where they chose to go (App\Support\Authorization\
 * CrossTenantEntry::mayEnter): platform administrators, anywhere, and a tenant
 * super admin, strictly BELOW its home. So a tenant super admin is moved only
 * when its home is itself below the community it signed in to.
 */

const { getTenantBootstrap, getTenants } = require('./api');

// How far below the address's community to look for a tenant super admin's home.
const MAX_LEVELS = 5;
const MAX_LOOKUPS = 60;

/** Claims of an access token Laravel has just handed us over the API call. */
function accessTokenClaims(accessToken) {
  try {
    const payload = JSON.parse(Buffer.from(String(accessToken).split('.')[1], 'base64url').toString('utf8'));
    return payload && typeof payload === 'object' ? payload : {};
  } catch {
    return {};
  }
}

function isPlatformAdministrator(claims) {
  return Boolean(claims.is_super_admin || claims.is_god) || ['super_admin', 'god'].includes(claims.role);
}

async function loadCommunity(slug) {
  const result = await getTenantBootstrap({ slug });
  return result?.data || {};
}

async function isBelow(homeId, community) {
  let level = [community];
  let lookups = 0;
  for (let depth = 0; depth < MAX_LEVELS && level.length > 0; depth += 1) {
    const children = level.flatMap((entry) => entry?.tenant_switcher?.items || []);
    if (children.some((child) => Number(child.id) === homeId)) return true;
    lookups += children.length;
    if (lookups > MAX_LOOKUPS) return false;
    level = await Promise.all(children.map((child) => loadCommunity(child.slug)));
  }
  return false;
}

/**
 * The slug of the member's own community when they must be taken there, or ''
 * when the address they signed in at is right (or nothing better is known).
 */
async function homeCommunityAfterSignIn(accessToken, addressSlug) {
  const claims = accessTokenClaims(accessToken);
  const homeId = Number(claims.tenant_id) || 0;
  if (!homeId || !addressSlug || isPlatformAdministrator(claims)) return '';

  try {
    const address = await loadCommunity(addressSlug);
    if (!address.id || Number(address.id) === homeId) return '';
    if (claims.is_tenant_super_admin && !(await isBelow(homeId, address))) return '';

    const list = (await getTenants())?.data;
    const home = Array.isArray(list) ? list.find((entry) => Number(entry?.id) === homeId) : null;
    return String(home?.slug || '');
  } catch {
    // Never let this lookup break signing in: without an answer the member
    // stays at the address they used, exactly as before.
    return '';
  }
}

module.exports = { homeCommunityAfterSignIn };
