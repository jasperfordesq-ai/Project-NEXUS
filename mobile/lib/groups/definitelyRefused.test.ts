// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { ApiResponseError } from '@/lib/api/client';

import { definitelyRefused } from './definitelyRefused';

it.each([400, 401, 403, 404, 413, 422])('a %s means nothing was saved', (status) => {
  expect(definitelyRefused(new ApiResponseError(status, 'No'))).toBe(true);
});

it.each([0, 408, 409, 425, 429, 500, 503])('a %s may have been saved after all', (status) => {
  expect(definitelyRefused(new ApiResponseError(status, 'Unknown'))).toBe(false);
});

it('takes no other error for a refusal', () => {
  expect(definitelyRefused(new Error('Storage locked'))).toBe(false);
});
