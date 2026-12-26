<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

// Group exchange messages shown to members (hour splits, the community fund).
return [
    'problem' => [
        'split_type_invalid' => 'Kies een van de vijf soorten groepsruil.',
        'no_givers' => 'Voeg minstens één persoon toe die tijd geeft.',
        'no_receivers' => 'Voeg minstens één persoon toe die tijd ontvangt.',
        'hours_missing' => 'Geef iedereen een aantal uren groter dan nul.',
        'earned_exceeds_paid' => 'De mensen die tijd geven zouden :earned uur verdienen, maar de deelnemers zouden maar :paid betalen. Bij een workshop of les betaalt iedere deelnemer voor de tijd die hij ontvangt, dus ze moeten minstens zoveel betalen als er wordt verdiend. Geven meerdere mensen hun tijd aan één persoon? Kies dan "Een team helpt iemand".',
        'unbalanced' => 'De verdiende uren (:earned) moeten gelijk zijn aan de betaalde uren (:paid). Pas enkele getallen aan zodat ze gelijk zijn.',
        'too_many_participants' => 'Een groepsruil kan hoogstens :max personen hebben.',
        'participant_unavailable' => 'Een van deze personen kan op dit moment niet meedoen. Verwijder die persoon en probeer het opnieuw.',
    ],
    // Shown to a coordinator deciding about an exchange.
    'approval' => [
        'changed' => 'De organisator heeft deze uitwisseling gewijzigd nadat je haar had geopend. Lees haar opnieuw voordat je beslist.',
        'not_waiting' => 'Deze uitwisseling wacht niet op een beslissing. Misschien heeft iemand al beslist of heeft de organisator haar geannuleerd.',
        'contact_not_allowed' => 'Twee van de mensen in deze uitwisseling mogen geen contact met elkaar hebben, dus deze kan zo niet worden goedgekeurd. Je kunt haar afwijzen en de organisator vertellen wat er moet veranderen.',
        'too_long' => 'Gebruik maximaal :max tekens.',
    ],
    // Shown to someone taking part, or to the organiser.
    'decline' => [
        'organiser' => 'Jij organiseert deze uitwisseling, dus je kunt je er niet voor afmelden. Je kunt haar annuleren of jezelf eruit halen.',
        'closed' => 'Deze uitwisseling is al afgerond of geannuleerd.',
        'not_in' => 'Je doet niet mee aan deze uitwisseling.',
        'notice' => 'Afgemeld en niet meer in deze uitwisseling: :names. Controleer de mensen en de uren voordat zij doorgaat.',
    ],
    // Shown while an exchange is open. `effect` always follows `own`, `others` or both.
    'credits' => [
        'own' => 'Je hebt nog niet genoeg tijdkredieten om jouw deel te betalen.',
        'others' => 'Nog niet genoeg tijdkredieten om hun deel te betalen: :names.',
        'effect' => 'De uitwisseling kan gewoon doorgaan, maar kan pas worden afgerond als iedereen die betaalt genoeg heeft.',
    ],
    'ledger' => [
        'to_fund' => 'Groepsruil ":title" — overgebleven uren naar het Gemeenschapsfonds',
    ],
    'fund' => [
        'description' => 'Overgebleven uren van de groepsruil ":title"',
    ],
    'start_changed' => 'Deze uitwisseling is gewijzigd sinds je haar hebt geopend. Controleer de mensen en de uren en start haar daarna.',
];
