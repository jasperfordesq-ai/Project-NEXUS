<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

// What the wallet history and the downloaded statement say about each row.
return [
    'kind' => [
        'transfer' => 'Übertragung',
        'exchange' => 'Austausch',
        'exchange_reversal' => 'Austausch rückgängig gemacht',
        'donation' => 'Spende',
        'community_fund' => 'Gemeinschaftsfonds',
        'starting_balance' => 'Startguthaben',
        'opening_balance' => 'Guthaben aus deiner früheren Zeitbank',
        'admin_grant' => 'Gutschrift durch die Verwaltung',
        'volunteer' => 'Freiwilligenarbeit',
        'job_completion' => 'Aufgabe erledigt',
        'event_attendance_reward' => 'Teilnahme an einer Veranstaltung',
        'event_attendance_reversal' => 'Teilnahme zurückgenommen',
        'marketplace_purchase' => 'Kauf auf dem Marktplatz',
        'marketplace_refund' => 'Erstattung vom Marktplatz',
        'community_delivery' => 'Lieferung durch die Gemeinschaft',
        'federation' => 'Andere Gemeinschaft',
        'other' => 'Sonstiges',
    ],
    'status' => [
        'pending' => 'Ausstehend',
        'completed' => 'Abgeschlossen',
        'cancelled' => 'Storniert',
        'disputed' => 'Strittig',
    ],
    'statement' => [
        'date' => 'Datum',
        'type' => 'Art',
        'description' => 'Beschreibung',
        'other_party' => 'Gegenüber',
        'debit' => 'Ausgang',
        'credit' => 'Eingang',
        'status' => 'Status',
        'date_invalid' => 'Gib ein gültiges Datum in der Form Jahr-Monat-Tag an, zum Beispiel 2026-03-31.',
    ],
    'line' => [
        'exchange' => 'Austausch: :title',
        'exchange_reversal' => 'Austausch rückgängig gemacht: :title',
        'reason' => 'Grund: :reason',
        'donation' => 'Spende: :message',
        'fund_donation' => 'Spende an den Gemeinschaftsfonds',
        'fund_donation_message' => 'Spende an den Gemeinschaftsfonds: :message',
        'fund_grant' => 'Stunden aus dem Gemeinschaftsfonds',
        'welcome_credits' => 'Willkommensguthaben',
        'admin_grant' => 'Stunden von der Verwaltung gutgeschrieben',
        'admin_removal' => 'Stunden von der Verwaltung abgezogen',
        'volunteer_for' => 'Freiwilligenarbeit für :organisation',
        'organisation_deposit' => 'Einzahlung auf das Konto von :organisation',
    ],
    'organisation' => 'Eine Organisation',
];
