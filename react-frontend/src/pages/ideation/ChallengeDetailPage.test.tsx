// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@/test/test-utils';
import { api } from '@/lib/api';
import type { ReactNode } from 'react';

vi.mock('@/lib/motion', () => ({
  motion: {
    div: ({ children, ...props }: { children?: ReactNode; [k: string]: unknown }) => {
      const { variants: _v, initial: _i, animate: _a, exit: _e, transition: _t, ...rest } = props as Record<string, unknown>;
      return <div {...rest}>{children}</div>;
    },
  },
  AnimatePresence: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));

vi.mock('react-i18next', () => ({
  initReactI18next: {
    type: '3rdParty',
    init: vi.fn(),
  },
  useTranslation: () => ({
    i18n: { language: 'en' },
    t: (key: string, opts?: Record<string, unknown>) =>
      (opts?.fallbackValue as string | undefined) ?? key,
  }),
}));

vi.mock('react-router-dom', async () => {
  const actual = await import('react-router-dom');
  const React = await import('react');
  return {
    ...actual,
    Link: ({ children, to, ...rest }: { children: ReactNode; to: string; [k: string]: unknown }) =>
      React.createElement('a', { href: String(to), ...rest }, children),
    useNavigate: () => vi.fn(),
    useParams: () => ({ id: '3' }),
  };
});

vi.mock('@/lib/api', () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
    upload: vi.fn(),
  },
}));

// 🔴 Mock the context modules by their DIRECT paths, NOT the '@/contexts' barrel.
// ChallengeDetailPage itself imports the barrel, but PageMeta
// (src/components/seo/PageMeta.tsx:26) imports `useTenant` from
// '@/contexts/TenantContext'. Vitest's mock registry is keyed per-specifier, so a
// `vi.mock('@/contexts', ...)` override never reached that import: the real hook
// loaded and threw "useTenant must be used within a TenantProvider"
// (TenantContext.tsx:722), killing every test that got past the loading state.
// (src/test/setup.ts:70 tries to neutralise PageMeta globally, but it mocks the
// '@/components/seo' barrel, which this page also bypasses.)
// Mocking the direct path fixes BOTH importers — the real '@/contexts' barrel just
// re-exports the mocked module, which is also how SocialInteractionPanel and its
// children (useAuth/useTenant/useToast via the barrel) get their values.
// The factories are TOTAL (no importOriginal spread) on purpose: TenantContext
// imports '@/i18n', whose module scope calls i18next.init() with an HTTP backend
// and would clobber the synchronous English resources src/test/setup.ts loads.
// Every name '@/contexts' re-exports from these modules must be present, or the
// barrel's re-export fails to link.
const authState = vi.hoisted(() => ({
  current: {
    user: { id: 1, first_name: 'Test', name: 'Test User', role: 'member' },
    isAuthenticated: true,
  } as { user: { id: number; first_name: string; name: string; role: string }; isAuthenticated: boolean },
}));

vi.mock('@/contexts/TenantContext', () => ({
  TenantProvider: ({ children }: { children: ReactNode }) => children,
  useTenant: () => ({
    tenant: { id: 2, name: 'Test Tenant', slug: 'test' },
    tenantSlug: 'test',
    branding: { name: 'Test Tenant' },
    tenantPath: (p: string) => `/test${p}`,
    hasFeature: () => true,
    hasModule: () => true,
  }),
  useFeature: () => true,
  useModule: () => true,
}));

vi.mock('@/contexts/AuthContext', () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => children,
  useAuth: () => authState.current,
  useAuthOptional: () => authState.current,
}));

vi.mock('@/hooks', () => ({ usePageTitle: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logError: vi.fn() }));
vi.mock(import('@/lib/helpers'), async (importOriginal) => ({
  ...(await importOriginal()),
  cn: (...classes: Array<string | false | null | undefined>) => classes.filter(Boolean).join(' '),
  resolveAvatarUrl: (url: string | null) => url ?? '',
  resolveAssetUrl: (url: string | null) => url ?? '',
  resolveThumbnailUrl: (url: string | null) => url ?? '',
  formatRelativeTime: (d: string) => d,
}));

import { ChallengeDetailPage } from './ChallengeDetailPage';

const mockChallenge = {
  id: 3,
  tenant_id: 2,
  user_id: 5,
  title: 'Zero-Waste Living Challenge',
  description: 'Share your best zero-waste living tips with the community.',
  category: 'Environment',
  status: 'open' as const,
  ideas_count: 7,
  submission_deadline: '2026-12-01T00:00:00Z',
  voting_deadline: null,
  prize_description: '€200 reward',
  max_ideas_per_user: 2,
  created_at: '2026-01-10T10:00:00Z',
  user_idea_count: 0,
  tags: ['waste', 'sustainability'],
  cover_image: null,
  is_favorited: false,
  favorites_count: 5,
  views_count: 73,
  is_featured: false,
  campaign_id: null,
  campaign_name: null,
  creator: { id: 5, name: 'Admin User', avatar_url: null },
};

