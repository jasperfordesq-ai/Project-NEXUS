// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { Endorsement, SkillCategory, SkillMember } from '@/lib/api/endorsements';
import { skillKey } from '@/lib/profile/memberProfile';
import { categoryChoices, endorsementDate, findCategory, newestFirst, resolveSkillsTab, skillMemberName, skillsUnder } from './skills';

const tree = [{ id: 1, name: 'Home', skills_count: 2, children: [{ id: 2, name: 'Garden', skills_count: 3, children: [] }] }] as unknown as SkillCategory[];

describe('skills', () => {
  it('knows the names links use for each tab, and no others', () => {
    expect(['skills', 'mine', 'endorsements', 'find', 'nonsense', undefined].map(resolveSkillsTab))
      .toEqual(['mine', 'mine', 'endorsements', 'find', null, null]);
  });

  it('reaches every category under another', () => {
    expect(skillsUnder(tree[0])).toBe(5);
    expect(findCategory(tree, 2)?.name).toBe('Garden');
    expect(findCategory(tree, 9)).toBeNull();
    expect(categoryChoices(tree)).toEqual([{ id: 1, label: 'Home' }, { id: 2, label: 'Home › Garden' }]);
  });

  it('reads the server’s dates, and gives none for one it cannot read', () => {
    expect(endorsementDate('2026-12-06 10:00:00')).toMatch(/6.*2026/);
    expect(endorsementDate('soon')).toBeNull();
    expect(endorsementDate(null)).toBeNull();
    const row = (id: number, created_at: string) => ({ id, created_at }) as Endorsement;
    expect(newestFirst([row(1, '2026-01-02 09:00:00'), row(2, ''), row(3, '2026-02-01 09:00:00')]).map(({ id }) => id)).toEqual([3, 1, 2]);
  });

  it('names an organisation by its own name, and a member by theirs', () => {
    const member = (over: object) => ({ id: 1, first_name: 'Ada', last_name: null, name: 'Ada', ...over }) as SkillMember;
    expect(skillMemberName(member({ profile_type: 'organisation', organization_name: 'Hub' }), 'Member')).toBe('Hub');
    // Left over from before the account became a person's.
    expect(skillMemberName(member({ profile_type: 'individual', organization_name: 'Hub' }), 'Member')).toBe('Ada');
    expect(skillMemberName(member({ first_name: null, name: ' ' }), 'Member')).toBe('Member');
  });

  it('takes for one skill what the server does', () => {
    expect(skillKey(' Cáilíocht ')).toBe(skillKey('cailiocht'));
    expect(skillKey('C++')).not.toBe(skillKey('C'));
  });
});
