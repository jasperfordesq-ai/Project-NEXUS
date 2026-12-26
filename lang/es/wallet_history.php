<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

// What the wallet history and the downloaded statement say about each row.
return [
    'kind' => [
        'transfer' => 'Transferencia',
        'exchange' => 'Intercambio',
        'exchange_reversal' => 'Intercambio anulado',
        'donation' => 'Donación',
        'community_fund' => 'Fondo Comunitario',
        'starting_balance' => 'Saldo inicial',
        'opening_balance' => 'Saldo de tu banco de tiempo anterior',
        'admin_grant' => 'Cambio hecho por la administración',
        'volunteer' => 'Voluntariado',
        'job_completion' => 'Trabajo terminado',
        'event_attendance_reward' => 'Asistencia a un evento',
        'event_attendance_reversal' => 'Asistencia a un evento anulada',
        'marketplace_purchase' => 'Compra en el mercado',
        'marketplace_refund' => 'Reembolso del mercado',
        'community_delivery' => 'Entrega comunitaria',
        'federation' => 'Otra comunidad',
        'other' => 'Otro',
    ],
    'status' => [
        'pending' => 'Pendiente',
        'completed' => 'Completada',
        'cancelled' => 'Cancelada',
        'disputed' => 'En disputa',
    ],
    'statement' => [
        'date' => 'Fecha',
        'type' => 'Tipo',
        'description' => 'Descripción',
        'other_party' => 'Con quién',
        'debit' => 'Cargo',
        'credit' => 'Abono',
        'status' => 'Estado',
        'date_invalid' => 'Usa una fecha real, escrita como año-mes-día, por ejemplo 2026-03-31.',
    ],
    'line' => [
        'exchange' => 'Intercambio: :title',
        'exchange_reversal' => 'Intercambio anulado: :title',
        'reason' => 'Motivo: :reason',
        'donation' => 'Donación: :message',
        'fund_donation' => 'Donación al Fondo Comunitario',
        'fund_donation_message' => 'Donación al Fondo Comunitario: :message',
        'fund_grant' => 'Créditos del Fondo Comunitario',
        'welcome_credits' => 'Créditos de bienvenida',
        'admin_grant' => 'Créditos añadidos por la administración',
        'admin_removal' => 'Créditos retirados por la administración',
        'volunteer_for' => 'Voluntariado para :organisation',
        'organisation_deposit' => 'Ingreso en el monedero de :organisation',
    ],
    'organisation' => 'Una organización',
];
