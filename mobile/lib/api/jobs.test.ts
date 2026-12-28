// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * `lib/api/jobs.ts` was the only one of 46 API modules with no test, and it is
 * one of the larger ones (473 lines, 31 exported calls).
 *
 * Two behaviours in it are worth pinning above the rest.
 *
 * 1. **Optional query parameters must be omitted, not sent empty.** Several
 *    listing calls build a query object conditionally. Sending `status=` or
 *    `cursor=undefined` changes what the API returns, and the mistake is
 *    invisible locally because Laravel tends to ignore a blank filter.
 *
 * 2. **Offer and interview errors must reach the screen.** The native API client
 *    throws `ApiResponseError` on a non-2xx, network failure, timeout or
 *    unrecoverable 401. Candidate and employer controls depend on that rejection
 *    to retain the action and show the server reason instead of implying success.
 */

/**
 * 🔴 A recording stand-in for FormData, and it has to be one.
 *
 * React Native's FormData keeps what it was handed and exposes it as `_parts`; the
 * platform implementation this test environment provides coerces a non-Blob value with
 * `String()`, so the file descriptor the app appends arrives as "[object Object]" and the
 * assertion can only ever check that SOMETHING was appended. The device behaviour is the
 * one worth pinning, so it is the one modelled here.
 */
class RecordingFormData {
  readonly _parts: [string, unknown][] = [];
  append(name: string, value: unknown) { this._parts.push([name, value]); }
}
 
(global as any).FormData = RecordingFormData;

function formParts(form: unknown): [string, unknown][] {
  return (form as RecordingFormData)._parts;
}

jest.mock('@/lib/api/client', () => ({
  api: { get: jest.fn(), post: jest.fn(), put: jest.fn(), patch: jest.fn(), delete: jest.fn(), upload: jest.fn() },
  ApiResponseError: class ApiResponseError extends Error {
    status!: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
      this.name = 'ApiResponseError';
    }
  },
  registerUnauthorizedCallback: jest.fn(),
}));

jest.mock('@/lib/constants', () => ({
  API_V2: '/api/v2',
  API_BASE_URL: 'https://test.api',
  STORAGE_KEYS: { AUTH_TOKEN: 'auth_token', TENANT_SLUG: 'tenant_slug' },
  TIMEOUTS: { API_REQUEST: 15_000, API_JOB_APPLY: 45_000 },
  DEFAULT_TENANT: 'test-tenant',
}));

import { api, ApiResponseError } from '@/lib/api/client';
import {
  acceptInterview,
  acceptOffer,
  applyToJob,
  cancelJobInterview,
  createJobOffer,
  createJob,
  createJobAlert,
  declineInterview,
  deleteJob,
  deleteJobAlert,
  generateJobDescription,
  getInterviewCalendarLinks,
  getJobAlerts,
  getJobAnalytics,
  getJobApplicationHistory,
  getJobApplications,
  getJobDetail,
  getJobPredictions,
  getJobs,
  getMyApplications,
  getMyInterviews,
  getMyOffers,
  getMyPostings,
  getSavedJobs,
  getSavedCoverMessage,
  saveCoverMessage,
  pauseJobAlert,
  proposeJobInterview,
  rejectOffer,
  renewJob,
  resumeJobAlert,
  saveJob,
  unsaveJob,
  updateJob,
  updateJobApplication,
  updateJobStatus,
  withdrawJobApplication,
  withdrawJobOffer,
} from './jobs';

const mockGet = api.get as jest.Mock;
const mockPost = api.post as jest.Mock;
const mockPut = api.put as jest.Mock;
const mockDelete = api.delete as jest.Mock;

