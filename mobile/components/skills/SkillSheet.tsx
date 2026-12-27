// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { useAppToast } from '@/components/ui/AppToast';
import BottomSheet from '@/components/ui/BottomSheet';
import ChoiceChips, { toOptions } from '@/components/ui/ChoiceChips';
import Input from '@/components/ui/Input';
import { Button } from '@/components/ui/NativeButton';
import { describeApiError } from '@/lib/api/describeApiError';
import { addSkill, findSkills, updateSkill, SKILL_LEVELS, type ListedSkill, type Skill, type SkillLevel } from '@/lib/api/endorsements';
import * as Haptics from '@/lib/haptics';
import { useDebounce } from '@/lib/hooks/useDebounce';
import { useTheme } from '@/lib/hooks/useTheme';
import { skillKey } from '@/lib/profile/memberProfile';

/** The server's own limit (SkillTaxonomyService). */
export const SKILL_NAME_MAX = 100;
const SUGGEST_FROM = 2;
const SUGGESTIONS = 6;

type Direction = 'offering' | 'requesting';

interface Draft {
  name: string;
  directions: Direction[];
  categoryId: number | null;
  level: SkillLevel;
}

function draftOf(skill: Skill | null): Draft {
  if (!skill) return { name: '', directions: ['offering'], categoryId: null, level: 'intermediate' };
  return {
    name: skill.name,
    directions: [...(skill.offering ? ['offering' as const] : []), ...(skill.requesting ? ['requesting' as const] : [])],
    categoryId: skill.category_id,
    level: skill.level ?? 'intermediate',
  };
}

function draftKey(skill: Skill | null): string {
  return JSON.stringify([skill?.id ?? null, draftOf(skill)]);
}

interface SkillSheetProps {
  visible: boolean;
  /** The skill being changed, or null to add one. */
  skill: Skill | null;
  /** What the member lists already, so it is not suggested again. */
  mine: readonly Skill[];
  categories: readonly { id: number; label: string }[];
  onClose: () => void;
  onSaved: (skills: Skill[]) => void;
  onRemove: (skill: Skill) => void;
}

/**
 * Add a skill, or change one. What was typed is kept when the sheet is swiped away, and until it
 * is saved: only a save or another skill clears it.
 */
