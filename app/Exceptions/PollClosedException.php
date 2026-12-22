<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Exceptions;

/** The poll has ended or was closed: no more votes, ballots or changes. */
class PollClosedException extends PollRefusedException
{
    public function __construct()
    {
        parent::__construct('POLL_CLOSED', __('api.poll_closed'), 409);
    }
}
