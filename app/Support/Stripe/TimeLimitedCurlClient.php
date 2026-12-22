<?php

// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Support\Stripe;

use Stripe\HttpClient\CurlClient;

/**
 * Stripe's own HTTP client, with a shorter wait while somebody is waiting.
 *
 * The SDK waits up to 80 seconds; the website gives up at 30. A web request
 * therefore gets the limits in config/services.php, but only for a call that is
 * safe to repeat when no answer came. Any other call keeps the SDK's limits, so
 * that we do not stop listening to a call that may have moved money. Commands
 * and queued jobs always keep the SDK's limits.
 */
final class TimeLimitedCurlClient extends CurlClient
{
    /**
     * Creating or closing one of these moves no money by itself: a repeat
     * leaves at most an unused object at Stripe that nobody can pay.
     */
    private const MOVES_NO_MONEY = '#^/v1/(?:'
        . 'customers|account_links|billing_portal/sessions'
        . '|payment_intents(?:/[^/]+/cancel)?'
        . '|checkout/sessions(?:/[^/]+/expire)?'
        . ')$#';

    public function request($method, $absUrl, $headers, $params, $hasFile, $apiMode = 'v1')
    {
        $short = ! app()->runningInConsole()
            && self::safeToRepeat(strtolower((string) $method), (string) $absUrl, $headers, $params);

        // 0 (an empty setting) would mean no limit at all, so it falls back.
        $this->setConnectTimeout($short ? ((int) config('services.stripe.connect_timeout') ?: 5) : self::DEFAULT_CONNECT_TIMEOUT);
        $this->setTimeout($short ? ((int) config('services.stripe.timeout') ?: 20) : self::DEFAULT_TIMEOUT);

        return parent::request($method, $absUrl, $headers, $params, $hasFile, $apiMode);
    }

    private static function safeToRepeat(string $method, string $url, mixed $headers, mixed $params): bool
    {
        if ($method !== 'post') {
            return true;
        }
        foreach ((array) $headers as $header) {
            if (is_string($header) && stripos($header, 'Idempotency-Key:') === 0) {
                return true;
            }
        }

        return empty(((array) $params)['confirm'])
            && preg_match(self::MOVES_NO_MONEY, (string) parse_url($url, PHP_URL_PATH)) === 1;
    }
}
