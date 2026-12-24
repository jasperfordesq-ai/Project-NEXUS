// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

'use strict';

const nunjucks = require('nunjucks');

/**
 * Keeps code in the right order inside a right-to-left sentence.
 *
 * A slash or bracket at the edge of a code word has no direction of its own, so in an Arabic
 * sentence the browser moves it to the Arabic side: "/api/partner/v1" reads "api/partner/v1/".
 * Putting the code in its own left-to-right <bdi> keeps it together. Plain words need it too:
 * in a list such as "user_id، hours، note?" they would join up and run left to right. The
 * wording itself stays plain text in the language files.
 */

const RIGHT_TO_LEFT = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;

// Latin words with the symbols and single spaces between them. A round bracket counts only
// when both halves are there: "(https فقط)" is the sentence's bracket, not the code's. "…"
// stands for a part left out: "https://…/episode.mp3".
const PIECE = "(?:[!-'*-~…]|\\([!-'*-~… ]*\\))+";
const LATIN_TEXT = new RegExp(`${PIECE}(?: ${PIECE})*`, 'g');

// Punctuation of the sentence around the code: ": user_id", "/oauth/token." Three full stops
// belong to the code: "watch?v=..."
const SENTENCE_PUNCTUATION = /^((?:[.,:;!]+ )*)(.*?)(?:(?<!\.)[.,:;!])?$/;

function codeInOrder(value) {
  const text = String(value ?? '');
  if (!RIGHT_TO_LEFT.test(text)) return text;

  let html = '';
  let end = 0;
  for (const match of text.matchAll(LATIN_TEXT)) {
    const [, before, code] = match[0].match(SENTENCE_PUNCTUATION);
    if (!/[A-Za-z]/.test(code)) continue;
    const start = match.index + before.length;
    html += `${nunjucks.lib.escape(text.slice(end, start))}<bdi dir="ltr">${nunjucks.lib.escape(code)}</bdi>`;
    end = start + code.length;
  }
  return new nunjucks.runtime.SafeString(html + nunjucks.lib.escape(text.slice(end)));
}

module.exports = { codeInOrder };
