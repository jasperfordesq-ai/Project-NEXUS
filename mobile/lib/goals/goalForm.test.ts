// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { Goal } from '@/lib/api/goals';
import { canSubmitGoal, emptyGoalForm, formToInput, goalToForm, restoreGoalForm, templateToForm } from './goalForm';

describe('goal form', () => {
  it('is private unless the member says otherwise, and always says which', () => {
    expect(formToInput({ ...emptyGoalForm(), title: ' Walk ' })).toEqual({
      title: 'Walk', description: '', target_value: 100, deadline: null, is_public: false, checkin_frequency: 'none',
    });
  });

  it('restores a draft an older version kept, and refuses anything else', () => {
    expect(restoreGoalForm({ title: 'Old', description: '', targetValue: '5' })).toEqual({ ...emptyGoalForm(), title: 'Old', targetValue: '5' });
    expect(restoreGoalForm({ title: 'Old' })).toBeNull();
    expect(restoreGoalForm(null)).toBeNull();
  });

  it('refuses a target the server would quietly change', () => {
    const at = (targetValue: string) => canSubmitGoal({ ...emptyGoalForm(), title: 'A', targetValue });
    expect([at(''), at('1'), at('2,5'), at('0'), at('0.5'), at('-3'), at('ten')]).toEqual([true, true, true, false, false, false, false]);
  });

  it('reads back a goal without changing it', () => {
    const goal = { id: 1, title: 'A', status: 'active', target_value: '12.00', current_value: 0, deadline: '2027-03-01T00:00:00.000000Z', is_public: 1, checkin_frequency: 'weekly' } as unknown as Goal;
    expect(goalToForm(goal)).toEqual({ title: 'A', description: '', targetValue: '12', deadline: '2027-03-01', isPublic: true, checkinFrequency: 'weekly', templateId: null });
  });

  it('fills in from a template and stays private', () => {
    expect(templateToForm({ id: 4, title: 'Volunteer', description: null, default_target_value: '10.00' })).toEqual({
      ...emptyGoalForm(), title: 'Volunteer', targetValue: '10', checkinFrequency: 'weekly', templateId: 4,
    });
  });
});
