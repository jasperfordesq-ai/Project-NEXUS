<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

return [
    'errors' => [
        'vetting_required' => 'Cette conversation est suspendue par une règle de protection de la communauté. Votre communauté doit avoir enregistré pour vous une confirmation :types à jour avant que vous puissiez écrire à ce membre. Demandez à votre coordinateur ou à l’équipe d’administration de la communauté d’enregistrer ce statut sous forme de métadonnées uniquement. N’envoyez et ne téléversez aucun document de vérification.',
        'vetting_required_title' => 'Vérification de protection nécessaire',
        'vetting_required_detail' => 'Ce membre ne peut être contacté pour ce type d’interaction que par des personnes dont la communauté a enregistré un statut :types à jour. Cet enregistrement contient uniquement des métadonnées ; aucun document ne doit être envoyé ou téléversé.',
        'vetting_required_action' => 'Ouvrir l\'aide',
        'contact_restricted' => 'Ce membre ne peut être contacté que par l\'intermédiaire d\'un coordinateur. Rien n\'a été envoyé. Vous pouvez demander à un coordinateur de vous mettre en contact.',
        'contact_restricted_title' => 'Contact via un coordinateur',
        'contact_restricted_detail' => 'Le contact avec ce membre est organisé par l\'intermédiaire d\'un coordinateur. Vous pouvez demander à un coordinateur de vous mettre en contact.',
        'contact_via_coordinator' => 'En raison du choix de sécurité que vous avez fait, vous ne pouvez contacter que les coordinateurs et les membres dont cette communauté a enregistré la vérification. Rien n\'a été envoyé. Un coordinateur peut vous aider à entrer en contact.',
        'contact_via_coordinator_title' => 'Vous pouvez contacter les coordinateurs et les membres vérifiés',
        'contact_via_coordinator_detail' => 'En raison du choix de sécurité que vous avez fait, vous pouvez contacter les coordinateurs et les membres dont cette communauté a enregistré la vérification. Demandez à un coordinateur si vous souhaitez de l’aide pour contacter ce membre.',
        'contact_restricted_action' => 'Ouvrir l\'aide',
        'coordination_not_required' => 'Le contact direct avec ce membre est actuellement disponible — vous n\'avez pas besoin d\'un coordinateur pour l\'organiser. Veuillez actualiser la page et réessayer d\'envoyer un message.',
        'coordination_request_failed' => 'Nous n\'avons pas pu envoyer votre demande au coordinateur pour le moment. Veuillez réessayer dans quelques instants.',
        'vetting_check_failed' => 'Nous n\'avons pas pu confirmer votre statut de vérification pour le moment. Veuillez réessayer dans quelques instants.',
        'policy_unavailable' => 'Nous ne pouvons pas confirmer la politique de protection de la communauté pour le moment. Aucun message n\'a été envoyé. Veuillez réessayer sous peu.',
        'blocked_interaction' => 'Vous ne pouvez pas interagir avec ce membre.',
        'interaction_not_allowed' => 'La politique de protection de la communauté du destinataire ne permet pas cette interaction directe. Demandez de l’aide à un coordinateur.',
        'policy_unavailable_title' => 'Contrôle de protection temporairement indisponible',
        'policy_unavailable_detail' => 'Le projet NEXUS n\'a pas pu évaluer en toute sécurité la politique de contact, cette interaction a donc été suspendue.',
        'policy_unavailable_action' => 'Revérifier',
        'listing_role_confirmation_required' => 'Cette annonce nécessite une décision Enhanced DBS distincte, confirmée par la communauté, pour ce rôle. Une confirmation de contact par messagerie ne satisfait pas aux exigences de protection propres à ce rôle.',
        'listing_role_feature_unavailable' => 'La vérification du casier judiciaire propre à un rôle ne peut pas encore être activée ici. La confirmation de contact par messagerie n\'est volontairement pas réutilisée comme autorisation pour un rôle.',
        'compliance_policy_unavailable' => 'Nous ne pouvons pas confirmer avec certitude les exigences de protection pour cette annonce pour le moment. Veuillez réessayer plus tard ou contacter votre coordinateur.',
        'statement_required' => 'Une déclaration de protection de l\'enfance au format PDF est requise avant de pouvoir déclarer que cette communauté travaille avec des enfants ou des adultes vulnérables. Veuillez en téléverser une pour continuer.',
        'invalid_file' => 'Le fichier téléversé n\'a pas pu être lu. Veuillez réessayer avec un PDF valide.',
        'pdf_required' => 'La déclaration de protection doit être un fichier PDF.',
        'file_too_large' => 'Le fichier de la déclaration de protection est trop volumineux. La taille maximale est de 10 Mo.',
        'storage_failed' => 'Nous n\'avons pas pu enregistrer le fichier téléversé. Veuillez réessayer.',
        'statement_missing' => 'Aucune déclaration de protection n\'est enregistrée pour cette communauté.',
        'file_missing' => 'Le fichier de la déclaration de protection est introuvable sur le serveur. Veuillez le téléverser à nouveau.',
        'revoke_failed' => 'Nous n\'avons pas pu révoquer cette préférence. Elle a peut-être déjà été révoquée.',
    ],
    'vetting_types' => [
        'dbs_basic' => 'DBS de base',
        'dbs_standard' => 'DBS de niveau standard',
        'dbs_enhanced' => 'DBS Enhanced',
        'garda_vetting' => 'Vérification Garda',
        'access_ni' => 'AccessNI (Irlande du Nord)',
        'pvg_scotland' => 'PVG Ecosse',
        'international' => 'Vérification des antécédents internationaux',
        'other' => 'Autre contrôle de vérification',
        'uk_safeguarding_clearance' => 'Habilitation de protection (Royaume-Uni)',
    ],
    'jurisdictions' => [
        'unconfigured' => 'Juridiction de protection non configurée',
        'united_kingdom' => 'Royaume-Uni — ensemble de politiques nationales',
        'england_wales' => 'Angleterre et Pays de Galles',
        'scotland' => 'Écosse',
        'northern_ireland' => 'Irlande du Nord',
        'ireland' => 'République d\'Irlande',
        'custom' => 'Juridiction personnalisée',
    ],
    'attestations' => [
        'dbs_enhanced' => 'DBS amélioré confirmé pour un contact protégé avec les membres',
        'pvg_scotland' => 'Statut PVG confirmé pour le contact des membres protégés',
        'access_ni' => 'Statut AccessNI confirmé pour les contacts de membres protégés',
        'garda_vetting' => 'Garda Vetting confirmé pour un contact protégé avec les membres',
        'uk_safeguarding_clearance' => 'Habilitation de protection (Royaume-Uni) confirmée pour le contact avec des membres protégés',
    ],
    'confirmation' => [
        'title' => 'Vos préférences de protection ont été enregistrées',
        'intro' => 'Merci d\'avoir partagé cela. Voici un résumé de ce que vous avez choisi, qui peut le voir et ce qui s\'active en conséquence.',
        'your_selections' => 'Vos sélections',
        'no_selections' => 'Vous n\'avez sélectionné aucune option de protection.',
        'who_can_see_heading' => 'Qui peut voir ça',
        'who_can_see_body' => 'Seuls les coordinateurs et administrateurs de communauté peuvent voir ces préférences. Les autres membres ne le peuvent pas. Tous les accès sont enregistrés.',
        'what_activates_heading' => 'Ce qui s\'active en conséquence',
        'activation_broker_review' => 'Un coordinateur examinera et approuvera les correspondances ou les échanges protégés lorsque la préférence choisie l\'exige. Cela ne lui donne pas accès au contenu des messages.',
        'activation_match_approval' => 'Un coordinateur approuvera les correspondances vous concernant avant qu’elles ne soient suggérées à l’autre membre.',
        'activation_discovery_hidden' => 'Les membres dont la vérification n\'a pas été enregistrée par cette communauté ne peuvent pas vous envoyer de messages, vous répondre, vous envoyer des crédits temps ou démarrer un échange avec vous.',
        'activation_notification' => 'Un coordinateur a été informé et vous contactera pour discuter de la manière dont nous pouvons vous aider.',
        'activation_none' => 'Aucune protection automatique ne s\'active à partir de ces sélections. Vos préférences sont enregistrées pour la connaissance du coordinateur.',
        'revoke_heading' => 'Comment les modifier ou les révoquer à tout moment',
        'revoke_body' => 'Vous pouvez consulter ou révoquer n\'importe laquelle de ces préférences à tout moment à partir des paramètres de votre profil. Vous n\'avez pas besoin de demander à un administrateur de le faire.',
        'revoke_cta' => 'Accéder aux paramètres de protection',
        'continue_cta' => 'Continuer',
    ],
    'settings' => [
        'page_title' => 'Préférences de protection',
        'intro' => 'Vérifiez ou révoquez les préférences de protection que vous avez définies lors de l\'intégration. Vos coordinateurs peuvent les voir, mais les autres membres ne le peuvent pas.',
        'no_preferences' => 'Vous n\'avez aucune préférence de protection active. Vous pouvez les définir à tout moment depuis la page d’aide sur la protection.',
        'selected_on' => 'Sélectionné le :date',
        'revoke_button' => 'Révoquer',
        'revoke_confirm_title' => 'Révoquer cette préférence ?',
        'revoke_confirm_body' => 'Cette préférence ne s\'appliquera plus à votre compte. Vos coordinateurs seront informés du changement.',
        'revoke_confirm_yes' => 'Oui, révoquer',
        'revoke_confirm_no' => 'La conserver',
        'revoked_toast' => 'Préférence révoquée.',
        'revoke_error_toast' => 'Quelque chose s\'est mal passé. Veuillez réessayer.',
        'switch_heading' => 'Une option plus douce est disponible',
        'switch_body' => 'Vous avez choisi d\'être contacté uniquement par les membres dont cette communauté a enregistré la vérification. Cela empêche presque tout le monde de vous joindre. Vous pouvez plutôt demander à un coordinateur de garder un œil sur vos échanges et de vous présenter aux membres ; les autres membres pourront alors de nouveau vous envoyer des messages.',
        'switch_button' => 'Passer aux mises en relation par un coordinateur',
        'switched_toast' => 'Fait. Un coordinateur gardera un œil sur vos échanges et les membres pourront vous envoyer à nouveau des messages.',
        'switch_not_held' => 'Vous n’avez pas le paramètre réservé aux membres approuvés, il n’y a donc rien à changer.',
        'switch_unavailable' => 'Les mises en relation par un coordinateur ne sont pas encore disponibles dans cette communauté. Veuillez contacter un coordinateur.',
    ],
    'effects' => [
        'broker_approval' => 'Un coordinateur examine tout échange que vous organisez avant qu’il n’ait lieu. Il ne peut pas lire vos messages.',
        'restricts_messaging' => 'Les autres membres ne peuvent pas vous envoyer de message, démarrer un échange avec vous ou vous mentionner. Les coordinateurs peuvent toujours vous contacter et vous pouvez les contacter. Les groupes auxquels vous appartenez fonctionnent normalement.',
        'restricts_matching' => 'Les correspondances suggérées entre vous et les autres membres sont d’abord vérifiées par un coordinateur.',
        'vetted_only' => 'Seuls les coordinateurs et les membres pour lesquels cette communauté a enregistré ce contrôle (:vetting) peuvent vous envoyer un message, vous répondre, vous envoyer des crédits temps ou démarrer un échange avec vous, et vous ne pouvez contacter qu\'eux. Toutes les autres personnes sont bloquées. Les groupes auxquels vous appartenez fonctionnent normalement.',
        'vetted_count' => '{0} Aucun membre n\'a :vetting enregistré ici pour le moment. Pour l\'instant, seuls les coordinateurs peuvent vous contacter.|{1} Un seul membre a :vetting enregistré ici pour le moment.|[2,*] :count membres ont :vetting enregistrés ici pour le moment.',
        'notify_coordinator' => 'Un coordinateur est informé de votre choix et peut vous contacter si vous avez besoin de quoi que ce soit.',
        'no_home_visits' => 'Les coordonnateurs savent que vous ne souhaitez pas de visites à domicile à moins qu\'ils ne les organisent.',
        'check_before_helping' => 'Un coordinateur est informé et confirmera si une vérification (:vetting) est nécessaire. En attendant, veuillez ne pas organiser d\'aide impliquant des enfants ou des adultes vulnérables via la banque de temps.',
        'informational' => 'Rien ne change pour les autres membres. Votre réponse aide les coordinateurs à vous soutenir.',
        'declined' => 'Rien ne change. Les coordinateurs peuvent voir que vous avez examiné cette étape.',
        'vetting_fallback' => 'vérification',
    ],
    'presets' => [
        'common' => [
            'help_text' => 'Cette communauté prend la protection des personnes au sérieux. Si vous souhaitez bénéficier d\'une attention particulière lorsque vous utilisez la banque de temps, faites-le-nous savoir ci-dessous et nos coordinateurs vous aideront. Chaque choix vous indique exactement ce qu\'il fait avant que vous le choisissiez.',
            'options' => [
                'is_vulnerable_adult' => [
                    'label' => 'Je me considère comme un adulte vulnérable et j\'aimerais un soutien supplémentaire',
                    'description' => 'Pour assurer votre sécurité, seuls les coordinateurs et les membres dont cette communauté a enregistré la vérification pourront vous contacter, et vous ne pourrez contacter qu\'eux. Un coordinateur vous contactera.',
                ],
                'coordinator_introductions' => [
                    'label' => 'J\'aimerais qu\'un coordinateur garde un œil sur mes échanges et m\'aide à me présenter aux membres',
                    'description' => 'Utile si vous souhaitez être rassuré sans être coupé des autres. Les autres membres peuvent toujours vous envoyer un message.',
                ],
                'requires_vetted_partners' => [
                    'label' => 'Seuls les membres dont cette communauté a enregistré la vérification peuvent me contacter',
                ],
                'requires_coordinator_contact' => [
                    'label' => 'J\'aimerais qu\'un coordinateur organise tous les contacts pour moi au lieu que les membres m\'envoient des messages directement',
                    'description' => 'Un coordinateur organisera les contacts et les échanges en votre nom et pourra approuver certains membres pour vous contacter. Les autres membres ne pourront pas vous contacter directement.',
                ],
                'no_home_visits' => [
                    'label' => 'Je ne veux pas que des membres viennent chez moi à moins qu\'un coordinateur ne l\'ait organisé.',
                    'description' => 'Les coordonnateurs sont informés afin qu\'ils puissent vous aider à organiser toute visite à votre domicile et s\'assurer que les mesures de protection appropriées sont en place.',
                ],
                'works_with_children' => [
                    'label' => 'Je prévois de proposer des services susceptibles d’impliquer des enfants ou des jeunes (moins de 18 ans)',
                ],
                'works_with_vulnerable_adults' => [
                    'label' => 'J\'ai l\'intention d\'offrir une aide impliquant des enfants ou des adultes vulnérables (par exemple, tutorat de l\'enfant d\'un membre ou soins personnels)',
                ],
                'none_apply' => [
                    'label' => 'Aucune de ces situations ne me concerne',
                    'description' => 'J’ai examiné les options ci-dessus et aucune ne correspond à ma situation. Cette réponse est enregistrée afin que l’équipe de coordination sache que j’ai vu et pris en compte cette étape.',
                ],
            ],
        ],
        'ireland' => [
            'name' => 'Irlande',
            'vetting_authority' => 'Bureau national de vérification',
            'options' => [
                'requires_vetted_partners' => [
                    'description' => 'En Irlande, la Garda Vetting est demandée par une organisation pour un rôle précis. Seules les vérifications enregistrées par cette communauté comptent ici, pas celles faites dans le cadre d\'un travail ou d\'un autre groupe.',
                ],
                'requires_coordinator_contact' => [
                    'description' => 'Un coordinateur organisera les contacts et les échanges en votre nom et pourra approuver certains membres pour vous contacter. Les autres membres ne pourront pas vous contacter directement.',
                ],
                'works_with_children' => [
                    'description' => 'Une personne coordinatrice pourra discuter avec vous des exigences de la Garda Vetting. En Irlande, certaines activités impliquant des enfants nécessitent une vérification en vertu de la loi de 2012 sur le Bureau national de vérification.',
                ],
                'works_with_vulnerable_adults' => [
                    'description' => 'Un coordinateur en sera informé. En Irlande, certains travaux réguliers avec des enfants ou des personnes vulnérables nécessitent Garda Vetting, que seule une organisation enregistrée peut organiser, et c\'est toujours le cas pour l\'enseignement, l\'encadrement ou le mentorat des enfants. Veuillez ne pas organiser ce type d\'aide via la banque de temps tant qu\'un coordinateur n\'a pas confirmé ce qui est nécessaire.',
                ],
            ],
        ],
        'united_kingdom' => [
            'name' => 'Royaume-Uni',
            'vetting_authority' => 'DBS, Disclosure Scotland et AccessNI',
            'options' => [
                'requires_vetted_partners' => [
                    'description' => 'Partout au Royaume-Uni, cela signifie un contrôle Enhanced DBS, PVG ou AccessNI que cette communauté a enregistré. Un contrôle effectué dans le cadre d\'un travail ou d\'un autre groupe ne compte pas ici.',
                ],
                'works_with_children' => [
                    'description' => 'Un coordinateur évaluera le rôle et la juridiction britannique applicable avant de décider quel contrôle de protection est légalement approprié.',
                ],
                'works_with_vulnerable_adults' => [
                    'description' => 'Un coordinateur sera informé et confirmera si une vérification Enhanced DBS, PVG ou AccessNI est nécessaire pour ce que vous envisagez de faire. N\'organisez pas ce type d\'aide via la banque de temps avant d\'avoir reçu cette confirmation.',
                ],
            ],
        ],
        'england_wales' => [
            'name' => 'Angleterre et pays de Galles',
            'vetting_authority' => 'DBS (Disclosure and Barring Service)',
            'options' => [
                'requires_vetted_partners' => [
                    'description' => 'En Angleterre et au Pays de Galles, cela signifie un contrôle Enhanced DBS que cette communauté a enregistré. Un contrôle effectué dans le cadre d\'un travail ou d\'un autre groupe ne compte pas ici.',
                ],
                'works_with_children' => [
                    'description' => 'Une personne coordinatrice pourra discuter avec vous des exigences de vérification DBS.',
                ],
                'works_with_vulnerable_adults' => [
                    'description' => 'Un coordinateur sera informé et confirmera si une vérification DBS est nécessaire pour ce que vous envisagez de faire. N\'organisez pas ce type d\'aide via la banque de temps avant d\'avoir reçu cette confirmation.',
                ],
            ],
        ],
        'scotland' => [
            'name' => 'Écosse',
            'vetting_authority' => 'Disclosure Scotland (régime PVG)',
            'options' => [
                'is_vulnerable_adult' => [
                    'label' => 'Je me considère comme une personne adulte vulnérable ou protégée et je peux avoir besoin d’un soutien supplémentaire en matière de protection',
                ],
                'requires_vetted_partners' => [
                    'description' => 'En Écosse, cela signifie l\'adhésion au programme PVG que cette communauté a enregistrée. L\'adhésion d\'une personne à travers son travail ou à un autre groupe ne compte pas ici.',
                ],
                'works_with_children' => [
                    'description' => 'Une personne coordinatrice pourra discuter avec vous de l’adhésion au régime PVG.',
                ],
                'works_with_vulnerable_adults' => [
                    'label' => 'J\'envisage d\'offrir une aide impliquant des enfants ou des adultes protégés (par exemple, tutorat de l\'enfant d\'un membre ou soins personnels)',
                ],
            ],
        ],
        'northern_ireland' => [
            'name' => 'Irlande du Nord',
            'vetting_authority' => 'AccessNI (Irlande du Nord)',
            'options' => [
                'requires_vetted_partners' => [
                    'description' => 'En Irlande du Nord, cela signifie un contrôle AccessNI que cette communauté a enregistré. Un contrôle effectué dans le cadre d\'un travail ou d\'un autre groupe ne compte pas ici.',
                ],
                'works_with_children' => [
                    'description' => 'Une personne coordinatrice pourra discuter avec vous de la vérification AccessNI.',
                ],
                'works_with_vulnerable_adults' => [
                    'description' => 'Un coordinateur sera informé et confirmera si une vérification AccessNI est nécessaire pour ce que vous envisagez de faire. N\'organisez pas ce type d\'aide via la banque de temps avant d\'avoir reçu cette confirmation.',
                ],
            ],
        ],
        'custom' => [
            'name' => 'Personnalisé',
        ],
    ],
    'review' => [
        'jurisdiction_changed_member' => 'Votre communauté a changé de juridiction de protection. Votre protection existante reste active, mais veuillez consulter le libellé mis à jour dans les Paramètres.',
        'jurisdiction_changed_staff' => 'La juridiction de protection a changé. Les protections des membres concernés restent actives et doivent maintenant être revues par ces membres.',
        'attestation_policy_rotated_member' => 'Votre communauté a entamé une révision de sa politique de protection. Votre coordinateur doit reconfirmer votre statut de contact privé ; il ne s\'agit pas d\'une expiration de certificat.',
        'reminder_subject' => 'Veuillez revoir vos préférences de protection',
        'reminder_title' => 'Il est temps de revoir vos préférences en matière de protection',
        'reminder_body' => 'Cela fait plus d\'un an que vous avez défini vos préférences de protection pour :community. Veuillez prendre un moment pour les revoir et confirmer qu\'elles s\'appliquent toujours, ou révoquer celles qui ne s\'appliquent plus.',
        'reminder_cta' => 'Vérifier les préférences',
        'escalation_subject' => 'Examen de protection d\'un membre non effectué',
        'escalation_title' => 'Examen annuel de protection non effectué',
        'escalation_body' => ':name n\'a pas répondu depuis 30 jours à une demande de révision de ses préférences de protection. Ses préférences restent actives — ce membre a le droit de les conserver. Contactez directement cette personne si vous souhaitez prendre de ses nouvelles.',
        'escalation_cta' => 'Afficher le membre dans le tableau de bord de protection',
    ],
];
