// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

'use strict';

/**
 * On an Arabic page every radio button and checkbox was drawn at the far left of the form
 * while its label stood at the right (24 December 2026). The same day the page columns, the
 * breadcrumbs, the line beside an error, the warning icon and the table columns were found on
 * the wrong side as well.
 *
 * All had one cause. GOV.UK Frontend places things with one-sided properties (`left`,
 * `margin-left`, `float: left`, `text-align: left`), which do not follow the page direction, so
 * each needs a mirrored rule under `[dir="rtl"]` in main.scss. This test reads the compiled
 * styles and compares every one-sided rule with its mirrored rule. A GOV.UK Frontend upgrade,
 * or a new one-sided rule of our own, fails here instead of only on an Arabic page.
 */

const fs = require('node:fs');
const path = require('node:path');
const sass = require('sass');

const ROOT = path.join(__dirname, '..');
const RTL = '[dir=rtl] ';

// Parts no page uses, so they have no mirrored rules. A test below fails if a page starts to
// use one: add its mirrored rules to main.scss and take it off this list.
const NOT_USED = [
  'govuk-exit-this-page', 'govuk-generic-header', 'govuk-header__',
  'govuk-password-input', 'govuk-task-list', 'govuk-footer__licence-logo', 'govuk-panel--interruption',
  'govuk-service-navigation__service-name', 'govuk-!-static-', 'govuk-!-text-align-'
];

// Rules that are right as they are on a right-to-left page.
const NOT_MIRRORED = [
  // A tick keeps its shape in Arabic. Its place is checked on its own below.
  /\.govuk-checkboxes__label::after$/,
  // An up or down arrow, centred in its circle. It has no left or right.
  /\.govuk-accordion-nav__chevron/
];

const SIDED = /^(left|right|(?:margin|padding)-(?:left|right)|border-(?:left|right)(?:-color|-width)?)$/;
const WORD = /^(text-align|float|clear|justify-content)$/;

const swap = (text) => text.replace(/left|right/g, (side) => (side === 'left' ? 'right' : 'left'));
const isZero = (value) => /^0(px)?( !important)?$/.test(value);

