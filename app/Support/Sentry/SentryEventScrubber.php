<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Support\Sentry;

use Sentry\Breadcrumb;
use Sentry\Event;
use Sentry\EventHint;

/**
 * 🔴 THE ONE SCRUBBER EVERY SENTRY EVENT FROM THIS APPLICATION PASSES THROUGH (F-649).
 *
 * There are two Sentry hubs in this process and both must use this class:
 *
 *  - the container hub sentry-laravel builds from config/sentry.php. The `sentry`
 *    log channel sends through it, and production's LOG_STACK includes that
 *    channel, so every Log::error() during a request reaches Sentry this way.
 *    config/sentry.php points `before_send` / `before_send_transaction` here;
 *  - the hub AppServiceProvider::initializeSentry() makes current, which reports
 *    unhandled exceptions. Its before_send calls scrub().
 *
 * Until E-145 only the second hub scrubbed, and only 13 TOP-LEVEL body keys. The
 * log-channel hub sent the whole request body, the query string and the URL as
 * typed — passwords, email addresses, phone numbers and message text.
 *
 * What is scrubbed, at any depth, by KEY NAME (case, `-`, `_` and camelCase
 * ignored): the request body (`data`), the query string and the query part of
 * the URL, request headers and cookies, `extra` (the log channel's
 * `log_context` lands here), every context, and breadcrumb metadata (log
 * breadcrumbs carry the log call's context). A raw request body that is not a
 * JSON object is withheld entirely, because its contents cannot be checked key
 * by key.
 *
 * The event is never dropped: losing the error would be worse than losing the
 * values. Only values are replaced, so the shape of the request stays readable.
 */
final class SentryEventScrubber
{
    public const FILTERED = '[FILTERED]';

    /** Nesting beyond this is withheld rather than walked. */
    private const MAX_DEPTH = 20;

    /**
     * A key is sensitive when its normalised form CONTAINS one of these.
     * Normalised = lower-case with every non-alphanumeric removed, so
     * `new_password`, `newPassword`, `X-CSRF-TOKEN` and `access_token` all match.
     */
    private const SENSITIVE_KEY_FRAGMENTS = [
        'password',
        'passwd',
        'passphrase',
        'secret',
        'token',
        'authorization',
        'cookie',
        'apikey',
        'email',
        'phone',
    ];

    /**
     * A key is sensitive when its normalised form EQUALS one of these. Exact,
     * because as fragments they would swallow ordinary keys (`postal_code`,
     * `content_type`, `ip_address`).
     */
    private const SENSITIVE_KEYS = [
        // one-time and verification codes
        'code',
        'otp',
        'totp',
        'mfacode',
        'verificationcode',
        'recoverycode',
        'backupcode',
        'pin',
        // free text a member typed
        'message',
        'body',
        'content',
        'text',
        'comment',
        'note',
        'notes',
        // contact details and identity
        'mobile',
        'firstname',
        'lastname',
        'surname',
        'address',
        'dateofbirth',
        'dob',
        // payment and government identifiers (kept from the original list)
        'creditcard',
        'cardnumber',
        'cvv',
        'cvc',
        'ssn',
        'iban',
    ];

    /**
     * Keys whose string value is a URL; their query part is scrubbed the same
     * way as the request's own query string (a Referer can carry ?token=…).
     */
    private const URL_KEYS = ['url', 'uri', 'referer', 'referrer'];

    /**
     * `before_send` for the container hub (config/sentry.php).
     */
    public static function beforeSend(Event $event, ?EventHint $hint = null): ?Event
    {
        return self::scrub($event);
    }

    /**
     * `before_send_transaction` — transactions carry the same request data.
     */
    public static function beforeSendTransaction(Event $event, ?EventHint $hint = null): ?Event
    {
        return self::scrub($event);
    }

    public static function scrub(Event $event): Event
    {
        $request = $event->getRequest();
        if ($request !== []) {
            $event->setRequest(self::scrubRequest($request));
        }

        $extra = $event->getExtra();
        if ($extra !== []) {
            $event->setExtra(self::scrubArray($extra));
        }

        foreach ($event->getContexts() as $name => $context) {
            if (is_array($context) && $context !== []) {
                $event->setContext((string) $name, self::scrubArray($context));
            }
        }

        $breadcrumbs = $event->getBreadcrumbs();
        if ($breadcrumbs !== []) {
            $event->setBreadcrumb(array_map(
                static function (Breadcrumb $crumb): Breadcrumb {
                    $metadata = $crumb->getMetadata();
                    if ($metadata === []) {
                        return $crumb;
                    }

                    return new Breadcrumb(
                        $crumb->getLevel(),
                        $crumb->getType(),
                        $crumb->getCategory(),
                        $crumb->getMessage(),
                        self::scrubArray($metadata),
                        $crumb->getTimestamp()
                    );
                },
                $breadcrumbs
            ));
        }

        return $event;
    }

