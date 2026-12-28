<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Helpers;

/**
 * HTML Sanitizer - Removes potentially dangerous HTML while preserving safe formatting
 *
 * This is a lightweight sanitizer for user-generated content. For maximum security,
 * consider using HTMLPurifier for complex content requiring extensive HTML support.
 */
class HtmlSanitizer
{
    /**
     * Allowed HTML tags for basic content
     */
    private static array $allowedTags = [
        'p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'strike',
        'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
        'ul', 'ol', 'li',
        'blockquote', 'pre', 'code',
        'a', 'img',
        'table', 'thead', 'tbody', 'tr', 'th', 'td',
        'div', 'span',
        'hr', 'figure', 'figcaption'
    ];

    /**
     * Allowed attributes per tag
     */
    private static array $allowedAttributes = [
        'a' => ['href', 'title', 'target', 'rel'],
        'img' => ['src', 'alt', 'title', 'width', 'height', 'loading'],
        'td' => ['colspan', 'rowspan'],
        'th' => ['colspan', 'rowspan', 'scope'],
        'div' => ['class'],
        'span' => ['class'],
        'p' => ['class'],
        'figure' => ['class'],
        'blockquote' => ['class', 'cite'],
        'pre' => ['class'],
        'code' => ['class'],
        'table' => ['class']
    ];

    /**
     * Dangerous protocols to block in URLs
     */
    private static array $dangerousProtocols = [
        'javascript:', 'vbscript:', 'data:', 'file:'
    ];

    /**
     * Sanitize HTML content
     *
     * `class` is dropped unless `$allowClass` is true. F-075 (E-027): member
     * content (posts, comments, group discussions) kept `class`, so a member
     * could borrow the app's own Tailwind classes to draw a full-screen fake
     * "sign in again" panel over the page. Only administrator-authored content
     * (legal documents, help-centre answers) opts back in.
     *
     * @param string $html The HTML content to sanitize
     * @param bool $allowImages Whether to allow img tags
     * @param bool $allowClass Keep `class` attributes (administrator-authored content only)
     * @return string Sanitized HTML
     */
    public static function sanitize(string $html, bool $allowImages = true, bool $allowClass = false): string
    {
        if (empty($html)) {
            return '';
        }

        $allowedTagList = self::$allowedTags;
        if (!$allowImages) {
            $allowedTagList = array_diff($allowedTagList, ['img']);
        }
        $tagString = '<' . implode('><', $allowedTagList) . '>';

        // Remove script and style blocks including their content before strip_tags
        $html = preg_replace('/<script\b[^>]*>.*?<\/script>/is', '', $html);
        $html = preg_replace('/<style\b[^>]*>.*?<\/style>/is', '', $html);

        // First pass: strip disallowed tags
        $html = strip_tags($html, $tagString);

        // Second pass: sanitize attributes using DOMDocument
        $html = self::sanitizeAttributes($html, $allowImages, $allowClass);

        return $html;
    }

    /**
     * Sanitize attributes in HTML content
     */
    private static function sanitizeAttributes(string $html, bool $allowImages, bool $allowClass = false): string
    {
        libxml_use_internal_errors(true);

        $dom = new \DOMDocument('1.0', 'UTF-8');
        $wrappedHtml = '<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body>' . $html . '</body></html>';
        $dom->loadHTML($wrappedHtml, LIBXML_HTML_NOIMPLIED | LIBXML_HTML_NODEFDTD);

        libxml_clear_errors();

        $xpath = new \DOMXPath($dom);
        $elements = $xpath->query('//*');

        foreach ($elements as $element) {
            if (!($element instanceof \DOMElement)) {
                continue;
            }

            $tagName = strtolower($element->tagName);

            if (in_array($tagName, ['html', 'head', 'body', 'meta'])) {
                continue;
            }

            $attributesToRemove = [];
            foreach ($element->attributes as $attr) {
                $attrName = strtolower($attr->name);
                $attrValue = $attr->value;

                if (strpos($attrName, 'on') === 0) {
                    $attributesToRemove[] = $attr->name;
                    continue;
                }

                if ($attrName === 'style') {
                    $attributesToRemove[] = $attr->name;
                    continue;
                }

                if ($attrName === 'class') {
                    if (!$allowClass) {
                        $attributesToRemove[] = $attr->name;
                    }
                    continue;
                }

                $allowedAttrs = self::$allowedAttributes[$tagName] ?? [];
                if (!in_array($attrName, $allowedAttrs)) {
                    $attributesToRemove[] = $attr->name;
                    continue;
                }

                if (in_array($attrName, ['href', 'src'])) {
                    $sanitizedUrl = self::sanitizeUrl($attrValue);
                    if ($sanitizedUrl === false) {
                        $attributesToRemove[] = $attr->name;
                    } else {
                        $element->setAttribute($attr->name, $sanitizedUrl);
                    }
                }
            }

            foreach ($attributesToRemove as $attrName) {
                $element->removeAttribute($attrName);
            }

            if ($tagName === 'a') {
                $element->setAttribute('rel', 'noopener noreferrer');
            }
        }

        $body = $dom->getElementsByTagName('body')->item(0);
        if (!$body) {
            return htmlspecialchars($html, ENT_QUOTES, 'UTF-8');
        }

        $result = '';
        foreach ($body->childNodes as $child) {
            $result .= $dom->saveHTML($child);
        }

        return $result;
    }

