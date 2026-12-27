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
        'subject' => 'Riservato per lei: :title',
        'body' => '<strong>:title</strong> è riservato per lei. Scriva a <strong>:name</strong> per concordare il ritiro.',
        'bell' => '«:title» è riservato per lei. Scriva a :name per concordare il ritiro.',
    ],
    'claimed_seller' => [
        'subject' => ':name ha prenotato il suo oggetto: :title',
        'body' => '<strong>:name</strong> ha prenotato <strong>:title</strong>. Invii un messaggio per concordare il ritiro.',
        'bell' => ':name ha prenotato «:title». Invii un messaggio per concordare il ritiro.',
    ],
    'handed_over_buyer' => [
        'subject' => 'Ha ritirato :title?',
        'body' => '<strong>:name</strong> indica che lei ha ritirato <strong>:title</strong>. Se è così, lo segni come ritirato. Se qualcosa non va, segnali un problema.',
        'bell' => ':name indica che lei ha ritirato «:title». Lo segni come ritirato o segnali un problema.',
    ],
    'claim_collected_seller' => [
        'subject' => ':title è stato ritirato',
        'body' => '<strong>:name</strong> ha segnato <strong>:title</strong> come ritirato. Non deve fare altro.',
        'bell' => ':name ha segnato «:title» come ritirato.',
    ],
    'collected_seller' => [
        'subject' => ':title è stato ritirato',
        'body' => '<strong>:name</strong> ha segnato <strong>:title</strong> come ritirato. L\'ordine sarà completato tra 14 giorni, a meno che non venga segnalato un problema.',
        'bell' => ':name ha segnato «:title» come ritirato.',
    ],
    'claim_cancelled' => [
        'subject' => 'Prenotazione annullata: :title',
        'body' => 'La prenotazione di <strong>:title</strong> è stata annullata.',
        'bell' => 'La prenotazione di «:title» è stata annullata.',
    ],
    'claim_completed' => [
        'subject' => 'Tutto fatto: :title',
        'body' => '<strong>:title</strong> è stato consegnato. Non deve fare altro.',
        'bell' => '«:title» è stato consegnato. Non deve fare altro.',
    ],
    'collect_final_reminder' => [
        'subject' => 'Ci faccia sapere di :title',
        'body' => 'Non sappiamo se ha ritirato <strong>:title</strong>. Se non avremo notizie entro il <strong>:date</strong>, sarà considerato ritirato. Se qualcosa non va, segnali un problema prima di quella data.',
        'bell' => '«:title» sarà considerato ritirato il :date, a meno che lei non segnali un problema.',
    ],
    'assumed_collected_buyer' => [
        'subject' => ':title è ora considerato ritirato',
        'body' => 'Non abbiamo ricevuto sue notizie su <strong>:title</strong>, quindi ora è considerato ritirato. Il venditore sarà pagato dopo il <strong>:date</strong>, a meno che lei non segnali prima un problema.',
        'bell' => '«:title» è ora considerato ritirato. Può segnalare un problema fino al :date.',
    ],
    'assumed_collected_seller' => [
        'subject' => ':title è ora considerato ritirato',
        'body' => 'L\'acquirente non ha detto se ha ritirato <strong>:title</strong>, quindi ora è considerato ritirato. Riceverà il pagamento dopo il <strong>:date</strong>, a meno che l\'acquirente non segnali prima un problema.',
        'bell' => '«:title» è ora considerato ritirato. Riceverà il pagamento dopo il :date, a meno che l\'acquirente non segnali un problema.',
    ],
    'not_collected_seller' => [
        'subject' => ':title è stato ritirato?',
        'body' => '<strong>:title</strong> è stato pagato da almeno una settimana, ma non risulta ritirato. Se l\'acquirente lo ha già, lo segni come ritirato. Non potrà essere pagato fino ad allora.',
        'bell' => '«:title» è pagato ma non risulta ritirato. Se l\'acquirente lo ha già, lo segni come ritirato.',
    ],
    'delivery_offered' => [
        'subject' => ':name può consegnare :title',
        'body' => '<strong>:name</strong> si offre di consegnare <strong>:title</strong>. Crediti di tempo: <strong>:credits</strong>. Apra il suo ordine per rispondere.',
        'bell' => ':name si offre di consegnare «:title». Apra il suo ordine per rispondere.',
    ],
    'delivery_accepted' => [
        'subject' => 'La sua offerta di consegna è stata accettata: :title',
        'body' => '<strong>:name</strong> ha accettato la sua offerta di consegnare <strong>:title</strong>. Invii un messaggio per organizzarsi. Crediti di tempo: <strong>:credits</strong>.',
        'bell' => ':name ha accettato la sua offerta di consegnare «:title». Invii un messaggio per organizzarsi.',
    ],
    'delivery_withdrawn' => [
        'subject' => ':name non consegna più :title',
        'body' => '<strong>:name</strong> non può più consegnare <strong>:title</strong>. Nessun credito di tempo è stato inviato. Altri membri possono offrirsi di nuovo.',
        'bell' => ':name non può più consegnare «:title». Altri membri possono offrirsi di nuovo.',
    ],
    'delivery_cancelled' => [
        'subject' => 'Lei non consegna più :title',
        'body' => '<strong>:name</strong> non ha più bisogno che lei consegni <strong>:title</strong>. Nessun credito di tempo è stato inviato.',
        'bell' => ':name non ha più bisogno che lei consegni «:title».',
    ],
    'ending_one' => [
        'subject' => 'Termina in data :date: :title',
        'body' => 'L\'inserzione <strong>:title</strong> terminerà in data <strong>:date</strong> e non sarà più visibile nel mercato. Se ha ancora l\'oggetto, la rinnovi per mantenerla visibile.',
        'bell' => 'L\'inserzione «:title» terminerà in data :date e non sarà più visibile nel mercato. Se ha ancora l\'oggetto, la rinnovi per mantenerla visibile.',
    ],
    'ending_many' => [
        'subject' => 'Alcuni dei suoi oggetti nel mercato terminano presto',
        'body' => 'Questi oggetti presto non saranno più visibili nel mercato. Rinnovi quelli che ha ancora per mantenerli visibili.',
        'bell' => 'Alcuni dei suoi oggetti presto non saranno più visibili nel mercato. Rinnovi quelli che ha ancora per mantenerli visibili.',
    ],
    'ended_one' => [
        'subject' => 'Questa inserzione è terminata: :title',
        'body' => 'L\'inserzione <strong>:title</strong> ha raggiunto la data di fine e non è visibile. Se ha ancora l\'oggetto, la rinnovi per pubblicarla di nuovo.',
        'bell' => 'L\'inserzione «:title» ha raggiunto la data di fine e non è visibile. Se ha ancora l\'oggetto, la rinnovi per pubblicarla di nuovo.',
    ],
    'ended_many' => [
        'subject' => 'Alcune delle sue inserzioni sono terminate',
        'body' => 'Questi oggetti hanno raggiunto la data di fine e non sono visibili. Rinnovi quelli che ha ancora per pubblicarli di nuovo.',
        'bell' => 'Alcuni dei suoi oggetti hanno raggiunto la data di fine e non sono visibili. Rinnovi quelli che ha ancora per pubblicarli di nuovo.',
    ],
    'see_items' => 'Veda i suoi oggetti',
    'see_details' => 'Vedi i dettagli',
    'complete_purchase' => 'Completa l\'acquisto',
    'see_offers' => 'Veda le sue offerte',
    'claim_instead_of_offer' => 'Questo oggetto è gratuito. Lo prenoti invece di fare un\'offerta.',
];
