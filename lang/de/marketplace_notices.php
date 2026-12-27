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
        'subject' => 'Für Sie reserviert: :title',
        'body' => '<strong>:title</strong> ist für Sie reserviert. Schreiben Sie <strong>:name</strong> eine Nachricht, um die Abholung zu vereinbaren.',
        'bell' => '„:title“ ist für Sie reserviert. Schreiben Sie :name eine Nachricht, um die Abholung zu vereinbaren.',
    ],
    'claimed_seller' => [
        'subject' => ':name möchte Ihren Artikel haben: :title',
        'body' => '<strong>:name</strong> hat sich <strong>:title</strong> reserviert. Schreiben Sie eine Nachricht, um die Abholung zu vereinbaren.',
        'bell' => ':name hat sich „:title“ reserviert. Schreiben Sie eine Nachricht, um die Abholung zu vereinbaren.',
    ],
    'handed_over_buyer' => [
        'subject' => 'Haben Sie :title abgeholt?',
        'body' => '<strong>:name</strong> gibt an, dass Sie <strong>:title</strong> abgeholt haben. Wenn das stimmt, markieren Sie den Artikel bitte als abgeholt. Wenn etwas nicht stimmt, melden Sie bitte ein Problem.',
        'bell' => ':name gibt an, dass Sie „:title“ abgeholt haben. Bitte markieren Sie den Artikel als abgeholt oder melden Sie ein Problem.',
    ],
    'claim_collected_seller' => [
        'subject' => ':title wurde abgeholt',
        'body' => '<strong>:name</strong> hat <strong>:title</strong> als abgeholt markiert. Sie müssen nichts weiter tun.',
        'bell' => ':name hat „:title“ als abgeholt markiert.',
    ],
    'collected_seller' => [
        'subject' => ':title wurde abgeholt',
        'body' => '<strong>:name</strong> hat <strong>:title</strong> als abgeholt markiert. Die Bestellung wird in 14 Tagen abgeschlossen, sofern kein Problem gemeldet wird.',
        'bell' => ':name hat „:title“ als abgeholt markiert.',
    ],
    'claim_cancelled' => [
        'subject' => 'Reservierung aufgehoben: :title',
        'body' => 'Die Reservierung für <strong>:title</strong> wurde aufgehoben.',
        'bell' => 'Die Reservierung für „:title“ wurde aufgehoben.',
    ],
    'claim_completed' => [
        'subject' => 'Alles erledigt: :title',
        'body' => '<strong>:title</strong> wurde übergeben. Sie müssen nichts weiter tun.',
        'bell' => '„:title“ wurde übergeben. Sie müssen nichts weiter tun.',
    ],
    'collect_final_reminder' => [
        'subject' => 'Bitte geben Sie uns Bescheid: :title',
        'body' => 'Wir wissen noch nicht, ob Sie <strong>:title</strong> abgeholt haben. Wenn wir bis zum <strong>:date</strong> nichts hören, gilt der Artikel als abgeholt. Wenn etwas nicht stimmt, melden Sie bitte vorher ein Problem.',
        'bell' => '„:title“ gilt ab dem :date als abgeholt, sofern Sie kein Problem melden.',
    ],
    'assumed_collected_buyer' => [
        'subject' => ':title gilt jetzt als abgeholt',
        'body' => 'Wir haben zu <strong>:title</strong> nichts von Ihnen gehört. Der Artikel gilt daher jetzt als abgeholt. Der Verkäufer wird nach dem <strong>:date</strong> bezahlt, sofern Sie bis dahin kein Problem melden.',
        'bell' => '„:title“ gilt jetzt als abgeholt. Sie können bis zum :date ein Problem melden.',
    ],
    'assumed_collected_seller' => [
        'subject' => ':title gilt jetzt als abgeholt',
        'body' => 'Der Käufer hat nicht mitgeteilt, ob <strong>:title</strong> abgeholt wurde. Der Artikel gilt daher jetzt als abgeholt. Sie werden nach dem <strong>:date</strong> bezahlt, sofern der Käufer bis dahin kein Problem meldet.',
        'bell' => '„:title“ gilt jetzt als abgeholt. Sie werden nach dem :date bezahlt, sofern der Käufer kein Problem meldet.',
    ],
    'not_collected_seller' => [
        'subject' => 'Wurde :title abgeholt?',
        'body' => '<strong>:title</strong> wurde vor mindestens einer Woche bezahlt, ist aber nicht als abgeholt markiert. Wenn der Käufer den Artikel hat, markieren Sie ihn bitte als abgeholt. Vorher können Sie nicht bezahlt werden.',
        'bell' => '„:title“ ist bezahlt, aber nicht als abgeholt markiert. Wenn der Käufer den Artikel hat, markieren Sie ihn bitte als abgeholt.',
    ],
    'delivery_offered' => [
        'subject' => ':name kann :title liefern',
        'body' => '<strong>:name</strong> bietet an, <strong>:title</strong> zu liefern. Zeitguthaben: <strong>:credits</strong>. Öffnen Sie Ihre Bestellung, um zu antworten.',
        'bell' => ':name bietet an, „:title“ zu liefern. Öffnen Sie Ihre Bestellung, um zu antworten.',
    ],
    'delivery_accepted' => [
        'subject' => 'Ihr Lieferangebot wurde angenommen: :title',
        'body' => '<strong>:name</strong> hat Ihr Angebot angenommen, <strong>:title</strong> zu liefern. Schreiben Sie eine Nachricht, um alles zu vereinbaren. Zeitguthaben: <strong>:credits</strong>.',
        'bell' => ':name hat Ihr Angebot angenommen, „:title“ zu liefern. Schreiben Sie eine Nachricht, um alles zu vereinbaren.',
    ],
    'delivery_withdrawn' => [
        'subject' => ':name liefert :title nicht mehr',
        'body' => '<strong>:name</strong> kann <strong>:title</strong> nicht mehr liefern. Es wurden keine Zeitguthaben gesendet. Andere Mitglieder können sich wieder anbieten.',
        'bell' => ':name kann „:title“ nicht mehr liefern. Andere Mitglieder können sich wieder anbieten.',
    ],
    'delivery_cancelled' => [
        'subject' => 'Sie liefern :title nicht mehr',
        'body' => '<strong>:name</strong> braucht Ihre Lieferung von <strong>:title</strong> nicht mehr. Es wurden keine Zeitguthaben gesendet.',
        'bell' => ':name braucht Ihre Lieferung von „:title“ nicht mehr.',
    ],
    'ending_one' => [
        'subject' => 'Endet am :date: :title',
        'body' => '<strong>:title</strong> wird am <strong>:date</strong> vom Marktplatz genommen. Wenn Sie den Artikel noch haben, verlängern Sie das Inserat, damit es sichtbar bleibt.',
        'bell' => '„:title“ wird am :date vom Marktplatz genommen. Wenn Sie den Artikel noch haben, verlängern Sie das Inserat, damit es sichtbar bleibt.',
    ],
    'ending_many' => [
        'subject' => 'Einige Ihrer Marktplatz-Artikel enden bald',
        'body' => 'Diese Artikel werden bald vom Marktplatz genommen. Verlängern Sie die Inserate der Artikel, die Sie noch haben, damit sie sichtbar bleiben.',
        'bell' => 'Einige Ihrer Artikel werden bald vom Marktplatz genommen. Verlängern Sie die Inserate der Artikel, die Sie noch haben, damit sie sichtbar bleiben.',
    ],
    'ended_one' => [
        'subject' => 'Dieses Inserat ist abgelaufen: :title',
        'body' => '<strong>:title</strong> hat das Enddatum erreicht und ist nicht sichtbar. Wenn Sie den Artikel noch haben, verlängern Sie das Inserat, um ihn wieder anzubieten.',
        'bell' => '„:title“ hat das Enddatum erreicht und ist nicht sichtbar. Wenn Sie den Artikel noch haben, verlängern Sie das Inserat, um ihn wieder anzubieten.',
    ],
    'ended_many' => [
        'subject' => 'Einige Ihrer Marktplatz-Inserate sind abgelaufen',
        'body' => 'Diese Artikel haben ihr Enddatum erreicht und sind nicht sichtbar. Verlängern Sie die Inserate der Artikel, die Sie noch haben, um sie wieder anzubieten.',
        'bell' => 'Einige Ihrer Artikel haben ihr Enddatum erreicht und sind nicht sichtbar. Verlängern Sie die Inserate der Artikel, die Sie noch haben, um sie wieder anzubieten.',
    ],
    'see_items' => 'Ihre Artikel ansehen',
    'see_details' => 'Einzelheiten ansehen',
    'complete_purchase' => 'Kauf abschließen',
    'see_offers' => 'Ihre Angebote ansehen',
    'claim_instead_of_offer' => 'Dieser Artikel ist kostenlos. Reservieren Sie ihn, statt ein Angebot zu machen.',
];
