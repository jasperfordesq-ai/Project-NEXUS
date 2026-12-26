<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

// Group exchange messages shown to members (hour splits, the community fund).
return [
    'problem' => [
        'split_type_invalid' => 'Choose one of the five kinds of group exchange.',
        'no_givers' => 'Add at least one person giving time.',
        'no_receivers' => 'Add at least one person receiving time.',
        'hours_missing' => 'Give every person a number of hours above zero.',
        'earned_exceeds_paid' => 'The people giving time would earn :earned hours, but the people attending would pay only :paid. In a workshop or class, everyone attending pays for the time they receive, so they must pay at least as much as is earned. If several people are giving their time to one person, choose "A team helping someone" instead.',
        'unbalanced' => 'The hours earned (:earned) must be the same as the hours paid (:paid). Change some of the numbers so they match.',
        'too_many_participants' => 'A group exchange can have at most :max people.',
        'participant_unavailable' => 'One of these people cannot take part at the moment. Remove them and try again.',
    ],
    // Shown to a coordinator deciding about an exchange.
    'approval' => [
        'changed' => 'The organiser changed this exchange after you opened it. Read it again before you decide.',
        'not_waiting' => 'This exchange is not waiting for a decision. Someone may have decided already, or the organiser may have cancelled it.',
        'contact_not_allowed' => 'Two of the people in this exchange may not be in contact with each other, so it cannot be approved as it is. You can refuse it and tell the organiser what to change.',
        'too_long' => 'Use :max characters or fewer.',
    ],
    // Shown to someone taking part, or to the organiser.
    'decline' => [
        'organiser' => 'You organise this exchange, so you cannot decline it. You can cancel it, or take yourself out of it.',
        'closed' => 'This exchange has already been completed or cancelled.',
        'not_in' => 'You are not taking part in this exchange.',
        'notice' => 'No longer in this exchange because they declined: :names. Check the people and the hours before it goes ahead.',
    ],
    // Shown while an exchange is open. `effect` always follows `own`, `others` or both.
    'credits' => [
        'own' => 'You do not have enough time credits yet to pay your share.',
        'others' => 'Not enough time credits yet to pay their share: :names.',
        'effect' => 'The exchange can still go ahead, but it cannot be completed until everyone paying has enough.',
    ],
    'ledger' => [
        'to_fund' => 'Group exchange ":title" — leftover hours to the community time fund',
    ],
    'fund' => [
        'description' => 'Leftover hours from the group exchange ":title"',
    ],
    'start_changed' => 'This exchange has changed since you opened it. Check the people and the hours, then start it.',
];
