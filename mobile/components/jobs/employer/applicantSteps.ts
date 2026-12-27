// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { JobOwnerApplication } from '@/lib/api/jobs';

/** Where the employer may put an applicant with one tap. The others need a real interview, offer or question. */
const EARLY_STAGES = ['pending', 'screening', 'reviewed', 'shortlisted'] as const;

export type EarlyStage = (typeof EARLY_STAGES)[number];
export type ApplicantStep = EarlyStage | 'interview' | 'offer' | 'accept';

/** The interview both sides still expect to happen. */
export function openInterview(application: JobOwnerApplication) {
  const { interview } = application;
  return interview?.status === 'proposed' || interview?.status === 'accepted' ? interview : null;
}

export function waitingOffer(application: JobOwnerApplication) {
  return application.offer?.status === 'pending' ? application.offer : null;
}

/** `applied` is an older word for `pending`. */
export function applicantStage(application: JobOwnerApplication): string {
  const stage = application.stage ?? application.status;
  return stage === 'applied' ? 'pending' : stage;
}

export function isDecided(application: JobOwnerApplication): boolean {
  return ['accepted', 'rejected', 'withdrawn'].includes(applicantStage(application));
}

/**
 * What the employer can do next: the likeliest step, and the rest for "More".
 *
 * 🔴 Interview, Offer and Accepted are never plain moves: the applicant would be told of an
 * interview or offer that does not exist. Accepting by hand is there only where the community
 * has no offers, because it neither fills the job nor pays the time credits.
 */
export function applicantSteps(
  application: JobOwnerApplication,
  may: { interview: boolean; offer: boolean; acceptByHand: boolean },
): { next: ApplicantStep | null; others: ApplicantStep[] } {
  if (isDecided(application)) return { next: null, others: [] };
  const isWaiting = waitingOffer(application) !== null;
  const interview = openInterview(application);
  const stage = applicantStage(application);
  const possible: ApplicantStep[] = [
    ...(interview || isWaiting ? [] : EARLY_STAGES.filter((early) => early !== stage)),
    ...(may.interview && !interview ? ['interview' as const] : []),
    ...(may.offer && !isWaiting ? ['offer' as const] : []),
    ...(may.acceptByHand ? ['accept' as const] : []),
  ];
  const early = EARLY_STAGES.findIndex((name) => name === stage);
  const likeliest: ApplicantStep[] = !interview && early >= 0 && early < EARLY_STAGES.length - 1
    ? [EARLY_STAGES[early + 1]]
    : stage === 'shortlisted' && !interview ? ['interview', 'offer', 'accept'] : ['offer', 'accept'];
  const next = isWaiting ? null : likeliest.find((step) => possible.includes(step)) ?? null;
  return { next, others: possible.filter((step) => step !== next) };
}
