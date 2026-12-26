<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

// What the wallet history and the downloaded statement say about each row.
return [
    'kind' => [
        'transfer' => 'Transfer',
        'exchange' => 'Exchange',
        'exchange_reversal' => 'Exchange reversed',
        'donation' => 'Donation',
        'community_fund' => 'Community fund',
        'starting_balance' => 'Starting balance',
        'opening_balance' => 'Balance from your previous timebank',
        'admin_grant' => 'Change made by an administrator',
        'volunteer' => 'Volunteering',
        'job_completion' => 'Job completed',
        'event_attendance_reward' => 'Event attendance',
        'event_attendance_reversal' => 'Event attendance reversed',
        'marketplace_purchase' => 'Marketplace purchase',
        'marketplace_refund' => 'Marketplace refund',
        'community_delivery' => 'Community delivery',
        'federation' => 'Another community',
        'other' => 'Other',
    ],
    'status' => [
        'pending' => 'Pending',
        'completed' => 'Completed',
        'cancelled' => 'Cancelled',
        'disputed' => 'Disputed',
    ],
    'statement' => [
        'date' => 'Date',
        'type' => 'Type',
        'description' => 'Description',
        'other_party' => 'Other Party',
        'debit' => 'Debit',
        'credit' => 'Credit',
        'status' => 'Status',
        'date_invalid' => 'Use a real date, written year-month-day, for example 2026-03-31.',
    ],
    'line' => [
        'exchange' => 'Exchange: :title',
        'exchange_reversal' => 'Exchange reversed: :title',
        'reason' => 'Reason: :reason',
        'donation' => 'Donation: :message',
        'fund_donation' => 'Donation to the community fund',
        'fund_donation_message' => 'Donation to the community fund: :message',
        'fund_grant' => 'Credits from the community fund',
        'welcome_credits' => 'Welcome credits',
        'admin_grant' => 'Credits added by an administrator',
        'admin_removal' => 'Credits removed by an administrator',
        'volunteer_for' => 'Volunteering for :organisation',
        'organisation_deposit' => 'Paid into the wallet of :organisation',
    ],
    'organisation' => 'An organisation',
];
