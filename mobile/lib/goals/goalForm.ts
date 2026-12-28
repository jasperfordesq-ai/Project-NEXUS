// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/** The words, target, date and audience of a goal being written or changed. */

import type { Goal, GoalCheckinFrequency, GoalInput, GoalTemplate } from '@/lib/api/goals';
import { countsInPercent, goalDueDay, goalTarget } from '@/lib/goals/goalValues';
import { parseDecimalInput } from '@/lib/utils/decimal';

export const CHECKIN_FREQUENCIES: readonly GoalCheckinFrequency[] = ['none', 'daily', 'weekly', 'biweekly', 'monthly'];

export interface GoalFormValues {
  title: string;
  description: string;
  targetValue: string;
  /** `YYYY-MM-DD`, or empty for none. */
  deadline: string;
  isPublic: boolean;
  checkinFrequency: GoalCheckinFrequency;
  /** Set when the form was filled in from a template, which also brings its own milestones. */
  templateId: number | null;
}

export function emptyGoalForm(): GoalFormValues {
  return { title: '', description: '', targetValue: '', deadline: '', isPublic: false, checkinFrequency: 'none', templateId: null };
}

/** A draft kept by an older version has only the three text fields. */
export function restoreGoalForm(value: unknown): GoalFormValues | null {
  if (!value || typeof value !== 'object') return null;
  const draft = value as Partial<GoalFormValues>;
  if (typeof draft.title !== 'string' || typeof draft.description !== 'string' || typeof draft.targetValue !== 'string') return null;
  return { ...emptyGoalForm(), ...draft };
}

export function goalToForm(goal: Goal): GoalFormValues {
  return {
    title: goal.title,
    description: goal.description ?? '',
    targetValue: countsInPercent(goal) ? '' : String(goalTarget(goal)),
    deadline: goalDueDay(goal),
    isPublic: Boolean(goal.is_public),
    checkinFrequency: asFrequency(goal.checkin_frequency),
    templateId: null,
  };
}

export function templateToForm(template: GoalTemplate): GoalFormValues {
  const target = Number(template.default_target_value ?? template.target_value ?? 0);
  return {
    ...emptyGoalForm(),
    title: template.title,
    description: template.description ?? '',
    targetValue: target > 0 && target !== 100 ? String(target) : '',
    checkinFrequency: 'weekly',
    templateId: template.id,
  };
}

function asFrequency(value: unknown): GoalCheckinFrequency {
  return CHECKIN_FREQUENCIES.find((frequency) => frequency === value) ?? 'none';
}

export function isGoalFormChanged(values: GoalFormValues, from: GoalFormValues): boolean {
  return (Object.keys(from) as (keyof GoalFormValues)[]).some((key) => values[key] !== from[key]);
}

/** Below 1 the server would quietly make it 1. */
export function isTargetInvalid(values: GoalFormValues): boolean {
  if (values.targetValue.trim() === '') return false;
  const target = parseDecimalInput(values.targetValue);
  return target === null || !Number.isFinite(target) || target < 1;
}

export function canSubmitGoal(values: GoalFormValues): boolean {
  return values.title.trim() !== '' && !isTargetInvalid(values);
}

/** An empty target counts to 100, which is a percentage. */
export function formToInput(values: GoalFormValues): GoalInput {
  return {
    title: values.title.trim(),
    description: values.description.trim(),
    target_value: values.targetValue.trim() === '' ? 100 : parseDecimalInput(values.targetValue) ?? 100,
    deadline: values.deadline || null,
    is_public: values.isPublic,
    checkin_frequency: values.checkinFrequency,
  };
}
