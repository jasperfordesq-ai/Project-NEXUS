// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useState } from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { SheetButtons } from '@/components/ideation/OutcomeSheet';
import { useSheetClose } from '@/components/ideation/useSheetClose';
import { useAppToast } from '@/components/ui/AppToast';
import BottomSheet from '@/components/ui/BottomSheet';
import ChoiceChips from '@/components/ui/ChoiceChips';
import Input from '@/components/ui/Input';
import TextArea from '@/components/ui/TextArea';
import { describeApiError } from '@/lib/api/describeApiError';
import { createIdeationTeam, type IdeationIdea } from '@/lib/api/ideation';
import { markGroupsChanged } from '@/lib/groups/listVersion';
import { useTheme } from '@/lib/hooks/useTheme';
import { memberText } from '@/lib/utils/plainText';

/** Turn a chosen idea into a group that carries it out. */
export default function TeamSheet({ idea, onClose, onCreated }: {
  idea: IdeationIdea;
  onClose: () => void;
  onCreated: (groupId: number) => void;
}) {
  const { t } = useTranslation(['ideation', 'common']);
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const [name, setName] = useState(memberText(idea.title));
  const [description, setDescription] = useState(memberText(idea.description));
  const [visibility, setVisibility] = useState<'public' | 'private'>('public');
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const isDirty = name !== memberText(idea.title) || description !== memberText(idea.description) || visibility !== 'public';
  const { close, confirmDialog } = useSheetClose({ isDirty, isSaving: saving, onClose });

  async function create() {
    if (saving) return;
    if (!name.trim()) { setError(t('ideation:validation.name_required')); return; }
    setSaving(true);
    try {
      const team = await createIdeationTeam(idea.id, { name: name.trim(), description: description.trim(), visibility });
      markGroupsChanged();
      showToast({ title: t('ideation:convert_to_group.created'), variant: 'success' });
      onCreated(team.group_id);
    } catch (failure) {
      setSaving(false);
      showToast({ title: t('ideation:convert_to_group.error'), description: describeApiError(failure, t('ideation:toast.error_generic')), variant: 'danger' });
    }
  }

  return (
    <>
      <BottomSheet visible scrollable dismissible={false} onClose={close} title={t('ideation:convert_to_group.button')} testID="team-sheet">
        <View className="gap-4 py-2">
          <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('ideation:convert_to_group.phone_description')}</Text>
          <Input
            label={t('ideation:convert_to_group.name_label')}
            value={name}
            onChangeText={(value) => { setName(value); setError(undefined); }}
            editable={!saving}
            maxLength={255}
            error={error}
            containerClassName="mb-0"
            testID="team-name"
          />
          <TextArea
            label={t('ideation:convert_to_group.description_label')}
            value={description}
            onChangeText={setDescription}
            editable={!saving}
            containerClassName="mb-0"
          />
          <View className="gap-2">
            <Text className="text-sm font-semibold" style={{ color: theme.text }}>{t('ideation:convert_to_group.visibility_label')}</Text>
            <ChoiceChips
              options={(['public', 'private'] as const).map((value) => ({ value, label: t(`ideation:convert_to_group.visibility_${value}`) }))}
              selected={visibility}
              onSelect={(value) => { if (value) setVisibility(value); }}
            />
          </View>
          <SheetButtons saving={saving} onCancel={close} onSave={() => void create()} label={t('ideation:convert_to_group.confirm')} testID="team-create" />
        </View>
      </BottomSheet>
      {confirmDialog}
    </>
  );
}
