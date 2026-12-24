// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * What the "Who can join" rules are called, for screens that say what the rule
 * was or is. The server names them as RegistrationPolicyService::MODES does,
 * plus 'closed'.
 */
const NAME_KEYS: Record<string, string> = {
  open: 'admin_settings.reg_mode_open',
  open_with_approval: 'admin_settings.reg_mode_approval',
  invite_only: 'admin_settings.reg_mode_invite',
  closed: 'admin_settings.reg_mode_closed',
  verified_identity: 'admin_settings.reg_mode_identity',
  government_id: 'admin_settings.reg_mode_government_id',
  waitlist: 'admin_settings.reg_mode_waitlist',
};

/** Every rule that has a name of its own. */
export const JOINING_RULES = Object.keys(NAME_KEYS);

/** Wording key in the `admin_system` catalogue. */
export function joiningRuleNameKey(rule: unknown): string {
  return NAME_KEYS[String(rule)] ?? 'admin_settings.reg_mode_unknown';
}