export default function SkillSheet({ visible, skill, mine, categories, onClose, onSaved, onRemove }: SkillSheetProps) {
  const { t } = useTranslation(['endorsements', 'common']);
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const [draft, setDraft] = useState<Draft>(() => draftOf(skill));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingNow = useRef(false);
  const isOpen = useRef(visible);
  isOpen.current = visible;

  // What the draft was made from: another skill, or this one changed elsewhere, starts it again.
  const madeFrom = useRef(draftKey(skill));
  useEffect(() => {
    if (!visible || madeFrom.current === draftKey(skill)) return;
    madeFrom.current = draftKey(skill);
    setDraft(draftOf(skill));
    setError(null);
  }, [skill, visible]);

  const change = (next: Partial<Draft>) => {
    setError(null);
    setDraft((current) => ({ ...current, ...next }));
  };

  const name = draft.name.trim();
  const suggestions = useSuggestions(visible && !skill ? name : '', mine);
  const offering = draft.directions.includes('offering');
  const canSave = name.length > 0 && draft.directions.length > 0;

  async function save() {
    if (savingNow.current || !canSave) return;
    savingNow.current = true;
    setSaving(true);
    setError(null);
    const details = {
      category_id: draft.categoryId, level: draft.level, offering, requesting: draft.directions.includes('requesting'),
    };
    try {
      const { data } = skill ? await updateSkill(skill.id, details) : await addSkill(name, details);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onSaved(data);
      // The next skill starts from an empty form, and this one from what was just saved.
      madeFrom.current = draftKey(null);
      setDraft(draftOf(null));
      onClose();
      showToast({ title: t(skill ? 'saved.updated' : 'saved.added', { skill: name }), variant: 'success' });
    } catch (failed) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      const reason = describeApiError(failed, t('saveError'));
      setError(reason);
      // Nobody reads the form of a page that has been left.
      if (!isOpen.current) showToast({ title: t('common:errors.alertTitle'), description: reason, variant: 'danger' });
    } finally {
      savingNow.current = false;
      setSaving(false);
    }
  }

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      // Another form opened during a save would be closed by its answer.
      dismissible={!saving}
      scrollable
      title={skill ? skill.name : t('add')}
      testID="skill-sheet"
      footer={(
        <View className="flex-row flex-wrap gap-2">
          {skill ? (
            <Button variant="secondary" isDisabled={saving} onPress={() => onRemove(skill)} testID="skill-remove" style={{ flexGrow: 1, minHeight: 48 }}>
              <Button.Label style={{ color: theme.error }}>{t('remove.confirm')}</Button.Label>
            </Button>
          ) : null}
          <Button variant="primary" isDisabled={!canSave || saving} onPress={() => void save()} accessibilityState={{ busy: saving, disabled: !canSave || saving }} testID="skill-save" style={{ flexGrow: 1, minHeight: 48 }}>
            {saving ? <Spinner size="sm" /> : null}
            <Button.Label>{t(skill ? 'common:buttons.save' : 'add')}</Button.Label>
          </Button>
        </View>
      )}
    >
      <View className="gap-5 pt-2">
        {skill ? (
          error ? <Text accessibilityRole="alert" className="text-sm" style={{ color: theme.error }}>{error}</Text> : null
        ) : (
          <View className="gap-3">
            <Input
              label={t('form.name')}
              value={draft.name}
              onChangeText={(value) => change({ name: value })}
              placeholder={t('form.namePlaceholder')}
              maxLength={SKILL_NAME_MAX}
              autoFocus
              error={error ?? undefined}
              containerClassName="mb-0"
              testID="skill-name"
            />
            {suggestions.length > 0 ? (
              <ChoiceChips
                label={t('form.suggestions')}
                testID="skill-suggestion"
                options={suggestions.map((item) => ({ value: item.name, label: item.name }))}
                selected=""
                onSelect={(chosen) => {
                  const picked = suggestions.find((item) => item.name === chosen);
                  // A suggestion brings the category members file it under, if it is one offered here.
                  const known = categories.some((category) => category.id === picked?.category_id);
                  if (picked) change({ name: picked.name, categoryId: known ? picked.category_id : draft.categoryId });
                }}
              />
            ) : null}
          </View>
        )}
        <View className="gap-2">
          <ChoiceChips<Direction>
            selectionMode="multiple"
            label={t('form.direction')}
            testID="skill-direction"
            options={[{ value: 'offering', label: t('canHelp') }, { value: 'requesting', label: t('wantHelp') }]}
            selected={draft.directions}
            onSelectionChange={(directions) => change({ directions })}
          />
          {draft.directions.length === 0 ? (
            <Text accessibilityLiveRegion="polite" className="text-sm" style={{ color: theme.error }}>{t('form.directionNeeded')}</Text>
          ) : null}
        </View>
        {offering ? (
          <ChoiceChips<SkillLevel>
            label={t('form.level')}
            testID="skill-level"
            options={toOptions(SKILL_LEVELS, (level) => t(`levels.${level}`))}
            selected={draft.level}
            onSelect={(level) => { if (level) change({ level }); }}
          />
        ) : null}
        {categories.length > 0 ? (
          <ChoiceChips
            label={t('form.category')}
            testID="skill-category"
            allowDeselect
            options={categories.map((category) => ({ value: String(category.id), label: category.label }))}
            selected={draft.categoryId === null ? '' : String(draft.categoryId)}
            onSelect={(value) => change({ categoryId: value === '' ? null : Number(value) })}
          />
        ) : null}
      </View>
    </BottomSheet>
  );
}

/** Skills other members list that match what is typed. Quiet when it fails: they are only a help. */
function useSuggestions(name: string, mine: readonly Skill[]): ListedSkill[] {
  const query = useDebounce(name, 300);
  const [found, setFound] = useState<{ query: string; skills: ListedSkill[] }>({ query: '', skills: [] });
  useEffect(() => {
    if (query.length < SUGGEST_FROM) return undefined;
    let current = true;
    findSkills(query, SUGGESTIONS * 2).then(({ data }) => { if (current) setFound({ query, skills: data }); }, () => undefined);
    return () => { current = false; };
  }, [query]);

  // Only under the words they were found for.
  if (name.length < SUGGEST_FROM || found.query !== name) return [];
  const taken = new Set([skillKey(name), ...mine.map((skill) => skillKey(skill.name))]);
  return found.skills.filter((skill) => !taken.has(skillKey(skill.name))).slice(0, SUGGESTIONS);
}
