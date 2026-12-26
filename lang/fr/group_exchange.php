<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

// Group exchange messages shown to members (hour splits, the community fund).
return [
    'problem' => [
        'split_type_invalid' => 'Choisissez l’un des cinq types d’échange de groupe.',
        'no_givers' => 'Ajoutez au moins une personne qui donne du temps.',
        'no_receivers' => 'Ajoutez au moins une personne qui reçoit du temps.',
        'hours_missing' => 'Indiquez pour chaque personne un nombre d’heures supérieur à zéro.',
        'earned_exceeds_paid' => 'Les personnes qui donnent du temps gagneraient :earned heures, mais les participants ne paieraient que :paid. Dans un atelier ou un cours, chaque participant paie le temps qu’il reçoit, il doit donc payer au moins autant que ce qui est gagné. Si plusieurs personnes donnent leur temps à une seule personne, choisissez plutôt « Une équipe aide quelqu’un ».',
        'unbalanced' => 'Les heures gagnées (:earned) doivent être égales aux heures payées (:paid). Modifiez certains chiffres pour qu’ils correspondent.',
        'too_many_participants' => 'Un échange de groupe peut compter au maximum :max personnes.',
        'participant_unavailable' => 'L’une de ces personnes ne peut pas participer pour le moment. Retirez-la et réessayez.',
    ],
    // Shown to a coordinator deciding about an exchange.
    'approval' => [
        'changed' => 'L’organisateur a modifié cet échange après que vous l’avez ouvert. Relisez-le avant de décider.',
        'not_waiting' => 'Cet échange n’attend pas de décision. Quelqu’un a peut-être déjà décidé, ou l’organisateur l’a annulé.',
        'contact_not_allowed' => 'Deux des personnes de cet échange ne peuvent pas être en contact l’une avec l’autre. Il ne peut donc pas être approuvé en l’état. Vous pouvez le refuser et dire à l’organisateur ce qu’il faut changer.',
        'too_long' => 'Utilisez :max caractères au maximum.',
    ],
    // Shown to someone taking part, or to the organiser.
    'decline' => [
        'organiser' => 'Vous organisez cet échange, vous ne pouvez donc pas le décliner. Vous pouvez l’annuler ou vous en retirer.',
        'closed' => 'Cet échange est déjà terminé ou annulé.',
        'not_in' => 'Vous ne participez pas à cet échange.',
        'notice' => 'Plus dans cet échange après avoir décliné : :names. Vérifiez les personnes et les heures avant qu’il ait lieu.',
    ],
    // Shown while an exchange is open. `effect` always follows `own`, `others` or both.
    'credits' => [
        'own' => 'Vous n’avez pas encore assez de crédits-temps pour payer votre part.',
        'others' => 'Pas encore assez de crédits-temps pour payer leur part : :names.',
        'effect' => 'L’échange peut quand même avoir lieu, mais il ne pourra être terminé que lorsque toutes les personnes qui paient en auront assez.',
    ],
    'ledger' => [
        'to_fund' => 'Échange de groupe « :title » – heures restantes au Fonds communautaire',
    ],
    'fund' => [
        'description' => 'Heures restantes de l’échange de groupe « :title »',
    ],
    'start_changed' => 'Cet échange a changé depuis que vous l’avez ouvert. Vérifiez les personnes et les heures, puis lancez-le.',
];