    /**
     * Sanitize a URL
     *
     * @param string $url The URL to sanitize
     * @return string|false Sanitized URL or false if dangerous
     */
    private static function sanitizeUrl(string $url): string|false
    {
        $url = trim($url);

        $lowerUrl = strtolower(trim(preg_replace('/\s+/', '', $url)));
        foreach (self::$dangerousProtocols as $protocol) {
            if (strpos($lowerUrl, $protocol) === 0) {
                // Allow data:image/* URIs (used for inline images)
                if ($protocol === 'data:' && str_starts_with($lowerUrl, 'data:image/')) {
                    continue;
                }
                return false;
            }
        }

        // Allow data:image/* URIs through the protocol check
        if (str_starts_with($lowerUrl, 'data:image/')) {
            return $url;
        }

        if (preg_match('/^(https?:\/\/|mailto:|tel:|\/|#)/', $lowerUrl) || !preg_match('/^[a-z]+:/i', $url)) {
            return $url;
        }

        return false;
    }

    /**
     * Strip all HTML tags and return plain text
     *
     * @param string $html The HTML content
     * @return string Plain text
     */
    public static function stripAll(string $html): string
    {
        return strip_tags($html);
    }

    /**
     * Tags a member's feed post may keep: exactly what the feed composer
     * (react-frontend ComposeEditor) can produce — paragraphs, line breaks,
     * bold, italic, underline, strike, lists and links.
     */
    private const MEMBER_POST_TAGS = [
        'p', 'br', 'span', 'strong', 'b', 'em', 'i', 'u', 's', 'strike', 'ul', 'ol', 'li', 'a',
    ];

    /** The group-discussion editor (RichTextEditor) also makes two heading sizes and quotes. */
    private const MEMBER_DISCUSSION_EXTRA_TAGS = ['h2', 'h3', 'blockquote'];

    /**
     * Member-written rich text (feed posts, group discussions), kept to what the
     * member's editor can actually make.
     *
     * F-569 (E-093, follow-up to Cyphere's stored-HTML-injection finding F-562).
     * `sanitize()` allows headings, images, tables, figures and divisions, which the
     * member editors cannot produce — so a heading, a remote image or a table could
     * only reach a post by being sent straight to the API, and it then rendered. With
     * this allowlist a member can store nothing the toolbar could not have made; the
     * words inside a removed tag are kept. Links keep their href (scheme-checked) and
     * are shown only as their own address by the web client (F-562).
     *
     * @param string $html The submitted post body
     * @param bool $allowHeadings Group discussions: also keep h2, h3 and blockquote
     * @return string Sanitised HTML
     */
    public static function sanitizeMemberPost(string $html, bool $allowHeadings = false): string
    {
        if ($html === '') {
            return '';
        }

        $tags = $allowHeadings
            ? array_merge(self::MEMBER_POST_TAGS, self::MEMBER_DISCUSSION_EXTRA_TAGS)
            : self::MEMBER_POST_TAGS;

        $html = (string) preg_replace('/<script\b[^>]*>.*?<\/script>/is', '', $html);
        $html = (string) preg_replace('/<style\b[^>]*>.*?<\/style>/is', '', $html);
        $html = strip_tags($html, '<' . implode('><', $tags) . '>');

        return self::disarmMemberLinks(self::sanitizeAttributes($html, false, false));
    }

