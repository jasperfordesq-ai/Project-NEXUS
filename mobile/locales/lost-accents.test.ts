// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Phone wording keeps its accents and umlauts.
 *
 * Until 24 December 2026 almost 500 phrases had lost them ("Un lien a ete envoye", "Nachricht
 * loeschen"). The other wording checks passed, because they only ask whether a phrase is there
 * and is not English.
 *
 * The website's own wording is the dictionary. What it writes with an accent at least 20 times
 * as often as without must have that accent here. "Always" would be too strict: the website has
 * a few slips of its own.
 *
 * A whole phrase counts like a word. That is how "Il titolo e obbligatorio" is found, although
 * "e" is a good Italian word too. 🔴 Where the website has no such phrase, nothing here can tell
 * "e" from "è" or "a" from "à": read new wording as well.
 */

import fs from 'fs';
import path from 'path';

const PHONE = __dirname;
const WEBSITE = path.resolve(__dirname, '../../react-frontend/public/locales');
const LANGUAGES = ['de', 'es', 'fr', 'ga', 'it', 'pt'] as const;

const TIMES_AS_OFTEN = 20;
/** A word seen less often than this on the website may be a slip there. */
const ENOUGH_USES = 3;

/** Right as they are. One that is no longer needed fails the last test, so take it out then. */
const RIGHT_AS_WRITTEN: { because: string; at: string[] }[] = [
  {
    because: '"Plane" asks the reader to plan; "Pläne" are plans.',
    at: ['de/groups.json:detail.automation.subtitle'],
  },
  {
    because: '"Erhalt" is the receipt of something; "erhält" means "receives".',
    at: [
      'de/marketplace.json:orders.confirmDeliveryAction',
      'de/volunteeringOrganiser.json:fundraising.confirmReceived',
      'de/volunteeringOrganiser.json:fundraising.confirmReceivedLabel',
      'de/volunteeringOrganiser.json:fundraising.handoverConfirmed',
    ],
  },
  {
    because: '"Aun así" means "even so" and has no accent; "aún" means "still".',
    at: ['es/volunteeringVolunteer.json:incident.optionsUnavailable'],
  },
  {
    because: 'Spanish allows both "podcast" and "pódcast".',
    at: ['es/podcasts.json:episode.title'],
  },
  {
    because: '"N’annule pas" means "does not cancel"; "annulé" means "cancelled".',
    at: ['fr/eventRegistration.json:revocation.warning'],
  },
  {
    because: '"Clôture le" means "closes on"; "clôturé le" means "closed on".',
    at: ['fr/jobs.json:card.deadline'],
  },
  {
    because: 'Still in English. It needs translating: an accent would make it a different word.',
    at: ['fr/gamification.json:journeys.complete', 'fr/jobs.json:alerts.resume'],
  },
  {
    because: '"Chead" is permission; "chéad" is "first".',
    at: ['ga/eventRegistration.json:guests.description'],
  },
  {
    because: '"Gha" is a radius; "ghá" is a need.',
    at: ['ga/exchanges.json:nearMeDescription'],
  },
  {
    because: '"ja" is the code for Japanese; "já" means "already".',
    at: ['pt/eventRegistration.json:invitations.filters.languages_hint'],
  },
];

type Language = (typeof LANGUAGES)[number];
type Phrases = Record<string, string>;
type Slip = { at: string; lost: string };

/** Every phrase in a language folder, under "file.json:key.key". */
function phrasesIn(folder: string): Phrases {
  const phrases: Phrases = {};
  const collect = (value: unknown, at: string) => {
    if (typeof value === 'string') phrases[at] = value;
    else if (value && typeof value === 'object') {
      for (const [key, inner] of Object.entries(value)) {
        collect(inner, `${at}${at.endsWith('.json') ? ':' : '.'}${key}`);
      }
    }
  };
  for (const file of fs.readdirSync(folder).filter((name) => name.endsWith('.json'))) {
    collect(JSON.parse(fs.readFileSync(path.join(folder, file), 'utf8')), file);
  }
  return phrases;
}

const normal = (phrase: string) => phrase.normalize('NFC').toLowerCase().replace(/’/g, "'").trim();
const wordsIn = (phrase: string) => [
  ...new Set(
    normal(phrase)
      .replace(/\{\{[^}]*\}\}|<[^>]*>|https?:\S+|\S+@\S+/g, ' ')
      .match(/\p{L}{2,}/gu) ?? [],
  ),
];

