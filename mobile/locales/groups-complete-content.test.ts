// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { keysWithoutIrishForms } from '@/lib/test/irishForms';

const english = require('./en/groups.json') as Record<string, unknown>;
const translations: Record<string, Record<string, unknown>> = {
  de: require('./de/groups.json'),
  es: require('./es/groups.json'),
  fr: require('./fr/groups.json'),
  ga: require('./ga/groups.json'),
  it: require('./it/groups.json'),
  pt: require('./pt/groups.json'),
};

/** Values and symbols only: the words come from other keys. */
const SAME_EVERYWHERE = ['detail.actionFor', 'detail.challenges.progress', 'detail.challenges.reward'];

/** Words that really are the same as in English. Anything else equal to English was never translated. */
const SAME_WORD: Record<string, string[]> = {
  de: [
    'detail.eventOnline', 'detail.tabs.wiki', 'detail.tabs.feed', 'detail.media.filters.video',
    'detail.media.type.video', 'detail.roles.admin',
  ],
  es: ['detail.tabs.wiki'],
  fr: [
    'public', 'filter.public', 'secret', 'create.descriptionLabel',
    'detail.tabs.wiki', 'detail.tabs.discussion', 'detail.messageLabel', 'detail.chatrooms.messageLabel',
    'detail.media.filters.image', 'detail.media.type.image', 'detail.marketplace.active_one',
    'detail.analytics.participants', 'detail.analytics.participants_one', 'detail.analytics.participants_other',
    'detail.analytics.metrics.participation', 'detail.analytics.breakdown.discussions',
    'detail.analytics.breakdown.discussions_one', 'detail.challenges.descriptionLabel',
    'detail.challenges.metric.discussions', 'detail.automation.type.discussion',
    'detail.automation.welcomeMessageLabel',
  ],
  ga: [],
  it: [
    'detail.eventOnline', 'detail.tabs.wiki', 'detail.tabs.feed', 'detail.media.type.video',
    'detail.analytics.postCount', 'detail.analytics.postCount_one',
    'detail.analytics.breakdown.posts_one', 'detail.analytics.breakdown.files_one',
  ],
  pt: ['detail.eventOnline', 'detail.tabs.wiki', 'detail.tabs.feed'],
};

/** Wording that speaks to the member in the other form of "you" from the rest of the page. */
const WRONG_ADDRESS: Record<string, RegExp> = {
  de: /(?<!\p{L})(Sie|Ihnen|Ihr|Ihre[mnrs]?)(?!\p{L})/u,
  fr: /(?<!\p{L})(tu|ton|ta|tes|toi|contacte)(?!\p{L})/iu,
  pt: /(?<!\p{L})(tu|teus?|tuas?|podes|queres|achas|contacta|pediste|aderiste|saíste|cria um)(?!\p{L})/iu,
};

function flatten(value: Record<string, unknown>, prefix = ''): Map<string, string> {
  const result = new Map<string, string>();
  for (const [key, item] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      for (const [nestedPath, nestedValue] of flatten(item as Record<string, unknown>, path)) {
        result.set(nestedPath, nestedValue);
      }
    } else if (typeof item === 'string') {
      result.set(path, item);
    }
  }
  return result;
}

describe.each(Object.keys(translations))('complete mobile Groups wording: %s', (language) => {
  const englishFlat = flatten(english);
  const translated = flatten(translations[language]);

  it('has exactly the English keys', () => {
    expect(keysWithoutIrishForms(translated.keys(), englishFlat.keys()).sort()).toEqual([...englishFlat.keys()].sort());
  });

  it('leaves nothing in English except the listed words', () => {
    const same = [...englishFlat].filter(([path, value]) => translated.get(path) === value).map(([path]) => path);
    const allowed = [...SAME_EVERYWHERE, ...SAME_WORD[language]];
    expect(same.filter((path) => !allowed.includes(path))).toEqual([]);
    expect(SAME_WORD[language].filter((path) => !same.includes(path))).toEqual([]);
  });

  it('speaks to the member in one form of "you"', () => {
    const wrong = WRONG_ADDRESS[language];
    expect(wrong ? [...translated].filter(([, value]) => wrong.test(value)) : []).toEqual([]);
  });
});

it('uses one word for a discussion in Spanish and Portuguese', () => {
  for (const language of ['es', 'pt']) {
    expect([...flatten(translations[language])].filter(([, value]) => /discusi[oó]n|discuss(ão|ões)/i.test(value))).toEqual([]);
  }
});

// The panels build these keys from a list, so the scan in pluralForms.test.ts cannot see them.
it('has a singular for every activity and task count', () => {
  for (const catalogue of [english, ...Object.values(translations)]) {
    const flat = flatten(catalogue);
    for (const name of ['discussions', 'posts', 'events', 'files', 'member_joins']) {
      expect(flat.has(`detail.analytics.breakdown.${name}_one`)).toBe(true);
    }
    for (const name of ['todo', 'done', 'overdue']) {
      expect(flat.has(`detail.tasks.stats.${name}_one`)).toBe(true);
    }
  }
});
