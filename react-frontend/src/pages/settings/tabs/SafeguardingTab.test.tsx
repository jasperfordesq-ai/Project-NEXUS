// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@/test/test-utils';
import { createMockContexts } from '@/test/mock-contexts';

const toast = {
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
  showToast: vi.fn(),
};

vi.mock('@/lib/api', () => ({
  default: { get: vi.fn(), post: vi.fn() },
  api: { get: vi.fn(), post: vi.fn() },
}));
vi.mock('@/lib/logger', () => ({ logError: vi.fn() }));
vi.mock('@/contexts', () => createMockContexts({ useToast: () => toast }));

import { api } from '@/lib/api';
import { SafeguardingTab, type MemberPreference } from './SafeguardingTab';

const mockedGet = api.get as ReturnType<typeof vi.fn>;
const mockedPost = api.post as ReturnType<typeof vi.fn>;

const preference: MemberPreference = {
  preference_id: 1,
  option_id: 10,
  option_key: 'supervised_matching',
  label: 'Supervised matching',
  description: 'Only matched with broker approval',
  selected_value: 'yes',
  consent_given_at: '2026-01-15T10:00:00Z',
  created_at: '2026-01-15T10:00:00Z',
  activations: {
    requires_broker_approval: true,
    restricts_messaging: false,
    restricts_matching: true,
    requires_vetted_interaction: false,
    vetting_type_required: null,
  },
};

const vettingStatus = {
  policy: {
    configured: true,
    contact_policy_available: true,
    jurisdiction: 'england_wales',
    label: 'England and Wales',
    attestation_code: 'dbs_enhanced',
    attestation_label: 'Enhanced DBS',
    purpose_code: 'safeguarded_member_contact',
  },
  decision: 'not_confirmed',
  review_status: null,
  confirmed_at: null,
  revoked_at: null,
};

const guardian = {
  id: 77,
  guardian_name: 'Grace Guardian',
  assigned_at: '2026-08-01T09:00:00Z',
  consent_given_at: null,
  consent_declined_at: null,
  consent_withdrawn_at: null,
  ward_response_reason: null,
  state: 'pending',
  consent_given: false,
  notes: 'Recorded during onboarding.',
};

let availableOptions: Array<Record<string, unknown>> = [];

function mockLoads(
  statusOverrides: Record<string, unknown> = {},
  preferences = [preference],
  guardians: Array<Record<string, unknown>> = [],
  wards: Array<Record<string, unknown>> = [],
) {
  mockedGet.mockImplementation((url: string) => {
    if (url === '/v2/safeguarding/my-preferences') {
      return Promise.resolve({ success: true, data: { preferences, count: preferences.length } });
    }
    if (url === '/v2/safeguarding/my-vetting-status') {
      return Promise.resolve({ success: true, data: { ...vettingStatus, ...statusOverrides } });
    }
    if (url === '/v2/safeguarding/my-guardians') {
      return Promise.resolve({
        success: true,
        data: { guardians, pending_count: guardians.filter((g) => g.state === 'pending').length },
      });
    }
    if (url === '/v2/safeguarding/my-wards') {
      return Promise.resolve({ success: true, data: { wards } });
    }
    if (url === '/v2/safeguarding/available-options') {
      return Promise.resolve({ success: true, data: { options: availableOptions, count: availableOptions.length } });
    }
    return Promise.resolve({ success: false });
  });
}

