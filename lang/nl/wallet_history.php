<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

// What the wallet history and the downloaded statement say about each row.
return [
    'kind' => [
        'transfer' => 'Overdracht',
        'exchange' => 'Uitwisseling',
        'exchange_reversal' => 'Uitwisseling teruggedraaid',
        'donation' => 'Donatie',
        'community_fund' => 'Gemeenschapsfonds',
        'starting_balance' => 'Beginsaldo',
        'opening_balance' => 'Saldo van je vorige tijdbank',
        'admin_grant' => 'Wijziging door een beheerder',
        'volunteer' => 'Vrijwilligerswerk',
        'job_completion' => 'Klus afgerond',
        'event_attendance_reward' => 'Deelname aan een evenement',
        'event_attendance_reversal' => 'Deelname teruggedraaid',
        'marketplace_purchase' => 'Aankoop op de marktplaats',
        'marketplace_refund' => 'Terugbetaling van de marktplaats',
        'community_delivery' => 'Bezorging door de gemeenschap',
        'federation' => 'Andere gemeenschap',
        'other' => 'Overig',
    ],
    'status' => [
        'pending' => 'In behandeling',
        'completed' => 'Voltooid',
        'cancelled' => 'Geannuleerd',
        'disputed' => 'Betwist',
    ],
    'statement' => [
        'date' => 'Datum',
        'type' => 'Type',
        'description' => 'Omschrijving',
        'other_party' => 'Met wie',
        'debit' => 'Af',
        'credit' => 'Bij',
        'status' => 'Status',
        'date_invalid' => 'Gebruik een echte datum, geschreven als jaar-maand-dag, bijvoorbeeld 2026-03-31.',
    ],
    'line' => [
        'exchange' => 'Uitwisseling: :title',
        'exchange_reversal' => 'Uitwisseling teruggedraaid: :title',
        'reason' => 'Reden: :reason',
        'donation' => 'Donatie: :message',
        'fund_donation' => 'Donatie aan het gemeenschapsfonds',
        'fund_donation_message' => 'Donatie aan het gemeenschapsfonds: :message',
        'fund_grant' => 'Uren uit het gemeenschapsfonds',
        'welcome_credits' => 'Welkomsturen',
        'admin_grant' => 'Uren toegevoegd door een beheerder',
        'admin_removal' => 'Uren afgehaald door een beheerder',
        'volunteer_for' => 'Vrijwilligerswerk voor :organisation',
        'organisation_deposit' => 'Gestort in de portemonnee van :organisation',
    ],
    'organisation' => 'Een organisatie',
];
