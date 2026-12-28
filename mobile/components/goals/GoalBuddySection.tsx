// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { Card as HeroCard } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { useAppToast } from '@/components/ui/AppToast';
import Avatar from '@/components/ui/Avatar';
import ErrorState from '@/components/ui/ErrorState';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { describeApiError } from '@/lib/api/describeApiError';
import {
  answerGoalBuddyRequest, getGoalBuddyRequests, offerGoalBuddy, sendGoalBuddySupport,
  type Goal, type GoalBuddyAction, type GoalBuddyNote, type GoalBuddyRequest,
} from '@/lib/api/goals';
import { goalStatus } from '@/lib/goals/goalValues';
import { useTheme } from '@/lib/hooks/useTheme';
import { dateLocale } from '@/lib/utils/dateLocale';

const ACTIONS: readonly { type: GoalBuddyAction; label: string }[] = [
  { type: 'encouragement', label: 'buddies.encourage' },
  { type: 'nudge', label: 'buddies.nudge' },
  { type: 'offer_help', label: 'buddies.offerHelp' },
];

/**
 * Everything about a goal's buddy, for whoever is looking: the owner answers offers, the
 * buddy sends a word of support, anybody else may offer. Nothing at all when none applies.
 */
export default function GoalBuddySection({ goal, notes, onChanged }: { goal: Goal; notes: GoalBuddyNote[]; onChanged: () => void }) {
  const { t } = useTranslation(['goals', 'common']);
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const waiting = goal.is_owner ? goal.pending_buddy_requests_count ?? 0 : 0;
  const [requests, setRequests] = useState<GoalBuddyRequest[]>([]);
  const [requestsError, setRequestsError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const active = goalStatus(goal) === 'active';

  const loadRequests = useCallback(() => {
    if (waiting === 0) { setRequests([]); return; }
    getGoalBuddyRequests(goal.id).then(
      ({ data }) => { setRequests(data ?? []); setRequestsError(null); },
      (err: unknown) => setRequestsError(describeApiError(err, t('buddies.error'))),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goal.id, waiting]);
  useEffect(loadRequests, [loadRequests]);

  async function run(action: () => Promise<unknown>, done: string, failed: string, reload = true) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await action();
      showToast({ title: t(done), variant: 'success' });
      if (reload) onChanged();
    } catch (err) {
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t(failed)), variant: 'danger' });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const mayOffer = active && !goal.is_owner && !goal.is_buddy && Boolean(goal.is_public) && !goal.buddy_name;
  const maySupport = active && Boolean(goal.is_buddy);
  const recent = notes.slice(0, 3);
  if (waiting === 0 && !mayOffer && !maySupport && recent.length === 0) return null;

  return (
    <HeroCard className="rounded-panel p-0">
      <HeroCard.Body className="gap-3 p-4">
        {waiting > 0 ? (
          <>
            <Text accessibilityRole="header" className="text-base font-bold" style={{ color: theme.text }}>{t('buddies.offers')}</Text>
            <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('buddies.offersHint')}</Text>
            {requestsError ? <ErrorState subtitle={requestsError} onRetry={loadRequests} /> : null}
            {requests.map((request) => (
              <View key={request.id} className="gap-2 border-t border-border pt-3">
                <View className="flex-row items-center gap-3">
                  <Avatar uri={request.requester.avatar_url} name={request.requester.name} size={40} />
                  <Text className="min-w-0 flex-1 text-base font-semibold" style={{ color: theme.text }}>{request.requester.name}</Text>
                </View>
                <View className="flex-row gap-2">
                  <HeroButton className="flex-1" size="sm" isDisabled={busy} accessibilityLabel={t('buddies.acceptAria', { name: request.requester.name })} testID={`goal-offer-accept-${request.id}`} onPress={() => void run(() => answerGoalBuddyRequest(goal.id, request.id, 'accept'), 'buddies.accepted', 'buddies.error')}>
                    <HeroButton.Label>{t('buddies.accept')}</HeroButton.Label>
                  </HeroButton>
                  <HeroButton className="flex-1" size="sm" variant="secondary" isDisabled={busy} accessibilityLabel={t('buddies.declineAria', { name: request.requester.name })} testID={`goal-offer-decline-${request.id}`} onPress={() => void run(() => answerGoalBuddyRequest(goal.id, request.id, 'decline'), 'buddies.declined', 'buddies.error')}>
                    <HeroButton.Label>{t('buddies.decline')}</HeroButton.Label>
                  </HeroButton>
                </View>
              </View>
            ))}
          </>
        ) : null}

        {mayOffer ? (
          <HeroButton isDisabled={busy || Boolean(goal.buddy_request_pending)} testID="goal-offer-buddy" onPress={() => void run(() => offerGoalBuddy(goal.id), 'buddies.offered', 'buddies.error')}>
            <HeroButton.Label>{t(goal.buddy_request_pending ? 'buddies.offerSent' : 'buddies.offer')}</HeroButton.Label>
          </HeroButton>
        ) : null}

        {maySupport ? (
          <>
            <Text accessibilityRole="header" className="text-base font-bold" style={{ color: theme.text }}>{t('buddies.youAre')}</Text>
            <View className="flex-row flex-wrap gap-2">
              {ACTIONS.map(({ type, label }) => (
                <HeroButton key={type} size="sm" variant="secondary" isDisabled={busy} style={{ minHeight: 48 }} testID={`goal-support-${type}`} onPress={() => void run(() => sendGoalBuddySupport(goal.id, type), 'buddies.sent', 'buddies.sendError')}>
                  <HeroButton.Label>{t(label)}</HeroButton.Label>
                </HeroButton>
              ))}
            </View>
          </>
        ) : null}

        {recent.length > 0 ? (
          <View className="gap-2">
            <Text accessibilityRole="header" className="text-base font-bold" style={{ color: theme.text }}>{t('buddies.recent')}</Text>
            {recent.map((note) => (
              <View key={note.id}>
                <Text className="text-sm leading-5" style={{ color: theme.text }}>{note.message}</Text>
                <Text className="text-xs" style={{ color: theme.textSecondary }}>
                  {[note.buddy_name, new Date(note.created_at).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' })].filter(Boolean).join(' · ')}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
      </HeroCard.Body>
    </HeroCard>
  );
}
