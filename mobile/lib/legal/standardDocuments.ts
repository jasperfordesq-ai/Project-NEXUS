// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { LegalBlock } from '@/lib/utils/legalText';

/**
 * The platform's standard legal documents, for a community that has not published
 * its own. `GET /v2/legal/{type}` answers `data: null` for those, and the website
 * shows this same text (`react-frontend/src/pages/public/*Page.tsx`). The app used
 * to say "Not found" instead.
 *
 * The words live in `locales/<lang>/legalStandard.json` and are the website's own,
 * copied from `react-frontend/public/locales/<lang>/legal.json`.
 * `standardDocuments.test.ts` fails when the two differ. This file holds only the order
 * they are shown in. Each `{key}` is a key in that namespace.
 */

type Row = readonly ['h2' | 'h3' | 'p' | 'li', string];

interface StandardDocumentLayout {
  title: string;
  subtitle: string;
  updated: string;
  rows: readonly Row[];
}

const items = (prefix: string, count: number): Row[] =>
  Array.from({ length: count }, (_, index) => ['li', `{${prefix}.${index}}`] as const);

const each = (prefix: string, names: readonly string[]): Row[] =>
  names.map((name) => ['li', `{${prefix}${name}}`] as const);

/** "Label: description", as the website shows these pairs. */
const labelled = (prefix: string, names: readonly string[], label = 'label'): Row[] =>
  names.map((name) => ['li', `{${prefix}${name}_${label}}: {${prefix}${name}_desc}`] as const);

const cookieCategory = (name: string, status: string): Row[] => [
  ['h3', `{cookies.cat_${name}_name} ({cookies.${status}})`],
  ['p', `{cookies.cat_${name}_desc}`],
  ...each(`cookies.cat_${name}_`, ['ex1', 'ex2', 'ex3', 'ex4']),
];

const cookie = (name: string, purpose: string, expiry: string, type: string, provider = 'platform'): Row => [
  'li',
  `${name} ({cookies.type_${type}}): {cookies.cookie_${purpose}_purpose}. `
    + `{cookies.provider_label}: {cookies.provider_${provider}}. {cookies.expiry_label}: {cookies.expiry_${expiry}}`,
];

const collected = (name: string): Row[] => [
  ['h3', `{privacy.data_${name}_type} ({privacy.data_${name}_basis})`],
  ['p', `{privacy.data_${name}_collected}`],
  ['p', `{privacy.data_${name}_why}`],
];

const guideline = (name: string, count: number): Row[] => [
  ['h2', `{community_guidelines.sections.${name}.title}`],
  ['p', `{community_guidelines.sections.${name}.body}`],
  ...items(`community_guidelines.sections.${name}.items`, count),
];

const prohibited = (name: string, count: number): Row[] => [
  ['h2', `{acceptable_use.sections.${name}.title}`],
  ...items(`acceptable_use.sections.${name}.items`, count),
];

