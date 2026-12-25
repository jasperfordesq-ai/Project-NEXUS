// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { isOpenableExternalUrl } from '@/lib/utils/openExternalUrl';

/** `text` is always exactly what the member wrote; `url` is what a tap opens. */
export type MessageSegment =
  | { type: 'text'; text: string }
  | { type: 'link'; text: string; url: string };

/*
  Only http://, https:// and a bare www. start a link. The characters after it are an allowed
  list, which leaves out spaces, quotes, <>, the backslash (a browser reads it as "/", so
  "good.com\@bad.com" is a trap), and the invisible characters that reverse or hide text.
*/
const CANDIDATE = /(?:https?:\/\/|www\.)[!#-&(-;=?-[\]_a-z~\u00a1-\u061b\u061d-\u167f\u1681-\u180d\u180f-\u1fff\u2010\u2030-\u203a\u2070-\u2fff\u3003-\ufefe\uff00-\uffef]+/gi;

const TRAILING = '.,!?;:*\u203a\u00bb';
const CLOSING: Record<string, string> = { ')': '(', ']': '[' };

/** A name with a dot in it, or an IPv4 address, and an optional port. */
const HOST = /^(?:[a-z0-9\u00a1-\uffef](?:[a-z0-9\u00a1-\uffef-]*[a-z0-9\u00a1-\uffef])?\.)+[a-z0-9\u00a1-\uffef-]*[a-z0-9\u00a1-\uffef](?::\d{1,5})?$/i;

/** Splits a message into words and web links. Joining every `text` gives the message back. */
export function linkify(message: string): MessageSegment[] {
  const segments: MessageSegment[] = [];
  let end = 0;
  for (const match of message.matchAll(CANDIDATE)) {
    const start = match.index;
    if (!startsCleanly(message, start, match[0])) continue;
    const text = trimTrailing(match[0]);
    const url = webUrl(text);
    if (!url) continue;
    if (start > end) segments.push({ type: 'text', text: message.slice(end, start) });
    segments.push({ type: 'link', text, url });
    end = start + text.length;
  }
  if (end < message.length) segments.push({ type: 'text', text: message.slice(end) });
  return segments;
}

/** "xhttps://" is not a link, and neither is the "www." inside an address or another scheme. */
function startsCleanly(message: string, start: number, candidate: string): boolean {
  const before = message.charAt(start - 1);
  return !/[a-z0-9]/i.test(before) && !(/^www/i.test(candidate) && /[@/.\-_:]/.test(before));
}

/** Drops the full stop after a link, and a closing bracket the link did not open. */
function trimTrailing(candidate: string): string {
  const balance: Record<string, number> = { ')': 0, ']': 0 };
  for (const char of candidate) {
    if (char === ')' || char === ']') balance[char] += 1;
    else if (char === '(') balance[')'] -= 1;
    else if (char === '[') balance[']'] -= 1;
  }
  let end = candidate.length;
  while (end > 0) {
    const last = candidate.charAt(end - 1);
    if (last in CLOSING && balance[last] > 0) balance[last] -= 1;
    else if (!TRAILING.includes(last)) break;
    end -= 1;
  }
  return candidate.slice(0, end);
}

/** The address to open, or null when it is not a plain web page. */
function webUrl(text: string): string | null {
  // Android matches the scheme exactly, so "HTTPS://" has to become "https://" to open.
  const url = /^www\./i.test(text) ? `https://${text}` : text.replace(/^https?/i, (scheme) => scheme.toLowerCase());
  const authority = url.replace(/^https?:\/\//, '').split(/[/?#]/, 1)[0] ?? '';
  // "https://yourbank.com@bad.com" opens bad.com, so an address with a user name is not a link.
  if (!HOST.test(authority) || (/^www\./i.test(text) && authority.split('.').length < 3)) return null;
  return isOpenableExternalUrl(url) ? url : null;
}