    /**
     * A member's own words are never the clickable part of a link — enforced ON SAVE.
     *
     * F-569 (E-093), mirroring the web client's rule (F-562, sanitize.ts
     * disarmMemberLinks): every anchor is unwrapped — its words (and any formatting)
     * stay as ordinary content — and is followed by ONE link whose href and visible
     * text are both the destination in canonical form: scheme, punycode host, port,
     * path, query and fragment, with any user-info removed, so
     * `https://app.project-nexus.ie@evil.example/` is stored as `https://evil.example`.
     * `mailto:` shows the mailbox alone. A link whose text already is its destination is
     * left as it was. A link whose href was refused becomes plain words.
     *
     * Doing this on save as well as on display means the stored post — and every API
     * response that returns it — never carries a link whose visible text the member chose.
     */
    private static function disarmMemberLinks(string $html): string
    {
        if (stripos($html, '<a') === false) {
            return $html;
        }

        libxml_use_internal_errors(true);
        $dom = new \DOMDocument('1.0', 'UTF-8');
        $dom->loadHTML(
            '<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body>' . $html . '</body></html>',
            LIBXML_HTML_NOIMPLIED | LIBXML_HTML_NODEFDTD
        );
        libxml_clear_errors();

        $body = $dom->getElementsByTagName('body')->item(0);
        if (!$body) {
            return htmlspecialchars(strip_tags($html), ENT_QUOTES, 'UTF-8');
        }

        // Copy first: the node list is live and we replace nodes while walking it.
        $anchors = [];
        foreach ($dom->getElementsByTagName('a') as $anchor) {
            $anchors[] = $anchor;
        }

        foreach ($anchors as $anchor) {
            $parent = $anchor->parentNode;
            if ($parent === null) {
                continue;
            }

            $destination = self::canonicalLinkDestination($anchor->getAttribute('href'));
            $hasElementChild = false;
            foreach ($anchor->childNodes as $child) {
                if ($child instanceof \DOMElement) {
                    $hasElementChild = true;
                    break;
                }
            }
            if ($destination !== '' && !$hasElementChild && self::linkTextIsDestination($anchor->textContent, $destination)) {
                continue;
            }

            $fragment = $dom->createDocumentFragment();
            while ($anchor->firstChild) {
                $fragment->appendChild($anchor->firstChild);
            }

            if ($destination !== '') {
                if ($fragment->childNodes->length > 0) {
                    $fragment->appendChild($dom->createTextNode(' '));
                }
                $link = $dom->createElement('a');
                $link->setAttribute('href', $destination);
                $link->setAttribute('rel', 'noopener noreferrer');
                $link->appendChild($dom->createTextNode(
                    str_starts_with($destination, 'mailto:') ? substr($destination, 7) : $destination
                ));
                $fragment->appendChild($link);
            }

            if ($fragment->childNodes->length === 0) {
                $parent->removeChild($anchor);
            } else {
                $parent->replaceChild($fragment, $anchor);
            }
        }

        $result = '';
        foreach ($body->childNodes as $child) {
            $result .= $dom->saveHTML($child);
        }

        return $result;
    }

