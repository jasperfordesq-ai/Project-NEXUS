<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

// Group exchange messages shown to members (hour splits, the community fund).
return [
    'problem' => [
        'split_type_invalid' => 'Roghnaigh ceann de na cúig chineál malartú grúpa.',
        'no_givers' => 'Cuir duine amháin ar a laghad leis atá ag tabhairt ama.',
        'no_receivers' => 'Cuir duine amháin ar a laghad leis atá ag fáil ama.',
        'hours_missing' => 'Tabhair líon uaireanta níos mó ná nialas do gach duine.',
        'earned_exceeds_paid' => 'Thuillfeadh na daoine atá ag tabhairt ama :earned uair an chloig, ach ní íocfadh na daoine atá ag freastal ach :paid. I gceardlann nó i rang, íocann gach duine a fhreastalaíonn as an am a fhaigheann siad, mar sin caithfidh siad an méid a thuilltear ar a laghad a íoc. Má tá roinnt daoine ag tabhairt a gcuid ama do dhuine amháin, roghnaigh “Foireann ag cabhrú le duine” ina ionad.',
        'unbalanced' => 'Caithfidh na huaireanta a thuilltear (:earned) a bheith mar an gcéanna leis na huaireanta a íoctar (:paid). Athraigh cuid de na huimhreacha ionas go mbeidh siad cothrom.',
        'too_many_participants' => 'Ní féidir níos mó ná :max duine a bheith i malartú grúpa.',
        'participant_unavailable' => 'Ní féidir le duine de na daoine seo páirt a ghlacadh faoi láthair. Bain amach an duine sin agus bain triail eile as.',
    ],
    // Shown to a coordinator deciding about an exchange.
    'approval' => [
        'changed' => 'D’athraigh an t-eagraí an malartú seo tar éis duit é a oscailt. Léigh arís é sula ndéanann tú cinneadh.',
        'not_waiting' => 'Níl an malartú seo ag fanacht le cinneadh. B’fhéidir go ndearna duine éigin cinneadh cheana, nó gur chealaigh an t-eagraí é.',
        'contact_not_allowed' => 'Níl cead ag beirt de na daoine sa mhalartú seo a bheith i dteagmháil lena chéile, mar sin ní féidir é a cheadú mar atá. Is féidir leat é a dhiúltú agus a rá leis an eagraí cad atá le hathrú.',
        'too_long' => 'Úsáid :max carachtar nó níos lú.',
    ],
    // Shown to someone taking part, or to the organiser.
    'decline' => [
        'organiser' => 'Is tusa atá ag eagrú an mhalartaithe seo, mar sin ní féidir leat diúltú dó. Is féidir leat é a chealú, nó tú féin a bhaint as.',
        'closed' => 'Tá an malartú seo críochnaithe nó cealaithe cheana.',
        'not_in' => 'Níl tú páirteach sa mhalartú seo.',
        'notice' => 'Imithe as an malartú seo tar éis diúltú dó: :names. Seiceáil na daoine agus na huaireanta sula dtéann sé ar aghaidh.',
    ],
    // Shown while an exchange is open. `effect` always follows `own`, `others` or both.
    'credits' => [
        'own' => 'Níl do dhóthain creidmheasanna ama agat fós chun do sciar a íoc.',
        'others' => 'Níl dóthain creidmheasanna ama acu fós chun a sciar a íoc: :names.',
        'effect' => 'Is féidir leis an malartú dul ar aghaidh fós, ach ní féidir é a chríochnú go dtí go mbeidh a ndóthain ag gach duine atá ag íoc.',
    ],
    'ledger' => [
        'to_fund' => 'Malartú grúpa “:title” — uaireanta fágtha chuig an gCiste Pobail',
    ],
    'fund' => [
        'description' => 'Uaireanta fágtha ón malartú grúpa “:title”',
    ],
    'start_changed' => 'Tá athrú tagtha ar an malartú seo ó d’oscail tú é. Seiceáil na daoine agus na huaireanta, agus ansin cuir tús leis.',
];
