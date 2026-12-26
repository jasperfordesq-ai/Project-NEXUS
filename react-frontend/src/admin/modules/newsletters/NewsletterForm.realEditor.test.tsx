// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * The rich text editor reads its text once, when it is first put on the page.
 * NewsletterForm.test.tsx uses a stand-in, which cannot show that; here the real
 * editor has to SHOW a draft or a template that takes the place of other text.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@/test/test-utils';
import { createMockContexts } from '@/test/mock-contexts';
import { ConfirmDialogProvider } from '@/components/ui/ConfirmDialog';
import userEvent from '@testing-library/user-event';

const api = vi.hoisted(() => ({
  getSegments: vi.fn(),
  getTemplates: vi.fn(),
  getRecipientCount: vi.fn(),
  get: vi.fn(),
  update: vi.fn(),
  previewContent: vi.fn(),
  getAiDraftStatus: vi.fn(),
  draftWithAi: vi.fn(),
}));

vi.mock('@/contexts', () =>
  createMockContexts({
    useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }),
    useTenant: () => ({
      tenant: { id: 2, name: 'Test Tenant', slug: 'test' },
      tenantPath: (p: string) => `/test${p}`,
      hasFeature: () => true,
      hasModule: () => true,
    }),
  }),
);
vi.mock('@/hooks', () => ({ usePageTitle: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logError: vi.fn() }));
vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useNavigate: () => vi.fn(),
  useParams: () => ({ id: '7' }),
}));
vi.mock('../../api/adminApi', () => ({
  adminNewsletters: api,
  adminGroups: { list: vi.fn().mockResolvedValue({ success: true, data: [] }) },
}));

const editor = () => document.querySelector<HTMLElement>('[contenteditable="true"]');

describe('NewsletterForm with the real editor', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    api.getSegments.mockResolvedValue({ success: true, data: [] });
    api.getTemplates.mockResolvedValue({
      success: true,
      data: [{ id: 3, name: 'Spring news', category: 'starter', content: '<p>Spring words</p>', content_format: 'richtext' }],
    });
    api.getRecipientCount.mockResolvedValue({ success: true, data: { count: 42 } });
    api.previewContent.mockResolvedValue({ success: true, data: { html: '' } });
    api.getAiDraftStatus.mockResolvedValue({ success: true, data: { available: true } });
    api.get.mockResolvedValue({
      success: true,
      data: { id: 7, subject: 'Old', status: 'draft', content: '<p>Old words</p>', content_format: 'richtext' },
    });
    const { NewsletterForm } = await import('./NewsletterForm');
    render(
      <ConfirmDialogProvider>
        <NewsletterForm />
      </ConfirmDialogProvider>,
    );
    await waitFor(() => expect(editor()).toHaveTextContent('Old words'), { timeout: 10000 });
  });

  it('shows each AI draft that is used, in place of what was there', async () => {
    for (const words of ['First draft', 'Second draft']) {
      api.draftWithAi.mockResolvedValue({
        success: true,
        data: { subject: 'S', preview_text: 'P', content: `<h2>${words}</h2>\n<p>{{recent_listings}}</p>` },
      });
      await userEvent.click(await screen.findByRole('button', { name: 'Draft with AI' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Write a draft' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Use this draft' }));
      await waitFor(() => expect(editor()).toHaveTextContent(words), { timeout: 5000 });
      expect(editor()).toHaveTextContent('{{recent_listings}}');
      expect(editor()).not.toHaveTextContent('Old words');
    }
    expect(editor()).not.toHaveTextContent('First draft');
  }, 30000);

  it('shows a template that is picked, in place of what was there', async () => {
    await userEvent.click(screen.getByRole('button', { name: 'Start from a template' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Use this template' }));
    await waitFor(() => expect(editor()).toHaveTextContent('Spring words'), { timeout: 5000 });
    expect(editor()).not.toHaveTextContent('Old words');
  }, 30000);
});