describe('jobs listing and detail', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGet.mockResolvedValue({ data: [] });
  });

  it('omits every optional filter when none is supplied', async () => {
    await getJobs({});

    expect(mockGet).toHaveBeenCalledWith('/api/v2/jobs', {});
  });

  it('passes only the filters that were actually set', async () => {
    await getJobs({ search: 'garden', type: 'volunteer', commitment: 'weekly', cursor: 'c1' });

    expect(mockGet).toHaveBeenCalledWith('/api/v2/jobs', {
      cursor: 'c1',
      search: 'garden',
      type: 'volunteer',
      commitment: 'weekly',
    });
  });

  it('drops a null cursor and an empty search rather than sending them blank', async () => {
    // `search=` is a different request from no search: it can turn a full listing
    // into an empty result set depending on how the filter is applied.
    await getJobs({ cursor: null, search: '', type: undefined });

    expect(mockGet).toHaveBeenCalledWith('/api/v2/jobs', {});
  });

  it('requests a single vacancy by id', async () => {
    await getJobDetail(42);

    expect(mockGet).toHaveBeenCalledWith('/api/v2/jobs/42');
  });

  it('asks for remote jobs only, and for an order, when they are chosen', async () => {
    await getJobs({ is_remote: true, sort: 'deadline' });

    expect(mockGet).toHaveBeenCalledWith('/api/v2/jobs', { is_remote: '1', sort: 'deadline' });
  });

  it('does not send "remote: no": the server reads any answer as yes', async () => {
    await getJobs({ is_remote: false });

    expect(mockGet).toHaveBeenCalledWith('/api/v2/jobs', {});
  });

  it('reads owner-only analytics and predictions from per-job endpoints', async () => {
    await getJobAnalytics(42);
    await getJobPredictions(42);

    expect(mockGet).toHaveBeenCalledWith('/api/v2/jobs/42/analytics');
    expect(mockGet).toHaveBeenCalledWith('/api/v2/jobs/42/predictions');
  });
});

describe('job application lists', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGet.mockResolvedValue({ data: [] });
  });

  it('sends no query at all when no cursor or status is given', async () => {
    // An empty `status=` is not the same request as no status.
    await getMyApplications({});

    expect(mockGet).toHaveBeenCalledWith('/api/v2/jobs/my-applications', {});
  });

  it('sends only the filters actually provided', async () => {
    await getMyApplications({ status: 'pending', cursor: 'abc' });

    expect(mockGet).toHaveBeenCalledWith('/api/v2/jobs/my-applications', {
      status: 'pending',
      cursor: 'abc',
    });
  });

  it('treats an explicitly null cursor as absent rather than sending "null"', async () => {
    await getMyApplications({ cursor: null });

    expect(mockGet).toHaveBeenCalledWith('/api/v2/jobs/my-applications', {});
  });

  // 🔴 Copied from the server. Tests used to answer with a plain list here, which the server
  // never sends, and every member's applications stayed empty on a phone.
  const serverAnswer = {
    data: {
      items: [{
        id: 15, vacancy_id: 36, user_id: 4, status: 'shortlisted', stage: 'shortlisted', message: 'Hello', cv_filename: null,
        created_at: '2026-12-27T18:02:11.000000Z', updated_at: '2026-12-27T18:05:40.000000Z',
        vacancy: { id: 36, title: 'Gardener', type: 'paid', commitment: 'part_time', status: 'open', location: 'Cork', is_remote: false, deadline: '2027-01-15 00:00:00' },
        interview: null, offer: null,
      }],
      cursor: 'MTU=',
      has_more: true,
    },
    meta: { base_url: 'https://api.example.test' },
  };

  it('reads the applications out of the answer the server really sends', async () => {
    mockGet.mockResolvedValue(serverAnswer);

    await expect(getMyApplications({})).resolves.toEqual({
      data: serverAnswer.data.items,
      meta: { has_more: true, cursor: 'MTU=' },
    });
  });

  it('knows the last page, where the server leaves the cursor empty', async () => {
    mockGet.mockResolvedValue({ data: { items: [], cursor: null, has_more: false }, meta: {} });

    await expect(getMyApplications({})).resolves.toEqual({ data: [], meta: { has_more: false, cursor: null } });
  });

  it('also reads a plain list with its page details beside it', async () => {
    mockGet.mockResolvedValue({ data: serverAnswer.data.items, meta: { has_more: true, cursor: 'c2' } });

    await expect(getMyApplications({})).resolves.toEqual({
      data: serverAnswer.data.items,
      meta: { has_more: true, cursor: 'c2' },
    });
  });

  it('lists the jobs the member saved, a page at a time', async () => {
    await getSavedJobs({});
    await getSavedJobs({ cursor: 'c2' });

    expect(mockGet).toHaveBeenNthCalledWith(1, '/api/v2/jobs/saved', {});
    expect(mockGet).toHaveBeenNthCalledWith(2, '/api/v2/jobs/saved', { cursor: 'c2' });
  });

  it('lists the vacancies the member has posted from a separate endpoint', async () => {
    await getMyPostings({});

    expect(mockGet).toHaveBeenCalledWith('/api/v2/jobs/my-postings', {});
  });

  it('reads the applications for a vacancy the member owns', async () => {
    await getJobApplications(42);

    expect(mockGet).toHaveBeenCalledWith('/api/v2/jobs/42/applications');
  });

  it('reads one application history by APPLICATION id, not by job id', async () => {
    // The path lives under /jobs/applications/, so passing a job id here would
    // silently return another member's history or nothing at all.
    await getJobApplicationHistory(900);

    expect(mockGet).toHaveBeenCalledWith('/api/v2/jobs/applications/900/history');
  });
});

