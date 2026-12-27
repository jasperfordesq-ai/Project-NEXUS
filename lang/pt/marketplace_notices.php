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
        'subject' => 'Reservado para si: :title',
        'body' => '<strong>:title</strong> está reservado para si. Envie uma mensagem a <strong>:name</strong> para combinar a recolha.',
        'bell' => '“:title” está reservado para si. Envie uma mensagem a :name para combinar a recolha.',
    ],
    'claimed_seller' => [
        'subject' => ':name reservou o seu artigo: :title',
        'body' => '<strong>:name</strong> reservou <strong>:title</strong>. Envie-lhe uma mensagem para combinar a recolha.',
        'bell' => ':name reservou “:title”. Envie-lhe uma mensagem para combinar a recolha.',
    ],
    'handed_over_buyer' => [
        'subject' => 'Já recolheu :title?',
        'body' => '<strong>:name</strong> indica que <strong>:title</strong> já foi recolhido por si. Se for verdade, marque o artigo como recolhido. Se algo estiver errado, comunique um problema.',
        'bell' => ':name indica que “:title” já foi recolhido por si. Marque o artigo como recolhido ou comunique um problema.',
    ],
    'claim_collected_seller' => [
        'subject' => ':title foi recolhido',
        'body' => '<strong>:name</strong> marcou <strong>:title</strong> como recolhido. Não precisa de fazer mais nada.',
        'bell' => ':name marcou “:title” como recolhido.',
    ],
    'collected_seller' => [
        'subject' => ':title foi recolhido',
        'body' => '<strong>:name</strong> marcou <strong>:title</strong> como recolhido. A encomenda ficará concluída dentro de 14 dias, a menos que seja comunicado um problema.',
        'bell' => ':name marcou “:title” como recolhido.',
    ],
    'claim_cancelled' => [
        'subject' => 'Reserva cancelada: :title',
        'body' => 'A reserva de <strong>:title</strong> foi cancelada.',
        'bell' => 'A reserva de “:title” foi cancelada.',
    ],
    'claim_completed' => [
        'subject' => 'Tudo concluído: :title',
        'body' => '<strong>:title</strong> foi entregue. Não precisa de fazer mais nada.',
        'bell' => '“:title” foi entregue. Não precisa de fazer mais nada.',
    ],
    'collect_final_reminder' => [
        'subject' => 'Diga-nos o que se passou com :title',
        'body' => 'Não sabemos se já recolheu <strong>:title</strong>. Se não tivermos notícias até <strong>:date</strong>, será considerado recolhido. Se algo estiver errado, comunique um problema antes dessa data.',
        'bell' => '“:title” será considerado recolhido em :date, a menos que comunique um problema.',
    ],
    'assumed_collected_buyer' => [
        'subject' => ':title é agora considerado recolhido',
        'body' => 'Não tivemos notícias suas sobre <strong>:title</strong>, por isso é agora considerado recolhido. O vendedor será pago depois de <strong>:date</strong>, a menos que comunique um problema antes disso.',
        'bell' => '“:title” é agora considerado recolhido. Pode comunicar um problema até :date.',
    ],
    'assumed_collected_seller' => [
        'subject' => ':title é agora considerado recolhido',
        'body' => 'O comprador não disse se recolheu <strong>:title</strong>, por isso é agora considerado recolhido. Receberá o pagamento depois de <strong>:date</strong>, a menos que o comprador comunique um problema antes disso.',
        'bell' => '“:title” é agora considerado recolhido. Receberá o pagamento depois de :date, a menos que o comprador comunique um problema.',
    ],
    'not_collected_seller' => [
        'subject' => ':title já foi recolhido?',
        'body' => '<strong>:title</strong> foi pago há pelo menos uma semana, mas não está marcado como recolhido. Se o comprador já o tem, marque-o como recolhido. Até lá, não pode ser pago.',
        'bell' => '“:title” está pago, mas não está marcado como recolhido. Se o comprador já o tem, marque-o como recolhido.',
    ],
    'delivery_offered' => [
        'subject' => ':name pode entregar :title',
        'body' => '<strong>:name</strong> oferece-se para entregar <strong>:title</strong>. Créditos de tempo: <strong>:credits</strong>. Abra a sua encomenda para responder.',
        'bell' => ':name oferece-se para entregar “:title”. Abra a sua encomenda para responder.',
    ],
    'delivery_accepted' => [
        'subject' => 'A sua oferta de entrega foi aceite: :title',
        'body' => '<strong>:name</strong> aceitou a sua oferta para entregar <strong>:title</strong>. Envie-lhe uma mensagem para combinar. Créditos de tempo: <strong>:credits</strong>.',
        'bell' => ':name aceitou a sua oferta para entregar “:title”. Envie-lhe uma mensagem para combinar.',
    ],
    'delivery_withdrawn' => [
        'subject' => ':name já não entrega :title',
        'body' => '<strong>:name</strong> já não pode entregar <strong>:title</strong>. Não foram enviados créditos de tempo. Outros membros podem voltar a oferecer-se.',
        'bell' => ':name já não pode entregar “:title”. Outros membros podem voltar a oferecer-se.',
    ],
    'delivery_cancelled' => [
        'subject' => 'Já não vai entregar :title',
        'body' => '<strong>:name</strong> já não precisa que entregue <strong>:title</strong>. Não foram enviados créditos de tempo.',
        'bell' => ':name já não precisa que entregue “:title”.',
    ],
    'ending_one' => [
        'subject' => 'Termina em :date: :title',
        'body' => '<strong>:title</strong> deixará de aparecer no mercado em <strong>:date</strong>. Se ainda tiver o artigo, renove o anúncio para o manter visível.',
        'bell' => '“:title” deixará de aparecer no mercado em :date. Se ainda tiver o artigo, renove o anúncio para o manter visível.',
    ],
    'ending_many' => [
        'subject' => 'Alguns dos seus artigos no mercado terminam em breve',
        'body' => 'Estes artigos deixarão de aparecer no mercado em breve. Renove os que ainda tiver para os manter visíveis.',
        'bell' => 'Alguns dos seus artigos deixarão de aparecer no mercado em breve. Renove os que ainda tiver para os manter visíveis.',
    ],
    'ended_one' => [
        'subject' => 'Este anúncio terminou: :title',
        'body' => '<strong>:title</strong> chegou à data de fim e não está visível. Se ainda tiver o artigo, renove o anúncio para voltar a mostrá-lo.',
        'bell' => '“:title” chegou à data de fim e não está visível. Se ainda tiver o artigo, renove o anúncio para voltar a mostrá-lo.',
    ],
    'ended_many' => [
        'subject' => 'Alguns dos seus anúncios no mercado terminaram',
        'body' => 'Estes artigos chegaram à data de fim e não estão visíveis. Renove os que ainda tiver para voltar a mostrá-los.',
        'bell' => 'Alguns dos seus artigos chegaram à data de fim e não estão visíveis. Renove os que ainda tiver para voltar a mostrá-los.',
    ],
    'see_items' => 'Ver os seus artigos',
    'see_details' => 'Ver os detalhes',
    'complete_purchase' => 'Concluir a compra',
    'see_offers' => 'Ver as suas ofertas',
    'claim_instead_of_offer' => 'Este artigo é gratuito. Reserve-o em vez de fazer uma oferta.',
];
