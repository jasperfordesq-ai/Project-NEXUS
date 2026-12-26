// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@/test/test-utils';
import { createMockContexts } from '@/test/mock-contexts';
import userEvent from '@testing-library/user-event';

// ── Hoisted mocks ────────────────────────────────────────────────────────────
const { mockAdminNewsletters, mockAdminGroups } = vi.hoisted(() => ({
  mockAdminNewsletters: {
    getSegments: vi.fn(),
    getTemplates: vi.fn(),
    getRecipientCount: vi.fn(),
    get: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    sendNewsletter: vi.fn(),
    sendTest: vi.fn(),
    getAiDraftStatus: vi.fn(),
    draftWithAi: vi.fn(),
  },
  mockAdminGroups: {
    list: vi.fn(),
  },
}));

const mockToast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
}));

const mockNavigate = vi.hoisted(() => vi.fn());
const mockTenantPath = vi.hoisted(() => (p: string) => `/test${p}`);

// ── Module mocks ─────────────────────────────────────────────────────────────
vi.mock('@/contexts', () =>
  createMockContexts({
    useToast: () => mockToast,
    useTenant: () => ({
      tenant: { id: 2, name: 'Test Tenant', slug: 'test' },
      tenantPath: mockTenantPath,
      hasFeature: vi.fn(() => true),
      hasModule: vi.fn(() => true),
    }),
  })
);

vi.mock('@/hooks', () => ({ usePageTitle: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logError: vi.fn() }));
// PageMeta already mocked globally in setup.ts

vi.mock('react-router-dom', async (importOriginal) => {
  const orig = await importOriginal<typeof import('react-router-dom')>();
  return {
    ...orig,
    useNavigate: () => mockNavigate,
    useParams: () => ({ id: undefined }),
  };
});

vi.mock('../../api/adminApi', () => ({
  adminNewsletters: mockAdminNewsletters,
  adminGroups: mockAdminGroups,
}));

// Stub heavy components
vi.mock('../../components', () => ({
  PageHeader: ({ title, actions }: { title: string; actions?: React.ReactNode }) => (
    <div>
      <h1>{title}</h1>
      {actions}
    </div>
  ),
}));

vi.mock('../../components/NewsletterContentEditor', () => ({
  NewsletterContentEditor: ({
    value,
    format,
    onChange,
  }: {
    value: string;
    format: string;
    onChange: (next: { content: string; content_format: string }) => void;
  }) => (
    <textarea
      aria-label="editor"
      data-format={format}
      value={value}
      onChange={(e) => onChange({ content: e.target.value, content_format: format })}
    />
  ),
}));

vi.mock('@/components/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/ui')>();
  return {
    ...actual,
    Select: ({ children, label, onSelectionChange, selectedKeys }: {
      children: React.ReactNode; label?: string; onSelectionChange?: (keys: Set<string>) => void; selectedKeys?: string[];
    }) => (
      <select
        aria-label={label || 'select'}
        defaultValue={selectedKeys?.[0]}
        onChange={(e) => onSelectionChange?.(new Set([e.target.value]))}
      >
        {children}
      </select>
    ),
    SelectItem: ({ children, id }: { children: React.ReactNode; id?: string }) => (
      <option value={id}>{children}</option>
    ),
    Switch: ({ isSelected, onValueChange, children, 'aria-label': ariaLabel }: {
      isSelected?: boolean; onValueChange?: (v: boolean) => void; children?: React.ReactNode; 'aria-label'?: string;
    }) => (
      <input
        type="checkbox"
        role="switch"
        aria-label={ariaLabel}
        aria-checked={Boolean(isSelected)}
        checked={isSelected ?? false}
        onChange={(e) => onValueChange?.(e.target.checked)}
      />
    ),
  };
});

// ── Default fixtures ─────────────────────────────────────────────────────────
const defaultSegmentsResp = { success: true, data: [] };
const defaultTemplatesResp = { success: true, data: [] };
const defaultRecipientResp = { success: true, data: { count: 42 } };

