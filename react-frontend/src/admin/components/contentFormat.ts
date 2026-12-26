// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Content-format primitives shared by multi-mode content editors.
 *
 * The content field is one string, but its meaning depends on the authoring
 * format. These helpers describe how content converts between formats and which
 * conversions lose information and therefore need a confirm dialog.
 */

import DOMPurify from 'dompurify';

export type ContentFormat = 'plaintext' | 'richtext' | 'html' | 'builder';

/** Formats selectable in the editor UI. */
export const EDITOR_MODES: ContentFormat[] = ['plaintext', 'richtext', 'html', 'builder'];

/** Escape raw text into HTML, preserving line breaks as <br>. */
export function escapePlainToHtml(text: string): string {
  const escaped = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
  return escaped.replace(/\r?\n/g, '<br>\n');
}

const PLAIN_TEXT_BLOCK_TAGS = new Set([
  'address', 'article', 'aside', 'blockquote', 'div', 'footer', 'header',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'main', 'nav', 'p',
  'section', 'table', 'tr',
]);

const PLAIN_TEXT_ALLOWED_TAGS = [...PLAIN_TEXT_BLOCK_TAGS, 'br'];

function appendPlainText(node: Node, output: string[]): void {
  if (node.nodeType === Node.TEXT_NODE) {
    output.push(node.textContent ?? '');
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;

  const element = node.nodeType === Node.ELEMENT_NODE ? node as Element : null;
  const tagName = element?.tagName.toLowerCase() ?? '';
  if (tagName === 'br') {
    output.push('\n');
    return;
  }

  node.childNodes.forEach((child) => appendPlainText(child, output));
  if (PLAIN_TEXT_BLOCK_TAGS.has(tagName)) output.push('\n');
}

/** Strip HTML down to plain text through DOMPurify's parser-backed DOM output. */
export function stripToPlainText(html: string): string {
  const fragment = DOMPurify.sanitize(html, {
    ALLOWED_TAGS: PLAIN_TEXT_ALLOWED_TAGS,
    ALLOWED_ATTR: [],
    ALLOW_DATA_ATTR: false,
    KEEP_CONTENT: true,
    RETURN_DOM_FRAGMENT: true,
  });
  // DOMPurify 3.5 types this as possibly null; nothing back means no text.
  if (!fragment) return '';
  const output: string[] = [];
  appendPlainText(fragment, output);
  return output.join('').replace(/\u00a0/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Is switching from -> to lossy enough to warrant a confirm dialog?
 *
 * - html -> richtext: Lexical drops tables/inline styles/unsupported tags.
 * - anything-with-markup -> plaintext: all formatting is discarded.
 * Everything else is a safe transform (escape or relabel).
 */
export function isDestructiveSwitch(from: ContentFormat, to: ContentFormat, content: string): boolean {
  if (from === to) return false;
  if (content.trim() === '') return false; // nothing to lose

  if (to === 'plaintext' && (from === 'html' || from === 'richtext' || from === 'builder')) {
    return true;
  }
  if (to === 'richtext' && (from === 'html' || from === 'builder')) {
    return true;
  }
  if (to === 'builder' && from !== 'builder') {
    return true;
  }
  return false;
}

/**
 * Convert content when the editor mode changes. Safe transforms run silently;
 * destructive ones should be gated by isDestructiveSwitch() + a confirm first.
 */
export function transformContent(content: string, from: ContentFormat, to: ContentFormat): string {
  if (from === to) return content;
  if (content.trim() === '') return content;

  // plaintext -> any HTML-bearing format: escape + <br>.
  if (from === 'plaintext' && to !== 'plaintext') {
    return escapePlainToHtml(content);
  }
  // any HTML-bearing format -> plaintext: strip tags.
  if (to === 'plaintext' && from !== 'plaintext') {
    return stripToPlainText(content);
  }
  // richtext <-> html <-> builder: all already HTML strings; just relabel.
  return content;
}

/** Something a reader would see. An editor that was only clicked into leaves `<p><br></p>`. */
export function hasContent(content: string): boolean {
  return /<(?:img|hr|table|mjml)\b/i.test(content) || content.replace(/<[^>]*>|&nbsp;/g, '').trim() !== '';
}
