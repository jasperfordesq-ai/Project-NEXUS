<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

// Group exchange messages shown to members (hour splits, the community fund).
return [
    'problem' => [
        'split_type_invalid' => 'Scegli uno dei cinque tipi di scambio di gruppo.',
        'no_givers' => 'Aggiungi almeno una persona che dà tempo.',
        'no_receivers' => 'Aggiungi almeno una persona che riceve tempo.',
        'hours_missing' => 'Indica per ogni persona un numero di ore maggiore di zero.',
        'earned_exceeds_paid' => 'Le persone che danno tempo guadagnerebbero :earned ore, ma chi partecipa pagherebbe solo :paid. In un laboratorio o in un corso, ogni partecipante paga il tempo che riceve, quindi deve pagare almeno quanto viene guadagnato. Se più persone danno il loro tempo a una sola persona, scegli invece «Una squadra aiuta qualcuno».',
        'unbalanced' => 'Le ore guadagnate (:earned) devono essere uguali alle ore pagate (:paid). Modifica alcuni numeri perché coincidano.',
        'too_many_participants' => 'Uno scambio di gruppo può avere al massimo :max persone.',
        'participant_unavailable' => 'Una di queste persone non può partecipare al momento. Toglila e riprova.',
    ],
    // Shown to a coordinator deciding about an exchange.
    'approval' => [
        'changed' => 'L’organizzatore ha modificato questo scambio dopo che l’hai aperto. Rileggilo prima di decidere.',
        'not_waiting' => 'Questo scambio non è in attesa di una decisione. Forse qualcuno ha già deciso, oppure l’organizzatore l’ha annullato.',
        'contact_not_allowed' => 'Due delle persone in questo scambio non possono essere in contatto tra loro, quindi non può essere approvato così com’è. Puoi rifiutarlo e dire all’organizzatore che cosa cambiare.',
        'too_long' => 'Usa al massimo :max caratteri.',
    ],
    // Shown to someone taking part, or to the organiser.
    'decline' => [
        'organiser' => 'Sei tu a organizzare questo scambio, quindi non puoi rifiutarlo. Puoi annullarlo oppure toglierti dallo scambio.',
        'closed' => 'Questo scambio è già stato completato o annullato.',
        'not_in' => 'Non partecipi a questo scambio.',
        'notice' => 'Fuori da questo scambio dopo aver rifiutato: :names. Controlla le persone e le ore prima che vada avanti.',
    ],
    // Shown while an exchange is open. `effect` always follows `own`, `others` or both.
    'credits' => [
        'own' => 'Non hai ancora abbastanza crediti di tempo per pagare la tua parte.',
        'others' => 'Ancora senza abbastanza crediti di tempo per pagare la propria parte: :names.',
        'effect' => 'Lo scambio può comunque andare avanti, ma non potrà essere completato finché tutte le persone che pagano non ne avranno abbastanza.',
    ],
    'ledger' => [
        'to_fund' => 'Scambio di gruppo «:title» — ore avanzate al Fondo Comunitario',
    ],
    'fund' => [
        'description' => 'Ore avanzate dallo scambio di gruppo «:title»',
    ],
    'start_changed' => 'Questo scambio è cambiato da quando l’hai aperto. Controlla le persone e le ore, poi avvialo.',
];