/** Every rule in a compiled stylesheet, as { media, selector, declarations }. */
function readRules(css) {
  const rules = [];
  const open = [];
  let text = '';
  for (const character of css.replace(/\/\*[\s\S]*?\*\//g, '')) {
    if (character === '{') {
      open.push(text.trim().replace(/\s+/g, ' '));
      text = '';
    } else if (character === '}') {
      const declarations = {};
      for (const declaration of text.split(';')) {
        const colon = declaration.indexOf(':');
        if (colon > 0) declarations[declaration.slice(0, colon).trim()] = declaration.slice(colon + 1).trim();
      }
      const selectors = open.pop();
      if (Object.keys(declarations).length) {
        for (const selector of selectors.split(/,(?![^()]*\))/)) {
          const name = selector.trim().replace(/\[dir=["']?rtl["']?\]/, '[dir=rtl]');
          rules.push({
            // GOV.UK Frontend writes some conditions twice: `(a) and (a)`.
            media: open.join(' ').replace(/(\([^()]*\)) and \1/g, '$1'),
            selector: name,
            declarations: longhand(declarations, name.startsWith(RTL))
          });
        }
      }
      text = '';
    } else if (character === ';' && open.length === 0) {
      text = '';
    } else {
      text += character;
    }
  }
  return rules;
}

/**
 * `margin: 1px 2px 3px 4px` as margin-right and margin-left. In the right-to-left block,
 * `padding-inline-start` as padding-right, the side it is on in Arabic.
 */
function longhand(declarations, rightToLeft) {
  const result = {};
  for (const [property, value] of Object.entries(declarations)) {
    const box = /^(margin|padding)$/.test(property) && value.replace(/ !important$/, '').split(/\s+(?![^(]*\))/);
    if (box) {
      result[`${property}-right`] = box[1] || box[0];
      result[`${property}-left`] = box[3] || box[1] || box[0];
    } else if (!rightToLeft) {
      result[property] = value;
    } else {
      const physical = property.replace(/-inline-start/, '-right').replace(/-inline-end/, '-left');
      result[physical] = WORD.test(property) ? value.replace(/\bstart\b/, 'right').replace(/\bend\b/, 'left') : value;
    }
  }
  return result;
}

const compiled = sass.compile(path.join(ROOT, 'src', 'assets', 'scss', 'main.scss'), {
  loadPaths: [path.join(ROOT, 'node_modules', 'govuk-frontend', 'dist')],
  quietDeps: true,
  style: 'expanded'
}).css;
const rules = readRules(compiled);

/** What the right-to-left block sets for a selector, at one screen size. */
function mirroredRule(selector, media = '') {
  return Object.assign({}, ...rules
    .filter((rule) => rule.selector === RTL + selector && (rule.media === '' || rule.media === media))
    .map((rule) => rule.declarations));
}

// The left-to-right rules, with everything said about one selector at one screen size together.
const leftToRight = new Map();
for (const { media, selector, declarations } of rules) {
  if (selector.startsWith(RTL)) continue;
  const key = media ? `${selector} (${media})` : selector;
  const known = leftToRight.get(key) || { media, selector, declarations: {} };
  leftToRight.set(key, { ...known, declarations: { ...known.declarations, ...declarations } });
}

const oneSided = new Map();
for (const [key, { media, selector, declarations }] of leftToRight) {
  if (NOT_MIRRORED.some((pattern) => pattern.test(selector))) continue;
  if (NOT_USED.some((name) => selector.replace(/\\/g, '').includes(name))) continue;
  // Internet Explorer only. No supported browser reads it.
  if (media.includes('\\0')) continue;
  for (const [property, value] of Object.entries(declarations)) {
    const sided = SIDED.test(property) ? declarations[swap(property)] !== value : WORD.test(property) && /\b(left|right)\b/.test(value);
    // A phone's camera notch is on a real side of the glass, whichever way the page reads.
    if (!sided || value.includes('safe-area-inset')) continue;
    if (!oneSided.has(key)) oneSided.set(key, { media, selector, found: [] });
    oneSided.get(key).found.push([property, value]);
  }
}

describe('the layout of a right-to-left page', () => {
  it('finds the one-sided rules it is meant to check', () => {
    const selectors = new Set([...oneSided.values()].map(({ selector }) => selector));
    for (const expected of [
      '.govuk-radios__label::before',
      '.govuk-radios__label::after',
      '.govuk-radios--inline .govuk-radios__item',
      '.govuk-radios--small .govuk-radios__input',
      '.govuk-checkboxes__label::before',
      '.govuk-checkboxes--small .govuk-checkboxes__conditional',
      '.govuk-back-link::before',
      '.govuk-breadcrumbs__list-item',
      '.govuk-details__summary::before',
      '.govuk-details__text',
      '.govuk-form-group--error',
      '.govuk-grid-column-two-thirds',
      '.govuk-inset-text',
      '.govuk-list--bullet',
      '.govuk-table__cell',
      '.govuk-table__cell--numeric',
      '.govuk-warning-text__icon',
      '.govuk-\\!-margin-left-3',
      '.legal-content td'
    ]) expect(selectors).toContain(expected);
  });

  it.each([...oneSided.keys()])('mirrors %s', (key) => {
    const { media, selector, found } = oneSided.get(key);
    const mirrored = mirroredRule(selector, media);
    const normalSize = mirroredRule(selector.replace(/^\.govuk-\w+--small /, ''), media);
    const problems = [];
    for (const [property, value] of found) {
      if (WORD.test(property)) {
        if (mirrored[property] !== swap(value)) problems.push(`${property}: ${value} is ${mirrored[property]} in Arabic`);
        continue;
      }
      const other = swap(property);
      if (mirrored[other] !== value) problems.push(`${property}: ${value} needs ${other}: ${value} in Arabic, found ${mirrored[other]}`);
      // The first side has to be undone too, or the part is placed or indented from both sides.
      if (/-color$/.test(property) || (/^(margin|padding)/.test(property) && isZero(value))) continue;
      if ((mirrored[property] ?? normalSize[property]) === undefined) problems.push(`${property}: ${value} is not undone in Arabic`);
    }
    expect(problems).toEqual([]);
  });

  it('puts the tick inside its box', () => {
    // The box starts 2px in from the right, and the tick has 9px clear inside it.
    expect(mirroredRule('.govuk-checkboxes__label::after')).toMatchObject({ right: '11px', left: 'auto' });
    expect(mirroredRule('.govuk-checkboxes--small .govuk-checkboxes__label::after')).toMatchObject({ right: '6px' });
  });

  it('turns the arrows that point along the line', () => {
    // Both are a box corner turned round: 45 degrees points right, 225 degrees points left.
    const drawn = (selector) => rules.find((rule) => rule.selector === selector && rule.declarations.transform).declarations.transform;
    expect(drawn('.govuk-back-link::before')).toBe('rotate(225deg)');
    expect(mirroredRule('.govuk-back-link::before').transform).toBe('rotate(45deg)');
    expect(drawn('.govuk-breadcrumbs__list-item::before')).toBe('rotate(45deg)');
    expect(mirroredRule('.govuk-breadcrumbs__list-item::before').transform).toBe('rotate(225deg)');

    // A closed "details" arrow is a triangle with its point on the left.
    expect(mirroredRule('.govuk-details__summary::before')['clip-path']).toBe('polygon(0% 50%, 100% 100%, 100% 0%)');

    // Pictures of arrows: previous and next, and the one on a start button.
    expect(mirroredRule('.govuk-pagination__icon').transform).toBe('scaleX(-1)');
    expect(mirroredRule('.govuk-button__start-icon').transform).toBe('scaleX(-1)');
  });

  it('puts the bar that marks your own row at the start of the row', () => {
    const bar = (rule) => rule['box-shadow'];
    expect(bar(rules.find(({ selector }) => selector === '.nexus-alpha-row--active > :first-child').declarations)).toMatch(/^inset 4px 0 /);
    expect(bar(mirroredRule('.nexus-alpha-row--active > :first-child'))).toMatch(/^inset -4px 0 /);
  });

  it('keeps computer code and signed numbers readable', () => {
    // Without these an Arabic page scrambles the punctuation in a code example, and shows a
    // wallet entry of +1.0 as "1.0+" and a score of 4 / 5 as "5 / 4".
    for (const selector of ['code', 'pre']) {
      expect(mirroredRule(selector)).toMatchObject({ direction: 'ltr', 'unicode-bidi': 'isolate' });
    }
    expect(mirroredRule('pre')).toMatchObject({ 'text-align': 'left' });
    expect(mirroredRule('.govuk-table__cell--numeric')).toMatchObject({ 'unicode-bidi': 'plaintext' });
  });

  it('lets a left-to-right block inside an Arabic page keep its own side', () => {
    // An English legal document on an Arabic page is marked dir="ltr", and text a member wrote
    // is dir="auto". These parts appear inside such blocks, so they must follow the block.
    for (const selector of ['.govuk-list--bullet', '.govuk-list--number', '.govuk-inset-text', '.legal-content td']) {
      const [block] = compiled.match(new RegExp(`\\[dir=rtl\\] ${selector.replace(/\./g, '\\.')}[ ,{][^}]*}`)) || [''];
      expect(block).toMatch(/-inline-start/);
      expect(block).not.toMatch(/-(left|right)\b/);
    }
  });

  describe('parts that have no mirrored rules', () => {
    const sources = new Map();
    const read = (folder) => {
      for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
        const file = path.join(folder, entry.name);
        if (entry.isDirectory()) read(file);
        else if (/(?<!\.min)\.(njk|js)$/.test(entry.name)) sources.set(path.relative(ROOT, file), fs.readFileSync(file, 'utf8'));
      }
    };
    read(path.join(ROOT, 'src'));
    read(path.join(ROOT, 'public', 'js'));

    // Some components build their own parts in the browser, so no template names them: the
    // drop zone of a file box, the "show" buttons of an accordion. Read their scripts too.
    const modules = new Set([...sources.values()].flatMap((text) => [...text.matchAll(/data-module="govuk-([a-z-]+)"/g)].map(([, name]) => name)));
    for (const name of modules) {
      const file = path.join('node_modules', 'govuk-frontend', 'dist', 'govuk', 'components', name, `${name}.mjs`);
      if (fs.existsSync(path.join(ROOT, file))) sources.set(file, fs.readFileSync(path.join(ROOT, file), 'utf8'));
    }

    it('reads the scripts of the components in use', () => {
      expect([...sources.keys()].filter((file) => /(accordion|file-upload)\.mjs$/.test(file))).toHaveLength(2);
    });

    it.each(NOT_USED)('no page uses %s', (name) => {
      expect([...sources].filter(([, text]) => text.includes(name)).map(([file]) => file)).toEqual([]);
    });
  });
});