describe('acting on a vacancy', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPost.mockResolvedValue({ success: true, message: 'ok' });
    mockPut.mockResolvedValue({ data: {} });
    mockDelete.mockResolvedValue(undefined);
  });

  /**
   * 🔴 The timeout is load-bearing, not a tuning preference.
   *
   * The endpoint sends TWO emails inside the request — a confirmation to the applicant and
   * an alert to the employer — before it answers, and was measured at 9.5s against the
   * ordinary 15s mutation timeout on 2026-08-23. The application row is written in the
   * first second, so a timeout does not undo it: the member is told their application
   * failed while the employer already has it, and applying again is refused as a duplicate.
   */
  it('submits an application with the covering message and its own longer timeout', async () => {
    await applyToJob(42, 'I would like to help.');

    expect(mockPost).toHaveBeenCalledWith(
      '/api/v2/jobs/42/apply',
      { message: 'I would like to help.' },
      { timeout: 45_000 },
    );
  });

  /**
   * 🔴 The `cv` part has always been accepted by this endpoint and the app never sent one,
   * so every application made from a phone arrived with a covering message and nothing to
   * read — including from members who had saved a CV, which the server does NOT attach for
   * them.
   */
  it('sends a CV as multipart, on the field name the API reads', async () => {
    const { api } = require('@/lib/api/client');
    (api.upload as jest.Mock).mockResolvedValue({ success: true, message: 'ok' });

    await applyToJob(42, 'I would like to help.', {
      uri: 'file:///cache/aoife-cv.pdf',
      name: 'aoife-cv.pdf',
      mimeType: 'application/pdf',
    });

    expect(api.upload).toHaveBeenCalledWith('/api/v2/jobs/42/apply', expect.any(RecordingFormData), { timeout: 45_000 });
    // Still the ordinary JSON path when there is no file, so the common case is unchanged.
    expect(mockPost).not.toHaveBeenCalled();

    const parts = formParts((api.upload as jest.Mock).mock.calls[0][1]);
    expect(parts.map(([name]) => name).sort()).toEqual(['cv', 'message']);
    expect(parts.find(([name]) => name === 'cv')?.[1]).toMatchObject({
      uri: 'file:///cache/aoife-cv.pdf',
      name: 'aoife-cv.pdf',
      type: 'application/pdf',
    });
  });

  it('names a type the server can sniff when the device reported none', async () => {
    const { api } = require('@/lib/api/client');
    (api.upload as jest.Mock).mockResolvedValue({ success: true, message: 'ok' });

    await applyToJob(42, 'Hello.', { uri: 'file:///cache/cv.pdf', name: 'cv.pdf', mimeType: '' });

    const parts = formParts((api.upload as jest.Mock).mock.calls[0][1]);
    expect(parts.find(([name]) => name === 'cv')?.[1]).toMatchObject({ type: 'application/octet-stream' });
  });

  it('saves and unsaves through the same path with different verbs', async () => {
    await saveJob(42);
    await unsaveJob(42);

    expect(mockPost).toHaveBeenCalledWith('/api/v2/jobs/42/save');
    expect(mockDelete).toHaveBeenCalledWith('/api/v2/jobs/42/save');
  });

  it('creates and updates a vacancy on the collection and item paths', async () => {
    mockPost.mockResolvedValue({ data: { id: 1 } });

    await createJob({ title: 'Gardener' } as never);
    await updateJob(42, { title: 'Head Gardener' } as never);

    expect(mockPost).toHaveBeenCalledWith('/api/v2/jobs', { title: 'Gardener' });
    expect(mockPut).toHaveBeenCalledWith('/api/v2/jobs/42', { title: 'Head Gardener' });
  });

  it('sends a stable job creation key in both the body and standard header', async () => {
    mockPost.mockResolvedValue({ data: { id: 1 } });
    const payload = {
      title: 'Gardener',
      description: 'Help in the garden.',
      type: 'volunteer',
      commitment: 'flexible',
      idempotency_key: 'mobile-job-create-123',
    } as const;

    await createJob(payload);

    expect(mockPost).toHaveBeenCalledWith('/api/v2/jobs', payload, {
      headers: { 'Idempotency-Key': 'mobile-job-create-123' },
    });
  });

  it('changes a vacancy status through a dedicated payload', async () => {
    await updateJobStatus(42, 'filled');

    expect(mockPut).toHaveBeenCalledWith('/api/v2/jobs/42', { status: 'filled' });
  });

  it('renews a job for the usual time, or for the days asked', async () => {
    mockPost.mockResolvedValue({ data: { id: 42 } });
    await renewJob(42);
    await renewJob(42, 14);

    expect(mockPost).toHaveBeenNthCalledWith(1, '/api/v2/jobs/42/renew', {});
    expect(mockPost).toHaveBeenNthCalledWith(2, '/api/v2/jobs/42/renew', { days: 14 });
  });

  it('deletes a job on its own path', async () => {
    await deleteJob(42);

    expect(mockDelete).toHaveBeenCalledWith('/api/v2/jobs/42');
  });

  it('withdraws an application by setting its status, not by deleting it', async () => {
    // A withdrawal has to stay on the record for the employer; a DELETE would
    // lose it.
    await withdrawJobApplication(900);

    expect(mockPut).toHaveBeenCalledWith('/api/v2/jobs/applications/900', { status: 'withdrawn' });
  });

  it('updates an application with the employer decision payload', async () => {
    await updateJobApplication(900, { status: 'shortlisted', expected_status: 'screening' });

    expect(mockPut).toHaveBeenCalledWith('/api/v2/jobs/applications/900', { status: 'shortlisted', expected_status: 'screening' });
  });

  it('uses the formal employer action endpoints and stable creation headers', async () => {
    const interview = {
      scheduled_at: '2026-10-01T10:00:00.000Z',
      interview_type: 'video' as const,
      duration_mins: 60,
      location_notes: 'Video link follows',
      idempotency_key: 'mobile-interview-key',
    };
    const offer = {
      salary_offered: 30000,
      salary_currency: 'EUR',
      salary_type: 'annual' as const,
      start_date: '2026-11-01',
      message: 'We would like you to join us.',
      idempotency_key: 'mobile-offer-key',
    };

    await proposeJobInterview(900, interview);
    await createJobOffer(900, offer);
    await cancelJobInterview(81);
    await withdrawJobOffer(91);

    expect(mockPost).toHaveBeenCalledWith('/api/v2/jobs/applications/900/interview', interview, {
      headers: { 'Idempotency-Key': 'mobile-interview-key' },
    });
    expect(mockPost).toHaveBeenCalledWith('/api/v2/jobs/applications/900/offer', offer, {
      headers: { 'Idempotency-Key': 'mobile-offer-key' },
    });
    expect(mockDelete).toHaveBeenCalledWith('/api/v2/jobs/interviews/81');
    expect(mockDelete).toHaveBeenCalledWith('/api/v2/jobs/offers/91');
  });

  it('asks the API to draft a description rather than composing one locally', async () => {
    mockPost.mockResolvedValue({ data: { description: 'draft' } });

    await generateJobDescription({ title: 'Gardener' } as never);

    expect(mockPost).toHaveBeenCalledWith('/api/v2/jobs/generate-description', { title: 'Gardener' });
  });
});

