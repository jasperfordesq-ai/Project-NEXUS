// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { describe, expect, it } from 'vitest';
import { displayHistoryAction, exchangeParties } from './exchangeParties';

const base = {
  requester_id: 1,
  requester_name: 'Caz',
  provider_id: 2,
  provider_name: 'Veronique Denis',
};

describe('exchangeParties', () => {
  it('keeps the stored roles on an offer listing', () => {
    const p = exchangeParties({ ...base, listing_type: 'offer' });
    expect(p.requester.name).toBe('Caz');
    expect(p.provider.name).toBe('Veronique Denis');
  });

  it('keeps the stored roles when the listing type is unknown', () => {
    const p = exchangeParties(base);
    expect(p.requester.id).toBe(1);
    expect(p.provider.id).toBe(2);
  });

  it('names the listing owner as the requester on a request listing', () => {
    // Veronique posted "Singing lesson" as a request; Caz offered to teach.
    const p = exchangeParties({ ...base, listing_type: 'request' });
    expect(p.requester).toMatchObject({ id: 2, name: 'Veronique Denis' });
    expect(p.provider).toMatchObject({ id: 1, name: 'Caz' });
  });
});

describe('displayHistoryAction', () => {
  it('swaps the hour confirmations on a request listing only', () => {
    expect(displayHistoryAction('requester_confirmed', 'request')).toBe('provider_confirmed');
    expect(displayHistoryAction('provider_confirmed', 'request')).toBe('requester_confirmed');
    expect(displayHistoryAction('requester_confirmed', 'offer')).toBe('requester_confirmed');
    expect(displayHistoryAction('request_created', 'request')).toBe('request_created');
  });
});
