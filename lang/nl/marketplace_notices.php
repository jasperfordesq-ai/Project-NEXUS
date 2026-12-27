<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

// Marketplace notices for items given away or collected in person, where
// nothing is posted, for members who deliver for each other, and for items
// that reach their end date.
return [
    'claimed_buyer' => [
        'subject' => 'Voor u gereserveerd: :title',
        'body' => '<strong>:title</strong> is voor u gereserveerd. Stuur <strong>:name</strong> een bericht om het ophalen af te spreken.',
        'bell' => '‘:title’ is voor u gereserveerd. Stuur :name een bericht om het ophalen af te spreken.',
    ],
    'claimed_seller' => [
        'subject' => ':name wil uw item ophalen: :title',
        'body' => '<strong>:name</strong> heeft <strong>:title</strong> gereserveerd. Stuur een bericht om het ophalen af te spreken.',
        'bell' => ':name heeft ‘:title’ gereserveerd. Stuur een bericht om het ophalen af te spreken.',
    ],
    'handed_over_buyer' => [
        'subject' => 'Hebt u :title opgehaald?',
        'body' => '<strong>:name</strong> geeft aan dat u <strong>:title</strong> hebt opgehaald. Klopt dat, markeer het item dan als opgehaald. Is er iets mis, meld dan een probleem.',
        'bell' => ':name geeft aan dat u ‘:title’ hebt opgehaald. Markeer het item als opgehaald of meld een probleem.',
    ],
    'claim_collected_seller' => [
        'subject' => ':title is opgehaald',
        'body' => '<strong>:name</strong> heeft <strong>:title</strong> als opgehaald gemarkeerd. U hoeft verder niets te doen.',
        'bell' => ':name heeft ‘:title’ als opgehaald gemarkeerd.',
    ],
    'collected_seller' => [
        'subject' => ':title is opgehaald',
        'body' => '<strong>:name</strong> heeft <strong>:title</strong> als opgehaald gemarkeerd. De bestelling wordt over 14 dagen afgerond, tenzij er een probleem wordt gemeld.',
        'bell' => ':name heeft ‘:title’ als opgehaald gemarkeerd.',
    ],
    'claim_cancelled' => [
        'subject' => 'Reservering geannuleerd: :title',
        'body' => 'De reservering van <strong>:title</strong> is geannuleerd.',
        'bell' => 'De reservering van ‘:title’ is geannuleerd.',
    ],
    'claim_completed' => [
        'subject' => 'Helemaal klaar: :title',
        'body' => '<strong>:title</strong> is overgedragen. U hoeft verder niets te doen.',
        'bell' => '‘:title’ is overgedragen. U hoeft verder niets te doen.',
    ],
    'collect_final_reminder' => [
        'subject' => 'Laat ons iets weten over :title',
        'body' => 'We weten niet of u <strong>:title</strong> hebt opgehaald. Als we vóór <strong>:date</strong> niets horen, wordt het item als opgehaald beschouwd. Is er iets mis, meld dan vóór die datum een probleem.',
        'bell' => '‘:title’ wordt op :date als opgehaald beschouwd, tenzij u een probleem meldt.',
    ],
    'assumed_collected_buyer' => [
        'subject' => ':title wordt nu als opgehaald beschouwd',
        'body' => 'We hebben niets van u gehoord over <strong>:title</strong>, dus het item wordt nu als opgehaald beschouwd. De verkoper wordt na <strong>:date</strong> betaald, tenzij u vóór die datum een probleem meldt.',
        'bell' => '‘:title’ wordt nu als opgehaald beschouwd. U kunt tot :date een probleem melden.',
    ],
    'assumed_collected_seller' => [
        'subject' => ':title wordt nu als opgehaald beschouwd',
        'body' => 'De koper heeft niet laten weten of <strong>:title</strong> is opgehaald, dus het item wordt nu als opgehaald beschouwd. U wordt na <strong>:date</strong> betaald, tenzij de koper vóór die datum een probleem meldt.',
        'bell' => '‘:title’ wordt nu als opgehaald beschouwd. U wordt na :date betaald, tenzij de koper een probleem meldt.',
    ],
    'not_collected_seller' => [
        'subject' => 'Is :title opgehaald?',
        'body' => '<strong>:title</strong> is minstens een week geleden betaald, maar is niet als opgehaald gemarkeerd. Heeft de koper het item, markeer het dan als opgehaald. Tot die tijd kunt u niet worden betaald.',
        'bell' => '‘:title’ is betaald maar niet als opgehaald gemarkeerd. Heeft de koper het item, markeer het dan als opgehaald.',
    ],
    'delivery_offered' => [
        'subject' => ':name kan :title bezorgen',
        'body' => '<strong>:name</strong> biedt aan om <strong>:title</strong> te bezorgen. Tijdcredits: <strong>:credits</strong>. Open uw bestelling om te antwoorden.',
        'bell' => ':name biedt aan om ‘:title’ te bezorgen. Open uw bestelling om te antwoorden.',
    ],
    'delivery_accepted' => [
        'subject' => 'Uw bezorgaanbod is geaccepteerd: :title',
        'body' => '<strong>:name</strong> heeft uw aanbod geaccepteerd om <strong>:title</strong> te bezorgen. Stuur een bericht om het af te spreken. Tijdcredits: <strong>:credits</strong>.',
        'bell' => ':name heeft uw aanbod geaccepteerd om ‘:title’ te bezorgen. Stuur een bericht om het af te spreken.',
    ],
    'delivery_withdrawn' => [
        'subject' => ':name bezorgt :title niet meer',
        'body' => '<strong>:name</strong> kan <strong>:title</strong> niet meer bezorgen. Er zijn geen tijdcredits verstuurd. Andere leden kunnen zich weer aanbieden.',
        'bell' => ':name kan ‘:title’ niet meer bezorgen. Andere leden kunnen zich weer aanbieden.',
    ],
    'delivery_cancelled' => [
        'subject' => 'U bezorgt :title niet meer',
        'body' => 'Voor <strong>:name</strong> hoeft u <strong>:title</strong> niet meer te bezorgen. Er zijn geen tijdcredits verstuurd.',
        'bell' => 'Voor :name hoeft u ‘:title’ niet meer te bezorgen.',
    ],
    'ending_one' => [
        'subject' => 'Eindigt op :date: :title',
        'body' => '<strong>:title</strong> wordt op <strong>:date</strong> van de marktplaats gehaald. Hebt u het item nog, verleng dan de advertentie om die zichtbaar te houden.',
        'bell' => '‘:title’ wordt op :date van de marktplaats gehaald. Hebt u het item nog, verleng dan de advertentie om die zichtbaar te houden.',
    ],
    'ending_many' => [
        'subject' => 'Enkele van uw items op de marktplaats eindigen binnenkort',
        'body' => 'Deze items worden binnenkort van de marktplaats gehaald. Verleng de items die u nog hebt om ze zichtbaar te houden.',
        'bell' => 'Enkele van uw items worden binnenkort van de marktplaats gehaald. Verleng de items die u nog hebt om ze zichtbaar te houden.',
    ],
    'ended_one' => [
        'subject' => 'Deze advertentie is verlopen: :title',
        'body' => '<strong>:title</strong> heeft de einddatum bereikt en is niet zichtbaar. Hebt u het item nog, verleng dan de advertentie om die terug te plaatsen.',
        'bell' => '‘:title’ heeft de einddatum bereikt en is niet zichtbaar. Hebt u het item nog, verleng dan de advertentie om die terug te plaatsen.',
    ],
    'ended_many' => [
        'subject' => 'Enkele van uw advertenties op de marktplaats zijn verlopen',
        'body' => 'Deze items hebben de einddatum bereikt en zijn niet zichtbaar. Verleng de items die u nog hebt om ze terug te plaatsen.',
        'bell' => 'Enkele van uw items hebben de einddatum bereikt en zijn niet zichtbaar. Verleng de items die u nog hebt om ze terug te plaatsen.',
    ],
    'see_items' => 'Uw items bekijken',
    'see_details' => 'Details bekijken',
    'complete_purchase' => 'Uw aankoop afronden',
    'see_offers' => 'Uw biedingen bekijken',
    'claim_instead_of_offer' => 'Dit item is gratis. Reserveer het in plaats van een bod te doen.',
];
