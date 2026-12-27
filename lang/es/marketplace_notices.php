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
        'subject' => 'Reservado para usted: :title',
        'body' => '<strong>:title</strong> está reservado para usted. Escriba a <strong>:name</strong> para acordar la recogida.',
        'bell' => '«:title» está reservado para usted. Escriba a :name para acordar la recogida.',
    ],
    'claimed_seller' => [
        'subject' => ':name ha reservado su artículo: :title',
        'body' => '<strong>:name</strong> ha reservado <strong>:title</strong>. Envíele un mensaje para acordar la recogida.',
        'bell' => ':name ha reservado «:title». Envíele un mensaje para acordar la recogida.',
    ],
    'handed_over_buyer' => [
        'subject' => '¿Ha recogido :title?',
        'body' => '<strong>:name</strong> indica que usted ha recogido <strong>:title</strong>. Si es así, márquelo como recogido. Si algo va mal, informe de un problema.',
        'bell' => ':name indica que usted ha recogido «:title». Márquelo como recogido o informe de un problema.',
    ],
    'claim_collected_seller' => [
        'subject' => ':title ya se ha recogido',
        'body' => '<strong>:name</strong> ha marcado <strong>:title</strong> como recogido. No tiene que hacer nada más.',
        'bell' => ':name ha marcado «:title» como recogido.',
    ],
    'collected_seller' => [
        'subject' => ':title ya se ha recogido',
        'body' => '<strong>:name</strong> ha marcado <strong>:title</strong> como recogido. El pedido se completará en 14 días, salvo que se informe de un problema.',
        'bell' => ':name ha marcado «:title» como recogido.',
    ],
    'claim_cancelled' => [
        'subject' => 'Reserva cancelada: :title',
        'body' => 'Se ha cancelado la reserva de <strong>:title</strong>.',
        'bell' => 'Se ha cancelado la reserva de «:title».',
    ],
    'claim_completed' => [
        'subject' => 'Todo listo: :title',
        'body' => '<strong>:title</strong> ya se ha entregado. No tiene que hacer nada más.',
        'bell' => '«:title» ya se ha entregado. No tiene que hacer nada más.',
    ],
    'collect_final_reminder' => [
        'subject' => 'Díganos qué ha pasado con :title',
        'body' => 'No sabemos si ha recogido <strong>:title</strong>. Si no tenemos noticias antes del <strong>:date</strong>, se considerará recogido. Si algo va mal, informe de un problema antes de esa fecha.',
        'bell' => '«:title» se considerará recogido el :date, salvo que informe de un problema.',
    ],
    'assumed_collected_buyer' => [
        'subject' => ':title se considera ahora recogido',
        'body' => 'No hemos tenido noticias suyas sobre <strong>:title</strong>, así que ahora se considera recogido. Se pagará al vendedor después del <strong>:date</strong>, salvo que informe antes de un problema.',
        'bell' => '«:title» se considera ahora recogido. Puede informar de un problema hasta el :date.',
    ],
    'assumed_collected_seller' => [
        'subject' => ':title se considera ahora recogido',
        'body' => 'El comprador no ha dicho si ha recogido <strong>:title</strong>, así que ahora se considera recogido. Recibirá el pago después del <strong>:date</strong>, salvo que el comprador informe antes de un problema.',
        'bell' => '«:title» se considera ahora recogido. Recibirá el pago después del :date si el comprador no informa de un problema.',
    ],
    'not_collected_seller' => [
        'subject' => '¿Se ha recogido :title?',
        'body' => '<strong>:title</strong> se pagó hace al menos una semana, pero no figura como recogido. Si el comprador ya lo tiene, márquelo como recogido. No podrá cobrar hasta entonces.',
        'bell' => '«:title» está pagado pero no figura como recogido. Si el comprador ya lo tiene, márquelo como recogido.',
    ],
    'delivery_offered' => [
        'subject' => ':name puede entregar :title',
        'body' => '<strong>:name</strong> se ofrece a entregar <strong>:title</strong>. Créditos de tiempo: <strong>:credits</strong>. Abra su pedido para responder.',
        'bell' => ':name se ofrece a entregar «:title». Abra su pedido para responder.',
    ],
    'delivery_accepted' => [
        'subject' => 'Se ha aceptado su oferta de entrega: :title',
        'body' => '<strong>:name</strong> ha aceptado su oferta de entregar <strong>:title</strong>. Envíele un mensaje para organizarlo. Créditos de tiempo: <strong>:credits</strong>.',
        'bell' => ':name ha aceptado su oferta de entregar «:title». Envíele un mensaje para organizarlo.',
    ],
    'delivery_withdrawn' => [
        'subject' => ':name ya no entrega :title',
        'body' => '<strong>:name</strong> ya no puede entregar <strong>:title</strong>. No se han enviado créditos de tiempo. Otros miembros pueden volver a ofrecerse.',
        'bell' => ':name ya no puede entregar «:title». Otros miembros pueden volver a ofrecerse.',
    ],
    'delivery_cancelled' => [
        'subject' => 'Usted ya no entrega :title',
        'body' => '<strong>:name</strong> ya no necesita que usted entregue <strong>:title</strong>. No se han enviado créditos de tiempo.',
        'bell' => ':name ya no necesita que usted entregue «:title».',
    ],
    'ending_one' => [
        'subject' => 'Termina el :date: :title',
        'body' => '<strong>:title</strong> dejará de mostrarse en el mercado el <strong>:date</strong>. Si todavía tiene el artículo, renueve el anuncio para que siga visible.',
        'bell' => '«:title» dejará de mostrarse en el mercado el :date. Si todavía tiene el artículo, renueve el anuncio para que siga visible.',
    ],
    'ending_many' => [
        'subject' => 'Algunos de sus artículos del mercado terminan pronto',
        'body' => 'Estos artículos dejarán de mostrarse pronto en el mercado. Renueve los que todavía tenga para que sigan visibles.',
        'bell' => 'Algunos de sus artículos dejarán de mostrarse pronto en el mercado. Renueve los que todavía tenga para que sigan visibles.',
    ],
    'ended_one' => [
        'subject' => 'Este anuncio ha terminado: :title',
        'body' => '<strong>:title</strong> ha llegado a su fecha de fin y no está visible. Si todavía tiene el artículo, renueve el anuncio para volver a mostrarlo.',
        'bell' => '«:title» ha llegado a su fecha de fin y no está visible. Si todavía tiene el artículo, renueve el anuncio para volver a mostrarlo.',
    ],
    'ended_many' => [
        'subject' => 'Algunos de sus anuncios del mercado han terminado',
        'body' => 'Estos artículos han llegado a su fecha de fin y no están visibles. Renueve los que todavía tenga para volver a mostrarlos.',
        'bell' => 'Algunos de sus artículos han llegado a su fecha de fin y no están visibles. Renueve los que todavía tenga para volver a mostrarlos.',
    ],
    'see_items' => 'Ver sus artículos',
    'see_details' => 'Ver los detalles',
    'complete_purchase' => 'Completar la compra',
    'see_offers' => 'Ver sus ofertas',
    'claim_instead_of_offer' => 'Este artículo es gratis. Resérvelo en lugar de hacer una oferta.',
];
