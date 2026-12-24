// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

'use strict';

/**
 * In Arabic every radio button and checkbox was drawn at the far left of the form while
 * its label stood at the right, so a reader could not tell which button belonged to which
 * label (seen on /listings/new?locale=ar, 24 December 2026).
 *
 * GOV.UK Frontend draws these controls with one-sided properties (`left`, `margin-left`,
 * `padding-left`, `border-left`). They do not follow the page direction, so each one needs a
 * mirrored rule under `[dir="rtl"]`. This test reads the vendor's own compiled rules, so a
 * GOV.UK Frontend upgrade that changes a size or adds a one-sided rule fails here instead of
 * only on an Arabic page.
 */

const path = require('node:path');
const sass = require('sass');

const ROOT = path.join(__dirname, '..');
const RTL = '[dir=rtl] ';
const IN_SCOPE = /\.govuk-(?:radios|checkboxes|back-link)(?![a-z])/;
const SIDED = /^(left|right|(?:margin|padding)-(?:left|right)|border-(?:left|right)(?:-color|-width)?)$/;

// A tick is not a mirror image of itself. It keeps its shape in Arabic, so its place is
// worked out from the box: 9px clear on its right in the box, plus the box's own 2px offset.
const NOT_MIRRORED = {
  '.govuk-checkboxes__label::after': { right: '11px' }
};

const otherSide = (property) => property.replace(/left|right/, (side) => (side === 'left' ? 'right' : 'left'));

function compiledRules() {
  const { css } = sass.compile(path.join(ROOT, 'src', 'assets', 'scss', 'main.scss'), {
    loadPaths: [path.join(ROOT, 'node_modules', 'govuk-frontend', 'dist')],
    quietDeps: true,
    style: 'expanded'
  });
  const rules = new Map();
  for (const [, selectors, body] of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const declarations = {};
    for (const declaration of body.split(';')) {
      const colon = declaration.indexOf(':');
      if (colon > 0) declarations[declaration.slice(0, colon).trim()] = declaration.slice(colon + 1).trim();
    }
    for (const selector of selectors.split(',')) {
      const name = selector.trim().replace(/\s+/g, ' ').replace(/\[dir=["']?rtl["']?\]/, '[dir=rtl]');
      rules.set(name, { ...rules.get(name), ...declarations });
    }
  }
  return rules;
}

describe('radios, checkboxes and the back link on a right-to-left page', () => {
  const rules = compiledRules();
  const vendor = [...rules].filter(([selector]) => IN_SCOPE.test(selector) && !selector.startsWith(RTL));

  const oneSided = vendor.flatMap(([selector, declarations]) => Object.entries(declarations)
    // The same value on both sides needs no mirror.
    .filter(([property, value]) => SIDED.test(property) && declarations[otherSide(property)] !== value)
    .map(([property, value]) => [selector, property, value]));

  it('finds the one-sided rules it is meant to check', () => {
    const selectors = new Set(oneSided.map(([selector]) => selector));
    for (const expected of [
      '.govuk-radios__label::before',
      '.govuk-radios__label::after',
      '.govuk-radios--inline .govuk-radios__item',
      '.govuk-radios--small .govuk-radios__input',
      '.govuk-checkboxes__label::before',
      '.govuk-checkboxes__conditional',
      '.govuk-checkboxes--small .govuk-checkboxes__conditional',
      '.govuk-back-link::before'
    ]) expect(selectors).toContain(expected);
  });

  it.each(oneSided)('%s { %s: %s } is mirrored', (selector, property, value) => {
    const mirrored = rules.get(RTL + selector) || {};
    const wanted = NOT_MIRRORED[selector]?.[otherSide(property)] || value;
    expect(mirrored[otherSide(property)]).toBe(wanted);

    // The vendor's side has to be undone too, either here or in the rule for the normal
    // size, or the control is placed or indented from both sides at once.
    if (/-color$/.test(property)) return;
    const normalSize = rules.get(RTL + selector.replace(/^\.govuk-\w+--small /, '')) || {};
    expect(mirrored[property] ?? normalSize[property]).toBeDefined();
  });

  it('points the back link arrow the way the reader came from', () => {
    expect(rules.get('.govuk-back-link::before').transform).toBe('rotate(225deg)');
    expect((rules.get(`${RTL}.govuk-back-link::before`) || {}).transform).toBe('rotate(45deg)');
  });
});
