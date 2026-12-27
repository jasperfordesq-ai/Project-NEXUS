// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

const mockGet = jest.fn(async (..._args: unknown[]) => ({}));
const mockDownload = jest.fn(async (..._args: unknown[]) => undefined);
jest.mock('@/lib/api/client', () => ({ api: { get: (...args: unknown[]) => mockGet(...args) } }));
jest.mock('@/lib/constants', () => ({ API_V2: '/api/v2' }));
jest.mock('@/lib/volunteering/authenticatedFileDownload', () => ({ downloadAuthenticatedFile: (...args: unknown[]) => mockDownload(...args) }));

import { openApplicationCv } from './openApplicationCv';

beforeEach(() => jest.clearAllMocks());

it('renews the session, then downloads the CV as the signed-in employer', async () => {
  const isActive = () => true;
  await openApplicationCv(15, 'aoife-cv.pdf', isActive);
  expect(mockGet).toHaveBeenCalledWith('/api/v2/users/me');
  expect(mockDownload).toHaveBeenCalledWith('/api/v2/jobs/applications/15/cv', 'aoife-cv.pdf', {}, { isActive });
  expect(mockGet.mock.invocationCallOrder[0]).toBeLessThan(mockDownload.mock.invocationCallOrder[0]);
});

it('downloads nothing when the session cannot be renewed, and lets a refusal reach the screen', async () => {
  mockGet.mockRejectedValueOnce(new Error('signed out'));
  await expect(openApplicationCv(15, null)).rejects.toThrow('signed out');
  expect(mockDownload).not.toHaveBeenCalled();
  mockDownload.mockRejectedValueOnce(new Error('not allowed'));
  await expect(openApplicationCv(15, ' ')).rejects.toThrow('not allowed');
});