const IN_TWO_LETTERS: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss', œ: 'oe' };
const accentsIn = (text: string) => (text.normalize('NFD').match(/[\p{M}ßœ]/gu) ?? []).length;
const withoutAccents = (text: string) =>
  text
    .replace(/[ßœ]/g, (letter) => IN_TWO_LETTERS[letter])
    .normalize('NFD')
    .replace(/\p{M}/gu, '');
/** German without umlauts is also typed "loeschen", not only "loschen". */
const withTwoLetters = (text: string) =>
  withoutAccents(text.replace(/[äöü]/g, (letter) => IN_TWO_LETTERS[letter]));

type Dictionary = { uses: Map<string, number>; accented: Map<string, string[]> };
const dictionaries = new Map<Language, Dictionary>();

/** How often the website uses each word and phrase, and the accented ones by their bare spelling. */
function websiteDictionary(language: Language): Dictionary {
  const known = dictionaries.get(language);
  if (known) return known;

  const uses = new Map<string, number>();
  for (const phrase of Object.values(phrasesIn(path.join(WEBSITE, language)))) {
    for (const part of new Set([...wordsIn(phrase), normal(phrase)])) {
      uses.set(part, (uses.get(part) ?? 0) + 1);
    }
  }
  const accented = new Map<string, string[]>();
  for (const [part, count] of uses) {
    const isWord = /^\p{L}+$/u.test(part);
    if (accentsIn(part) === 0 || (isWord && count < ENOUGH_USES)) continue;
    for (const bare of new Set([withoutAccents(part), withTwoLetters(part)])) {
      accented.set(bare, [...(accented.get(bare) ?? []), part]);
    }
  }
  dictionaries.set(language, { uses, accented });
  return { uses, accented };
}

function slipsIn(language: Language, phrases: Phrases): Slip[] {
  const { uses, accented } = websiteDictionary(language);
  const lostIn = (parts: string[]) =>
    parts.flatMap((written) => {
      const website = (accented.get(withoutAccents(written)) ?? []).filter(
        (spelling) =>
          accentsIn(spelling) > accentsIn(written) &&
          (uses.get(spelling) ?? 0) >= TIMES_AS_OFTEN * (uses.get(written) ?? 0),
      );
      return website.length > 0 ? [`${written} → ${website.join(' or ')}`] : [];
    });

  return Object.entries(phrases).flatMap(([at, phrase]) => {
    const words = lostIn(wordsIn(phrase));
    const lost = words.length > 0 ? words : lostIn([normal(phrase)]);
    return lost.length > 0 ? [{ at: `${language}/${at}`, lost: lost.join(', ') }] : [];
  });
}

describe('looking for lost accents', () => {
  it.each<[Language, string, string]>([
    ['fr', 'Un lien a ete envoye.', 'ete → été, envoye → envoyé'],
    ['de', 'Nachricht loeschen', 'loeschen → löschen'],
    ['ga', 'Cuir proifíl in eagar', 'proifíl → próifíl'],
    ['it', 'Il titolo e obbligatorio', 'il titolo e obbligatorio → il titolo è obbligatorio'],
  ])('finds the ones in %s "%s"', (language, phrase, lost) => {
    expect(slipsIn(language, { sample: phrase })).toEqual([{ at: `${language}/sample`, lost }]);
  });

  it('leaves a phrase alone that has them all', () => {
    expect(slipsIn('fr', { sample: 'Un lien a été envoyé.' })).toEqual([]);
  });
});

describe('phone wording', () => {
  let slips: Slip[] = [];

  beforeAll(() => {
    slips = LANGUAGES.flatMap((language) => slipsIn(language, phrasesIn(path.join(PHONE, language))));
  }, 60_000);

  const allowed = new Set(RIGHT_AS_WRITTEN.flatMap(({ at }) => at));

  it.each(LANGUAGES)('has every accent the website has, in %s', (language) => {
    const lost = slips.filter(({ at }) => at.startsWith(`${language}/`) && !allowed.has(at));

    expect(lost.map(({ at, lost: words }) => `${at}: ${words}`)).toEqual([]);
  });

  it('has no exception that is no longer needed', () => {
    const found = new Set(slips.map(({ at }) => at));

    expect([...allowed].filter((at) => !found.has(at))).toEqual([]);
  });
});