    public static function isSensitiveKey(string $key): bool
    {
        $normalised = self::normaliseKey($key);
        if ($normalised === '') {
            return false;
        }

        if (in_array($normalised, self::SENSITIVE_KEYS, true)) {
            return true;
        }

        foreach (self::SENSITIVE_KEY_FRAGMENTS as $fragment) {
            if (str_contains($normalised, $fragment)) {
                return true;
            }
        }

        return false;
    }

    /**
     * Replace the value of every sensitive parameter in a query string, keeping
     * the parameter names and every other value. `user[password]=x` is matched
     * on each bracket segment.
     */
    public static function scrubQueryString(string $query): string
    {
        if ($query === '') {
            return $query;
        }

        $parts = explode('&', $query);
        foreach ($parts as $i => $part) {
            if ($part === '') {
                continue;
            }
            $separator = strpos($part, '=');
            $rawKey = $separator === false ? $part : substr($part, 0, $separator);

            if (self::isSensitiveQueryKey(urldecode($rawKey))) {
                $parts[$i] = $rawKey . '=' . self::FILTERED;
            }
        }

        return implode('&', $parts);
    }

    public static function scrubUrl(string $url): string
    {
        $queryStart = strpos($url, '?');
        if ($queryStart === false) {
            return $url;
        }

        $base = substr($url, 0, $queryStart);
        $rest = substr($url, $queryStart + 1);
        $fragment = '';
        $hash = strpos($rest, '#');
        if ($hash !== false) {
            $fragment = substr($rest, $hash);
            $rest = substr($rest, 0, $hash);
        }

        return $base . '?' . self::scrubQueryString($rest) . $fragment;
    }

    /**
     * @param array<array-key, mixed> $request
     * @return array<array-key, mixed>
     */
    private static function scrubRequest(array $request): array
    {
        if (array_key_exists('data', $request)) {
            $request['data'] = self::scrubBody($request['data']);
        }

        if (isset($request['query_string']) && is_string($request['query_string'])) {
            $request['query_string'] = self::scrubQueryString($request['query_string']);
        }

        if (isset($request['url']) && is_string($request['url'])) {
            $request['url'] = self::scrubUrl($request['url']);
        }

        if (isset($request['headers']) && is_array($request['headers'])) {
            $request['headers'] = self::scrubArray($request['headers']);
        }

        // Only attached when send_default_pii is on; every cookie is a
        // credential or a tracking identifier, so none are worth sending.
        if (isset($request['cookies']) && is_array($request['cookies'])) {
            $request['cookies'] = self::mask($request['cookies']);
        }

        return $request;
    }

    private static function scrubBody(mixed $body): mixed
    {
        if (is_array($body)) {
            return self::scrubArray($body);
        }

        if (is_string($body)) {
            if ($body === '') {
                return $body;
            }
            // RequestIntegration falls back to the raw body when the content
            // type is not exactly `application/json` (e.g. with a charset).
            $decoded = json_decode($body, true);
            if (is_array($decoded)) {
                return self::scrubArray($decoded);
            }

            return self::FILTERED;
        }

        return $body === null ? null : self::FILTERED;
    }

    /**
     * @param array<array-key, mixed> $data
     * @return array<array-key, mixed>
     */
    private static function scrubArray(array $data, int $depth = 0): array
    {
        foreach ($data as $key => $value) {
            if (is_string($key) && self::isSensitiveKey($key)) {
                $data[$key] = self::mask($value);
                continue;
            }

            if (is_string($key) && in_array(self::normaliseKey($key), self::URL_KEYS, true)) {
                $data[$key] = self::scrubUrlValue($value);
                continue;
            }

            if ($value instanceof \stdClass) {
                // A database row logged as context: walk it like an array.
                $value = (array) $value;
            }

            if (is_array($value)) {
                $data[$key] = $depth >= self::MAX_DEPTH
                    ? self::FILTERED
                    : self::scrubArray($value, $depth + 1);
            }
        }

        return $data;
    }

    /**
     * Replace every value, keeping the array shape (header values are lists).
     */
    private static function mask(mixed $value): mixed
    {
        if ($value === null) {
            return null;
        }

        if ($value instanceof \stdClass) {
            $value = (array) $value;
        }

        if (is_array($value)) {
            foreach ($value as $key => $inner) {
                $value[$key] = self::mask($inner);
            }

            return $value;
        }

        return self::FILTERED;
    }

    private static function scrubUrlValue(mixed $value): mixed
    {
        if (is_string($value)) {
            return self::scrubUrl($value);
        }

        if (is_array($value)) {
            foreach ($value as $key => $inner) {
                $value[$key] = is_string($inner) ? self::scrubUrl($inner) : $inner;
            }
        }

        return $value;
    }

    private static function isSensitiveQueryKey(string $key): bool
    {
        if (preg_match_all('/[^\[\]]+/', $key, $matches) < 1) {
            return false;
        }

        foreach ($matches[0] as $segment) {
            if (self::isSensitiveKey($segment)) {
                return true;
            }
        }

        return false;
    }

    private static function normaliseKey(string $key): string
    {
        return (string) preg_replace('/[^a-z0-9]/', '', strtolower($key));
    }
}
