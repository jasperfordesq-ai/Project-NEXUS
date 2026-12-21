<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Sentry Laravel SDK configuration.
 *
 * @see https://docs.sentry.io/platforms/php/guides/laravel/configuration/options/
 */
return [

    // DSN preference: SENTRY_DSN_PHP (canonical for this project) → SENTRY_LARAVEL_DSN → SENTRY_DSN
    'dsn' => env('SENTRY_DSN_PHP', env('SENTRY_LARAVEL_DSN', env('SENTRY_DSN'))),

    // Prefer an explicit SENTRY_RELEASE; otherwise derive it from the same
    // BUILD_COMMIT the deploy script injects (and that SecurityHeaders uses for
    // the X-Build header), so backend events are attributable to a specific
    // deploy — mirroring the React side's `nexus-react@<commit>` convention.
    // Falls back to null (current behaviour) when neither is set.
    'release' => env('SENTRY_RELEASE') ?: (env('BUILD_COMMIT') ? 'nexus-php@' . env('BUILD_COMMIT') : null),

    'environment' => env('SENTRY_ENVIRONMENT'),

    'sample_rate' => env('SENTRY_SAMPLE_RATE') === null ? 1.0 : (float) env('SENTRY_SAMPLE_RATE'),

    'traces_sample_rate' => env('SENTRY_TRACES_SAMPLE_RATE') === null ? null : (float) env('SENTRY_TRACES_SAMPLE_RATE'),

    'profiles_sample_rate' => env('SENTRY_PROFILES_SAMPLE_RATE') === null ? null : (float) env('SENTRY_PROFILES_SAMPLE_RATE'),

    // GDPR-aligned with the React side (sentry.ts) — no PII by default.
    'send_default_pii' => env('SENTRY_SEND_DEFAULT_PII', false),

    // 🔴 F-649: this hub is the one the `sentry` LOG CHANNEL sends through
    // (config/logging.php), and production's LOG_STACK includes that channel.
    // Without these it sent the whole request body, query string and URL as
    // typed — passwords, email addresses, phone numbers, message text. The
    // hub AppServiceProvider::initializeSentry() creates uses the same
    // scrubber, so both routes into Sentry filter identically. Array callables
    // (not closures) so `php artisan config:cache` can still serialise this.
    'before_send' => [\App\Support\Sentry\SentryEventScrubber::class, 'beforeSend'],
    'before_send_transaction' => [\App\Support\Sentry\SentryEventScrubber::class, 'beforeSendTransaction'],

    'ignore_transactions' => [
        '/up',
    ],

    'breadcrumbs' => [
        'logs' => env('SENTRY_BREADCRUMBS_LOGS_ENABLED', true),
        'cache' => env('SENTRY_BREADCRUMBS_CACHE_ENABLED', true),
        'sql_queries' => env('SENTRY_BREADCRUMBS_SQL_QUERIES_ENABLED', true),
        // SQL bindings disabled — they often contain PII (emails, names, tokens).
        'sql_bindings' => env('SENTRY_BREADCRUMBS_SQL_BINDINGS_ENABLED', false),
        'queue_info' => env('SENTRY_BREADCRUMBS_QUEUE_INFO_ENABLED', true),
        'command_info' => env('SENTRY_BREADCRUMBS_COMMAND_JOBS_ENABLED', true),
        'http_client_requests' => env('SENTRY_BREADCRUMBS_HTTP_CLIENT_REQUESTS_ENABLED', true),
        'notifications' => env('SENTRY_BREADCRUMBS_NOTIFICATIONS_ENABLED', true),
    ],

    'tracing' => [
        'queue_job_transactions' => env('SENTRY_TRACE_QUEUE_ENABLED', true),
        'queue_jobs' => env('SENTRY_TRACE_QUEUE_JOBS_ENABLED', true),
        'sql_queries' => env('SENTRY_TRACE_SQL_QUERIES_ENABLED', true),
        'sql_bindings' => env('SENTRY_TRACE_SQL_BINDINGS_ENABLED', false),
        'sql_origin' => env('SENTRY_TRACE_SQL_ORIGIN_ENABLED', true),
        'sql_origin_threshold_ms' => env('SENTRY_TRACE_SQL_ORIGIN_THRESHOLD_MS', 100),
        'views' => env('SENTRY_TRACE_VIEWS_ENABLED', true),
        'http_client_requests' => env('SENTRY_TRACE_HTTP_CLIENT_REQUESTS_ENABLED', true),
        'cache' => env('SENTRY_TRACE_CACHE_ENABLED', true),
        'redis_commands' => env('SENTRY_TRACE_REDIS_COMMANDS', false),
        'redis_origin' => env('SENTRY_TRACE_REDIS_ORIGIN_ENABLED', true),
        'notifications' => env('SENTRY_TRACE_NOTIFICATIONS_ENABLED', true),
        'missing_routes' => env('SENTRY_TRACE_MISSING_ROUTES_ENABLED', false),
        'continue_after_response' => env('SENTRY_TRACE_CONTINUE_AFTER_RESPONSE', true),
        'default_integrations' => env('SENTRY_TRACE_DEFAULT_INTEGRATIONS_ENABLED', true),
    ],

];
