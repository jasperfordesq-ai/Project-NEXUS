// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * A challenge's deadline is typed, sent and shown on the community's own clock.
 *
 * The community here is in London and its deadline is 20:00 on a July evening,
 * which is 19:00 UTC. Where the reader's computer is must not change any of it.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@/test/test-utils';
import { api } from '@/lib/api';

vi.mock('@/lib/api', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(), upload: vi.fn() },
}));

const route = vi.hoisted(() => ({ params: {} as Record<string, string>, navigate: vi.fn() }));
vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useNavigate: () => route.navigate,
  useParams: () => route.params,
}));

const tenant = vi.hoisted(() => ({
  tenant: { id: 2, name: 'Test Tenant', slug: 'test', settings: { timezone: 'Europe/London' } },
  tenantSlug: 'test',
  branding: { name: 'Test Tenant' },
  tenantPath: (path: string) => `/test${path}`,
  hasFeature: () => true,
  hasModule: () => true,
}));
vi.mock('@/contexts/TenantContext', () => ({
  TenantProvider: ({ children }: { children: ReactNode }) => children,
  useTenant: () => tenant,
  useFeature: () => true,
  useModule: () => true,
}));

const auth = vi.hoisted(() => ({
  user: { id: 1, first_name: 'Ada', name: 'Ada', role: 'admin' },
  isAuthenticated: true,
}));
vi.mock('@/contexts/AuthContext', () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => children,
  useAuth: () => auth,
  useAuthOptional: () => auth,
}));

vi.mock('@/hooks', () => ({ usePageTitle: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logError: vi.fn() }));

import { IdeationAdmin } from '@/admin/modules/ideation/IdeationAdmin';
import { CreateChallengePage } from './CreateChallengePage';
import { IdeationPage } from './IdeationPage';
import { ChallengeProgress, IdeaProgress, daysLeft } from './ideaParts';

/** What the server sends for 20:00 in London on 15 July. */
const DEADLINE = '2027-07-15T20:00:00+01:00';

const challenge = {
  id: 10,
  user_id: 1,
  title: 'Greener streets',
  description: 'How?',
  category: null,
  prize_description: null,
  submission_deadline: DEADLINE,
  voting_deadline: null as string | null,
  max_ideas_per_user: null,
  status: 'open',
  cover_image: null,
  tags: [],
  ideas_count: 0,
  views_count: 0,
  favorites_count: 0,
  is_favorited: false,
  is_featured: false,
  created_at: '2027-06-01T09:00:00+00:00',
  creator: { id: 1, name: 'Ada', avatar_url: null },
};

beforeEach(() => {
  vi.clearAllMocks();
  route.params = {};
  vi.mocked(api.get).mockImplementation(((url: string) => Promise.resolve({
    success: true,
    data: /ideation-challenges\/10$/.test(url) ? challenge : /ideation(-challenges)?(\?|$)/.test(url) ? [challenge] : [],
  })) as never);
  vi.mocked(api.post).mockResolvedValue({ success: true, data: { id: 10 } } as never);
  vi.mocked(api.put).mockResolvedValue({ success: true, data: { id: 10 } } as never);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

const deadlineFields = (name: 'Submission Deadline' | 'Voting Deadline') => {
  const group = within(screen.getByRole('group', { name }));
  return { group, day: group.getByLabelText(name), time: group.getByLabelText('Time (optional)') };
};

const fillIn = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });

async function newChallenge() {
  render(<CreateChallengePage />);
  fillIn(await screen.findByLabelText(/^Title/), 'Greener streets');
  fillIn(screen.getByLabelText(/^Description/), 'How?');
}

