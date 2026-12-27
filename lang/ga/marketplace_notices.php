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
        'subject' => 'In áirithe duitse: :title',
        'body' => 'Tá <strong>:title</strong> in áirithe duitse. Seol teachtaireacht chuig <strong>:name</strong> chun an bailiú a shocrú.',
        'bell' => 'Tá “:title” in áirithe duitse. Seol teachtaireacht chuig :name chun an bailiú a shocrú.',
    ],
    'claimed_seller' => [
        'subject' => 'Tá d’earra curtha in áirithe ag :name: :title',
        'body' => 'Tá <strong>:title</strong> curtha in áirithe ag <strong>:name</strong>. Seol teachtaireacht chun an bailiú a shocrú.',
        'bell' => 'Tá “:title” curtha in áirithe ag :name. Seol teachtaireacht chun an bailiú a shocrú.',
    ],
    'handed_over_buyer' => [
        'subject' => 'Ar bhailigh tú :title?',
        'body' => 'Deir <strong>:name</strong> gur bhailigh tú <strong>:title</strong>. Má tá sé agat, marcáil é mar bhailithe. Má tá rud éigin cearr, tuairiscigh fadhb.',
        'bell' => 'Deir :name gur bhailigh tú “:title”. Marcáil é mar bhailithe, nó tuairiscigh fadhb.',
    ],
    'claim_collected_seller' => [
        'subject' => 'Bailíodh :title',
        'body' => 'Tá <strong>:title</strong> marcáilte mar bhailithe ag <strong>:name</strong>. Níl aon rud eile le déanamh agat.',
        'bell' => 'Tá “:title” marcáilte mar bhailithe ag :name.',
    ],
    'collected_seller' => [
        'subject' => 'Bailíodh :title',
        'body' => 'Tá <strong>:title</strong> marcáilte mar bhailithe ag <strong>:name</strong>. Críochnófar an t-ordú i gceann 14 lá mura dtuairisceofar fadhb.',
        'bell' => 'Tá “:title” marcáilte mar bhailithe ag :name.',
    ],
    'claim_cancelled' => [
        'subject' => 'Áirithint curtha ar ceal: :title',
        'body' => 'Cuireadh an áirithint ar <strong>:title</strong> ar ceal.',
        'bell' => 'Cuireadh an áirithint ar “:title” ar ceal.',
    ],
    'claim_completed' => [
        'subject' => 'Gach rud déanta: :title',
        'body' => 'Tugadh <strong>:title</strong> ar láimh. Níl aon rud eile le déanamh agat.',
        'bell' => 'Tugadh “:title” ar láimh. Níl aon rud eile le déanamh agat.',
    ],
    'collect_final_reminder' => [
        'subject' => 'Inis dúinn faoi :title',
        'body' => 'Níor chualamar ar bhailigh tú <strong>:title</strong>. Mura gcloisfimid aon rud faoin <strong>:date</strong>, glacfar leis gur bailíodh é. Má tá rud éigin cearr, tuairiscigh fadhb roimhe sin.',
        'bell' => 'Glacfar leis gur bailíodh “:title” ar :date mura dtuairisceoidh tú fadhb.',
    ],
    'assumed_collected_buyer' => [
        'subject' => 'Glactar leis anois gur bailíodh :title',
        'body' => 'Níor chualamar uait faoi <strong>:title</strong>, mar sin glactar leis anois gur bailíodh é. Íocfar an díoltóir tar éis <strong>:date</strong> mura dtuairisceoidh tú fadhb roimhe sin.',
        'bell' => 'Glactar leis anois gur bailíodh “:title”. Is féidir leat fadhb a thuairisciú go dtí :date.',
    ],
    'assumed_collected_seller' => [
        'subject' => 'Glactar leis anois gur bailíodh :title',
        'body' => 'Ní dúirt an ceannaitheoir ar bhailigh siad <strong>:title</strong>, mar sin glactar leis anois gur bailíodh é. Íocfar thú tar éis <strong>:date</strong> mura dtuairisceoidh an ceannaitheoir fadhb roimhe sin.',
        'bell' => 'Glactar leis anois gur bailíodh “:title”. Íocfar thú tar éis :date mura dtuairisceoidh an ceannaitheoir fadhb.',
    ],
    'not_collected_seller' => [
        'subject' => 'Ar bailíodh :title?',
        'body' => 'Íocadh as <strong>:title</strong> seachtain ó shin ar a laghad, ach níl sé marcáilte mar bhailithe. Má tá sé ag an gceannaitheoir, marcáil é mar bhailithe. Ní féidir thú a íoc go dtí sin.',
        'bell' => 'Tá “:title” íoctha ach níl sé marcáilte mar bhailithe. Má tá sé ag an gceannaitheoir, marcáil é mar bhailithe.',
    ],
    'delivery_offered' => [
        'subject' => 'Is féidir le :name :title a sheachadadh',
        'body' => 'Thairg <strong>:name</strong> <strong>:title</strong> a sheachadadh. Creidmheasanna ama: <strong>:credits</strong>. Oscail d’ordú chun freagra a thabhairt.',
        'bell' => 'Thairg :name “:title” a sheachadadh. Oscail d’ordú chun freagra a thabhairt.',
    ],
    'delivery_accepted' => [
        'subject' => 'Glacadh le do thairiscint seachadta: :title',
        'body' => 'Ghlac <strong>:name</strong> le do thairiscint <strong>:title</strong> a sheachadadh. Seol teachtaireacht chun é a shocrú. Creidmheasanna ama: <strong>:credits</strong>.',
        'bell' => 'Ghlac :name le do thairiscint “:title” a sheachadadh. Seol teachtaireacht chun é a shocrú.',
    ],
    'delivery_withdrawn' => [
        'subject' => 'Níl :name ag seachadadh :title a thuilleadh',
        'body' => 'Ní féidir le <strong>:name</strong> <strong>:title</strong> a sheachadadh a thuilleadh. Níor seoladh aon chreidmheasanna ama. Is féidir le baill eile tairiscint a dhéanamh arís.',
        'bell' => 'Ní féidir le :name “:title” a sheachadadh a thuilleadh. Is féidir le baill eile tairiscint a dhéanamh arís.',
    ],
    'delivery_cancelled' => [
        'subject' => 'Níl tú ag seachadadh :title a thuilleadh',
        'body' => 'Ní gá do <strong>:name</strong> go seachadfá <strong>:title</strong> a thuilleadh. Níor seoladh aon chreidmheasanna ama.',
        'bell' => 'Ní gá do :name go seachadfá “:title” a thuilleadh.',
    ],
    'ending_one' => [
        'subject' => 'Ag críochnú ar :date: :title',
        'body' => 'Bainfear <strong>:title</strong> den mhargadh ar <strong>:date</strong>. Má tá an t-earra agat fós, athnuaigh an liostú chun é a choinneáil ar taispeáint.',
        'bell' => 'Bainfear “:title” den mhargadh ar :date. Má tá an t-earra agat fós, athnuaigh an liostú chun é a choinneáil ar taispeáint.',
    ],
    'ending_many' => [
        'subject' => 'Tá cuid de d\'earraí ar an margadh ag críochnú go luath',
        'body' => 'Bainfear na hearraí seo den mhargadh go luath. Athnuaigh na cinn atá agat fós chun iad a choinneáil ar taispeáint.',
        'bell' => 'Bainfear cuid de d\'earraí den mhargadh go luath. Athnuaigh na cinn atá agat fós chun iad a choinneáil ar taispeáint.',
    ],
    'ended_one' => [
        'subject' => 'Tá an liostú seo críochnaithe: :title',
        'body' => 'Tá dáta deiridh <strong>:title</strong> tagtha agus níl sé ar taispeáint. Má tá an t-earra agat fós, athnuaigh an liostú chun é a chur ar ais.',
        'bell' => 'Tá dáta deiridh “:title” tagtha agus níl sé ar taispeáint. Má tá an t-earra agat fós, athnuaigh an liostú chun é a chur ar ais.',
    ],
    'ended_many' => [
        'subject' => 'Tá cuid de do liostuithe ar an margadh críochnaithe',
        'body' => 'Tá dáta deiridh na n-earraí seo tagtha agus níl siad ar taispeáint. Athnuaigh na cinn atá agat fós chun iad a chur ar ais.',
        'bell' => 'Tá a ndáta deiridh sroichte ag cuid de d\'earraí agus níl siad ar taispeáint. Athnuaigh na cinn atá agat fós chun iad a chur ar ais.',
    ],
    'see_items' => 'Féach ar d\'earraí',
    'see_details' => 'Féach ar na sonraí',
    'complete_purchase' => 'Críochnaigh do cheannach',
    'see_offers' => 'Féach ar do thairiscintí',
    'claim_instead_of_offer' => 'Tá an t-earra seo saor in aisce. Cuir in áirithe é in áit tairiscint a dhéanamh.',
];
