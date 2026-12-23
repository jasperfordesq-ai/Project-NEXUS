// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@/test/test-utils';
import { createMockContexts } from '@/test/mock-contexts';
import React from 'react';

// ─── Mock @/lib/motion — strip motion-specific props and passthrough ───────────
vi.mock('@/lib/motion', () => {
  const React = require('react');

  const MotionDiv = (
    { children, ref, ...rest }: React.HTMLAttributes<HTMLDivElement> & { ref?: React.Ref<HTMLDivElement> }
  ) => {
    const {
      initial: _i, animate: _a, exit: _e, transition: _t, variants: _v,
      whileHover: _wh, whileTap: _wt, whileFocus: _wf, whileInView: _wiv,
      viewport: _vp, layout: _l, layoutId: _lid, custom: _c,
      drag: _d, dragConstraints: _dc, dragElastic: _de,
      onDragStart: _ods, onDragEnd: _ode,
      ...domProps
    } = rest as Record<string, unknown>;
    return React.createElement('div', { ...domProps, ref }, children);
  };

  const motion = new Proxy({} as Record<string, typeof MotionDiv>, {
    get(_target, prop: string) {
      return (
        { children, ref, ...rest }: React.HTMLAttributes<HTMLElement> & { ref?: React.Ref<HTMLElement> }
      ) => {
        const {
          initial: _i, animate: _a, exit: _e, transition: _t, variants: _v,
          whileHover: _wh, whileTap: _wt, whileFocus: _wf, whileInView: _wiv,
          viewport: _vp, layout: _l, layoutId: _lid, custom: _c,
          drag: _d, dragConstraints: _dc, dragElastic: _de,
          onDragStart: _ods, onDragEnd: _ode,
          ...domProps
        } = rest as Record<string, unknown>;
        return React.createElement(prop, { ...domProps, ref }, children);
      };
    },
  });

  function AnimatePresence({ children }: { children?: React.ReactNode }) {
    return React.createElement(React.Fragment, null, children);
  }

  function MotionConfig({ children }: { children?: React.ReactNode }) {
    return React.createElement(React.Fragment, null, children);
  }

  return { motion, AnimatePresence, MotionConfig, default: motion };
});

// ─── Stub HeroUI Button to avoid React Aria jsdom issues ─────────────────────
vi.mock('@/components/ui', async (importOriginal) => {
  const orig = await importOriginal<Record<string, unknown>>();
  return {
    ...orig,
    Button: ({
      children,
      as: As,
      to,
      endContent,
      ...rest
    }: {
      children: React.ReactNode;
      as?: React.ElementType;
      to?: string;
      endContent?: React.ReactNode;
      [key: string]: unknown;
    }) => {
      if (As) {
        return <As to={to} {...rest}>{children}{endContent}</As>;
      }
      return <button {...(rest as React.ButtonHTMLAttributes<HTMLButtonElement>)}>{children}{endContent}</button>;
    },
  };
});

// ─── Mock react-i18next ───────────────────────────────────────────────────────
vi.mock('react-i18next', async (importOriginal) => {
  const orig = await importOriginal<typeof import('react-i18next')>();
  return {
    ...orig,
    useTranslation: (_ns?: string) => ({
      t: (key: string) => {
        const map: Record<string, string> = {
          'home.cta_section.title': 'Join the Timebank Today',
          'home.cta_section.description': 'Connect with your community through time credits.',
          'home.cta_section.button': 'Get Started',
        };
        return map[key] ?? key;
      },
      i18n: { language: 'en' },
    }),
  };
});

// ─── Auth mock factory — helps avoid inline arrows in dep arrays ──────────────
const { mockAuth, mockTenant } = vi.hoisted(() => ({
  mockTenant: { id: 2, name: 'Test', slug: 'test', joining: undefined as string | undefined },
  mockAuth: {
    isAuthenticated: false as boolean,
    user: null as null | { id: number; name: string },
    login: vi.fn(),
    logout: vi.fn(),
    register: vi.fn(),
    updateUser: vi.fn(),
    refreshUser: vi.fn(),
    status: 'idle' as const,
    error: null,
  },
}));

vi.mock('@/contexts', () =>
  createMockContexts({
    useAuth: () => mockAuth,
    useTenant: () => ({
      tenant: mockTenant,
      tenantPath: (p: string) => `/test${p}`,
      hasFeature: vi.fn(() => true),
      hasModule: vi.fn(() => true),
    }),
  })
);

// ─────────────────────────────────────────────────────────────────────────────