    /**
     * The destination a reader is shown and sent to, in one canonical spelling — or
     * '' when the address is unusable (empty, not http/https/mailto, or unparseable).
     * Relative addresses are kept as written.
     */
    private static function canonicalLinkDestination(string $href): string
    {
        $raw = trim($href);
        if ($raw === '') {
            return '';
        }

        if (preg_match('/^mailto:/i', $raw)) {
            $mailbox = trim(explode('?', substr($raw, 7), 2)[0]);

            return $mailbox !== '' ? 'mailto:' . $mailbox : '';
        }

        $isRelative = !preg_match('/^[a-z][a-z0-9+.-]*:/i', $raw) && !str_starts_with($raw, '//');
        if ($isRelative) {
            return $raw;
        }

        $parts = parse_url(str_starts_with($raw, '//') ? 'https:' . $raw : $raw);
        if ($parts === false || empty($parts['host'])) {
            return '';
        }

        $scheme = strtolower((string) ($parts['scheme'] ?? ''));
        if ($scheme !== 'http' && $scheme !== 'https') {
            return '';
        }

        // libxml percent-encodes non-ASCII in href when the markup is re-serialised, so a
        // look-alike host arrives as "%d0%b0pp.example": decode before converting.
        $host = mb_strtolower(rawurldecode((string) $parts['host']), 'UTF-8');
        if (function_exists('idn_to_ascii')) {
            $ascii = idn_to_ascii($host, IDNA_DEFAULT, INTL_IDNA_VARIANT_UTS46);
            if (is_string($ascii) && $ascii !== '') {
                $host = $ascii;
            }
        }

        $port = '';
        if (isset($parts['port'])) {
            $isDefault = ($scheme === 'http' && (int) $parts['port'] === 80)
                || ($scheme === 'https' && (int) $parts['port'] === 443);
            $port = $isDefault ? '' : ':' . (int) $parts['port'];
        }

        $path = (string) ($parts['path'] ?? '')
            . (isset($parts['query']) ? '?' . $parts['query'] : '')
            . (isset($parts['fragment']) ? '#' . $parts['fragment'] : '');

        return $scheme . '://' . $host . $port . ($path === '/' ? '' : $path);
    }

    /** True when the link's visible text already is its destination. */
    private static function linkTextIsDestination(string $label, string $destination): bool
    {
        $normalise = static fn (string $value): string => rtrim(strtolower(trim($value)), '/');
        $shown = $normalise($label);
        if ($shown === '') {
            return false;
        }
        $target = $normalise($destination);

        return $shown === $target
            || $shown === (string) preg_replace('#^https?://#', '', $target)
            || $shown === (string) preg_replace('/^mailto:/', '', $target);
    }

    /**
     * What a member typed into a PLAIN text box, kept as words only.
     *
     * F-568 (E-093, Cyphere stored-HTML-injection retest of F-562, 6 Oct 2026).
     * Messages, comments and listing / event descriptions are typed into boxes with no
     * formatting toolbar, so markup in them is never intentional and must never
     * be stored as markup: `<a href="https://google.com">Click here to
     * re-authenticate</a>` is stored as "Click here to re-authenticate", `<h1>`
     * and `<img>` vanish and their words stay. Line breaks are kept — they are
     * the only formatting these boxes have.
     *
     * Deliberately NOT strip_tags(): that eats "<3" and "2 < 3 > 1" as if they
     * opened a tag. Only tag-shaped runs (`<x…>`, `</x…>`, `<!…>`, `<?…>`) and
     * comments are removed, repeatedly, so `<<a>a href=…>` cannot survive one
     * pass as a fresh tag. Script and style bodies go with their tags.
     *
     * An e-mail or web address in angle brackets ("Ann <ann@example.org>") is how
     * mail programs write one, never a tag: only its brackets go. The result can
     * still hold a "<", so print it escaped.
     *
     * @param string $html The text as submitted
     * @return string Plain text, trimmed
     */
    public static function toPlainText(string $html): string
    {
        if ($html === '') {
            return '';
        }

        $text = str_replace("\0", '', $html);
        $text = (string) preg_replace('/<script\b[^>]*>.*?<\/script>/is', '', $text);
        $text = (string) preg_replace('/<style\b[^>]*>.*?<\/style>/is', '', $text);
        $text = (string) preg_replace('/<((?:mailto:)?[^\s<>"\'=\/:@]+@[^\s<>"\'=\/:@]+|(?:https?:\/\/|www\.)[^\s<>"\']+)>/i', '$1', $text);

        do {
            $before = $text;
            $text = (string) preg_replace('/<!--.*?-->/s', '', $text);
            $text = (string) preg_replace('/<(?:\/?[a-zA-Z]|!|\?)[^>]*>/', '', $text);
        } while ($text !== $before);

        return trim($text);
    }

