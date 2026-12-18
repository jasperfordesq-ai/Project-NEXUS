// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { APPLY_AFTER_AWAY_MS, CHECK_INTERVAL_MS, decideOnResume, type ResumeUpdateInput } from './resumeUpdatePolicy';

const NOW = 1_800_000_000_000;

function input(overrides: Partial<ResumeUpdateInput> = {}): ResumeUpdateInput {
  return {
    enabled: true,
    updatePending: true,
    awayMs: APPLY_AFTER_AWAY_MS,
    blockers: [],
    wasTypingWhenLeft: false,
    lastCheckAt: NOW,
    now: NOW,
    ...overrides,
  };
}

describe('decideOnResume', () => {
  it('applies a waiting update after ten minutes away with nothing in the way', () => {
    expect(decideOnResume(input())).toBe('apply');
  });

  it('does not apply after a shorter time away', () => {
    expect(decideOnResume(input({ awayMs: APPLY_AFTER_AWAY_MS - 1 }))).toBe('nothing');
  });

  it('does not apply while something unsaved or unsent is held', () => {
    expect(decideOnResume(input({ blockers: ['unsaved-changes'] }))).toBe('nothing');
    expect(decideOnResume(input({ blockers: ['network-write'] }))).toBe('nothing');
  });

  it('does not apply if the member left with the keyboard up', () => {
    expect(decideOnResume(input({ wasTypingWhenLeft: true }))).toBe('nothing');
  });

  it('never acts where updates are not enabled', () => {
    expect(decideOnResume(input({ enabled: false }))).toBe('nothing');
    expect(decideOnResume(input({ enabled: false, updatePending: false, lastCheckAt: 0 }))).toBe('nothing');
  });

  it('checks for an update when none is waiting and the last check is old enough', () => {
    expect(decideOnResume(input({ updatePending: false, lastCheckAt: NOW - CHECK_INTERVAL_MS }))).toBe('check');
  });

  it('does not check again within fifteen minutes', () => {
    expect(decideOnResume(input({ updatePending: false, lastCheckAt: NOW - CHECK_INTERVAL_MS + 1 }))).toBe('nothing');
  });

  it('does not check when an update is already waiting but held', () => {
    expect(decideOnResume(input({ blockers: ['unsaved-changes'], lastCheckAt: 0 }))).toBe('nothing');
  });
});
