<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

// What the wallet history and the downloaded statement say about each row.
return [
    'kind' => [
        'transfer' => 'Przelew',
        'exchange' => 'Wymiana',
        'exchange_reversal' => 'Wymiana cofnięta',
        'donation' => 'Darowizna',
        'community_fund' => 'Fundusz Społeczny',
        'starting_balance' => 'Saldo początkowe',
        'opening_balance' => 'Saldo z poprzedniego banku czasu',
        'admin_grant' => 'Zmiana wprowadzona przez administratora',
        'volunteer' => 'Wolontariat',
        'job_completion' => 'Praca ukończona',
        'event_attendance_reward' => 'Udział w wydarzeniu',
        'event_attendance_reversal' => 'Udział w wydarzeniu cofnięty',
        'marketplace_purchase' => 'Zakup na targu',
        'marketplace_refund' => 'Zwrot z targu',
        'community_delivery' => 'Dostawa społecznościowa',
        'federation' => 'Inna społeczność',
        'other' => 'Inne',
    ],
    'status' => [
        'pending' => 'Oczekuje',
        'completed' => 'Zakończona',
        'cancelled' => 'Anulowana',
        'disputed' => 'Sporna',
    ],
    'statement' => [
        'date' => 'Data',
        'type' => 'Rodzaj',
        'description' => 'Opis',
        'other_party' => 'Druga strona',
        'debit' => 'Obciążenie',
        'credit' => 'Uznanie',
        'status' => 'Stan',
        'date_invalid' => 'Podaj prawdziwą datę w postaci rok-miesiąc-dzień, na przykład 2026-03-31.',
    ],
    'line' => [
        'exchange' => 'Wymiana: :title',
        'exchange_reversal' => 'Wymiana cofnięta: :title',
        'reason' => 'Powód: :reason',
        'donation' => 'Darowizna: :message',
        'fund_donation' => 'Darowizna na Fundusz Społeczny',
        'fund_donation_message' => 'Darowizna na Fundusz Społeczny: :message',
        'fund_grant' => 'Godziny z Funduszu Społecznego',
        'welcome_credits' => 'Godziny powitalne',
        'admin_grant' => 'Godziny dodane przez administratora',
        'admin_removal' => 'Godziny odjęte przez administratora',
        'volunteer_for' => 'Wolontariat dla: :organisation',
        'organisation_deposit' => 'Wpłata do portfela organizacji :organisation',
    ],
    'organisation' => 'Organizacja',
];
