<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

// What the wallet history and the downloaded statement say about each row.
return [
    'kind' => [
        'transfer' => 'Aistriú',
        'exchange' => 'Malartú',
        'exchange_reversal' => 'Malartú curtha ar ceal',
        'donation' => 'Síntiús',
        'community_fund' => 'Ciste Pobail',
        'starting_balance' => 'Iarmhéid tosaigh',
        'opening_balance' => 'Iarmhéid ó do bhanc ama roimhe seo',
        'admin_grant' => 'Creidmheasanna ón riarthóir',
        'volunteer' => 'Obair dheonach',
        'job_completion' => 'Post críochnaithe',
        'event_attendance_reward' => 'Freastal ar imeacht',
        'event_attendance_reversal' => 'Freastal ar imeacht curtha ar ceal',
        'marketplace_purchase' => 'Ceannach ar an margadh',
        'marketplace_refund' => 'Aisíocaíocht ón margadh',
        'community_delivery' => 'Seachadadh pobail',
        'federation' => 'Pobal eile',
        'other' => 'Eile',
    ],
    'status' => [
        'pending' => 'Ar feitheamh',
        'completed' => 'Críochnaithe',
        'cancelled' => 'Curtha ar ceal',
        'disputed' => 'Faoi dhíospóid',
    ],
    'statement' => [
        'date' => 'Dáta',
        'type' => 'Cineál',
        'description' => 'Cur síos',
        'other_party' => 'An páirtí eile',
        'debit' => 'Dochar',
        'credit' => 'Sochar',
        'status' => 'Stádas',
        'date_invalid' => 'Úsáid dáta ceart, scríofa mar bhliain-mí-lá, mar shampla 2026-03-31.',
    ],
    'line' => [
        'exchange' => 'Malartú: :title',
        'exchange_reversal' => 'Malartú curtha ar ceal: :title',
        'reason' => 'Cúis: :reason',
        'donation' => 'Síntiús: :message',
        'fund_donation' => 'Síntiús don Chiste Pobail',
        'fund_donation_message' => 'Síntiús don Chiste Pobail: :message',
        'fund_grant' => 'Creidmheasanna ón gCiste Pobail',
        'welcome_credits' => 'Creidmheasanna fáilte',
        'admin_grant' => 'Creidmheasanna curtha leis ag riarthóir',
        'admin_removal' => 'Creidmheasanna bainte ag riarthóir',
        'volunteer_for' => 'Obair dheonach do :organisation',
        'organisation_deposit' => 'Íoctha isteach i sparán :organisation',
    ],
    'organisation' => 'Eagraíocht',
];
