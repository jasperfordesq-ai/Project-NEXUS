<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Meilisearch client time limits (E-145 r2-files-02).
 *
 * Without them the SDK discovers Guzzle with its default of no timeout: a
 * switched-off search engine refuses the connection at once, but a stuck one
 * (accepting connections, never answering) held every search, listing edit
 * and erasure index clean-up for ever. With them a stuck engine fails like a
 * switched-off one, into the existing database fallbacks.
 *
 * Seconds. A value that is not a positive number falls back to the default
 * (0 would mean "wait for ever" to Guzzle). Read by
 * App\Services\SearchService::meilisearchClient().
 *
 * The host and key are still read from MEILISEARCH_HOST / MEILISEARCH_KEY in
 * SearchService itself; they are set as container environment variables.
 */
return [
    // How long to wait for the engine to accept a connection.
    'connect_timeout' => env('MEILISEARCH_CONNECT_TIMEOUT', 2),

    // How long to wait for a whole request, connection included.
    'timeout' => env('MEILISEARCH_TIMEOUT', 5),
];