describe('SafeguardingTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    availableOptions = [];
    mockLoads();
  });

  it('loads private preferences and community vetting status', async () => {
    render(<SafeguardingTab />);

    await waitFor(() => expect(screen.getByText('Supervised matching')).toBeInTheDocument());
    expect(mockedGet).toHaveBeenCalledWith('/v2/safeguarding/my-preferences');
    expect(mockedGet).toHaveBeenCalledWith('/v2/safeguarding/my-vetting-status');
    expect(screen.getByText('Enhanced DBS')).toBeInTheDocument();
    expect(screen.getByText('Not confirmed')).toBeInTheDocument();
  });

  // Warmth phase 5: the opening tile was a fixed blue.
  it('opens with a tile in the community colour', async () => {
    render(<SafeguardingTab />);

    const tile = await screen.findByTestId('safeguarding-tab-tile');
    expect(tile.className).toContain('bg-accent-soft');
    expect(tile.className).not.toMatch(/blue-/);
    expect(tile.querySelector('svg')?.getAttribute('class')).toContain('text-accent-soft-foreground');
  });

  it('shows a confirmed private community decision', async () => {
    mockLoads({ decision: 'confirmed', confirmed_at: '2026-07-11T10:00:00Z' }, []);
    render(<SafeguardingTab />);

    await waitFor(() => expect(screen.getByText('Confirmed')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Request broker review' })).toBeNull();
  });

  it('requests broker review with a genuinely empty request body', async () => {
    mockedPost.mockResolvedValue({ success: true, data: { status: 'pending' } });
    render(<SafeguardingTab />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Request broker review' })).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Request broker review' }));

    await waitFor(() => expect(mockedPost).toHaveBeenCalledWith('/v2/safeguarding/vetting-review-request'));
    expect(screen.getByRole('button', { name: 'Review requested' })).toBeDisabled();
  });

  // E-145 react-01: a refusal showed only "please try again" and threw the
  // server's own explanation away, so trying again failed the same way.
  it('shows the server reason when a broker review request is refused', async () => {
    mockedPost.mockResolvedValue({ success: false, error: 'A review is already waiting for a broker.', code: 'CONFLICT' });
    render(<SafeguardingTab />);
    fireEvent.click(await screen.findByRole('button', { name: 'Request broker review' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(
      expect.any(String),
      'A review is already waiting for a broker.',
    ));
  });

  it('shows the server reason when confirming a policy review is refused', async () => {
    mockLoads({}, [{ ...preference, policy_review_required: true }]);
    mockedPost.mockResolvedValue({ success: false, error: 'Too many attempts. Wait a minute.', code: 'RATE_LIMITED' });
    render(<SafeguardingTab />);
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm my preferences' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(
      expect.any(String),
      'Too many attempts. Wait a minute.',
    ));
  });

  it('does not offer document, attachment, reference, or notes inputs', async () => {
    const { container } = render(<SafeguardingTab />);
    await waitFor(() => expect(screen.getByText('Enhanced DBS')).toBeInTheDocument());

    expect(container.querySelector('input[type="file"]')).toBeNull();
    expect(container.querySelector('textarea')).toBeNull();
    expect(screen.queryByText(/certificate number/i)).toBeNull();
    expect(screen.getByText(/Do not upload or send a DBS/i)).toBeInTheDocument();
  });

  it('explains what each held choice does', async () => {
    mockLoads({}, [{ ...preference, effects: ['A coordinator looks over any exchange you arrange before it goes ahead.'] }]);
    render(<SafeguardingTab />);

    expect(await screen.findByText('A coordinator looks over any exchange you arrange before it goes ahead.')).toBeInTheDocument();
  });

  it('lets a vetted-only holder switch to coordinator introductions in one step', async () => {
    const switchCopy = {
      heading: 'A gentler option is available',
      body: 'That stops almost everyone reaching you.',
      button: 'Switch to coordinator introductions',
    };
    mockedGet.mockImplementation((url: string) => {
      if (url === '/v2/safeguarding/my-preferences') {
        return Promise.resolve({
          success: true,
          data: { preferences: [preference], count: 1, can_switch_to_coordinator_introductions: true, switch_copy: switchCopy },
        });
      }
      if (url === '/v2/safeguarding/my-vetting-status') return Promise.resolve({ success: true, data: vettingStatus });
      if (url === '/v2/safeguarding/my-guardians') return Promise.resolve({ success: true, data: { guardians: [], pending_count: 0 } });
      if (url === '/v2/safeguarding/my-wards') return Promise.resolve({ success: true, data: { wards: [] } });
      return Promise.resolve({ success: false });
    });
    mockedPost.mockResolvedValue({ success: true, data: { switched: true, message: 'Done.' } });
    render(<SafeguardingTab />);

    fireEvent.click(await screen.findByRole('button', { name: 'Switch to coordinator introductions' }));

    await waitFor(() => expect(mockedPost).toHaveBeenCalledWith('/v2/safeguarding/switch-to-coordinator-introductions'));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Done.'));
  });

  it('does not offer the switch to members who do not hold the vetted-only choice', async () => {
    render(<SafeguardingTab />);
    await waitFor(() => expect(screen.getByText('Supervised matching')).toBeInTheDocument());

    expect(screen.queryByRole('button', { name: /coordinator introductions/i })).toBeNull();
  });

  it('does not offer review when the jurisdiction policy is unavailable', async () => {
    mockLoads({
      policy: { ...vettingStatus.policy, configured: false, contact_policy_available: false },
    });
    render(<SafeguardingTab />);

    await waitFor(() => expect(screen.getByText(/has not configured a supported safeguarding contact policy/i)).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Request broker review' })).toBeNull();
  });

  /**
   * 🔴 Guardian arrangements. These exist because the backend half shipped
   * without a screen: `/v2/safeguarding/my-guardians` and
   * `/v2/safeguarding/consent-to-guardian` were added on 2026-08-05 and had NO
   * caller in either frontend, so a ward still could not see or agree to an
   * arrangement. That is the same defect the endpoints replaced — the column's
   * only writer, SafeguardingService::recordConsent(), had no callers either.
   * An API with no UI is not a fix. These tests are the guard.
   */
  describe('guardian arrangements', () => {
    it('visually distinguishes the admin-recorded arrangement from member-controlled account support', async () => {
      mockLoads({}, [preference], [
        {
          ...guardian,
          state: 'consented',
          consent_given: true,
          consent_given_at: '2026-08-02T09:00:00Z',
          tiers: { listings: 'co_decide', credits: 'none' },
        },
      ]);
      render(<SafeguardingTab />);

      await waitFor(() => expect(screen.getByText('Admin-managed safeguarding arrangement')).toBeInTheDocument());
      expect(screen.getByText('Member-controlled account support')).toBeInTheDocument();
      expect(screen.getByText(/This records who your organisation has identified to support you/i)).toBeInTheDocument();
      expect(screen.getByText('Choose their account support')).toBeInTheDocument();
      expect(screen.getByText('Step 1 of 2')).toBeInTheDocument();
      expect(screen.getByText('Step 2 of 2')).toBeInTheDocument();
      expect(screen.getByText('Current account support')).toBeInTheDocument();
      expect(screen.getByText('Your listings: Prepare only — you approve each one')).toBeInTheDocument();
      expect(screen.getByText('Your time credits: Nothing')).toBeInTheDocument();
    });

    it('fetches arrangements and tells the ward when there are none', async () => {
      render(<SafeguardingTab />);

      await waitFor(() =>
        expect(mockedGet).toHaveBeenCalledWith('/v2/safeguarding/my-guardians'),
      );
      expect(screen.getByText('Guardian arrangements')).toBeInTheDocument();
      expect(
        screen.getByText('No guardian arrangements have been recorded for you.'),
      ).toBeInTheDocument();
    });

    it('shows the ward who is responsible for them, and that it grants nothing', async () => {
      mockLoads({}, [preference], [guardian]);
      render(<SafeguardingTab />);

      await waitFor(() => expect(screen.getByText('Grace Guardian')).toBeInTheDocument());
      expect(screen.getByText('Recorded during onboarding.')).toBeInTheDocument();
      expect(screen.getByText('Waiting for your answer')).toBeInTheDocument();
      expect(screen.getByText('No account support has been granted yet.')).toBeInTheDocument();
      expect(screen.getByText('Why am I seeing this?')).toBeInTheDocument();
      // The record confers no capability, and the screen must say so — no
      // authorisation path anywhere consults safeguarding_assignments.
      expect(screen.getByText(/does not by itself allow them to create listings/i)).toBeInTheDocument();
    });

    it('records the ward’s agreement against the right arrangement', async () => {
      mockLoads({}, [preference], [guardian]);
      mockedPost.mockResolvedValue({ success: true, data: { consent_given: true, already_given: false } });
      render(<SafeguardingTab />);

      const agree = await screen.findByRole('button', { name: 'I agree to this arrangement' });
      fireEvent.click(agree);

      await waitFor(() =>
        expect(mockedPost).toHaveBeenCalledWith('/v2/safeguarding/consent-to-guardian', {
          assignment_id: 77,
        }),
      );
      expect(toast.success).toHaveBeenCalled();
    });

    it('offers withdraw, not agree, once consent is recorded', async () => {
      mockLoads({}, [preference], [
        { ...guardian, state: 'consented', consent_given: true, consent_given_at: '2026-08-02T09:00:00Z' },
      ]);
      render(<SafeguardingTab />);

      await waitFor(() => expect(screen.getByText('Grace Guardian')).toBeInTheDocument());
      expect(screen.queryByRole('button', { name: 'I agree to this arrangement' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Withdraw my agreement' })).toBeInTheDocument();
    });

    /**
     * 🔴 The core gap this work exists to close: a ward could ONLY agree. There
     * was no refusal endpoint and no column to hold the answer. A consent that
     * cannot be refused is not consent.
     */
    it('lets the ward refuse, as plainly as agreeing', async () => {
      mockLoads({}, [preference], [guardian]);
      mockedPost.mockResolvedValue({ success: true, data: { state: 'declined', already: false } });
      render(<SafeguardingTab />);

      fireEvent.click(await screen.findByRole('button', { name: 'I do not agree' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Yes, I do not agree' }));

      await waitFor(() =>
        expect(mockedPost).toHaveBeenCalledWith('/v2/safeguarding/decline-guardian', {
          assignment_id: 77,
        }),
      );
      expect(toast.success).toHaveBeenCalled();
    });

    it('sends an optional reason only when the ward actually gave one', async () => {
      mockLoads({}, [preference], [guardian]);
      mockedPost.mockResolvedValue({ success: true, data: { state: 'declined', already: false } });
      render(<SafeguardingTab />);

      fireEvent.click(await screen.findByRole('button', { name: 'I do not agree' }));
      fireEvent.change(await screen.findByLabelText(/Reason \(optional\)/i), {
        target: { value: '  I would rather not say much  ' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Yes, I do not agree' }));

      await waitFor(() =>
        expect(mockedPost).toHaveBeenCalledWith('/v2/safeguarding/decline-guardian', {
          assignment_id: 77,
          reason: 'I would rather not say much',
        }),
      );
    });

    it('lets the ward withdraw agreement they already gave', async () => {
      mockLoads({}, [preference], [
        { ...guardian, state: 'consented', consent_given: true, consent_given_at: '2026-08-02T09:00:00Z' },
      ]);
      mockedPost.mockResolvedValue({ success: true, data: { state: 'withdrawn', already: false } });
      render(<SafeguardingTab />);

      fireEvent.click(await screen.findByRole('button', { name: 'Withdraw my agreement' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Yes, withdraw it' }));

      await waitFor(() =>
        expect(mockedPost).toHaveBeenCalledWith('/v2/safeguarding/withdraw-guardian-consent', {
          assignment_id: 77,
        }),
      );
    });

    it('lets a ward who refused change their mind', async () => {
      mockLoads({}, [preference], [
        { ...guardian, state: 'declined', consent_declined_at: '2026-08-02T09:00:00Z' },
      ]);
      render(<SafeguardingTab />);

      // The chip carries the date alongside the state, so match loosely.
      await waitFor(() => expect(screen.getByText(/You did not agree/)).toBeInTheDocument());
      expect(screen.getByRole('button', { name: 'I agree after all' })).toBeInTheDocument();
    });

    it('shows the ward their own recorded reason back', async () => {
      mockLoads({}, [preference], [
        { ...guardian, state: 'declined', consent_declined_at: '2026-08-02T09:00:00Z', ward_response_reason: 'Not comfortable yet' },
      ]);
      render(<SafeguardingTab />);

      await waitFor(() => expect(screen.getByText(/Not comfortable yet/)).toBeInTheDocument());
    });

    /**
     * 🔴 Guards against the crash class that took down the Hours report: indexing
     * a lookup table with an unvalidated server value. `NEXT_ACTIONS[undefined]`
     * is undefined and `.includes()` on it throws, killing the whole tab.
     */
    it('does not crash when the server omits or mangles the state field', async () => {
      mockLoads({}, [preference], [
        { ...guardian, state: undefined },
        { ...guardian, id: 78, guardian_name: 'Odd State', state: 'something_new', consent_given_at: '2026-08-02T09:00:00Z' },
      ]);
      render(<SafeguardingTab />);

      await waitFor(() => expect(screen.getByText('Grace Guardian')).toBeInTheDocument());
      // Derived from the timestamps rather than trusted blindly.
      expect(screen.getByText('Odd State')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'I agree to this arrangement' })).toBeInTheDocument();
    });

    it('shows a guardian the people they support, and only when there are any', async () => {
      mockLoads({}, [preference], [], [
        { id: 90, ward_name: 'Wendy Ward', assigned_at: '2026-08-01T09:00:00Z', state: 'declined' },
      ]);
      render(<SafeguardingTab />);

      await waitFor(() => expect(screen.getByText('People you support')).toBeInTheDocument());
      expect(screen.getByText('Wendy Ward')).toBeInTheDocument();
      expect(screen.getByText('They did not agree')).toBeInTheDocument();
      // And it grants nothing — the copy must keep saying so.
      expect(screen.getByText(/does not let you act for them/i)).toBeInTheDocument();
    });

    it('hides the guardian section entirely when they support nobody', async () => {
      mockLoads({}, [preference], [guardian], []);
      render(<SafeguardingTab />);

      await waitFor(() => expect(screen.getByText('Grace Guardian')).toBeInTheDocument());
      expect(screen.queryByText('People you support')).toBeNull();
    });

    it('surfaces a failure instead of silently reporting success', async () => {
      mockLoads({}, [preference], [guardian]);
      mockedPost.mockResolvedValue({ success: false, error: 'nope' });
      render(<SafeguardingTab />);

      fireEvent.click(await screen.findByRole('button', { name: 'I agree to this arrangement' }));

      // api.ts never throws, so a missing `success` check would show success here.
      await waitFor(() => expect(toast.error).toHaveBeenCalled());
      expect(toast.success).not.toHaveBeenCalled();
    });
  });

  it('preserves member preference revocation', async () => {
    mockedPost.mockResolvedValue({ success: true });
    render(<SafeguardingTab />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Revoke' })).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, revoke' }));

    await waitFor(() => expect(mockedPost).toHaveBeenCalledWith('/v2/safeguarding/revoke', { option_id: 10 }));
  });
  describe('adding extra support after joining', () => {
    const openOption = {
      option_id: 42,
      option_key: 'is_vulnerable_adult',
      label: 'I consider myself a vulnerable adult',
      description: 'Choose this if you would like extra care.',
      help_url: null,
      effects: ['Only coordinators and vetted members can message you.'],
    };

    it('lists choices the member can still add, with what each one does', async () => {
      availableOptions = [openOption];
      render(<SafeguardingTab />);

      expect(await screen.findByRole('heading', { name: 'Add extra support' })).toBeInTheDocument();
      expect(screen.getByText('I consider myself a vulnerable adult')).toBeInTheDocument();
      expect(screen.getByText('Only coordinators and vetted members can message you.')).toBeInTheDocument();
      expect(mockedGet).toHaveBeenCalledWith('/v2/safeguarding/available-options');
    });

    it('hides the section when there is nothing left to add', async () => {
      render(<SafeguardingTab />);
      await waitFor(() => expect(screen.getByText('Supervised matching')).toBeInTheDocument());
      expect(screen.queryByRole('heading', { name: 'Add extra support' })).toBeNull();
    });

    it('asks for confirmation, then saves the choice and reloads', async () => {
      availableOptions = [openOption];
      mockedPost.mockResolvedValue({ success: true, data: { added: true, option_id: 42 } });
      render(<SafeguardingTab />);

      fireEvent.click(await screen.findByRole('button', { name: 'Add this' }));
      expect(mockedPost).not.toHaveBeenCalled();
      fireEvent.click(await screen.findByRole('button', { name: 'Yes, add it' }));

      await waitFor(() => expect(mockedPost).toHaveBeenCalledWith('/v2/safeguarding/add-choice', { option_id: 42 }));
      await waitFor(() => expect(toast.success).toHaveBeenCalled());
      expect(mockedGet.mock.calls.filter(([url]) => url === '/v2/safeguarding/available-options').length).toBeGreaterThan(1);
    });

    it('says so when the choice could not be added', async () => {
      availableOptions = [openOption];
      mockedPost.mockResolvedValue({ success: false, error: 'Not allowed' });
      render(<SafeguardingTab />);

      fireEvent.click(await screen.findByRole('button', { name: 'Add this' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Yes, add it' }));

      await waitFor(() => expect(toast.error).toHaveBeenCalled());
      expect(toast.success).not.toHaveBeenCalled();
    });
  });
});