    /**
     * The start of a member's post as one line of plain words, for a title, a
     * notice or an activity list. Posts are stored as HTML: sent as they are,
     * readers see "<p>" and "&amp;". Print the result escaped; it can hold a real "<".
     */
    public static function postExcerpt(?string $html, int $length = 160): string
    {
        // A space where a line ended, or two paragraphs run into one word.
        $html = (string) preg_replace('/<(?:br|\/(?:p|div|li|h[1-6]|blockquote))\b[^>]*>/i', ' ', (string) $html);
        $text = html_entity_decode(self::toPlainText($html), ENT_QUOTES | ENT_HTML5, 'UTF-8');

        return rtrim(mb_substr(trim((string) preg_replace('/\s+/u', ' ', $text)), 0, $length));
    }

    // =========================================================================
    // CMS / Page Builder methods (formerly in Nexus\Core\HtmlSanitizer)
    // =========================================================================

    /**
     * Safe CSS properties allowed in style attributes.
     */
    private static array $safeCssProperties = [
        'color', 'background-color', 'background', 'font-size', 'font-weight',
        'font-style', 'font-family', 'text-align', 'text-decoration',
        'line-height', 'letter-spacing', 'word-spacing',
        'margin', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
        'padding', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
        'border', 'border-color', 'border-width', 'border-style',
        'border-radius', 'width', 'max-width', 'min-width',
        'height', 'max-height', 'min-height',
        'display', 'float', 'clear', 'overflow',
        'list-style', 'list-style-type', 'vertical-align',
        'opacity', 'visibility', 'white-space',
    ];

    /**
     * Sanitize HTML content with optional style attribute support.
     *
     * When $allowStyles is true, safe CSS properties are preserved in style
     * attributes; dangerous CSS (expression, behavior, -moz-binding, javascript
     * URLs) is stripped.
     *
     * Null bytes are always removed.
     *
     * @param string $html
     * @param bool   $allowStyles  Whether to keep safe style attributes
     * @return string
     */
    public static function sanitizeCms(string $html, bool $allowStyles = false): string
    {
        if (empty($html)) {
            return '';
        }

        // Remove null bytes
        $html = str_replace("\0", '', $html);

        $allowedTagList = self::$allowedTags;
        $tagString = '<' . implode('><', $allowedTagList) . '>';

        // Strip disallowed tags (keep text content)
        $html = strip_tags($html, $tagString);

        // Sanitize attributes via DOM
        $html = self::sanitizeCmsAttributes($html, $allowStyles);

        return $html;
    }

    /**
     * Sanitize attributes for CMS content, optionally allowing styles.
     */
    private static function sanitizeCmsAttributes(string $html, bool $allowStyles): string
    {
        libxml_use_internal_errors(true);

        $dom = new \DOMDocument('1.0', 'UTF-8');
        $wrappedHtml = '<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body>' . $html . '</body></html>';
        $dom->loadHTML($wrappedHtml, LIBXML_HTML_NOIMPLIED | LIBXML_HTML_NODEFDTD);

        libxml_clear_errors();

        $xpath = new \DOMXPath($dom);
        $elements = $xpath->query('//*');

        foreach ($elements as $element) {
            if (!($element instanceof \DOMElement)) {
                continue;
            }

            $tagName = strtolower($element->tagName);

            if (in_array($tagName, ['html', 'head', 'body', 'meta'])) {
                continue;
            }

            $attributesToRemove = [];
            foreach ($element->attributes as $attr) {
                $attrName = strtolower($attr->name);
                $attrValue = $attr->value;

                // Remove all event handlers (on*)
                if (strpos($attrName, 'on') === 0) {
                    $attributesToRemove[] = $attr->name;
                    continue;
                }

                // Handle style attribute
                if ($attrName === 'style') {
                    if ($allowStyles) {
                        $sanitizedStyle = self::sanitizeStyle($attrValue);
                        if (empty(trim($sanitizedStyle))) {
                            $attributesToRemove[] = $attr->name;
                        } else {
                            $element->setAttribute($attr->name, $sanitizedStyle);
                        }
                    } else {
                        $attributesToRemove[] = $attr->name;
                    }
                    continue;
                }

                // Check allowed attributes
                $allowedAttrs = self::$allowedAttributes[$tagName] ?? [];
                if (!in_array($attrName, $allowedAttrs) && $attrName !== 'class') {
                    $attributesToRemove[] = $attr->name;
                    continue;
                }

                // Sanitize URLs
                if (in_array($attrName, ['href', 'src'])) {
                    $sanitizedUrl = self::sanitizeUrl($attrValue);
                    if ($sanitizedUrl === false) {
                        $attributesToRemove[] = $attr->name;
                    } else {
                        $element->setAttribute($attr->name, $sanitizedUrl);
                    }
                }
            }

            foreach ($attributesToRemove as $attrName) {
                $element->removeAttribute($attrName);
            }

            // Add rel=noopener noreferrer for links with target=_blank
            if ($tagName === 'a' && $element->getAttribute('target') === '_blank') {
                $element->setAttribute('rel', 'noopener noreferrer');
            }
        }

        $body = $dom->getElementsByTagName('body')->item(0);
        if (!$body) {
            return htmlspecialchars($html, ENT_QUOTES, 'UTF-8');
        }

        $result = '';
        foreach ($body->childNodes as $child) {
            $result .= $dom->saveHTML($child);
        }

        return $result;
    }

