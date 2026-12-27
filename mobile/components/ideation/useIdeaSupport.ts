// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useAppToast } from '@/components/ui/AppToast';
import * as Haptics from '@/lib/haptics';
import { describeApiError } from '@/lib/api/describeApiError';
import { voteIdeationIdea, type IdeationIdea } from '@/lib/api/ideation';
import { announceIdeationChange } from '@/lib/ideation/ideationChanges';
import { mutationAttemptFor, type MutationAttempt } from '@/lib/utils/idempotencyKey';

/**
 * Support an idea, or stop. The new figure goes to every list that shows the idea: loading the
 * list again would throw away the member's place in it.
 *
 * One at a time: a second tap while the first is on its way used to cast the vote and take it back.
 */
export function useIdeaSupport(): { supportingId: number | null; support: (idea: IdeationIdea) => Promise<void> } {
  const { t } = useTranslation(['ideation', 'common']);
  const { show: showToast } = useAppToast();
  const [supportingId, setSupportingId] = useState<number | null>(null);
  const attemptRef = useRef<MutationAttempt | null>(null);
  const pendingRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const support = useCallback(async (idea: IdeationIdea) => {
    if (pendingRef.current) return;
    const wanted = !idea.has_voted;
    const attempt = mutationAttemptFor(attemptRef.current, JSON.stringify({ ideaId: idea.id, voted: wanted }), 'mobile-idea-vote');
    attemptRef.current = attempt;
    pendingRef.current = true;
    setSupportingId(idea.id);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      const result = await voteIdeationIdea(idea.id, wanted, attempt.key);
      attemptRef.current = null;
      announceIdeationChange({
        type: 'idea',
        id: idea.id,
        challengeId: idea.challenge_id,
        fields: { has_voted: result.voted, votes_count: result.votes_count },
      });
      if (mountedRef.current) showToast({ title: t(result.voted ? 'ideation:toast.vote_added' : 'ideation:toast.vote_removed'), variant: 'success' });
    } catch (error) {
      if (mountedRef.current) {
        showToast({ title: t('common:errors.alertTitle'), description: describeApiError(error, t('ideation:voteFailed')), variant: 'danger' });
      }
    } finally {
      pendingRef.current = false;
      if (mountedRef.current) setSupportingId(null);
    }
  }, [showToast, t]);

  return { supportingId, support };
}
