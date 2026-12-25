// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * The words on a coloured tag must be readable in dark mode, for every community.
 *
 * 🔴 HeroUI mixes them with BLACK in both schemes. That is right on a light tag; on a dark
 * one they measured 2.1 to 2.9:1 (AA asks for 4.5:1) for the community's colour and for
 * success, warning and danger alike. global.css redefines the four tokens per scheme, and
 * the generator copies them into every community's theme.
 */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..', '..');
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const NAMES = ['accent', 'success', 'warning', 'danger'] as const;

type Vec = [number, number, number];
type Theme = Record<string, string>;

/** Linear sRGB <-> OKLab, from Björn Ottosson's published matrices. */
function toLab([r, g, b]: Vec): Vec {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}
function fromLab([L, a, b]: Vec): Vec {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return ([
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((v) => Math.min(1, Math.max(0, v)))) as Vec;
}
const decode = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const encode = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

/** Evaluates the CSS forms the theme files use, following variables inside one theme. */
function resolve(value: string, theme: Theme): Vec {
  const v = value.trim();
  const variable = /^var\((--[\w-]+)\)$/.exec(v);
  if (variable) {
    const next = theme[variable[1]!];
    if (!next) throw new Error(`${variable[1]} is not defined`);
    return resolve(next, theme);
  }
  const rgb = /^rgb\((\d+) (\d+) (\d+)\)$/.exec(v);
  if (rgb) return [1, 2, 3].map((i) => decode(Number(rgb[i]) / 255)) as Vec;
  const ok = /^oklch\(([\d.]+)(%?) ([\d.]+) ([\d.]+)\)$/.exec(v);
  if (ok) {
    const L = Number(ok[1]) / (ok[2] ? 100 : 1);
    const hue = (Number(ok[4]) * Math.PI) / 180;
    return fromLab([L, Number(ok[3]) * Math.cos(hue), Number(ok[3]) * Math.sin(hue)]);
  }
  const mix = /^color-mix\(in oklab, (var\([\w-]+\)) (\d+)%, (var\([\w-]+\)) (\d+)%\)$/.exec(v);
  if (mix) {
    const a = toLab(resolve(mix[1]!, theme));
    const b = toLab(resolve(mix[3]!, theme));
    return fromLab(a.map((x, i) => (x * Number(mix[2]) + b[i]! * Number(mix[4])) / 100) as Vec);
  }
  throw new Error(`cannot evaluate "${v}"`);
}

const luminance = ([r, g, b]: Vec) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
function contrast(a: Vec, b: Vec): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
/** A tag's own 15% tint, over the surface it sits on. */
const tint = (colour: Vec, under: Vec): Vec =>
  colour.map((v, i) => decode(encode(v) * 0.15 + encode(under[i]!) * 0.85)) as Vec;

function declarations(css: string): Theme {
  return Object.fromEntries([...css.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, n, v]) => [n!, v!.trim()]));
}
function variants(css: string): Record<string, Theme> {
  return Object.fromEntries(
    [...css.matchAll(/@variant ([\w-]+)\s*\{([\s\S]*?)\n\s*\}/g)].map(([, name, body]) => [name!, declarations(body!)]),
  );
}

const heroui = read('node_modules/heroui-native/lib/module/styles/variables.css');
const primitives: Theme = Object.fromEntries(
  Object.entries(declarations(heroui.slice(0, heroui.indexOf('@variant')))),
);
const base = variants(heroui);
const own = variants(read('global.css'));
const themes: Record<string, Theme> = {
  light: { ...primitives, ...base.light, ...own.light },
  dark: { ...primitives, ...base.dark, ...own.dark },
};
for (const [name, theme] of Object.entries(variants(read('generated/tenant-themes.css')))) {
  themes[name] = { ...primitives, ...theme };
}
const names = (scheme: 'light' | 'dark') => Object.keys(themes).filter((n) => n === scheme || n.endsWith(`-${scheme}`));

describe('the words on a coloured tag', () => {
  it('🔴 are 4.5:1 or better in dark mode, in every community and on every surface', () => {
    expect(names('dark').length).toBeGreaterThan(1);
    const failures: string[] = [];
    for (const theme of names('dark')) {
      const t = themes[theme]!;
      for (const name of NAMES) {
        const label = resolve(`var(--${name}-tag-label)`, t);
        const fill = resolve(`var(--${name})`, t);
        const grey = resolve('var(--default)', t);
        const surfaces = ['--background', '--surface', '--surface-secondary', '--surface-tertiary', '--default'];
        const grounds: [string, Vec][] = [
          ['plain grey tag', grey],
          ...surfaces.map((s): [string, Vec] => [`tinted tag on ${s}`, tint(fill, resolve(`var(${s})`, t))]),
        ];
        for (const [ground, colour] of grounds) {
          const ratio = contrast(label, colour);
          if (ratio < 4.5) failures.push(`${theme} ${name} on ${ground}: ${ratio.toFixed(2)}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it('are exactly what HeroUI draws in light mode', () => {
    const stock = declarations(read('node_modules/heroui-native/lib/module/styles/theme.css'));
    for (const theme of names('light')) {
      for (const name of NAMES) {
        expect(themes[theme]![`--${name}-tag-label`]).toBe(stock[`--color-${name}-soft-foreground`]);
      }
    }
  });

  it('are what the tag components read', () => {
    const css = read('global.css');
    for (const name of NAMES) {
      expect(css).toContain(`--color-${name}-soft-foreground: var(--${name}-tag-label);`);
    }
  });

  it('🔴 and red error words (`text-danger`) can be read on every dark surface, and are as they were in light', () => {
    expect(read('global.css')).toContain('--text-color-danger: var(--danger-words);');
    const failures: string[] = [];
    for (const theme of names('dark')) {
      const t = themes[theme]!;
      for (const surface of ['--background', '--surface', '--surface-secondary', '--surface-tertiary', '--default', '--overlay']) {
        const ratio = contrast(resolve('var(--danger-words)', t), resolve(`var(${surface})`, t));
        if (ratio < 4.5) failures.push(`${theme} on ${surface}: ${ratio.toFixed(2)}`);
      }
    }
    expect(failures).toEqual([]);
    for (const theme of names('light')) expect(themes[theme]!['--danger-words']).toBe('var(--danger)');
  });
});
