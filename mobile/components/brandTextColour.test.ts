// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Words written in the community's colour must be readable in dark mode.
 *
 * 🔴 `usePrimaryColor()` is the raw brand colour. On the dark cards it measured 2.0 to 3.2:1,
 * so "60%", "Volunteer" and "View challenge" could hardly be read. Icons and button labels
 * lift it by themselves (components/ui/Icon.tsx, NativeButton.tsx). Plain text cannot, so a
 * screen passes the colour through `useReadableColour()`, or takes `useReadableAccent()`.
 */

import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ROOT = path.resolve(__dirname, '..');

/** Being rewritten with the Listings page, which fixes them. Delete this line in that change. */
const NOT_YET = ['app/(tabs)/exchanges.tsx', 'components/ExchangeCard.tsx'];

function screens(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return screens(full);
    return entry.name.endsWith('.tsx') && !entry.name.includes('.test.') ? [full] : [];
  });
}

/** The names screens give the brand colour, or a status colour, on its way to a text. */
const COLOUR_NAMES = /^(primary|tint|tone|statusColor|statusTone|categoryTint)$/;

/** `file:line` of each text painted straight from one of those. */
function rawBrandText(name: string, source: string): string[] {
  // `primary` here is already the readable colour.
  if (/const primary = useReadableAccent\(\)/.test(source)) return [];
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];

  const usesPrimary = (node: ts.Node): boolean => {
    // readable(primary) is the fix; contrastText(primary) is the text ON a brand fill.
    if (ts.isCallExpression(node) && /^(readable|contrastText)$/.test(node.expression.getText(file))) return false;
    if (ts.isIdentifier(node)) return COLOUR_NAMES.test(node.text);
    return ts.forEachChild(node, usesPrimary) ?? false;
  };

  const visit = (node: ts.Node): void => {
    if (ts.isJsxAttribute(node) && ['style', 'iconProps'].includes(node.name.getText(file))) {
      const element = node.parent.parent.tagName.getText(file);
      const checked = /(^|\.)(Text|Title|Label|Description|CloseButton)$/.test(element) && element !== 'HeroButton.Label';
      const inside = (child: ts.Node): void => {
        if (
          ts.isPropertyAssignment(child) && child.name.getText(file) === 'color' && usesPrimary(child.initializer)
        ) {
          found.push(`${name}:${file.getLineAndCharacterOfPosition(child.getStart(file)).line + 1}`);
        }
        // `style={{ color }}`: the name says nothing about where the colour came from.
        if (ts.isShorthandPropertyAssignment(child) && child.name.text === 'color') {
          found.push(`${name}:${file.getLineAndCharacterOfPosition(child.getStart(file)).line + 1}`);
        }
        ts.forEachChild(child, inside);
      };
      if (checked) inside(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe('text in the community colour', () => {
  it('🔴 is never the raw brand colour, which cannot be read in dark mode', () => {
    const found = ['app', 'components'].flatMap((dir) =>
      screens(path.join(ROOT, dir)).flatMap((file) =>
        rawBrandText(path.relative(ROOT, file).replace(/\\/g, '/'), fs.readFileSync(file, 'utf8')),
      ),
    );
    expect(found.filter((place) => !NOT_YET.some((file) => place.startsWith(`${file}:`)))).toEqual([]);
  });

  it('never uses `text-primary`, a class that is defined nowhere and so paints nothing', () => {
    const found = ['app', 'components'].flatMap((dir) =>
      screens(path.join(ROOT, dir)).filter((file) => /className="[^"]*\btext-primary\b/.test(fs.readFileSync(file, 'utf8'))),
    );
    expect(found.map((file) => path.basename(file))).toEqual([]);
  });

  it('catches the forms it is here for', () => {
    expect(rawBrandText('a.tsx', '<Text style={{ color: tint ?? theme.text }}>x</Text>')).toEqual(['a.tsx:1']);
    expect(rawBrandText('a.tsx', '<Text style={{ color: on ? primary : theme.text }}>x</Text>')).toEqual(['a.tsx:1']);
    expect(rawBrandText('a.tsx', '<Text style={{ color }}>x</Text>')).toEqual(['a.tsx:1']);
    expect(rawBrandText('a.tsx', '<Text style={{ color: pick(primary) }}>x</Text>')).toEqual(['a.tsx:1']);
    expect(rawBrandText('a.tsx', '<Text style={{ color: readable(primary) }}>x</Text>')).toEqual([]);
  });
});
