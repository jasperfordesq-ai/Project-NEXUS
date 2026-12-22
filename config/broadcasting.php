<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

return [

    /*
    |--------------------------------------------------------------------------
    | Default Broadcaster
    |--------------------------------------------------------------------------
    |
    | Project NEXUS uses Pusher for real-time WebSocket broadcasting.
    | The React frontend connects via Pusher JS client.
    |
    */

    // Default to a no-op broadcaster when no Pusher key is configured. The
    // installed BroadcastManager has no channel() method, so registering a
    // channel in routes/channels.php eagerly resolves THIS default driver at
    // boot — and constructing the Pusher client with a null key throws a
    // TypeError that 500s every page. Falling back to 'null' keeps the app
    // bootable when broadcasting is unconfigured (dev / missing env / stale
    // config cache); production sets the key, so it still uses 'pusher'.
    'default' => env('BROADCAST_CONNECTION', env('PUSHER_KEY', env('PUSHER_APP_KEY')) ? 'pusher' : 'null'),

    'connections' => [

        'pusher' => [
            'driver' => 'pusher',
            'key' => env('PUSHER_KEY', env('PUSHER_APP_KEY')),
            'secret' => env('PUSHER_SECRET', env('PUSHER_APP_SECRET')),
            'app_id' => env('PUSHER_APP_ID'),
            'options' => array_filter([
                'cluster' => env('PUSHER_CLUSTER', env('PUSHER_APP_CLUSTER', 'eu')),
                'host' => env('PUSHER_HOST'),
                'port' => env('PUSHER_HOST') ? (int) env('PUSHER_PORT', 443) : null,
                'scheme' => env('PUSHER_HOST') ? env('PUSHER_SCHEME', 'https') : null,
                'encrypted' => true,
                'useTLS' => env('PUSHER_SCHEME', 'https') === 'https',
                // The SDK sends this with every call and it overrides the limit in
                // client_options, so the total has to be set in both places.
                'timeout' => (float) env('PUSHER_TIMEOUT', 2),
            ], fn ($v) => $v !== null),
            // Live updates are a nicety on top of a saved action, and most of them
            // are sent inside the member's request. Without these limits a provider
            // that accepts the connection and then goes silent holds that request
            // for the SDK's 30 seconds (E-145 r3b-limits-03). PusherService,
            // RealtimeService and FederationRealtimeService read the same values.
            'client_options' => [
                'connect_timeout' => (float) env('PUSHER_CONNECT_TIMEOUT', 1),
                'timeout' => (float) env('PUSHER_TIMEOUT', 2),
            ],
            // After a call that got no answer at all, skip further calls for this
            // many seconds instead of making every member wait in turn. 0 = never skip.
            'pause_after_failure_seconds' => (int) env('PUSHER_PAUSE_AFTER_FAILURE', 30),
        ],

        'reverb' => [
            'driver' => 'reverb',
            'key' => env('REVERB_APP_KEY'),
            'secret' => env('REVERB_APP_SECRET'),
            'app_id' => env('REVERB_APP_ID'),
            'options' => [
                'host' => env('REVERB_HOST'),
                'port' => env('REVERB_PORT', 443),
                'scheme' => env('REVERB_SCHEME', 'https'),
                'useTLS' => env('REVERB_SCHEME', 'https') === 'https',
            ],
            'client_options' => [
                // Guzzle client options: https://docs.guzzlephp.org/en/stable/request-options.html
            ],
        ],

        'log' => [
            'driver' => 'log',
        ],

        'null' => [
            'driver' => 'null',
        ],

    ],

];