describe('the challenge form', () => {
  it('sends a day and a time, or a day alone, as they were typed', async () => {
    await newChallenge();
    const ideas = deadlineFields('Submission Deadline');
    fillIn(ideas.day, '2027-07-15');
    fillIn(ideas.time, '20:00');
    fillIn(deadlineFields('Voting Deadline').day, '2027-08-31');
    fireEvent.click(screen.getByRole('button', { name: 'Create Challenge' }));

    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/v2/ideation-challenges', expect.objectContaining({
      submission_deadline: '2027-07-15T20:00',
      voting_deadline: '2027-08-31',
    })));
  });

  it.each(['Europe/London', 'America/New_York', 'Pacific/Auckland'])(
    'shows what was typed when it is opened again in %s, and saves it unchanged',
    async (zone) => {
      vi.stubEnv('TZ', zone);
      route.params = { id: '10' };
      render(<CreateChallengePage />);
      await screen.findByDisplayValue('Greener streets');
      const ideas = deadlineFields('Submission Deadline');
      expect(ideas.day).toHaveValue('2027-07-15');
      expect(ideas.time).toHaveValue('20:00');
      fireEvent.click(screen.getByRole('button', { name: 'Update Challenge' }));

      await waitFor(() => expect(api.put).toHaveBeenCalledWith('/v2/ideation-challenges/10', expect.objectContaining({
        submission_deadline: '2027-07-15T20:00',
        voting_deadline: null,
      })));
    },
  );

  it('takes a deadline away', async () => {
    route.params = { id: '10' };
    render(<CreateChallengePage />);
    await screen.findByDisplayValue('Greener streets');
    const ideas = deadlineFields('Submission Deadline');
    fillIn(ideas.day, '');
    fillIn(ideas.time, '');
    fireEvent.click(screen.getByRole('button', { name: 'Update Challenge' }));

    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/v2/ideation-challenges/10', expect.objectContaining({
      submission_deadline: null,
    })));
  });

  it('says whose clock it is, and what a day without a time means', async () => {
    await newChallenge();
    expect(deadlineFields('Submission Deadline').time)
      .toHaveAccessibleDescription(/Europe\/London.*end of (the|that) day/);
  });

  it('does not lose a time without a day, or a value that is only half typed', async () => {
    await newChallenge();
    fillIn(deadlineFields('Submission Deadline').time, '20:00');
    const { day } = deadlineFields('Voting Deadline');
    // "15/07/----": a browser reports no value for it, and says so only here.
    Object.defineProperty(day, 'validity', { value: { badInput: true } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Challenge' }));

    for (const name of ['Submission Deadline', 'Voting Deadline'] as const) {
      const { group, day: field } = deadlineFields(name);
      expect(group.getByText(/Enter the whole date/)).toBeInTheDocument();
      expect(field).toBeInvalid();
    }
    expect(api.post).not.toHaveBeenCalled();
  });

  it('puts the reason beside the deadline it is about when the server refuses it', async () => {
    const reason = "We couldn't read that closing date. Please enter it again.";
    vi.mocked(api.post).mockResolvedValue({
      success: false,
      error: reason,
      errors: [{ code: 'VALIDATION_ERROR', message: reason, field: 'voting_deadline' }],
    } as never);
    await newChallenge();
    fireEvent.click(screen.getByRole('button', { name: 'Create Challenge' }));

    expect(await deadlineFields('Voting Deadline').group.findByText(reason)).toBeInTheDocument();
    expect(deadlineFields('Submission Deadline').group.queryByText(reason)).not.toBeInTheDocument();
  });
});

describe('where the deadline is shown', () => {
  const screens: Array<[string, () => void]> = [
    ['the list of challenges', () => { render(<IdeationPage />); }],
    ['the steps of a challenge', () => { render(<ChallengeProgress stage={challenge} hasOutcome={false} />); }],
    ['what happens next to an idea', () => {
      render(<IdeaProgress status="submitted" stage={{ ...challenge, submission_deadline: null, voting_deadline: DEADLINE }} />);
    }],
    ['the admin list', () => {
      vi.mocked(api.get).mockResolvedValue({ success: true, data: [{ ...challenge, voting_deadline: DEADLINE }] } as never);
      render(<IdeationAdmin />);
    }],
  ];

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2027-07-01T09:00:00Z'), toFake: ['Date'] });
  });

  it.each(screens)('%s gives the day and the time that were typed', async (_name, show) => {
    vi.stubEnv('TZ', 'Europe/London');
    show();
    const shown = await screen.findByText(/15.*\b20:00\b/);
    expect(shown).not.toHaveTextContent('UTC');
  });

  it.each(screens)('%s tells a reader in another time zone whose time it is', async (_name, show) => {
    vi.stubEnv('TZ', 'America/New_York');
    show();
    expect(await screen.findByText(/15.*\b20:00 \(UTC\+01:00\)/)).toBeInTheDocument();
  });

  it.each(['Europe/London', 'America/New_York'])('counts down to the moment it closes, read in %s', (zone) => {
    vi.stubEnv('TZ', zone);
    const closes = Date.parse('2027-07-15T19:00:00Z');
    expect(daysLeft(DEADLINE, closes - 1000)).toBe(1);
    expect(daysLeft(DEADLINE, closes)).toBe(0);
  });
});