export const STANDARD_DOCUMENTS: Record<string, StandardDocumentLayout> = {
  terms: {
    title: '{terms.heading}',
    subtitle: '{terms.subtitle}',
    updated: '{terms.last_updated}',
    rows: [
      ['h2', '{terms.welcome_title}'],
      ['p', '{terms.welcome_body_1}'],
      ['p', '{terms.welcome_body_2_before} {terms.welcome_body_2_emphasis} {terms.welcome_body_2_after}'],
      ['h2', '{terms.section1_title}'],
      ['p', '{terms.section1_intro_before} {terms.section1_intro_emphasis}.'],
      ['p', '{terms.one_hour_service} = {terms.one_time_credit}'],
      ['p', '{terms.important}: {terms.credits_no_monetary_value}'],
      ...each('terms.credit_rule_', ['1', '2', '3', '4']),
      ['h2', '{terms.section2_title}'],
      ['p', '{terms.section2_intro}'],
      ...labelled('terms.account_', ['accurate', 'security', 'one_account', 'current', 'reachable']),
      ['h2', '{terms.section3_title}'],
      ['p', '{terms.section3_intro_before} {terms.section3_intro_emphasis}. {terms.section3_intro_after}'],
      ...labelled('terms.guideline_', ['respect', 'honour', 'communicate', 'inclusive', 'feedback']),
      ['h2', '{terms.section4_title}'],
      ['p', '{terms.section4_intro}'],
      ...each('terms.prohibited_', ['harassment', 'fraud', 'illegal', 'spam', 'impersonation', 'sharing_private']),
      ['h2', '{terms.section5_title}'],
      ['p', '{terms.section5_intro}'],
      ...labelled('terms.safety_', ['first_meetings', 'verify', 'instincts', 'report', 'records']),
      ['h2', '{terms.section6_title}'],
      ['p', '{terms.section6_intro}'],
      ...each('terms.liability_', ['no_guarantee', 'no_disputes', 'own_risk', 'insurance']),
      ['p', '{terms.liability_hold_harmless}'],
      ['h2', '{terms.section7_title}'],
      ['p', '{terms.section7_intro}'],
      ...each('terms.termination_', ['guidelines', 'fraud', 'harassment', 'inactivity', 'false_info']),
      ['p', '{terms.termination_self_close}'],
      ['h2', '{terms.section8_title}'],
      ['p', '{terms.section8_intro}'],
      ...each('terms.changes_', ['notify', 'date_shown', 'continued_use']),
      ['h2', '{terms.cta_title}'],
      ['p', '{terms.cta_body}'],
    ],
  },
  privacy: {
    title: '{privacy.heading}',
    subtitle: '{privacy.subtitle}',
    updated: '{privacy.last_updated_safeguarding}',
    rows: [
      ['h2', '{privacy.commitment_title}'],
      ['p', '{privacy.commitment_body_1}'],
      ['p', '{privacy.commitment_body_2_before} {privacy.commitment_body_2_transparency} '
        + '{privacy.commitment_body_2_and} {privacy.commitment_body_2_control}. {privacy.commitment_body_2_after}'],
      ['h2', '{privacy.data_collection_title}'],
      ['p', '{privacy.data_collection_intro}'],
      ...['account', 'profile', 'safeguarding', 'activity', 'device', 'analytics'].flatMap(collected),
      ['h3', '{privacy.safeguarding_data_title}'],
      ['p', '{privacy.safeguarding_data_body}'],
      ...each('privacy.safeguarding_data_', ['access', 'retention', 'correction']),
      ['h2', '{privacy.data_usage_title}'],
      ['p', '{privacy.data_usage_intro}'],
      ...labelled('privacy.usage_', ['delivery', 'communication', 'security', 'improvement', 'legal']),
      ['p', '{privacy.no_sell_data}'],
      ['h2', '{privacy.visibility_title}'],
      ['p', '{privacy.visibility_body_1}'],
      ['p', '{privacy.visibility_body_2_before} {privacy.visibility_body_2_emphasis}. {privacy.visibility_body_2_after}'],
      ['h2', '{privacy.protection_title}'],
      ['p', '{privacy.protection_intro}'],
      ...labelled('privacy.protect_', ['encryption', 'passwords', 'access', 'audits', 'infrastructure']),
      ['h2', '{privacy.rights_title}'],
      ['p', '{privacy.rights_intro}'],
      ...labelled('privacy.right_', ['access', 'rectification', 'erasure', 'portability', 'restrict', 'withdraw'], 'title'),
      ['p', '{privacy.rights_contact}'],
      ['h2', '{privacy.cookies_title}'],
      ['p', '{privacy.cookies_intro}'],
      ['li', '{privacy.cookie_essential_name} ({privacy.cookie_required}): {privacy.cookie_essential_desc}'],
      ...labelled('privacy.cookie_', ['preference', 'analytics'], 'name'),
      ['p', '{privacy.cookies_no_ads_before} {privacy.cookies_no_ads_not} {privacy.cookies_no_ads_after} '
        + '{privacy.cookie_policy_link}.'],
      ['h2', '{privacy.retention_title}'],
      ['p', '{privacy.retention_intro}'],
      ...labelled('privacy.retention_', ['active', 'deleted', 'transactions', 'logs']),
      ['h2', '{privacy.cta_title}'],
      ['p', '{privacy.cta_body}'],
    ],
  },
  cookies: {
    title: '{cookies.heading}',
    subtitle: '{cookies.subtitle}',
    updated: '{cookies.last_updated}',
    rows: [
      ['h2', '{cookies.what_are_title}'],
      ['p', '{cookies.what_are_body_1}'],
      ['p', '{cookies.what_are_body_2}'],
      ['h2', '{cookies.categories_title}'],
      ...cookieCategory('essential', 'always_active'),
      ...cookieCategory('analytics', 'optional'),
      ...cookieCategory('preference', 'optional'),
      ['p', '{cookies.no_marketing}'],
      ['h2', '{cookies.list_title}'],
      cookie('nexus_session', 'session', 'session', 'essential'),
      cookie('nexus_csrf', 'csrf', 'session', 'essential'),
      cookie('nexus_token', 'token', '7_days', 'essential'),
      cookie('nexus_refresh', 'refresh', '30_days', 'essential'),
      cookie('nexus_theme', 'theme', '1_year', 'preference'),
      cookie('nexus_tenant', 'tenant', '30_days', 'preference'),
      cookie('nexus_locale', 'locale', '1_year', 'preference'),
      cookie('nexus_cookie_consent', 'consent', '6_months', 'essential'),
      cookie('sentry-*', 'sentry', 'session', 'essential', 'sentry'),
      ['h2', '{cookies.third_party_title}'],
      ['p', '{cookies.third_party_intro}'],
      ...labelled('cookies.third_party_', ['sentry', 'pusher']),
      ['p', '{cookies.third_party_compliance}'],
      ['h2', '{cookies.manage_title}'],
      ['p', '{cookies.manage_intro}'],
      ['p', '{cookies.manage_warning}'],
      ['h3', '{cookies.browser_settings_title}'],
      ['p', '{cookies.browser_settings_intro}'],
      ...['chrome', 'firefox', 'safari', 'edge'].map(
        (name): Row => ['li', `{cookies.browser_${name}}: {cookies.browser_${name}_path}`],
      ),
      ['h2', '{cookies.cta_title}'],
      ['p', '{cookies.cta_body}'],
    ],
  },
  accessibility: {
    title: '{accessibility.heading}',
    subtitle: '{accessibility.subtitle}',
    updated: '{accessibility.last_updated}',
    rows: [
      ['h2', '{accessibility.commitment_title}'],
      ['p', '{accessibility.commitment_body_1}'],
      ['p', '{accessibility.commitment_body_2}'],
      ...labelled('accessibility.feature_', ['keyboard', 'visual', 'screen_reader', 'responsive'], 'title'),
      ['h2', '{accessibility.conformance_title}'],
      ['p', '{accessibility.conformance_body_1}'],
      ['p', '{accessibility.conformance_body_2_before} {accessibility.conformance_body_2_emphasis} '
        + '{accessibility.conformance_body_2_after}'],
      ['p', '{accessibility.standards_label}'],
      ...each('accessibility.standard_', ['wcag', 'aria', '508', 'en301549']),
      ['h2', '{accessibility.feedback_title}'],
      ['p', '{accessibility.feedback_intro}'],
      ...labelled('accessibility.feedback_', ['email', 'response', 'updates']),
      ['h2', '{accessibility.tech_title}'],
      ['p', '{accessibility.tech_intro}'],
      ...each('accessibility.tech_', ['html5', 'aria', 'css', 'js', 'svg', 'react']),
      ['p', '{accessibility.tech_recommendation}'],
    ],
  },
  community_guidelines: {
    title: '{community_guidelines.heading}',
    subtitle: '{community_guidelines.subtitle}',
    updated: '{community_guidelines.version}',
    rows: [
      ...guideline('kind', 3),
      ...guideline('honest', 4),
      ...guideline('relevant', 3),
      ...guideline('privacy', 4),
      ...guideline('in_person', 5),
      ['h2', '{community_guidelines.sections.report.title}'],
      ['p', '{community_guidelines.sections.report.body_before}'],
      ...items('community_guidelines.sections.report.items', 3),
      ['p', '{community_guidelines.sections.report.body_after}'],
      ['h2', '{community_guidelines.sections.enforcement.title}'],
      ['p', '{community_guidelines.sections.enforcement.body_before}'],
      ...items('community_guidelines.sections.enforcement.items', 5),
      ['p', '{community_guidelines.sections.enforcement.body_serious}'],
      ['p', '{community_guidelines.sections.enforcement.body_appeal}'],
      ...guideline('changes', 0),
    ],
  },
  acceptable_use: {
    title: '{acceptable_use.heading}',
    subtitle: '{acceptable_use.subtitle}',
    updated: '{acceptable_use.version}',
    rows: [
      ['h2', '{acceptable_use.sections.scope.title}'],
      ['p', '{acceptable_use.sections.scope.body}'],
      ['h2', '{acceptable_use.sections.illegal.title}'],
      ['p', '{acceptable_use.sections.illegal.body}'],
      ...items('acceptable_use.sections.illegal.items', 4),
      ...prohibited('fraud', 4),
      ...prohibited('harm', 6),
      ...prohibited('content', 4),
      ...prohibited('misuse', 5),
      ...prohibited('interference', 5),
      ...prohibited('account', 4),
      ['h2', '{acceptable_use.sections.enforcement.title}'],
      ['p', '{acceptable_use.sections.enforcement.body}'],
      ['p', '{acceptable_use.sections.enforcement.appeal}'],
      ['h2', '{acceptable_use.sections.reporting.title}'],
      ['p', '{acceptable_use.sections.reporting.body}'],
      ['h2', '{acceptable_use.sections.changes.title}'],
      ['p', '{acceptable_use.sections.changes.body}'],
    ],
  },
};

