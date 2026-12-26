<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

// Group exchange messages shown to members (hour splits, the community fund).
return [
    'problem' => [
        'split_type_invalid' => 'Wähle eine der fünf Arten von Gruppentausch.',
        'no_givers' => 'Füge mindestens eine Person hinzu, die Zeit gibt.',
        'no_receivers' => 'Füge mindestens eine Person hinzu, die Zeit erhält.',
        'hours_missing' => 'Gib für jede Person eine Stundenzahl über null an.',
        'earned_exceeds_paid' => 'Die Personen, die Zeit geben, würden :earned Stunden verdienen, die Teilnehmenden würden aber nur :paid bezahlen. Bei einem Workshop oder Kurs bezahlen alle Teilnehmenden die Zeit, die sie erhalten, also müssen sie mindestens so viel bezahlen, wie verdient wird. Wenn mehrere Personen einer Person ihre Zeit geben, wähle stattdessen „Ein Team hilft jemandem“.',
        'unbalanced' => 'Die verdienten Stunden (:earned) müssen den bezahlten Stunden (:paid) entsprechen. Ändere einige Zahlen, damit sie übereinstimmen.',
        'too_many_participants' => 'Ein Gruppentausch kann höchstens :max Personen haben.',
        'participant_unavailable' => 'Eine dieser Personen kann im Moment nicht teilnehmen. Entferne sie und versuche es erneut.',
    ],
    // Shown to a coordinator deciding about an exchange.
    'approval' => [
        'changed' => 'Der Austausch wurde vom Organisator geändert, nachdem du ihn geöffnet hast. Lies ihn noch einmal, bevor du entscheidest.',
        'not_waiting' => 'Dieser Austausch wartet nicht auf eine Entscheidung. Vielleicht wurde schon entschieden oder der Organisator hat ihn abgesagt.',
        'contact_not_allowed' => 'Zwei Personen in diesem Austausch dürfen keinen Kontakt miteinander haben. So kann er nicht genehmigt werden. Du kannst ihn ablehnen und dem Organisator mitteilen, was geändert werden muss.',
        'too_long' => 'Verwende höchstens :max Zeichen.',
    ],
    // Shown to someone taking part, or to the organiser.
    'decline' => [
        'organiser' => 'Du organisierst diesen Austausch und kannst ihn deshalb nicht ablehnen. Du kannst ihn absagen oder dich selbst daraus entfernen.',
        'closed' => 'Dieser Austausch wurde bereits abgeschlossen oder abgesagt.',
        'not_in' => 'Du nimmst an diesem Austausch nicht teil.',
        'notice' => 'Nach eigener Ablehnung nicht mehr dabei: :names. Prüfe die Personen und die Stunden, bevor der Austausch stattfindet.',
    ],
    // Shown while an exchange is open. `effect` always follows `own`, `others` or both.
    'credits' => [
        'own' => 'Du hast noch nicht genug Zeitguthaben, um deinen Anteil zu bezahlen.',
        'others' => 'Noch nicht genug Zeitguthaben für den eigenen Anteil: :names.',
        'effect' => 'Der Austausch kann trotzdem stattfinden, aber erst abgeschlossen werden, wenn alle Zahlenden genug haben.',
    ],
    'ledger' => [
        'to_fund' => 'Gruppentausch „:title“ – übrige Stunden an den Gemeinschaftsfonds',
    ],
    'fund' => [
        'description' => 'Übrige Stunden aus dem Gruppentausch „:title“',
    ],
    'start_changed' => 'Dieser Austausch hat sich geändert, seit du ihn geöffnet hast. Prüfe die Personen und die Stunden und starte ihn dann.',
];
