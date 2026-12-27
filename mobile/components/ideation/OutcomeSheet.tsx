// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useState } from 'react';
import { Text, View } from 'react-native';
import { Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { useSheetClose } from '@/components/ideation/useSheetClose';
import { useAppToast } from '@/components/ui/AppToast';
import BottomSheet from '@/components/ui/BottomSheet';
import ChoiceChips from '@/components/ui/ChoiceChips';
import EmptyState from '@/components/ui/EmptyState';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import TextArea from '@/components/ui/TextArea';
import { describeApiError } from '@/lib/api/describeApiError';
import { saveIdeationOutcome, type IdeationOutcome, type IdeationOutcomeStatus } from '@/lib/api/ideation';
import { useTheme } from '@/lib/hooks/useTheme';
import { OUTCOME_STATUSES } from '@/lib/ideation/challengeStage';
import { memberText } from '@/lib/utils/plainText';

/** An organiser writes down what came of a challenge. */
export default function OutcomeSheet({ challengeId, saved, ideas, onMoreIdeas, isLoadingMore = false, onClose, onSaved }: {
  challengeId: number;
  /** What is recorded already. Until that is known there is no form: saving an empty one would wipe it. */
  saved: { data: IdeationOutcome | null; isLoading: boolean; error: string | null; refresh: () => void };
  /** The ideas to choose the winner from. */
  ideas: { id: number; title: string }[];
  /** Left out once every idea is here. */
  onMoreIdeas?: () => void;
  isLoadingMore?: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation(['ideation', 'common']);
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const outcome = saved.data;
  // Only what the organiser changed; everything else is what is recorded.
  const [edits, setEdits] = useState<{ status?: IdeationOutcomeStatus; winner?: string; impact?: string }>({});
  const recorded = {
    status: outcome?.status ?? 'in_progress' as IdeationOutcomeStatus,
    winner: outcome?.winning_idea_id ? String(outcome.winning_idea_id) : '',
    impact: memberText(outcome?.impact_description),
  };
  const { status, winner, impact } = { ...recorded, ...edits };
  const [saving, setSaving] = useState(false);
  const isDirty = status !== recorded.status || winner !== recorded.winner || impact !== recorded.impact;
  const { close, confirmDialog } = useSheetClose({ isDirty, isSaving: saving, onClose });

  // The saved winner may be further down the list than the ideas loaded so far.
  const known = outcome?.winning_idea && !ideas.some((idea) => idea.id === outcome.winning_idea?.id)
    ? [outcome.winning_idea, ...ideas]
    : ideas;

  async function save() {
    if (saving) return;
    setSaving(true);
    try {
      await saveIdeationOutcome(challengeId, {
        status,
        winning_idea_id: winner ? Number(winner) : null,
        impact_description: impact.trim() || null,
      });
      showToast({ title: t('ideation:toast.outcome_saved'), variant: 'success' });
      onSaved();
    } catch (error) {
      setSaving(false);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(error, t('ideation:toast.error_generic')), variant: 'danger' });
    }
  }

  return (
    <>
      <BottomSheet visible scrollable dismissible={false} onClose={close} title={t('ideation:admin.record_result')} testID="outcome-sheet">
        {saved.isLoading || saved.error ? (
          <View className="gap-4 py-2">
            {saved.isLoading ? <View className="items-center py-10" testID="outcome-loading"><Spinner /></View> : (
              <EmptyState icon="warning-outline" title={t('ideation:outcomes.load_error')} subtitle={saved.error ?? undefined} actionLabel={t('common:buttons.retry')} onAction={saved.refresh} testID="outcome-load-failed" />
            )}
            <HeroButton variant="secondary" onPress={close}><HeroButton.Label>{t('common:buttons.cancel')}</HeroButton.Label></HeroButton>
          </View>
        ) : (
          <View className="gap-4 py-2">
            <View className="gap-2">
              <Text className="text-sm font-semibold" style={{ color: theme.text }}>{t('ideation:outcomes.status_label')}</Text>
              <ChoiceChips
                options={OUTCOME_STATUSES.map((value) => ({ value, label: t(`ideation:outcomes.status_${value}`) }))}
                selected={status}
                onSelect={(value) => { if (value) setEdits((current) => ({ ...current, status: value })); }}
              />
            </View>
            <View className="gap-2">
              <Text className="text-sm font-semibold" style={{ color: theme.text }}>{t('ideation:outcomes.winning_idea')}</Text>
              <ChoiceChips
                options={[{ value: '', label: t('ideation:outcomes.no_winner') }, ...known.map((idea) => ({ value: String(idea.id), label: idea.title }))]}
                selected={winner}
                onSelect={(value) => setEdits((current) => ({ ...current, winner: value ?? '' }))}
              />
              {onMoreIdeas ? (
                <HeroButton variant="ghost" isDisabled={isLoadingMore} onPress={onMoreIdeas} testID="outcome-more-ideas" style={{ alignSelf: 'flex-start' }}>
                  {isLoadingMore ? <Spinner size="sm" /> : null}
                  <HeroButton.Label>{t('ideation:ideas.load_more')}</HeroButton.Label>
                </HeroButton>
              ) : null}
            </View>
            <TextArea
              label={t('ideation:outcomes.impact_description')}
              value={impact}
              onChangeText={(value) => setEdits((current) => ({ ...current, impact: value }))}
              placeholder={t('ideation:outcomes.impact_placeholder')}
              editable={!saving}
              containerClassName="mb-0"
              testID="outcome-impact"
            />
            <SheetButtons saving={saving} onCancel={close} onSave={() => void save()} label={t('ideation:form.save')} testID="outcome-save" />
          </View>
        )}
      </BottomSheet>
      {confirmDialog}
    </>
  );
}

export function SheetButtons({ saving, onCancel, onSave, label, testID }: {
  saving: boolean;
  onCancel: () => void;
  onSave: () => void;
  label: string;
  testID: string;
}) {
  const { t } = useTranslation('common');
  return (
    <View className="flex-row flex-wrap gap-3">
      <HeroButton variant="secondary" isDisabled={saving} onPress={onCancel} style={{ flexGrow: 1 }}>
        <HeroButton.Label>{t('buttons.cancel')}</HeroButton.Label>
      </HeroButton>
      <HeroButton variant="primary" isDisabled={saving} accessibilityState={{ busy: saving, disabled: saving }} onPress={onSave} testID={testID} style={{ flexGrow: 1 }}>
        {saving ? <Spinner size="sm" /> : null}
        <HeroButton.Label>{label}</HeroButton.Label>
      </HeroButton>
    </View>
  );
}