describe('job alerts', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGet.mockResolvedValue({ data: [] });
    mockPost.mockResolvedValue({ data: { id: 1, message: 'created' } });
    mockPut.mockResolvedValue({ data: { message: 'ok' } });
    mockDelete.mockResolvedValue(undefined);
  });

  it('creates, lists and deletes an alert on the alerts endpoints', async () => {
    await getJobAlerts();
    await createJobAlert({ keywords: 'garden', idempotency_key: 'alert-create-key' } as never);
    await deleteJobAlert(5);

    expect(mockGet).toHaveBeenCalledWith('/api/v2/jobs/alerts');
    expect(mockPost).toHaveBeenCalledWith(
      '/api/v2/jobs/alerts',
      { keywords: 'garden', idempotency_key: 'alert-create-key' },
      { headers: { 'Idempotency-Key': 'alert-create-key' } },
    );
    expect(mockDelete).toHaveBeenCalledWith('/api/v2/jobs/alerts/5');
  });

  it('pauses and resumes via unsubscribe/resubscribe, NOT pause/resume', async () => {
    // 🔴 The function names and the endpoint names disagree: `pauseJobAlert` calls
    // `/unsubscribe` and `resumeJobAlert` calls `/resubscribe`. Written from the
    // function name alone you would reach for `/pause`, get a 404, and conclude
    // the feature was missing. Pinned here so a rename has to change both.
    await pauseJobAlert(5);
    await resumeJobAlert(5);

    expect(mockPut).toHaveBeenCalledWith('/api/v2/jobs/alerts/5/unsubscribe');
    expect(mockPut).toHaveBeenCalledWith('/api/v2/jobs/alerts/5/resubscribe');
  });
});