const mockIdeas = [
  {
    id: 201,
    challenge_id: 3,
    user_id: 10,
    title: 'Reusable Shopping Bags',
    description: 'Bring your own bags to every shop.',
    votes_count: 14,
    comments_count: 3,
    status: 'submitted' as const,
    has_voted: false,
    created_at: '2026-02-01T10:00:00Z',
    image_url: null,
    media: [],
    creator: { id: 10, name: 'Alice Member', avatar_url: null },
  },
];

const mockIdeasResponse = {
  success: true,
  data: mockIdeas,
  meta: { cursor: null, has_more: false },
};

function setupMocks() {
  vi.mocked(api.get).mockImplementation((url: string) => {
    if (url.includes('/ideas')) {
      return Promise.resolve(mockIdeasResponse);
    }
    if (url.includes('/drafts')) {
      return Promise.resolve({ success: true, data: [] });
    }
    return Promise.resolve({ success: true, data: mockChallenge });
  });
}

describe('ChallengeDetailPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.current = {
      user: { id: 1, first_name: 'Test', name: 'Test User', role: 'member' },
      isAuthenticated: true,
    };
  });

  it('renders challenge title and description on success', async () => {
    setupMocks();
    render(<ChallengeDetailPage />);
    await waitFor(() => {
      expect(screen.getByText('Zero-Waste Living Challenge')).toBeInTheDocument();
    });
    expect(screen.getByText('Share your best zero-waste living tips with the community.')).toBeInTheDocument();
  });

  it('renders submitted ideas on success', async () => {
    setupMocks();
    render(<ChallengeDetailPage />);
    await waitFor(() => {
      expect(screen.getByText('Reusable Shopping Bags')).toBeInTheDocument();
    });
  });

  it('shows error state when challenge fetch fails', async () => {
    vi.mocked(api.get).mockRejectedValue(new Error('Network error'));
    render(<ChallengeDetailPage />);
    await waitFor(() => {
      expect(screen.getByText('challenges.load_error')).toBeInTheDocument();
    });
  });

  it('shows Submit Idea button for open challenges when authenticated', async () => {
    setupMocks();
    render(<ChallengeDetailPage />);
    await waitFor(() => {
      expect(screen.getByText('Zero-Waste Living Challenge')).toBeInTheDocument();
    });
    expect(screen.getByText('ideas.submit')).toBeInTheDocument();
  });

  it('shows admin controls for admin users', async () => {
    // Persist the admin identity for the whole render: useAuth is re-read on every
    // commit, so it must not revert to `member` when a fetch resolves.
    authState.current = {
      user: { id: 1, first_name: 'Admin', name: 'Admin User', role: 'admin' },
      isAuthenticated: true,
    };

    setupMocks();
    render(<ChallengeDetailPage />);
    await waitFor(() => {
      expect(screen.getByText('Zero-Waste Living Challenge')).toBeInTheDocument();
    });
    // Admin dropdown menu trigger should be present
    expect(screen.getByRole('button', { name: 'challenge_detail.actions' })).toBeInTheDocument();
  });

  it('shows the organiser actions to an administrator made by a flag, whose role word is still "member"', async () => {
    authState.current = {
      user: { id: 1, first_name: 'Admin', name: 'Admin User', role: 'member', is_tenant_super_admin: true } as typeof authState.current.user,
      isAuthenticated: true,
    };
    setupMocks();
    render(<ChallengeDetailPage />);
    expect(await screen.findByRole('button', { name: 'challenge_detail.actions' })).toBeInTheDocument();
  });

  it('shows prize description when set', async () => {
    setupMocks();
    render(<ChallengeDetailPage />);
    await waitFor(() => {
      expect(screen.getByText('€200 reward')).toBeInTheDocument();
    });
  });

  it('calls the challenge API with correct endpoint', async () => {
    setupMocks();
    render(<ChallengeDetailPage />);
    await waitFor(() => {
      expect(api.get).toHaveBeenCalledWith(
        expect.stringContaining('/v2/ideation-challenges/3'),
      );
    });
  });

  it('shows empty ideas state when no ideas submitted', async () => {
    vi.mocked(api.get).mockImplementation((url: string) => {
      if (url.includes('/ideas')) {
        return Promise.resolve({ success: true, data: [], meta: { cursor: null, has_more: false } });
      }
      if (url.includes('/drafts')) {
        return Promise.resolve({ success: true, data: [] });
      }
      return Promise.resolve({ success: true, data: mockChallenge });
    });
    render(<ChallengeDetailPage />);
    await waitFor(() => {
      expect(screen.getByText('Zero-Waste Living Challenge')).toBeInTheDocument();
    });
    // Positive precondition for the absence assertion: the ideas section actually
    // resolved into its empty state (ChallengeDetailPage.tsx:1137-1154) rather than
    // still spinning.
    expect(screen.getByText('ideas.empty_title')).toBeInTheDocument();
    expect(screen.getByText('ideas.empty_description')).toBeInTheDocument();
    expect(screen.queryByText('Reusable Shopping Bags')).not.toBeInTheDocument();
  });
  // Owner-approved redesign, 22 Dec 2026: a real photo, not a decorative banner.
  it('shows no decorative banner when the challenge has no photo', async () => {
    setupMocks();
    render(<ChallengeDetailPage />);
    await screen.findByText('Zero-Waste Living Challenge');
    expect(screen.queryByTestId('challenge-detail-cover')).not.toBeInTheDocument();
  });

  it('still opens with the challenge\'s cover image when it has one', async () => {
    vi.mocked(api.get).mockImplementation(((url: string) => {
      if (url.includes('/ideas')) return Promise.resolve(mockIdeasResponse);
      if (url.includes('/drafts')) return Promise.resolve({ success: true, data: [] });
      return Promise.resolve({ success: true, data: { ...mockChallenge, cover_image: '/uploads/challenge-3.jpg' } });
    }) as never);
    render(<ChallengeDetailPage />);
    const image = await screen.findByAltText('Zero-Waste Living Challenge');
    expect(image).toHaveAttribute('src', '/uploads/challenge-3.jpg');
    expect(screen.queryByTestId('challenge-detail-cover')).not.toBeInTheDocument();
  });

  // F-595 follow-up (E-104): member-written text must not be able to close the
  // structured-data block early in a prerendered snapshot.
  it('escapes "<" in the structured data', async () => {
    const hostile = 'Name</script><img src=x onerror=alert(1)>';
    vi.mocked(api.get).mockImplementation(((url: string) => {
      if (url.includes('/ideas')) return Promise.resolve(mockIdeasResponse);
      if (url.includes('/drafts')) return Promise.resolve({ success: true, data: [] });
      return Promise.resolve({ success: true, data: { ...mockChallenge, title: hostile, description: hostile } });
    }) as never);
    render(<ChallengeDetailPage />);
    await waitFor(() => {
      expect(document.querySelector('script[type="application/ld+json"]')).not.toBeNull();
    });
    const raw = document.querySelector('script[type="application/ld+json"]')?.textContent ?? '';
    expect(raw).not.toContain('</script>');
    expect(raw).toContain('\\u003c/script');
    expect(JSON.parse(raw).name).toBe(hostile);
  });

  // The server answers a refusal with { success: false } and does not throw, so
  // each of these used to announce success (22 Dec 2026).
  describe('when the server refuses', () => {
    const refusal = { success: false, error: 'The submission deadline has passed.' } as never;

    async function openForm() {
      setupMocks();
      render(<ChallengeDetailPage />);
      fireEvent.click(await screen.findByRole('button', { name: 'ideas.submit' }));
      const title = await screen.findByPlaceholderText('form.title_placeholder');
      fireEvent.change(title, { target: { value: 'My idea' } });
      fireEvent.change(screen.getByPlaceholderText('form.description_placeholder'), { target: { value: 'Every detail' } });
      return title;
    }

    it('keeps the text and gives the reason when an idea is refused', async () => {
      vi.mocked(api.post).mockResolvedValue(refusal);
      const title = await openForm();
      const buttons = screen.getAllByRole('button', { name: 'ideas.submit', hidden: true });
      fireEvent.click(buttons[buttons.length - 1]!);

      expect(await screen.findByText('The submission deadline has passed.')).toBeInTheDocument();
      expect(screen.queryByText('toast.idea_submitted')).not.toBeInTheDocument();
      expect(title).toHaveValue('My idea');
    });

    it('keeps the text and gives the reason when a draft is refused', async () => {
      vi.mocked(api.post).mockResolvedValue(refusal);
      const title = await openForm();
      fireEvent.click(screen.getByRole('button', { name: 'ideas.save_draft' }));

      expect(await screen.findByText('The submission deadline has passed.')).toBeInTheDocument();
      expect(screen.queryByText('ideas.draft_saved')).not.toBeInTheDocument();
      expect(title).toHaveValue('My idea');
    });

    it('does not claim the status changed', async () => {
      authState.current = {
        user: { id: 1, first_name: 'Admin', name: 'Admin User', role: 'admin' },
        isAuthenticated: true,
      };
      setupMocks();
      vi.mocked(api.put).mockResolvedValue(refusal);
      render(<ChallengeDetailPage />);
      fireEvent.click(await screen.findByRole('button', { name: 'challenge_detail.actions' }));
      fireEvent.click(await screen.findByText('admin.set_voting'));

      expect(await screen.findByText('The submission deadline has passed.')).toBeInTheDocument();
      expect(screen.queryByText('admin.status_updated')).not.toBeInTheDocument();
    });
  });

  function withChallenge(challenge: object, ideas: object[] = mockIdeas) {
    vi.mocked(api.get).mockImplementation(((url: string) => {
      if (url.includes('/ideas')) return Promise.resolve({ ...mockIdeasResponse, data: ideas });
      return Promise.resolve({ success: true, data: { ...mockChallenge, ...challenge } });
    }) as never);
  }

  it('hides the submit button when the server says it is not taking ideas', async () => {
    withChallenge({ accepting_submissions: false, submission_unavailable_reason: 'deadline' });
    render(<ChallengeDetailPage />);
    await screen.findByText('Reusable Shopping Bags');
    expect(screen.queryByText('ideas.submit')).not.toBeInTheDocument();
  });

  it('shows no stray 0 for a challenge that is not featured', async () => {
    withChallenge({ is_featured: 0 });
    render(<ChallengeDetailPage />);
    await screen.findByText('Zero-Waste Living Challenge');
    expect(screen.queryByText('0')).not.toBeInTheDocument();
  });

  it('shows an attached picture and will not take a vote the server would refuse', async () => {
    withChallenge({}, [{
      ...mockIdeas[0],
      can_vote: false,
      media: [{ id: 1, idea_id: 201, media_type: 'image', url: 'https://cdn.example.test/bag.jpg', caption: 'A cotton bag', created_at: '2026-02-01' }],
    }]);
    render(<ChallengeDetailPage />);
    expect(await screen.findByAltText('A cotton bag')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /support\.(short|remove)/ })).toBeDisabled();
  });

  it.each([
    [{ status: 'open', submission_deadline: null }, 'progress.challenge_share'],
    [{ status: 'open', submission_deadline: '2020-01-01 00:00:00' }, 'progress.challenge_vote'],
    [{ status: 'voting' }, 'progress.challenge_vote'],
    [{ status: 'evaluating' }, 'progress.challenge_review'],
  ])('shows where the challenge is: %o', async (challenge, step) => {
    withChallenge(challenge);
    render(<ChallengeDetailPage />);
    await screen.findByText('Zero-Waste Living Challenge');
    expect(document.querySelector('[aria-current="step"]')).toHaveTextContent(step);
  });

  it('says how ideas are chosen, whether the list arrives as JSON or as a list', async () => {
    withChallenge({ evaluation_criteria: '["Useful to many","Low upkeep"]' });
    render(<ChallengeDetailPage />);
    expect(await screen.findByText('Useful to many')).toBeInTheDocument();
    expect(screen.getByText('Low upkeep')).toBeInTheDocument();
  });

  it('has one save button, which says when the challenge is saved', async () => {
    withChallenge({ is_favorited: false });
    vi.mocked(api.post).mockResolvedValue({ success: true, data: { favorited: true, favorites_count: 6 } } as never);
    render(<ChallengeDetailPage />);
    const save = await screen.findByRole('button', { name: 'save.save' });
    expect(save).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(save);
    expect(await screen.findByRole('button', { name: 'save.saved' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('uploads the photo picked for a new idea', async () => {
    setupMocks();
    vi.mocked(api.post).mockResolvedValue({ success: true, data: { id: 77 } } as never);
    vi.mocked(api.upload).mockResolvedValue({ success: true, data: { image_url: '/uploads/a.jpg' } } as never);
    render(<ChallengeDetailPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'ideas.submit' }));
    fireEvent.change(await screen.findByPlaceholderText('form.title_placeholder'), { target: { value: 'My idea' } });
    fireEvent.change(screen.getByPlaceholderText('form.description_placeholder'), { target: { value: 'Every detail' } });
    const photo = new File(['x'], 'idea.jpg', { type: 'image/jpeg' });
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [photo] } });
    await screen.findByAltText('compose.image_preview_alt');
    const buttons = screen.getAllByRole('button', { name: 'ideas.submit', hidden: true });
    fireEvent.click(buttons[buttons.length - 1]!);

    await waitFor(() => expect(api.upload).toHaveBeenCalledWith('/v2/ideation-ideas/77/image', photo, 'image'));
    expect(await screen.findByText('toast.idea_submitted')).toBeInTheDocument();
  });
});
