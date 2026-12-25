// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { linkify } from './linkify';

const links = (text: string) => linkify(text).flatMap((part) => (part.type === 'link' ? [[part.text, part.url]] : []));

describe('linkify', () => {
  it('splits words and links, and loses nothing', () => {
    expect(linkify('See https://example.org/a?b=1#c, or www.hour-timebank.ie.')).toEqual([
      { type: 'text', text: 'See ' },
      { type: 'link', text: 'https://example.org/a?b=1#c', url: 'https://example.org/a?b=1#c' },
      { type: 'text', text: ', or ' },
      { type: 'link', text: 'www.hour-timebank.ie', url: 'https://www.hour-timebank.ie' },
      { type: 'text', text: '.' },
    ]);
    expect(linkify('')).toEqual([]);
    expect(linkify('No links here')).toEqual([{ type: 'text', text: 'No links here' }]);
  });

  it.each([
    ['(https://example.org/a)', 'https://example.org/a'],
    ['https://en.wikipedia.org/wiki/Time_(disambiguation)', 'https://en.wikipedia.org/wiki/Time_(disambiguation)'],
    ['(https://en.wikipedia.org/wiki/Time_(disambiguation)).', 'https://en.wikipedia.org/wiki/Time_(disambiguation)'],
    ['"https://example.org/a"', 'https://example.org/a'],
    ['https://example.org/a?!…', 'https://example.org/a'],
    ['https://example.org:8080/x', 'https://example.org:8080/x'],
    ['https://münchen.example/straße', 'https://münchen.example/straße'],
  ])('takes the link out of %s', (text, url) => {
    expect(links(text)).toEqual([[url, url]]);
  });

  it('writes the scheme in small letters, which Android needs to open it', () => {
    expect(links('HTTPS://Example.org/A')).toEqual([['HTTPS://Example.org/A', 'https://Example.org/A']]);
  });

  it.each([
    'javascript:alert(1)',
    'javascript://www.example.org/%0aalert(1)',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    'nexus://messages/1',
    'intent://www.example.org#Intent;scheme=http;end',
    'ftp://www.example.org/file',
    'mailto:someone@www.example.org',
    'xhttps://example.org',
    'https://',
    'http://localhost/admin',
    'https://yourbank.com@bad.example/login',
    'https://yourbank.com:pass@bad.example',
    'https://.example.org',
    'www.',
    'www.example',
    'example.org',
  ])('leaves %s as plain words', (text) => {
    expect(linkify(text)).toEqual([{ type: 'text', text }]);
  });

  it('stops at a backslash or an invisible character, so the link shown is the link opened', () => {
    expect(links('https://good.example\\@bad.example')).toEqual([['https://good.example', 'https://good.example']]);
    for (const hidden of ['\u202e', '\u200b', '\u2066', '\u00a0', '\u0000', '\ufeff']) {
      expect(links(`https://good.example/${hidden}gpj.exe`)).toEqual([['https://good.example/', 'https://good.example/']]);
    }
  });

  it('only ever opens http and https, and keeps every character, on awkward input', () => {
    const awkward = ['https://a.example/https://b.example', 'www.www.www.x.y', '<a href="https://a.example">x</a>', '[t](https://a.example)'];
    for (const text of awkward) {
      const parts = linkify(text);
      expect(parts.map((part) => part.text).join('')).toBe(text);
      for (const part of parts) if (part.type === 'link') expect(part.url).toMatch(/^https?:\/\//);
    }
  });

  it.each([')', '.', 'a', 'a.', '-', '(', 'www.', 'https://', '.a-'])('stays quick on a full-length message of "%s"', (piece) => {
    const started = Date.now();
    linkify(`https://${piece.repeat(10_000 / piece.length)}`);
    linkify(`https://a.example/${piece.repeat(10_000 / piece.length)}`);
    expect(Date.now() - started).toBeLessThan(500);
  });
});
