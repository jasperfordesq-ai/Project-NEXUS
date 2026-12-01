// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Who asked for help and who is giving it, on an exchange.
 *
 * The database stores the listing owner as `provider_id` and the member who
 * responded as `requester_id`, whatever kind of listing it is. That only matches
 * the words on an OFFER listing. On a REQUEST listing the owner is the member
 * asking for help, and the responder is the one giving time — so showing the
 * stored columns under "Requester" and "Provider" put the two members the wrong
 * way round (a member asking for singing lessons was shown as the Provider).
 *
 * The credit transfer already follows the listing type
 * (`ExchangeWorkflowService`): the member receiving help pays. This helper makes
 * the broker panel's labels agree with it. "Requester" here always means the
 * member asking for help, and "Provider" the member giving time, which is how the
 * broker help guide defines them.
 */

export interface ExchangePartyFields {
  requester_id: number;
  requester_name: string;
  requester_email?: string;
  requester_avatar?: string;
  provider_id: number;
  provider_name: string;
  provider_email?: string;
  provider_avatar?: string;
  listing_type?: string | null;
}

export interface ExchangeParty {
  id: number;
  name: string;
  email?: string;
  avatar?: string;
}

/** True when the exchange started from a request listing (roles are stored swapped). */
export function isRequestListingExchange(exchange: { listing_type?: string | null }): boolean {
  return exchange.listing_type === 'request';
}

/** The member asking for help (`requester`) and the member giving time (`provider`). */
export function exchangeParties(exchange: ExchangePartyFields): {
  requester: ExchangeParty;
  provider: ExchangeParty;
} {
  const stored = {
    requester: {
      id: exchange.requester_id,
      name: exchange.requester_name,
      email: exchange.requester_email,
      avatar: exchange.requester_avatar,
    },
    provider: {
      id: exchange.provider_id,
      name: exchange.provider_name,
      email: exchange.provider_email,
      avatar: exchange.provider_avatar,
    },
  };
  return isRequestListingExchange(exchange)
    ? { requester: stored.provider, provider: stored.requester }
    : stored;
}

/**
 * The history action name to display. History rows record the stored column
 * (`requester_confirmed` / `provider_confirmed`), so on a request listing the
 * two are swapped back to match the member's real role.
 */
export function displayHistoryAction(action: string, listingType?: string | null): string {
  if (listingType !== 'request') return action;
  if (action === 'requester_confirmed') return 'provider_confirmed';
  if (action === 'provider_confirmed') return 'requester_confirmed';
  return action;
}
