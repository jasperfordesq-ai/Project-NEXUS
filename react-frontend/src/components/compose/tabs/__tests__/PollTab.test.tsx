// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Tests for PollTab component
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@/test/test-utils';
import userEvent from '@testing-library/user-event';
import { api } from '@/lib/api';

vi.mock('@/lib/api', () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

const mockToast = {
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
};

vi.mock('@/contexts', () => ({
  useAuth: vi.fn(() => ({
    isAuthenticated: true,
    user: { id: 1, first_name: 'Alice', avatar: '/alice.png' },
  })),
  useToast: vi.fn(() => mockToast),

  useTheme: () => ({ resolvedTheme: 'light', toggleTheme: vi.fn(), theme: 'system', setTheme: vi.fn() }),
  useNotifications: () => ({ unreadCount: 0, counts: {}, notifications: [], markAsRead: vi.fn(), markAllAsRead: vi.fn(), hasMore: false, loadMore: vi.fn(), isLoading: false, refresh: vi.fn() }),
  usePusher: () => ({ channel: null, isConnected: false }),
  usePusherOptional: () => null,
  useCookieConsent: () => ({ consent: null, showBanner: false, openPreferences: vi.fn(), resetConsent: vi.fn(), saveConsent: vi.fn(), hasConsent: vi.fn(() => true), updateConsent: vi.fn() }),
  readStoredConsent: () => null,
  useMenuContext: () => ({ headerMenus: [], mobileMenus: [], hasCustomMenus: false }),
  useFeature: vi.fn(() => true),
  useModule: vi.fn(() => true),
  useTenant: () => ({ tenant: { id: 2, name: 'Test', slug: 'test', tagline: null }, branding: { name: 'Test', logo_url: null }, tenantSlug: 'test', tenantPath: (p) => '/test' + p, isLoading: false, hasFeature: vi.fn(() => true), hasModule: vi.fn(() => true) }),
}));

vi.mock('@/lib/helpers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/helpers')>();
  return {
    ...actual,
    resolveAvatarUrl: vi.fn((url: string | undefined) => url || '/default-avatar.png'),
  };
});

vi.mock('@/lib/logger', () => ({
  logError: vi.fn(),
}));

// Mock hooks that use localStorage
vi.mock('@/hooks', async () => {
  const React = await import('react');
  return {
    useDraftPersistence: vi.fn((_key: string, fallbackValue: unknown) => {
      const [state, setState] = React.useState(fallbackValue);
      const clearState = () => setState(fallbackValue);
      return [state, setState, clearState];
    }),
  };
});

vi.mock('@/hooks/useMediaQuery', () => ({
  useMediaQuery: vi.fn(() => false), // desktop by default
}));

// Mock ComposeSubmitContext (path is relative to the source file being tested,
// but vitest resolves vi.mock paths relative to the test file)
vi.mock('@/components/compose/ComposeSubmitContext', () => ({
  useComposeSubmit: vi.fn(() => ({
    registration: null,
    register: vi.fn(),
    unregister: vi.fn(),
  })),
}));

// Avoid complex rendering of EmojiPicker
vi.mock('@/components/compose/shared/EmojiPicker', () => ({
  EmojiPicker: ({ onSelect }: { onSelect: (e: string) => void }) => (
    <button data-testid="emoji-picker" onClick={() => onSelect('😊')}>Emoji</button>
  ),
}));


import { PollTab } from '../PollTab';

const defaultProps = {
  onSuccess: vi.fn(),
  onClose: vi.fn(),
  groupId: undefined,
  templateData: undefined,
};

describe('PollTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders without crashing', () => {
    render(<PollTab {...defaultProps} />);
    expect(document.body).toBeTruthy();
  });

  it('renders 2 poll option inputs by default', () => {
    render(<PollTab {...defaultProps} />);
    const optionInputs = screen.getAllByRole('textbox', { name: /^option \d/i });
    expect(optionInputs).toHaveLength(2);
  });

  it('keeps an option input mounted and focused while typing', async () => {
    const user = userEvent.setup();
    render(<PollTab {...defaultProps} />);
    const optionInput = screen.getByRole('textbox', { name: 'Option 1' });

    await user.type(optionInput, 'Community garden');

    expect(screen.getByRole('textbox', { name: 'Option 1' })).toBe(optionInput);
    expect(optionInput).toHaveValue('Community garden');
    expect(optionInput).toHaveFocus();
  });

  it('renders Add Option button', () => {
    render(<PollTab {...defaultProps} />);
    expect(screen.getByText(/add option/i)).toBeInTheDocument();
  });

  it('renders Cancel button on desktop', () => {
    render(<PollTab {...defaultProps} />);
    expect(screen.getByRole('button', { name: /cancel/i })).toBeInTheDocument();
  });

  it('calls onClose when Cancel is clicked', () => {
    const onClose = vi.fn();
    render(<PollTab {...defaultProps} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
    expect(onClose).toHaveBeenCalled();
  });

  it('keeps the button off until there is a question', () => {
    render(<PollTab {...defaultProps} />);

    // The component disables the Create Poll button when the question is empty
    // (canSubmit is false), which prevents the user from submitting.
    const createBtn = screen.getAllByRole('button').find((b) =>
      b.textContent?.toLowerCase().includes('poll')
    );
    expect(createBtn).toBeDefined();
    expect(createBtn).toBeDisabled();
  });

  it('counts the question against the limit the server accepts', () => {
    render(<PollTab {...defaultProps} />);
    expect(screen.getByText('0 of 255 characters')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /^question/i })).toHaveAttribute('maxlength', '255');
  });

  it('renders emoji picker', () => {
    render(<PollTab {...defaultProps} />);
    expect(screen.getByTestId('emoji-picker')).toBeInTheDocument();
  });

  it('renders remove option buttons only when more than 2 options exist', () => {
    render(<PollTab {...defaultProps} />);
    // Initially 2 options — no remove buttons
    expect(screen.queryByRole('button', { name: /remove option/i })).not.toBeInTheDocument();
  });
});
