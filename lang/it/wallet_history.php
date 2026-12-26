<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

// What the wallet history and the downloaded statement say about each row.
return [
    'kind' => [
        'transfer' => 'Trasferimento',
        'exchange' => 'Scambio',
        'exchange_reversal' => 'Scambio annullato',
        'donation' => 'Donazione',
        'community_fund' => 'Fondo comunitario',
        'starting_balance' => 'Saldo iniziale',
        'opening_balance' => 'Saldo della tua precedente banca del tempo',
        'admin_grant' => 'Modifica fatta dall’amministrazione',
        'volunteer' => 'Volontariato',
        'job_completion' => 'Lavoro completato',
        'event_attendance_reward' => 'Partecipazione a un evento',
        'event_attendance_reversal' => 'Partecipazione annullata',
        'marketplace_purchase' => 'Acquisto nel mercatino',
        'marketplace_refund' => 'Rimborso dal mercatino',
        'community_delivery' => 'Consegna della comunità',
        'federation' => 'Altra comunità',
        'other' => 'Altro',
    ],
    'status' => [
        'pending' => 'In attesa',
        'completed' => 'Completato',
        'cancelled' => 'Annullato',
        'disputed' => 'Contestato',
    ],
    'statement' => [
        'date' => 'Data',
        'type' => 'Tipo',
        'description' => 'Descrizione',
        'other_party' => 'Con chi',
        'debit' => 'Addebito',
        'credit' => 'Accredito',
        'status' => 'Stato',
        'date_invalid' => 'Usa una data reale, scritta come anno-mese-giorno, per esempio 2026-03-31.',
    ],
    'line' => [
        'exchange' => 'Scambio: :title',
        'exchange_reversal' => 'Scambio annullato: :title',
        'reason' => 'Motivo: :reason',
        'donation' => 'Donazione: :message',
        'fund_donation' => 'Donazione al fondo comunitario',
        'fund_donation_message' => 'Donazione al fondo comunitario: :message',
        'fund_grant' => 'Crediti dal fondo comunitario',
        'welcome_credits' => 'Crediti di benvenuto',
        'admin_grant' => 'Crediti aggiunti da un amministratore',
        'admin_removal' => 'Crediti tolti da un amministratore',
        'volunteer_for' => 'Volontariato per :organisation',
        'organisation_deposit' => 'Versamento nel portafoglio di :organisation',
    ],
    'organisation' => 'Un’organizzazione',
];
