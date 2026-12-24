<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * The demonstration community of the live site.
 *
 * 🔴 Not read from .env, on purpose. `tenant:reset-live-demo` empties the
 * community named here, so no setting on a server may point it at another one.
 */
return [
    // Its web name: the community is at /nexus-demo.
    'slug' => 'nexus-demo',

    // The community it sits under: the platform's own (owner, 24 December 2026).
    'parent_id' => 1,
];
