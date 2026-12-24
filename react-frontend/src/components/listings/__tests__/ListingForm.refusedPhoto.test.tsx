// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * `api.upload()` returns a refusal, it does not throw. The form never looked at
 * the answer, so a refused photo was lost without a word (24 Dec 2026).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@/test/test-utils';
import { createMockContexts } from '@/test/mock-contexts';

const { mockApi } = vi.hoisted(() => ({
  mockApi: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
    download: vi.fn(),
    upload: vi.fn(),
  },
}));
vi.mock('@/lib/api', () => ({ api: mockApi, default: mockApi }));
vi.mock('@/lib/logger', () => ({ logError: vi.fn() }));
vi.mock('@/lib/helpers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/helpers')>()),
  resolveThumbnailUrl: vi.fn((url: string | undefined) => url || ''),
}));

const mockToast = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() };

// The signed-in editor (id 1) lives in "Editor Street".
vi.mock('@/contexts', () =>
  createMockContexts({
    useAuth: () => ({
      user: { id: 1, name: 'Staff Editor', location: 'Editor Street', latitude: 53.33, longitude: -6.26 },
      isAuthenticated: true,
      login: vi.fn(),
      logout: vi.fn(),
      register: vi.fn(),
      updateUser: vi.fn(),
      refreshUser: vi.fn(),
      status: 'idle' as const,
      error: null,
    }),
    useToast: () => mockToast,
    useTenant: () => ({
      tenant: { id: 2, name: 'Test Tenant', slug: 'test' },
      tenantPath: (p: string) => `/test${p}`,
      hasFeature: vi.fn(() => true),
      hasModule: vi.fn(() => true),
      listingConfig: {
        'listing.min_title_length': 5,
        'listing.min_description_length': 20,
        'listing.require_category': false,
        'listing.require_hours_estimate': false,
      },
    }),
  } as unknown as Parameters<typeof createMockContexts>[0])
);

vi.mock('@/hooks', () => ({
  usePageTitle: vi.fn(),
  useDraftPersistence: vi.fn(() => [{ title: '', description: '', type: 'offer' as const }, vi.fn(), vi.fn()]),
  useMediaQuery: vi.fn(() => false),
}));
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: vi.fn(() => false) }));

vi.mock('@/components/listings/SkillTagsInput', () => ({
  SkillTagsInput: () => <div data-testid="skill-tags-input" />,
}));
vi.mock('@/components/feedback', () => ({
  LoadingScreen: ({ message }: { message: string }) => <div data-testid="loading-screen">{message}</div>,
}));

import { ListingForm } from '../ListingForm';

function serveListing(image: { url: string | null; alt: string | null }): void {
  mockApi.get.mockImplementation((url: string) =>
    Promise.resolve(
      url === '/v2/listings/7'
        ? {
            success: true,
            data: {
              id: 7,
              user_id: 1,
              title: 'Weekly grocery shopping run',
              description: 'A detailed description of the service being offered here.',
              type: 'offer',
              service_type: 'hybrid',
              hours_estimate: 1,
              location: 'Member Town',
              image_url: image.url,
              image_alt: image.alt,
            },
          }
        : { success: true, data: [] },
    ),
  );
}

describe('ListingForm — a photo that the server refuses', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockApi.put.mockResolvedValue({ success: true, data: {} });
    serveListing({ url: null, alt: null });
  });

  async function saveWithPhoto(): Promise<void> {
    const { container } = render(<ListingForm variant="page" listingId="7" />);
    await waitFor(() => expect(screen.getByLabelText(/^title/i)).toHaveValue('Weekly grocery shopping run'));
    const photo = new File(['photo'], 'holiday.png', { type: 'image/png' });
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [photo] } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(mockToast.success).toHaveBeenCalled());
    expect(mockApi.upload).toHaveBeenCalledWith('/v2/listings/7/image', photo, 'image');
  }

  it('says that the photo is missing, and why', async () => {
    mockApi.upload.mockResolvedValue({ success: false, error: 'Please choose another file.' });
    await saveWithPhoto();

    expect(mockToast.warning).toHaveBeenCalledWith(
      "We couldn't add the photo, but your offer or request is saved without it.",
      'Please choose another file.',
    );
  });

  it('says nothing extra when the photo is accepted', async () => {
    mockApi.upload.mockResolvedValue({ success: true, data: { image_url: '/uploads/x.png' } });
    await saveWithPhoto();

    expect(mockToast.warning).not.toHaveBeenCalled();
  });
});
