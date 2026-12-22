<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use App\Support\Stripe\TimeLimitedCurlClient;
use Stripe\ApiRequestor;
use Stripe\Event;
use Stripe\Exception\SignatureVerificationException;
use Stripe\HttpClient\CurlClient;
use Stripe\StripeClient;
use Stripe\Webhook;

/**
 * StripeService — Stripe API client and webhook verification.
 *
 * Static methods following project convention.
 */
class StripeService
{
    /**
     * Get a configured Stripe client instance.
     */
    public static function client(): StripeClient
    {
        $secret = config('services.stripe.secret') ?: env('STRIPE_SECRET_KEY');

        if (empty($secret)) {
            throw new \RuntimeException('Stripe secret key is not configured. Set STRIPE_SECRET_KEY in .env.');
        }

        // The SDK holds one HTTP client for all requests. Replace only its own
        // default: a client installed on purpose (a test's fake) stays.
        if (get_class(ApiRequestor::httpClient()) === CurlClient::class) {
            ApiRequestor::setHttpClient(new TimeLimitedCurlClient());
        }

        return new StripeClient($secret);
    }

    /**
     * Construct and verify a Stripe webhook event from the raw payload.
     *
     * @param string $payload  Raw request body
     * @param string $sigHeader  Stripe-Signature header value
     * @param string|null $webhookSecret Explicit webhook secret for route-specific endpoints
     * @param string $secretEnvName Env var name used in configuration error messages
     * @return Event  Verified Stripe event
     *
     * @throws SignatureVerificationException  If signature verification fails
     * @throws \RuntimeException  If webhook secret is not configured
     */
    public static function constructWebhookEvent(
        string $payload,
        string $sigHeader,
        ?string $webhookSecret = null,
        string $secretEnvName = 'STRIPE_WEBHOOK_SECRET',
    ): Event {
        if ($webhookSecret === null) {
            $webhookSecret = config('services.stripe.webhook_secret') ?: env('STRIPE_WEBHOOK_SECRET');
        }

        if (empty($webhookSecret)) {
            throw new \RuntimeException("Stripe webhook secret is not configured. Set {$secretEnvName} in .env.");
        }

        try {
            return Webhook::constructEvent($payload, $sigHeader, $webhookSecret);
        } catch (SignatureVerificationException $e) {
            throw $e;
        }
    }
}
