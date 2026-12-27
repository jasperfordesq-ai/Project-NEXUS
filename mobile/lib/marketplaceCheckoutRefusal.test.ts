// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { ApiResponseError } from '@/lib/api/client';
import { isFinalCheckoutRefusal } from './marketplaceCheckoutRefusal';

it.each([400, 403, 404, 410, 422, 429])('%i is a plain no: nothing was bought', (status) => {
  expect(isFinalCheckoutRefusal(new ApiResponseError(status, 'No'))).toBe(true);
});

it.each([0, 401, 408, 409, 425, 500, 502, 503, 504])('%i may still have bought the item, so the key stays', (status) => {
  expect(isFinalCheckoutRefusal(new ApiResponseError(status, 'Perhaps'))).toBe(false);
});

it('treats anything that is not an answer from the server as unknown', () => {
  expect(isFinalCheckoutRefusal(new Error('Boom'))).toBe(false);
  expect(isFinalCheckoutRefusal(undefined)).toBe(false);
  expect(isFinalCheckoutRefusal({ status: 422 })).toBe(false);
});
