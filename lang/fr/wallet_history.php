<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

// What the wallet history and the downloaded statement say about each row.
return [
    'kind' => [
        'transfer' => 'Transfert',
        'exchange' => 'Échange',
        'exchange_reversal' => 'Échange annulé',
        'donation' => 'Don',
        'community_fund' => 'Fonds communautaire',
        'starting_balance' => 'Solde de départ',
        'opening_balance' => 'Solde de votre ancienne banque de temps',
        'admin_grant' => 'Modification par l’administration',
        'volunteer' => 'Bénévolat',
        'job_completion' => 'Travail terminé',
        'event_attendance_reward' => 'Participation à un événement',
        'event_attendance_reversal' => 'Participation annulée',
        'marketplace_purchase' => 'Achat sur la place de marché',
        'marketplace_refund' => 'Remboursement de la place de marché',
        'community_delivery' => 'Livraison communautaire',
        'federation' => 'Autre communauté',
        'other' => 'Autre',
    ],
    'status' => [
        'pending' => 'En attente',
        'completed' => 'Terminé',
        'cancelled' => 'Annulé',
        'disputed' => 'Contesté',
    ],
    'statement' => [
        'date' => 'Date de l’opération',
        'type' => 'Type',
        'description' => 'Description',
        'other_party' => 'Avec',
        'debit' => 'Débit',
        'credit' => 'Crédit',
        'status' => 'État',
        'date_invalid' => 'Indiquez une date réelle, au format année-mois-jour, par exemple 2026-03-31.',
    ],
    'line' => [
        'exchange' => 'Échange : :title',
        'exchange_reversal' => 'Échange annulé : :title',
        'reason' => 'Motif : :reason',
        'donation' => 'Don : :message',
        'fund_donation' => 'Don au fonds communautaire',
        'fund_donation_message' => 'Don au fonds communautaire : :message',
        'fund_grant' => 'Crédits du fonds communautaire',
        'welcome_credits' => 'Crédits de bienvenue',
        'admin_grant' => 'Crédits ajoutés par un administrateur',
        'admin_removal' => 'Crédits retirés par un administrateur',
        'volunteer_for' => 'Bénévolat pour :organisation',
        'organisation_deposit' => 'Versement dans le portefeuille de :organisation',
    ],
    'organisation' => 'Une organisation',
];
