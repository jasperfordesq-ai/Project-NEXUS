<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

// What the wallet history and the downloaded statement say about each row.
return [
    'kind' => [
        'transfer' => 'Transferência',
        'exchange' => 'Troca',
        'exchange_reversal' => 'Troca anulada',
        'donation' => 'Doação',
        'community_fund' => 'Fundo Comunitário',
        'starting_balance' => 'Saldo inicial',
        'opening_balance' => 'Saldo do seu banco de tempo anterior',
        'admin_grant' => 'Alteração feita pela administração',
        'volunteer' => 'Voluntariado',
        'job_completion' => 'Trabalho concluído',
        'event_attendance_reward' => 'Participação num evento',
        'event_attendance_reversal' => 'Participação num evento anulada',
        'marketplace_purchase' => 'Compra no mercado',
        'marketplace_refund' => 'Reembolso do mercado',
        'community_delivery' => 'Entrega comunitária',
        'federation' => 'Outra comunidade',
        'other' => 'Outro',
    ],
    'status' => [
        'pending' => 'Pendente',
        'completed' => 'Concluída',
        'cancelled' => 'Cancelada',
        'disputed' => 'Em disputa',
    ],
    'statement' => [
        'date' => 'Data',
        'type' => 'Tipo',
        'description' => 'Descrição',
        'other_party' => 'Com quem',
        'debit' => 'Débito',
        'credit' => 'Crédito',
        'status' => 'Estado',
        'date_invalid' => 'Use uma data real, escrita como ano-mês-dia, por exemplo 2026-03-31.',
    ],
    'line' => [
        'exchange' => 'Troca: :title',
        'exchange_reversal' => 'Troca anulada: :title',
        'reason' => 'Motivo: :reason',
        'donation' => 'Doação: :message',
        'fund_donation' => 'Doação ao Fundo Comunitário',
        'fund_donation_message' => 'Doação ao Fundo Comunitário: :message',
        'fund_grant' => 'Créditos do Fundo Comunitário',
        'welcome_credits' => 'Créditos de boas-vindas',
        'admin_grant' => 'Créditos adicionados por um administrador',
        'admin_removal' => 'Créditos retirados por um administrador',
        'volunteer_for' => 'Voluntariado para :organisation',
        'organisation_deposit' => 'Depósito na carteira de :organisation',
    ],
    'organisation' => 'Uma organização',
];
