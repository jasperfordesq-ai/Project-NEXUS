// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

jest.mock('@/lib/api/client', () => ({
  attemptTokenRefresh: jest.fn(),
  authenticatedApiIdentity: jest.fn().mockResolvedValue({ token: 'secret-token', tenantSlug: 'larkbridge' }),
}));

import { API_BASE_URL } from '@/lib/constants';

import { groupMediaSource, isGroupMediaOnOurApi } from './groupMediaSource';

const origin = new URL(API_BASE_URL).origin;

it.each(['/api/v2/groups/7/media/3/file', `${origin}/api/v2/groups/7/media/3/file`])('signs in to our own API for %s', async (address) => {
  const source = await groupMediaSource(address);
  expect(source.uri).toBe(`${origin}/api/v2/groups/7/media/3/file`);
  expect(source.headers).toMatchObject({ Authorization: 'Bearer secret-token', 'X-Tenant-Slug': 'larkbridge' });
});

it.each([
  'https://images.example.test/api/photo.jpg',
  `${origin}.example.test/api/v2/groups/7/media/3/file`,
  '//images.example.test/api/photo.jpg',
  '/uploads/photo.jpg',
])('never sends the sign-in to %s', async (address) => {
  expect((await groupMediaSource(address)).headers).toBeUndefined();
  expect(isGroupMediaOnOurApi(address)).toBe(false);
});
