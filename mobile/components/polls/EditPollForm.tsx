// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Change a poll. Until someone votes, everything can change. After that only the end date
 * can, and only to a later day, so nobody's vote changes meaning.
 */

import { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import PollEndDateField from '@/components/polls/PollEndDateField';
import PollWordFields from '@/components/polls/PollWordFields';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { describeApiError } from '@/lib/api/describeApiError';
import { updatePoll, type Poll, type UpdatePollPayload } from '@/lib/api/polls';
import { useTheme } from '@/lib/hooks/useTheme';
import { dayFromToday, endDateProblem, filledOptions, shiftDay, wordsProblem, type PollFormValues } from '@/lib/polls/pollForm';
import { pollOptionLabel } from '@/lib/polls/pollState';

interface EditPollFormProps {
  poll: Poll;
  onSaved: (poll: Poll) => void;
  onCancel: () => void;
}

export default function EditPollForm({ poll, onSaved, onCancel }: EditPollFormProps) {
  const { t } = useTranslation(['home', 'common']);
  const theme = useTheme();
  const dateOnly = !poll.can_edit_options;
  // The date part carries the community's own offset, so it is the community's day.
  const currentEnd = poll.expires_at ? poll.expires_at.slice(0, 10) : null;
  const [values, setValues] = useState<PollFormValues>(() => ({
    question: poll.question,
    description: poll.description ?? '',
    category: poll.category ?? '',
    options: poll.options.map(pollOptionLabel),
    endDate: currentEnd,
  }));
  const [problem, setProblem] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const savingRef = useRef(false);

  function change(patch: Partial<PollFormValues>) {
    setProblem(null);
    setValues((current) => ({ ...current, ...patch }));
  }

  async function save() {
    if (savingRef.current) return;
    const endChanged = values.endDate !== currentEnd;
    if (dateOnly && !endChanged) {
      onCancel();
      return;
    }
    // An end date that was not touched is not checked again: it was accepted once.
    const found = (dateOnly ? null : wordsProblem(values))
      ?? (endChanged ? endDateProblem(values.endDate) : null)
      ?? (dateOnly && (!values.endDate || (currentEnd && values.endDate < currentEnd)) ? { key: 'pollsScreen.endDateLater' } : null);
    if (found) {
      setProblem(t(found.key));
      return;
    }

    const payload: UpdatePollPayload = {};
    if (!dateOnly) {
      payload.question = values.question.trim();
      payload.description = values.description.trim() || null;
      payload.category = values.category.trim() || null;
      payload.options = filledOptions(values.options);
    }
    if (endChanged) payload.expires_at = values.endDate;

    savingRef.current = true;
    setIsSaving(true);
    try {
      const response = await updatePoll(poll.id, payload);
      onSaved(response.data);
    } catch (err) {
      setProblem(describeApiError(err, t('pollsScreen.updateFailed')));
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  }

  return (
    <View className="gap-4" testID="edit-poll-form">
      <Text accessibilityRole="header" className="text-base font-semibold" style={{ color: theme.text }}>{t('pollsScreen.editPoll')}</Text>
      {dateOnly ? (
        <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('pollsScreen.editDateOnly')}</Text>
      ) : (
        <PollWordFields values={values} onChange={change} disabled={isSaving} />
      )}
      <PollEndDateField
        value={values.endDate}
        onChange={(endDate) => change({ endDate })}
        firstDay={dateOnly && currentEnd ? shiftDay(currentEnd, 1) : dayFromToday(0)}
        canClear={!dateOnly}
        disabled={isSaving}
      />
      {problem ? (
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite" className="text-sm" style={{ color: theme.error }}>{problem}</Text>
      ) : null}
      <View className="gap-2">
        <HeroButton variant="primary" isDisabled={isSaving} onPress={() => void save()}>
          {isSaving ? <Spinner size="sm" /> : null}
          <HeroButton.Label>{t('pollsScreen.saveChanges')}</HeroButton.Label>
        </HeroButton>
        <HeroButton variant="ghost" isDisabled={isSaving} onPress={onCancel}>
          <HeroButton.Label>{t('common:buttons.cancel')}</HeroButton.Label>
        </HeroButton>
      </View>
    </View>
  );
}