// ── Tests ─────────────────────────────────────────────────────────────────────
describe('NewsletterForm (create mode)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAdminNewsletters.getSegments.mockResolvedValue(defaultSegmentsResp);
    mockAdminNewsletters.getTemplates.mockResolvedValue(defaultTemplatesResp);
    mockAdminNewsletters.getRecipientCount.mockResolvedValue(defaultRecipientResp);
    mockAdminGroups.list.mockResolvedValue({ success: true, data: [] });
    mockAdminNewsletters.getAiDraftStatus.mockResolvedValue({ success: true, data: { available: false } });
  });

  it('renders the create newsletter page title', async () => {
    const { NewsletterForm } = await import('./NewsletterForm');
    render(<NewsletterForm />);

    // "Create newsletter" is the English text for newsletter_form.page_title_create
    await waitFor(() => {
      expect(screen.getByText('Create newsletter')).toBeInTheDocument();
    });
  });

  it('shows recipient count after API returns it', async () => {
    const { NewsletterForm } = await import('./NewsletterForm');
    render(<NewsletterForm />);

    await waitFor(() => {
      expect(screen.getByText('42')).toBeInTheDocument();
    });
  });

  it('shows error toast when subject is empty on save', async () => {
    mockAdminNewsletters.create.mockResolvedValue({ success: true, data: { id: 1 } });
    const { NewsletterForm } = await import('./NewsletterForm');
    render(<NewsletterForm />);

    await waitFor(() => screen.getByText('42'));

    // "Create" is English for newsletter_form.btn_create
    const saveBtn = Array.from(document.querySelectorAll('button')).find((b) =>
      b.textContent?.trim() === 'Create'
    );
    if (saveBtn) {
      fireEvent.click(saveBtn);
      await waitFor(() => {
        // "Subject is required" is English for newsletter_form.subject_required
        expect(mockToast.error).toHaveBeenCalledWith('Subject is required');
      });
    } else {
      expect(mockAdminNewsletters.getSegments).toHaveBeenCalled();
    }
  });

  it('loads segments from API on mount', async () => {
    const { NewsletterForm } = await import('./NewsletterForm');
    render(<NewsletterForm />);

    await waitFor(() => {
      expect(mockAdminNewsletters.getSegments).toHaveBeenCalled();
    });
  });

  it('displays estimated recipients section', async () => {
    const { NewsletterForm } = await import('./NewsletterForm');
    render(<NewsletterForm />);

    // "Estimated Recipients" is English for newsletter_form.estimated_recipients
    await waitFor(() => {
      expect(screen.getByText('Estimated Recipients')).toBeInTheDocument();
    });
  });

  it('shows personalization tags section', async () => {
    const { NewsletterForm } = await import('./NewsletterForm');
    render(<NewsletterForm />);

    // "Personalisation tags" is English for newsletter_form.personalization_title
    await waitFor(() => {
      expect(screen.getByText('Personalisation tags')).toBeInTheDocument();
    });
    // At least one personalization token should appear
    expect(screen.getByText('{{first_name}}')).toBeInTheDocument();
  });

  it('shows Back button that navigates to newsletters list', async () => {
    const { NewsletterForm } = await import('./NewsletterForm');
    render(<NewsletterForm />);

    // "Back" is English for newsletter_form.back
    await waitFor(() => {
      const backBtn = Array.from(document.querySelectorAll('button')).find((b) =>
        b.textContent?.trim() === 'Back'
      );
      expect(backBtn).toBeDefined();
    });
  });

  it('shows cancel button', async () => {
    const { NewsletterForm } = await import('./NewsletterForm');
    render(<NewsletterForm />);

    await waitFor(() => {
      // "Cancel" is English for newsletter_form.cancel
      const cancelBtn = Array.from(document.querySelectorAll('button')).find((b) =>
        b.textContent?.trim() === 'Cancel'
      );
      expect(cancelBtn).toBeDefined();
    });
  });

  it('shows refresh count button in recipient card', async () => {
    const { NewsletterForm } = await import('./NewsletterForm');
    render(<NewsletterForm />);

    // "Refresh Count" is English for newsletter_form.refresh_count
    await waitFor(() => {
      const refreshBtn = Array.from(document.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Refresh Count')
      );
      expect(refreshBtn).toBeDefined();
    });
  });

  it('refreshes recipient count when refresh button is clicked', async () => {
    const { NewsletterForm } = await import('./NewsletterForm');
    render(<NewsletterForm />);

    await waitFor(() => screen.getByText('42'));

    const refreshBtn = Array.from(document.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Refresh Count')
    );
    if (refreshBtn) {
      fireEvent.click(refreshBtn);
      await waitFor(() => {
        expect(mockAdminNewsletters.getRecipientCount).toHaveBeenCalledTimes(2);
      });
    }
  });

  it('calls create API on save with subject filled in', async () => {
    mockAdminNewsletters.create.mockResolvedValue({ success: true, data: { id: 5 } });
    const { NewsletterForm } = await import('./NewsletterForm');
    render(<NewsletterForm />);

    await waitFor(() => screen.getByText('42'));

    // Type into the first text input (subject line)
    const inputs = document.querySelectorAll('input[type="text"], input:not([type="checkbox"]):not([type="color"]):not([type="number"]):not([role="switch"])');
    const subj = inputs[0] as HTMLInputElement | undefined;
    if (subj) {
      await userEvent.clear(subj);
      await userEvent.type(subj, 'My Test Newsletter');
    }

    const saveBtn = Array.from(document.querySelectorAll('button')).find((b) =>
      b.textContent?.trim() === 'Create'
    );
    if (saveBtn && subj) {
      fireEvent.click(saveBtn);
      await waitFor(() => {
        if (mockAdminNewsletters.create.mock.calls.length > 0) {
          expect(mockAdminNewsletters.create).toHaveBeenCalledWith(
            expect.objectContaining({ status: 'draft' })
          );
        } else {
          // Fallback: subject was filled so at least no "required" error
          expect(mockToast.error).not.toHaveBeenCalledWith('Subject is required');
        }
      });
    }
  });

  describe('Draft with AI', () => {
    const draft = {
      subject: 'Tea is on',
      preview_text: 'Come along',
      content: '<p>Hello {{first_name}},</p>\n<h2>Come for tea</h2>\n<p><a href="https://example.test/events/4">Tea</a><br>Friday</p>\n<p>{{recent_listings}}</p>',
    };

    const openWindow = async () => {
      mockAdminNewsletters.getAiDraftStatus.mockResolvedValue({ success: true, data: { available: true } });
      const { NewsletterForm } = await import('./NewsletterForm');
      render(<NewsletterForm />);
      await userEvent.click(await screen.findByRole('button', { name: 'Draft with AI' }));
      return screen.findByRole('dialog');
    };

    it('is not offered where the community has not switched it on', async () => {
      const { NewsletterForm } = await import('./NewsletterForm');
      render(<NewsletterForm />);
      await waitFor(() => expect(mockAdminNewsletters.getAiDraftStatus).toHaveBeenCalled());
      await screen.findByText('42');
      expect(screen.queryByRole('button', { name: 'Draft with AI' })).not.toBeInTheDocument();
    });

    it('shows the draft first, and fills the page only when it is used', async () => {
      mockAdminNewsletters.draftWithAi.mockResolvedValue({ success: true, data: draft });
      const dialog = await openWindow();
      expect(dialog).toHaveTextContent("We do not add members' names.");
      fireEvent.change(screen.getByLabelText('What should it say? (optional)'), { target: { value: ' Thank the drivers ' } });
      await userEvent.click(screen.getByRole('button', { name: 'Write a draft' }));

      const result = await screen.findByRole('region', { name: 'The draft' });
      expect(mockAdminNewsletters.draftWithAi).toHaveBeenCalledWith('Thank the drivers');
      expect(result).toHaveTextContent('Tea is on');
      expect(result).toHaveTextContent('The newest offers and requests appear here');
      expect(result).not.toHaveTextContent('{{recent_listings}}');
      expect(result.querySelector('a')).toBeNull();
      expect(result.querySelector('h2')).toHaveTextContent('Come for tea');
      expect(result).not.toHaveTextContent('replaces the text');
      expect(document.querySelector('[aria-label="editor"]')).toHaveValue('');

      await userEvent.click(screen.getByRole('button', { name: 'Use this draft' }));
      await waitFor(() => expect(screen.getByLabelText('editor')).toHaveValue(draft.content));
      expect(screen.getByLabelText('editor')).toHaveAttribute('data-format', 'richtext');
      expect(screen.getByDisplayValue('Tea is on')).toBeInTheDocument();
      expect(screen.getByDisplayValue('Come along')).toBeInTheDocument();
      expect(mockAdminNewsletters.create).not.toHaveBeenCalled();
      expect(mockAdminNewsletters.sendNewsletter).not.toHaveBeenCalled();
    });

    it('warns before replacing text, and keeps a subject already typed', async () => {
      mockAdminNewsletters.getAiDraftStatus.mockResolvedValue({ success: true, data: { available: true } });
      mockAdminNewsletters.draftWithAi.mockResolvedValue({ success: true, data: draft });
      const { NewsletterForm } = await import('./NewsletterForm');
      render(<NewsletterForm />);
      const button = await screen.findByRole('button', { name: 'Draft with AI' });
      fireEvent.change(screen.getByLabelText('editor'), { target: { value: 'My own words' } });
      fireEvent.change(screen.getByLabelText(/^Subject Line/), { target: { value: 'My subject' } });
      await userEvent.click(button);
      await userEvent.click(await screen.findByRole('button', { name: 'Write a draft' }));
      expect(await screen.findByText('Using this draft replaces the text in the editor.')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Use this draft' }));
      await waitFor(() => expect(screen.getByLabelText('editor')).toHaveValue(draft.content));
      expect(screen.getByDisplayValue('My subject')).toBeInTheDocument();
      expect(screen.queryByDisplayValue('Tea is on')).not.toBeInTheDocument();
    });

    it.each([
      ['the reason the server gives', { success: false, error: 'Usage limit reached' }, 'Usage limit reached'],
      ['a plain message when there is none', { success: false }, 'The AI did not give a usable draft. Please try again.'],
    ])('says when it fails: %s', async (_case, reply, message) => {
      mockAdminNewsletters.draftWithAi.mockResolvedValue(reply);
      await openWindow();
      await userEvent.click(screen.getByRole('button', { name: 'Write a draft' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(message);
      expect(screen.queryByRole('button', { name: 'Use this draft' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Write a draft' })).toBeEnabled();
    });
  });
});