describe('interviews and offers — failures must not read as success', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns the interview list, and an empty list when the payload is not an array', async () => {
    mockGet.mockResolvedValue({ data: [{ id: 1 }] });
    await expect(getMyInterviews()).resolves.toEqual([{ id: 1 }]);

    // A PHP empty collection can serialise as `{}` rather than `[]`; that must
    // degrade to "no interviews", not crash a `.map()` in the screen.
    mockGet.mockResolvedValue({ data: {} });
    await expect(getMyInterviews()).resolves.toEqual([]);

    mockGet.mockResolvedValue(null);
    await expect(getMyInterviews()).resolves.toEqual([]);
  });

  it('returns the offer list, and an empty list when the payload is not an array', async () => {
    mockGet.mockResolvedValue({ data: [{ id: 2 }] });
    await expect(getMyOffers()).resolves.toEqual([{ id: 2 }]);

    mockGet.mockResolvedValue({ data: 'unexpected' });
    await expect(getMyOffers()).resolves.toEqual([]);
  });

  it('unwraps the calendar links of an interview', async () => {
    const links = { google: 'https://calendar.google.com/x', outlook: 'https://outlook.live.com/x', ics: '/api/v2/jobs/interviews/81/calendar' };
    mockGet.mockResolvedValue({ data: links });

    await expect(getInterviewCalendarLinks(81)).resolves.toEqual(links);
    expect(mockGet).toHaveBeenCalledWith('/api/v2/jobs/interviews/81/calendar-links');
  });

  it('resolves when the accept actually succeeded', async () => {
    mockPut.mockResolvedValue(undefined);

    await expect(acceptInterview(11)).resolves.toBeUndefined();
    await expect(acceptOffer(22)).resolves.toBeUndefined();

    expect(mockPut).toHaveBeenCalledWith('/api/v2/jobs/interviews/11/accept');
    expect(mockPut).toHaveBeenCalledWith('/api/v2/jobs/offers/22/accept');
  });

  it('rejects with the server reason when the request fails', async () => {
    // These used to catch and return false. The caller had no else branch, so the
    // member saw the spinner stop and nothing else (audit 2026-09-05). The reason
    // must reach the screen, which is why the rejection carries the message.
    mockPut.mockRejectedValue(new ApiResponseError(422, 'Offer already withdrawn'));

    await expect(acceptInterview(11)).rejects.toThrow('Offer already withdrawn');
    await expect(declineInterview(11)).rejects.toThrow('Offer already withdrawn');
    await expect(acceptOffer(22)).rejects.toThrow('Offer already withdrawn');
    await expect(rejectOffer(22)).rejects.toThrow('Offer already withdrawn');
  });

  it('declines and rejects on their own endpoints when they succeed', async () => {
    mockPut.mockResolvedValue(undefined);

    await expect(declineInterview(11)).resolves.toBeUndefined();
    await expect(rejectOffer(22)).resolves.toBeUndefined();

    expect(mockPut).toHaveBeenCalledWith('/api/v2/jobs/interviews/11/decline');
    expect(mockPut).toHaveBeenCalledWith('/api/v2/jobs/offers/22/reject');
  });
});

describe('saved application profile', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns the kept message', async () => {
    mockGet.mockResolvedValue({ data: { profile: { headline: null, cover_text: 'Hello' } } });

    await expect(getSavedCoverMessage()).resolves.toBe('Hello');
    expect(mockGet).toHaveBeenCalledWith('/api/v2/jobs/saved-profile');
  });

  it.each([null, { cover_text: null }, { cover_text: '' }])('returns null when none is kept: %j', async (profile) => {
    mockGet.mockResolvedValue({ data: { profile } });

    await expect(getSavedCoverMessage()).resolves.toBeNull();
  });

  it('sends the message to keep', async () => {
    mockPut.mockResolvedValue({});
    await saveCoverMessage('Hello');
    expect(mockPut).toHaveBeenCalledWith('/api/v2/jobs/saved-profile', { headline: '', cover_text: 'Hello' });
  });

  it('keeps a failed profile lookup distinct from a member with no saved profile', async () => {
    mockGet.mockRejectedValue(new ApiResponseError(500, 'Server error'));

    await expect(getSavedCoverMessage()).rejects.toThrow('Server error');
  });
});