    /**
     * Sanitize CSS style string by removing dangerous expressions.
     *
     * Removes expression(), -moz-binding, behavior:, and javascript/data URLs.
     * Keeps only safe CSS properties.
     *
     * @param string $style The CSS style string
     * @return string Sanitized style string
     */
    public static function sanitizeStyle(string $style): string
    {
        // Remove dangerous CSS patterns
        $style = preg_replace('/expression\s*\([^)]*\)/i', '', $style);
        $style = preg_replace('/-moz-binding\s*:[^;]*/i', '', $style);
        $style = preg_replace('/behavior\s*:[^;]*/i', '', $style);

        // Remove javascript/data URLs in url()
        $style = preg_replace_callback('/url\s*\(([^)]*)\)/i', function ($matches) {
            $url = trim($matches[1], " \t\n\r\0\x0B'\"");
            $lowerUrl = strtolower(trim(preg_replace('/\s+/', '', $url)));
            if (str_starts_with($lowerUrl, 'javascript:') || str_starts_with($lowerUrl, 'vbscript:')) {
                return '';
            }
            // Allow data:image/* URLs but block data:text/*
            if (str_starts_with($lowerUrl, 'data:') && !str_starts_with($lowerUrl, 'data:image/')) {
                return '';
            }
            return $matches[0];
        }, $style);

        // Filter to safe properties only
        $declarations = explode(';', $style);
        $safe = [];
        foreach ($declarations as $decl) {
            $decl = trim($decl);
            if (empty($decl)) {
                continue;
            }
            $parts = explode(':', $decl, 2);
            if (count($parts) !== 2) {
                continue;
            }
            $property = strtolower(trim($parts[0]));
            $value = trim($parts[1]);
            if (in_array($property, self::$safeCssProperties) && !empty($value)) {
                $safe[] = $property . ': ' . $value;
            }
        }

        return implode('; ', $safe);
    }

    /**
     * Strip HTML tags and return clean text content.
     *
     * Unlike stripAll(), this also removes script/style content (not just tags)
     * and normalizes whitespace.
     *
     * @param string $html
     * @return string
     */
    public static function stripTags(string $html): string
    {
        // Remove script and style blocks including content
        $html = preg_replace('/<script\b[^>]*>.*?<\/script>/is', '', $html);
        $html = preg_replace('/<style\b[^>]*>.*?<\/style>/is', '', $html);

        // Strip remaining tags
        $text = strip_tags($html);

        // Normalize whitespace
        $text = preg_replace('/\s+/', ' ', $text);

        return trim($text);
    }

    /**
     * Create a plain-text excerpt from HTML content.
     *
     * Strips all HTML, truncates to $length characters, and appends '...' if
     * truncated. When possible, cuts at a word boundary (if the last space is
     * at >= 80% of $length).
     *
     * @param string $html
     * @param int    $length
     * @return string
     */
    public static function excerpt(string $html, int $length = 160): string
    {
        $text = self::stripTags($html);

        if (mb_strlen($text) <= $length) {
            return $text;
        }

        $truncated = mb_substr($text, 0, $length);

        // Try to cut at word boundary if last space is >= 80% of the length
        $lastSpace = mb_strrpos($truncated, ' ');
        if ($lastSpace !== false && $lastSpace >= $length * 0.8) {
            $truncated = mb_substr($truncated, 0, $lastSpace);
        }

        return $truncated . '...';
    }
}