const KEY_PATTERN = /\{([a-z0-9_.]+)\}/g;

/** Every key a document uses, for the test that holds the words to the website's. */
export function standardDocumentKeys(layout: StandardDocumentLayout): string[] {
  const templates = [layout.title, layout.subtitle, layout.updated, ...layout.rows.map(([, template]) => template)];
  return templates.flatMap((template) => [...template.matchAll(KEY_PATTERN)].map((match) => match[1]));
}

export interface StandardDocument {
  title: string;
  subtitle: string;
  updated: string;
  blocks: LegalBlock[];
}

/** The standard document of this type, or null when the platform has none. */
export function standardLegalDocument(
  type: string,
  communityName: string,
  translate: (key: string, params: Record<string, string>) => string,
): StandardDocument | null {
  if (!Object.prototype.hasOwnProperty.call(STANDARD_DOCUMENTS, type)) return null;
  const layout = STANDARD_DOCUMENTS[type];
  // The website's texts name the community three ways.
  const params = { name: communityName, communityName, platformName: communityName };
  const fill = (template: string) =>
    template
      .replace(KEY_PATTERN, (_match, key: string) => translate(`legalStandard:${key}`, params))
      // A purpose that is already a full sentence must not end in two full stops.
      .replace(/\.\.(?= |$)/g, '.');

  return {
    title: fill(layout.title),
    subtitle: fill(layout.subtitle),
    updated: fill(layout.updated),
    blocks: layout.rows.map(([kind, template]): LegalBlock => {
      const text = fill(template);
      if (kind === 'h2') return { type: 'heading', level: 2, text };
      if (kind === 'h3') return { type: 'heading', level: 3, text };
      return { type: kind === 'li' ? 'listItem' : 'paragraph', text };
    }),
  };
}
