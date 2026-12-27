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
        'subject' => 'Réservé pour vous : :title',
        'body' => '<strong>:title</strong> est réservé pour vous. Écrivez à <strong>:name</strong> pour convenir du retrait.',
        'bell' => '« :title » est réservé pour vous. Écrivez à :name pour convenir du retrait.',
    ],
    'claimed_seller' => [
        'subject' => ':name a réservé votre objet : :title',
        'body' => '<strong>:name</strong> a réservé <strong>:title</strong>. Envoyez-lui un message pour convenir du retrait.',
        'bell' => ':name a réservé « :title ». Envoyez-lui un message pour convenir du retrait.',
    ],
    'handed_over_buyer' => [
        'subject' => 'Avez-vous récupéré :title ?',
        'body' => '<strong>:name</strong> indique que vous avez récupéré <strong>:title</strong>. Si c\'est le cas, indiquez que l\'objet est récupéré. Si quelque chose ne va pas, signalez un problème.',
        'bell' => ':name indique que vous avez récupéré « :title ». Indiquez que l\'objet est récupéré ou signalez un problème.',
    ],
    'claim_collected_seller' => [
        'subject' => ':title a été récupéré',
        'body' => '<strong>:name</strong> a indiqué avoir récupéré <strong>:title</strong>. Vous n\'avez rien d\'autre à faire.',
        'bell' => ':name a indiqué avoir récupéré « :title ».',
    ],
    'collected_seller' => [
        'subject' => ':title a été récupéré',
        'body' => '<strong>:name</strong> a indiqué avoir récupéré <strong>:title</strong>. La commande sera terminée dans 14 jours, sauf si un problème est signalé.',
        'bell' => ':name a indiqué avoir récupéré « :title ».',
    ],
    'claim_cancelled' => [
        'subject' => 'Réservation annulée : :title',
        'body' => 'La réservation de <strong>:title</strong> a été annulée.',
        'bell' => 'La réservation de « :title » a été annulée.',
    ],
    'claim_completed' => [
        'subject' => 'C\'est terminé : :title',
        'body' => '<strong>:title</strong> a été remis. Vous n\'avez rien d\'autre à faire.',
        'bell' => '« :title » a été remis. Vous n\'avez rien d\'autre à faire.',
    ],
    'collect_final_reminder' => [
        'subject' => 'Donnez-nous des nouvelles de :title',
        'body' => 'Nous ne savons pas si vous avez récupéré <strong>:title</strong>. Sans nouvelles de votre part d\'ici le <strong>:date</strong>, l\'objet sera considéré comme récupéré. Si quelque chose ne va pas, signalez un problème avant cette date.',
        'bell' => '« :title » sera considéré comme récupéré le :date, sauf si vous signalez un problème.',
    ],
    'assumed_collected_buyer' => [
        'subject' => ':title est maintenant considéré comme récupéré',
        'body' => 'Sans nouvelles de votre part au sujet de <strong>:title</strong>, nous le considérons maintenant comme récupéré. Le vendeur sera payé après le <strong>:date</strong>, sauf si vous signalez un problème avant cette date.',
        'bell' => '« :title » est maintenant considéré comme récupéré. Vous pouvez signaler un problème jusqu\'au :date.',
    ],
    'assumed_collected_seller' => [
        'subject' => ':title est maintenant considéré comme récupéré',
        'body' => 'L\'acheteur n\'a pas indiqué s\'il a récupéré <strong>:title</strong>. L\'objet est donc maintenant considéré comme récupéré. Vous serez payé après le <strong>:date</strong>, sauf si l\'acheteur signale un problème avant cette date.',
        'bell' => '« :title » est maintenant considéré comme récupéré. Vous serez payé après le :date, sauf si l\'acheteur signale un problème.',
    ],
    'not_collected_seller' => [
        'subject' => ':title a-t-il été récupéré ?',
        'body' => '<strong>:title</strong> a été payé il y a au moins une semaine, mais n\'est pas indiqué comme récupéré. Si l\'acheteur l\'a reçu, indiquez que l\'objet est récupéré. Vous ne pourrez pas être payé avant.',
        'bell' => '« :title » est payé mais n\'est pas indiqué comme récupéré. Si l\'acheteur l\'a reçu, indiquez que l\'objet est récupéré.',
    ],
    'delivery_offered' => [
        'subject' => ':name peut livrer :title',
        'body' => '<strong>:name</strong> propose de livrer <strong>:title</strong>. Crédits-temps : <strong>:credits</strong>. Ouvrez votre commande pour répondre.',
        'bell' => ':name propose de livrer « :title ». Ouvrez votre commande pour répondre.',
    ],
    'delivery_accepted' => [
        'subject' => 'Votre proposition de livraison a été acceptée : :title',
        'body' => '<strong>:name</strong> a accepté votre proposition de livrer <strong>:title</strong>. Envoyez-lui un message pour vous organiser. Crédits-temps : <strong>:credits</strong>.',
        'bell' => ':name a accepté votre proposition de livrer « :title ». Envoyez-lui un message pour vous organiser.',
    ],
    'delivery_withdrawn' => [
        'subject' => ':name ne livre plus :title',
        'body' => '<strong>:name</strong> ne peut plus livrer <strong>:title</strong>. Aucun crédit-temps n’a été envoyé. D’autres membres peuvent à nouveau se proposer.',
        'bell' => ':name ne peut plus livrer « :title ». D’autres membres peuvent à nouveau se proposer.',
    ],
    'delivery_cancelled' => [
        'subject' => 'Vous ne livrez plus :title',
        'body' => '<strong>:name</strong> n’a plus besoin que vous livriez <strong>:title</strong>. Aucun crédit-temps n’a été envoyé.',
        'bell' => ':name n’a plus besoin que vous livriez « :title ».',
    ],
    'ending_one' => [
        'subject' => 'Se termine le :date : :title',
        'body' => '<strong>:title</strong> sera retiré de la place de marché le <strong>:date</strong>. Si vous avez toujours cet objet, renouvelez l\'annonce pour qu\'elle reste visible.',
        'bell' => '« :title » sera retiré de la place de marché le :date. Si vous avez toujours cet objet, renouvelez l\'annonce pour qu\'elle reste visible.',
    ],
    'ending_many' => [
        'subject' => 'Certaines de vos annonces se terminent bientôt',
        'body' => 'Ces objets seront bientôt retirés de la place de marché. Renouvelez les annonces de ceux que vous avez toujours pour qu\'elles restent visibles.',
        'bell' => 'Certains de vos objets seront bientôt retirés de la place de marché. Renouvelez les annonces de ceux que vous avez toujours pour qu\'elles restent visibles.',
    ],
    'ended_one' => [
        'subject' => 'Cette annonce est terminée : :title',
        'body' => 'L\'annonce <strong>:title</strong> est arrivée à sa date de fin et n\'est pas visible. Si vous avez toujours cet objet, renouvelez-la pour la remettre en ligne.',
        'bell' => 'L\'annonce « :title » est arrivée à sa date de fin et n\'est pas visible. Si vous avez toujours cet objet, renouvelez-la pour la remettre en ligne.',
    ],
    'ended_many' => [
        'subject' => 'Certaines de vos annonces sont terminées',
        'body' => 'Ces annonces sont arrivées à leur date de fin et ne sont pas visibles. Renouvelez celles des objets que vous avez toujours pour les remettre en ligne.',
        'bell' => 'Certaines de vos annonces sont arrivées à leur date de fin et ne sont pas visibles. Renouvelez celles des objets que vous avez toujours pour les remettre en ligne.',
    ],
    'see_items' => 'Voir vos objets',
    'see_details' => 'Voir les détails',
    'complete_purchase' => 'Terminer votre achat',
    'see_offers' => 'Voir vos offres',
    'claim_instead_of_offer' => 'Cet objet est gratuit. Réservez-le au lieu de faire une offre.',
];