describe('CtaSection', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockAuth.isAuthenticated = false;
    mockTenant.joining = undefined;
  });

  it('renders the section for unauthenticated visitors', async () => {
    const { CtaSection } = await import('./CtaSection');
    render(<CtaSection />);
    // The section's accessible name comes from the h2 text via aria-labelledby
    expect(screen.getByRole('region', { name: /Join the Timebank Today/i })).toBeInTheDocument();
  });

  it('renders the default translated title', async () => {
    const { CtaSection } = await import('./CtaSection');
    render(<CtaSection />);
    expect(screen.getByText('Join the Timebank Today')).toBeInTheDocument();
  });

  it('renders the default translated description', async () => {
    const { CtaSection } = await import('./CtaSection');
    render(<CtaSection />);
    expect(screen.getByText('Connect with your community through time credits.')).toBeInTheDocument();
  });

  it('renders the default translated button text', async () => {
    const { CtaSection } = await import('./CtaSection');
    render(<CtaSection />);
    expect(screen.getByText(/Get Started/)).toBeInTheDocument();
  });

  it('returns null when user is authenticated', async () => {
    mockAuth.isAuthenticated = true;
    const { CtaSection } = await import('./CtaSection');
    const { container } = render(<CtaSection />);
    expect(container.querySelector('section')).toBeNull();
  });

  it('uses custom content.title when provided', async () => {
    const { CtaSection } = await import('./CtaSection');
    render(<CtaSection content={{ title: 'Custom CTA Title' }} />);
    expect(screen.getByText('Custom CTA Title')).toBeInTheDocument();
  });

  it('uses custom content.description when provided', async () => {
    const { CtaSection } = await import('./CtaSection');
    render(<CtaSection content={{ description: 'A custom description here.' }} />);
    expect(screen.getByText('A custom description here.')).toBeInTheDocument();
  });

  it('uses custom content.button_text when provided', async () => {
    const { CtaSection } = await import('./CtaSection');
    render(<CtaSection content={{ button_text: 'Sign Up Now' }} />);
    expect(screen.getByText(/Sign Up Now/)).toBeInTheDocument();
  });

  it('button links to tenant register path by default', async () => {
    const { CtaSection } = await import('./CtaSection');
    render(<CtaSection />);
    const link = screen.getByRole('link');
    expect((link as HTMLAnchorElement).href).toContain('/test/register');
  });

  it('button links to custom button_link when provided via content', async () => {
    const { CtaSection } = await import('./CtaSection');
    render(<CtaSection content={{ button_link: '/join' }} />);
    const link = screen.getByRole('link');
    expect((link as HTMLAnchorElement).href).toContain('/test/join');
  });

  it('h2 has id="cta-heading" for aria-labelledby', async () => {
    const { CtaSection } = await import('./CtaSection');
    render(<CtaSection />);
    const heading = screen.getByRole('heading', { level: 2 });
    expect(heading).toHaveAttribute('id', 'cta-heading');
  });

  it('section has aria-labelledby pointing at the heading', async () => {
    const { CtaSection } = await import('./CtaSection');
    render(<CtaSection />);
    const section = screen.getByRole('region');
    expect(section).toHaveAttribute('aria-labelledby', 'cta-heading');
  });

  // ── Joining: the closing "join us" must not lead people to a form they
  //    cannot finish.
  it('invite only: asks for a code instead of inviting everyone to sign up', async () => {
    mockTenant.joining = 'invite_only';
    const { CtaSection } = await import('./CtaSection');
    render(<CtaSection />);

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('home.cta_section.invite_only_title');
    expect(screen.getByText('home.cta_section.invite_only_description')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'home.cta_have_invite_code' })).toHaveAttribute('href', '/test/register');
    expect(screen.getByRole('link', { name: 'auth.log_in' })).toHaveAttribute('href', '/test/login');
    expect(screen.queryByText('Get Started')).not.toBeInTheDocument();
  });

  it("invite only: keeps the community's own words but not its sign-up button", async () => {
    mockTenant.joining = 'invite_only';
    const { CtaSection } = await import('./CtaSection');
    render(<CtaSection content={{ title: 'Come along', description: 'We meet on Tuesdays.', button_text: 'Sign Up Now' }} />);

    expect(screen.getByText('Come along')).toBeInTheDocument();
    expect(screen.getByText('We meet on Tuesdays.')).toBeInTheDocument();
    expect(screen.queryByText('Sign Up Now')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'home.cta_have_invite_code' })).toBeInTheDocument();
  });

  it('closed: is not shown, because nobody can take up the invitation', async () => {
    mockTenant.joining = 'closed';
    const { CtaSection } = await import('./CtaSection');
    const { container } = render(<CtaSection content={{ title: 'Join us', button_link: '/register' }} />);
    expect(container.querySelector('section')).toBeNull();
  });

  it('closed: still shows an invitation that leads somewhere else', async () => {
    mockTenant.joining = 'closed';
    const { CtaSection } = await import('./CtaSection');
    render(<CtaSection content={{ title: 'Read our story', button_text: 'Our blog', button_link: '/blog' }} />);
    expect(screen.getByRole('link', { name: 'Our blog' })).toHaveAttribute('href', '/test/blog');
  });
});
