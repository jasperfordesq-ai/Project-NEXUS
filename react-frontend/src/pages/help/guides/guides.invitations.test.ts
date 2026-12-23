// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * What the site says about invitations has to match the invitation itself.
 *
 * Until December 2026 the guides told administrators to type a password that
 * the form no longer shows, and that leaving "Max Uses" empty meant no limit
 * (it means one person). Members were told nothing. The label check cannot see
 * either: it only proves that a bold word exists somewhere on the site.
 *
 * The name of the email's button is only on the server, so nothing else ties
 * these texts to it.
 */

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const LOCALES_DIR = path.resolve(__dirname, '../../../../public/locales');
const SERVER_LANG_DIR = path.resolve(__dirname, '../../../../../lang');
const LOCALES = fs.readdirSync(LOCALES_DIR).filter((entry) =>
  fs.statSync(path.join(LOCALES_DIR, entry)).isDirectory(),
);

function readJson(file: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

function text(tree: Record<string, unknown>, key: string): string {
  const value = key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], tree);
  if (typeof value !== 'string') throw new Error(`missing text: ${key}`);
  return value;
}

/** Every place that tells somebody to look for the button in the email. */
const NAMES_THE_BUTTON: Array<[namespace: string, key: string]> = [
  ['auth', 'register.invited_body'],
  ['auth', 'register.invited_body_code'],
  ['admin_users', 'users.send_welcome_email_description'],
  ['help_admins', 'sections.admin_members.articles.admin_add_members.body'],
  ['help_members', 'sections.getting_started.articles.joining_your_community.body'],
  ['help_members', 'sections.security_signin.articles.signing_in.body'],
  ['help_members', 'sections.troubleshooting.articles.cant_sign_in.body'],
];

/** Every place that says how long the button works. */
const SAYS_SEVEN_DAYS: Array<[namespace: string, key: string]> = [
  ['admin_users', 'users.send_welcome_email_description'],
  ['help_admins', 'sections.admin_members.articles.admin_add_members.body'],
  ['help_admins', 'sections.admin_members.articles.admin_sign_in_help.body'],
  ['help_members', 'sections.security_signin.articles.signing_in.body'],
  ['help_members', 'sections.security_signin.articles.forgotten_password.body'],
  ['help_members', 'sections.troubleshooting.articles.cant_sign_in.body'],
  ['help_brokers', 'sections.broker_members.articles.broker_account_help.body'],
];

describe.each(LOCALES)('invitations in %s', (locale) => {
  const read = (namespace: string, key: string) => text(readJson(path.join(LOCALES_DIR, locale, `${namespace}.json`)), key);

  it.each(NAMES_THE_BUTTON)('%s %s names the button as the email does', (namespace, key) => {
    const button = text(readJson(path.join(SERVER_LANG_DIR, locale, 'emails.json')), 'account_invitation.cta');
    expect(read(namespace, key)).toContain(button);
  });

  it.each(SAYS_SEVEN_DAYS)('%s %s says it works for 7 days', (namespace, key) => {
    expect(read(namespace, key)).toContain('7');
  });

  it('says how many people a code can let in, the way the form does', () => {
    const form = read('admin_system', 'system.reg.max_uses_desc');
    const guide = read('help_admins', 'sections.admin_setup.articles.admin_invite_codes.body');
    const thousand = /1[.,\s\u00A0\u202F]?000/;
    expect(form).toMatch(thousand);
    expect(guide).toMatch(thousand);
  });

  // The form asks for the code in its first step, straight after the profile type.
  it('asks for the invite code where the sign-up form does', () => {
    const steps = read('help_members', 'sections.getting_started.articles.joining_your_community.body')
      .split('\n')
      .filter((line) => /^\d+\. /.test(line));
    const stepNaming = (label: string) => steps.findIndex((line) => line.includes(`**${read('auth', label)}**`));

    expect(stepNaming('register.profile_type_label')).toBeGreaterThan(-1);
    expect(stepNaming('register.invite_code_label')).toBe(stepNaming('register.profile_type_label') + 1);
  });

  it('tells members who already have an account where to go, not to sign up again', () => {
    const choose = read('auth', 'forgot_password.first_title');
    for (const key of ['getting_started.articles.joining_your_community', 'security_signin.articles.signing_in', 'troubleshooting.articles.cant_sign_in']) {
      expect(read('help_members', `sections.${key}.body`)).toContain(`**${choose}**`);
    }
  });
});
