<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

return [
    'errors' => [
        'vetting_required' => 'Dit gesprek is gepauzeerd door een beschermingsregel van de community. Je community moet een actuele :types-status voor je hebben vastgelegd voordat je dit lid een bericht kunt sturen. Vraag je bemiddelaar of communitybeheerder om deze status uitsluitend als metadata vast te leggen. Stuur of upload geen screeningsdocument.',
        'vetting_required_title' => 'Veiligheidscontrole nodig',
        'vetting_required_detail' => 'Dit lid kan voor dit type interactie alleen worden benaderd door mensen van wie de community een actuele :types-status heeft vastgelegd. De registratie bevat uitsluitend metadata; er mag geen document worden verstuurd of geüpload.',
        'vetting_required_action' => 'Help openen',
        'contact_restricted' => 'Dit lid is alleen te bereiken via een coördinator. Er is niets verzonden. U kunt een coördinator vragen om u in contact te brengen.',
        'contact_restricted_title' => 'Contact via een coördinator',
        'contact_restricted_detail' => 'Het contact met dit lid verloopt via een coördinator. U kunt een coördinator vragen om u in contact te brengen.',
        'contact_via_coordinator' => 'Vanwege de veiligheidskeuze die je hebt gemaakt, kun je alleen contact opnemen met coördinatoren en leden waarvan de doorlichting door deze community is vastgelegd. Er is niets verzonden. Een coördinator kan u helpen contact op te nemen.',
        'contact_via_coordinator_title' => 'U kunt contact opnemen met coördinatoren en gescreende leden',
        'contact_via_coordinator_detail' => 'Vanwege de veiligheidskeuze die u heeft gemaakt, kunt u contact opnemen met coördinatoren en met leden van wie deze community de screening heeft vastgelegd. Vraag een coördinator als u hulp wilt om in contact te komen met dit lid.',
        'contact_restricted_action' => 'Help openen',
        'coordination_not_required' => 'Direct contact met dit lid is momenteel mogelijk — u heeft geen coördinator nodig om dat te regelen. Vernieuw de pagina en probeer opnieuw een bericht te sturen.',
        'coordination_request_failed' => 'We konden uw verzoek op dit moment niet naar de coördinator sturen. Probeer het binnenkort opnieuw.',
        'vetting_check_failed' => 'We konden uw screeningstatus op dit moment niet verifiëren. Probeer het binnenkort opnieuw.',
        'policy_unavailable' => 'We kunnen het gemeenschapsbeschermingsbeleid op dit moment niet bevestigen. Er is geen bericht verzonden. Probeer het binnenkort opnieuw.',
        'blocked_interaction' => 'Je kunt geen interactie hebben met dit lid.',
        'interaction_not_allowed' => 'Het gemeenschapsbeschermingsbeleid van de ontvanger staat deze directe interactie niet toe. Vraag een coördinator om hulp.',
        'policy_unavailable_title' => 'Veiligheidscontrole tijdelijk niet beschikbaar',
        'policy_unavailable_detail' => 'Project NEXUS kon het contactbeleid niet veilig evalueren, daarom is deze interactie onderbroken.',
        'policy_unavailable_action' => 'Opnieuw controleren',
        'listing_role_confirmation_required' => 'Voor deze advertentie is voor deze rol een afzonderlijk, door de gemeenschap bevestigd, Enhanced DBS-besluit vereist. Een bevestiging voor contact via berichten voldoet niet aan de beschermingsvereisten van een specifieke rol.',
        'listing_role_feature_unavailable' => 'Rolspecifieke screening van strafregisters kan hier nog niet worden ingeschakeld. Contactbevestiging via Messenger wordt bewust niet hergebruikt als rolmachtiging.',
        'compliance_policy_unavailable' => 'We kunnen de beschermingsvereisten voor deze advertentie op dit moment niet veilig bevestigen. Probeer het later opnieuw of neem contact op met uw bemiddelaar.',
        'statement_required' => 'Voordat u kunt verklaren dat deze gemeenschap met kinderen of kwetsbare volwassenen werkt, is een PDF-verklaring over de bescherming van kinderen vereist. Upload er een om door te gaan.',
        'invalid_file' => 'Het geüploade bestand kon niet worden gelezen. Probeer het opnieuw met een geldige pdf.',
        'pdf_required' => 'De beschermingsverklaring moet een pdf-bestand zijn.',
        'file_too_large' => 'Het bestand met de beschermingsverklaring is te groot. De maximale grootte is 10 MB.',
        'storage_failed' => 'We konden het geüploade bestand niet opslaan. Probeer het opnieuw.',
        'statement_missing' => 'Er is geen beschermingsverklaring geregistreerd voor deze gemeenschap.',
        'file_missing' => 'Het bestand met de beschermingsverklaring kon niet op de server worden gevonden. Upload het alstublieft opnieuw.',
        'revoke_failed' => 'Wij konden die voorkeur niet intrekken. Mogelijk is deze al ingetrokken.',
    ],
    'vetting_types' => [
        'dbs_basic' => 'DBS Basis',
        'dbs_standard' => 'DBS Standaard',
        'dbs_enhanced' => 'DBS op uitgebreid niveau (Enhanced)',
        'garda_vetting' => 'Garda Vetting (antecedentenonderzoek)',
        'access_ni' => 'AccessNI (Noord-Ierland)',
        'pvg_scotland' => 'PVG Schotland',
        'international' => 'Internationaal antecedentenonderzoek',
        'other' => 'Andere screening',
        'uk_safeguarding_clearance' => 'Screening voor bescherming (Verenigd Koninkrijk)',
    ],
    'jurisdictions' => [
        'unconfigured' => 'Rechtsgebied voor bescherming niet ingesteld',
        'united_kingdom' => 'Verenigd Koninkrijk — nationaal beleidspakket',
        'england_wales' => 'Engeland en Wales',
        'scotland' => 'Schotland',
        'northern_ireland' => 'Noord-Ierland',
        'ireland' => 'Republiek Ierland',
        'custom' => 'Aangepaste jurisdictie',
    ],
    'attestations' => [
        'dbs_enhanced' => 'DBS op uitgebreid niveau (Enhanced) bevestigd voor contact met beschermde leden',
        'pvg_scotland' => 'PVG-status bevestigd voor contact met beschermde leden',
        'access_ni' => 'AccessNI-status bevestigd voor contact met beschermde leden',
        'garda_vetting' => 'Garda Vetting bevestigd voor contact met beschermde leden',
        'uk_safeguarding_clearance' => 'Screening voor bescherming (Verenigd Koninkrijk) bevestigd voor beschermd ledencontact',
    ],
    'confirmation' => [
        'title' => 'Uw beschermingsvoorkeuren zijn opgeslagen',
        'intro' => 'Bedankt dat je dit deelt. Hier vindt u een samenvatting van wat u heeft gekozen, wie het kan zien en wat er als gevolg daarvan wordt geactiveerd.',
        'your_selections' => 'Uw selecties',
        'no_selections' => 'U heeft geen beschermingsopties geselecteerd.',
        'who_can_see_heading' => 'Wie kan dit zien',
        'who_can_see_body' => 'Alleen de communitycoördinatoren en -beheerders kunnen deze voorkeuren zien. Andere leden kunnen dat niet. Alle toegang wordt geregistreerd.',
        'what_activates_heading' => 'Wat daardoor wordt geactiveerd',
        'activation_broker_review' => 'Een coördinator beoordeelt beschermde matches of uitwisselingen en keurt ze goed wanneer de voorkeur die u heeft gekozen dit vereist. De coördinator krijgt hiermee geen toegang tot de inhoud van berichten.',
        'activation_match_approval' => 'Een coördinator keurt matches waarbij u betrokken bent goed voordat deze aan het andere lid worden voorgesteld.',
        'activation_discovery_hidden' => 'Leden van wie deze community geen screening heeft vastgelegd, kunnen u geen berichten sturen, niet op u antwoorden, u geen tijdskrediet sturen en geen uitwisseling met u starten.',
        'activation_notification' => 'Er is een coördinator op de hoogte gebracht die contact met u opneemt om te bespreken hoe we kunnen helpen.',
        'activation_none' => 'Er worden geen automatische beveiligingen geactiveerd vanuit deze selecties. Uw voorkeuren worden vastgelegd zodat de coördinator hiervan op de hoogte is.',
        'revoke_heading' => 'Hoe u deze op elk moment kunt wijzigen of intrekken',
        'revoke_body' => 'U kunt al deze voorkeuren op elk gewenst moment bekijken of intrekken via uw profielinstellingen. U hoeft hiervoor geen beheerder te vragen.',
        'revoke_cta' => 'Ga naar de beschermingsinstellingen',
        'continue_cta' => 'Doorgaan',
    ],
    'settings' => [
        'page_title' => 'Voorkeuren voor bescherming',
        'intro' => 'Controleer of trek de beveiligingsvoorkeuren in die u tijdens de onboarding heeft ingesteld. Jouw coördinatoren kunnen deze zien, maar andere leden niet.',
        'no_preferences' => 'U heeft geen actieve beschermingsvoorkeuren. U kunt deze op elk gewenst moment instellen via de hulppagina over bescherming.',
        'selected_on' => 'Geselecteerd op :date',
        'revoke_button' => 'Herroepen',
        'revoke_confirm_title' => 'Deze voorkeur intrekken?',
        'revoke_confirm_body' => 'Deze voorkeur is niet langer van toepassing op uw account. Uw coördinatoren worden op de hoogte gebracht van de wijziging.',
        'revoke_confirm_yes' => 'Ja, intrekken',
        'revoke_confirm_no' => 'Behouden',
        'revoked_toast' => 'Voorkeur ingetrokken.',
        'revoke_error_toast' => 'Er is iets misgegaan. Probeer het opnieuw.',
        'switch_heading' => 'Er is een zachtere optie beschikbaar',
        'switch_body' => 'U heeft ervoor gekozen dat alleen leden van wie deze community de screening heeft vastgelegd contact met u mogen opnemen. Daardoor kan bijna niemand u bereiken. U kunt er ook voor kiezen dat een coördinator uw uitwisselingen in de gaten houdt en u aan leden voorstelt. Andere leden kunnen u dan weer een bericht sturen.',
        'switch_button' => 'Overschakelen naar introductie door een coördinator',
        'switched_toast' => 'Klaar. Een coördinator houdt uw uitwisselingen in de gaten en leden kunnen u opnieuw berichten sturen.',
        'switch_not_held' => 'U beschikt niet over de instelling \'Alleen doorgelichte leden\', dus u hoeft niets te wijzigen.',
        'switch_unavailable' => 'Introducties door een coördinator zijn nog niet beschikbaar in deze community. Neem contact op met een coördinator.',
    ],
    'effects' => [
        'broker_approval' => 'Een coördinator bekijkt elke uitwisseling die u afspreekt voordat deze doorgaat. De coördinator kan uw berichten niet lezen.',
        'restricts_messaging' => 'Andere leden kunnen u geen berichten sturen, een uitwisseling met u starten of u vermelden. Coördinatoren kunnen altijd contact met u opnemen, en u kunt contact met hen opnemen. Groepen waartoe u behoort, werken normaal.',
        'restricts_matching' => 'Voorgestelde matches tussen jou en andere leden worden eerst door een coördinator gecontroleerd.',
        'vetted_only' => 'Alleen coördinatoren en leden voor wie deze community :vetting heeft vastgelegd, kunnen u een bericht sturen, antwoorden, u tijdskrediet sturen of een uitwisseling met u starten, en u kunt alleen met hen contact opnemen. Alle anderen zijn geblokkeerd. Groepen waartoe u behoort, werken normaal.',
        'vetted_count' => '{0} Momenteel hebben geen leden :vetting hier opgenomen, dus voorlopig kunnen alleen coördinatoren contact met u opnemen.|{1} Slechts één lid heeft momenteel :vetting hier opgenomen.|[2,*] :count leden hebben hier momenteel :vetting opgenomen.',
        'notify_coordinator' => 'Een coördinator wordt op de hoogte gesteld van uw keuze, zodat zij contact met u kunnen opnemen als u iets nodig heeft.',
        'no_home_visits' => 'Coördinatoren weten dat u geen huisbezoeken wilt, tenzij zij deze regelen.',
        'check_before_helping' => 'Een coördinator wordt geïnformeerd en zal bevestigen of doorlichting (:vetting) nodig is. Zolang dit niet het geval is, kunt u via de tijdbank geen hulp voor kinderen of kwetsbare volwassenen regelen.',
        'informational' => 'Voor de overige leden verandert er niets. Uw antwoord helpt coördinatoren u te ondersteunen.',
        'declined' => 'Er verandert niets. Coördinatoren kunnen zien dat u naar deze stap heeft gekeken.',
        'vetting_fallback' => 'doorlichting',
    ],
    'presets' => [
        'common' => [
            'help_text' => 'Deze gemeenschap neemt bescherming serieus. Wilt u extra zorg bij het gebruik van de tijdbank, laat het ons hieronder weten, dan helpen onze coördinatoren u verder. Elke keuze vertelt u precies wat hij doet voordat u hem kiest.',
            'options' => [
                'is_vulnerable_adult' => [
                    'label' => 'Ik beschouw mezelf als een kwetsbare volwassene en zou graag extra ondersteuning willen',
                    'description' => 'Om u veilig te houden, kunnen alleen coördinatoren en leden wier controle deze community heeft geregistreerd contact met u opnemen, en u kunt alleen contact met hen opnemen. Een coördinator zal contact met u opnemen.',
                ],
                'coordinator_introductions' => [
                    'label' => 'Ik wil graag dat een coördinator mijn uitwisselingen in de gaten houdt en mij helpt kennis te maken met de leden',
                    'description' => 'Geschikt als u wat extra zekerheid wilt zonder te worden afgesneden van anderen. Andere leden kunnen u nog steeds berichten sturen.',
                ],
                'requires_vetted_partners' => [
                    'label' => 'Alleen leden wier controle door deze community is vastgelegd, mogen contact met mij opnemen',
                ],
                'requires_coordinator_contact' => [
                    'label' => 'Ik wil graag dat een coördinator al het contact voor mij regelt, in plaats van dat leden mij rechtstreeks berichten sturen',
                    'description' => 'Een coördinator regelt namens u de contacten en uitwisselingen en kan bepaalde leden toestemming geven om contact met u op te nemen. Andere leden kunnen niet rechtstreeks contact met u opnemen.',
                ],
                'no_home_visits' => [
                    'label' => 'Ik wil niet dat leden mijn huis bezoeken tenzij een coördinator dit heeft geregeld',
                    'description' => 'De coördinatoren worden op de hoogte gesteld, zodat zij u kunnen helpen bij het regelen van een bezoek aan uw huis en ervoor kunnen zorgen dat de juiste veiligheidsmaatregelen zijn getroffen.',
                ],
                'works_with_children' => [
                    'label' => 'Ik ben van plan diensten aan te bieden waarbij kinderen of jongeren (jonger dan 18 jaar) betrokken kunnen zijn',
                ],
                'works_with_vulnerable_adults' => [
                    'label' => 'Ik ben van plan hulp te bieden waarbij kinderen of kwetsbare volwassenen betrokken zijn (bijvoorbeeld bijles geven aan een kind van een lid of persoonlijke verzorging)',
                ],
                'none_apply' => [
                    'label' => 'Geen van deze situaties is op mij van toepassing',
                    'description' => 'Ik heb de bovenstaande opties bekeken en geen ervan is op mijn situatie van toepassing. Dit wordt vastgelegd zodat coördinatoren weten dat ik deze stap heb gezien en overwogen.',
                ],
            ],
        ],
        'ireland' => [
            'name' => 'Ierland',
            'vetting_authority' => 'Nationaal screeningsbureau',
            'options' => [
                'requires_vetted_partners' => [
                    'description' => 'In Ierland wordt Garda Vetting geregeld via een organisatie voor een bepaalde rol. Alleen een screening die deze gemeenschap heeft vastgelegd telt hier, niet een screening die iemand via het werk of een andere groep heeft.',
                ],
                'requires_coordinator_contact' => [
                    'description' => 'Een coördinator regelt namens u de contacten en uitwisselingen en kan bepaalde leden toestemming geven om contact met u op te nemen. Andere leden kunnen niet rechtstreeks contact met u opnemen.',
                ],
                'works_with_children' => [
                    'description' => 'Een coördinator kan de vereisten voor Garda Vetting met u bespreken. In Ierland is voor bepaalde activiteiten met kinderen screening vereist op grond van de National Vetting Bureau Act 2012.',
                ],
                'works_with_vulnerable_adults' => [
                    'description' => 'Een coördinator krijgt hier bericht van. In Ierland is voor sommig regelmatig werk met kinderen of kwetsbare mensen Garda Vetting nodig, die alleen een geregistreerde organisatie kan regelen. Voor lesgeven, coachen of begeleiden van kinderen is dat altijd nodig. Spreek dit soort hulp alstublieft niet via de tijdbank af totdat een coördinator heeft bevestigd wat er nodig is.',
                ],
            ],
        ],
        'united_kingdom' => [
            'name' => 'Verenigd Koninkrijk',
            'vetting_authority' => 'DBS, Disclosure Schotland en AccessNI',
            'options' => [
                'requires_vetted_partners' => [
                    'description' => 'In het hele Verenigd Koninkrijk betekent dit een Enhanced DBS-, PVG- of AccessNI-controle die deze community heeft vastgelegd. Een controle die iemand via het werk of een andere groep heeft, telt hier niet mee.',
                ],
                'works_with_children' => [
                    'description' => 'Een coördinator beoordeelt de rol en het toepasselijke Britse rechtsgebied en beslist daarna welke controle wettelijk passend is.',
                ],
                'works_with_vulnerable_adults' => [
                    'description' => 'Een coördinator krijgt bericht en zal bevestigen of een Enhanced DBS-, PVG- of AccessNI-controle nodig is voor wat u van plan bent te doen. Spreek dit soort hulp alstublieft niet via de tijdbank af voordat dat is gebeurd.',
                ],
            ],
        ],
        'england_wales' => [
            'name' => 'Engeland en Wales',
            'vetting_authority' => 'DBS (Disclosure and Barring Service)',
            'options' => [
                'requires_vetted_partners' => [
                    'description' => 'In Engeland en Wales betekent dit een Enhanced DBS-controle die deze gemeenschap heeft vastgelegd. Een controle die iemand via het werk of een andere groep heeft, telt hier niet mee.',
                ],
                'works_with_children' => [
                    'description' => 'Een coördinator kan de vereisten voor een DBS-controle met u bespreken.',
                ],
                'works_with_vulnerable_adults' => [
                    'description' => 'Een coördinator krijgt bericht en bevestigt of een DBS-controle nodig is voor wat u van plan bent te doen. Regel dit soort hulp alstublieft niet via de tijdbank voordat zij dat hebben gedaan.',
                ],
            ],
        ],
        'scotland' => [
            'name' => 'Schotland',
            'vetting_authority' => 'Disclosure Scotland (PVG-regeling)',
            'options' => [
                'is_vulnerable_adult' => [
                    'label' => 'Ik beschouw mezelf als een kwetsbare of beschermde volwassene en heb mogelijk extra ondersteuning voor mijn bescherming nodig',
                ],
                'requires_vetted_partners' => [
                    'description' => 'In Schotland betekent dit lidmaatschap van het PVG-programma dat deze gemeenschap heeft geregistreerd. Het lidmaatschap dat iemand via zijn werk of een andere groep heeft, telt hier niet mee.',
                ],
                'works_with_children' => [
                    'description' => 'Een coördinator kan deelname aan de PVG-regeling met u bespreken.',
                ],
                'works_with_vulnerable_adults' => [
                    'label' => 'Ik ben van plan hulp te bieden waarbij kinderen of beschermde volwassenen betrokken zijn (bijvoorbeeld het geven van bijles aan een kind van een lid of persoonlijke verzorging)',
                ],
            ],
        ],
        'northern_ireland' => [
            'name' => 'Noord-Ierland',
            'vetting_authority' => 'AccessNI (Noord-Ierland)',
            'options' => [
                'requires_vetted_partners' => [
                    'description' => 'In Noord-Ierland betekent dit een AccessNI-controle die deze gemeenschap heeft vastgelegd. Een controle die iemand via het werk of een andere groep heeft, telt hier niet mee.',
                ],
                'works_with_children' => [
                    'description' => 'Een coördinator kan een AccessNI-controle met u bespreken.',
                ],
                'works_with_vulnerable_adults' => [
                    'description' => 'Een coördinator krijgt bericht en zal bevestigen of een AccessNI-controle nodig is voor wat u van plan bent te doen. Regel dit soort hulp alstublieft niet via de tijdbank voordat zij dat hebben gedaan.',
                ],
            ],
        ],
        'custom' => [
            'name' => 'Aangepast',
        ],
    ],
    'review' => [
        'jurisdiction_changed_member' => 'Uw gemeenschap heeft het rechtsgebied voor bescherming gewijzigd. Uw bestaande bescherming blijft actief, maar bekijk de bijgewerkte tekst in Instellingen.',
        'jurisdiction_changed_staff' => 'Het rechtsgebied voor bescherming is gewijzigd. De bescherming van de betrokken leden blijft actief, maar moet nu door de leden zelf worden nagekeken.',
        'attestation_policy_rotated_member' => 'Uw community is begonnen met een herziening van het beschermingsbeleid. Uw bemiddelaar moet uw status voor privécontact opnieuw bevestigen; dit betekent niet dat een certificaat is verlopen.',
        'reminder_subject' => 'Controleer uw beschermingsvoorkeuren',
        'reminder_title' => 'Tijd om uw beschermingsvoorkeuren na te kijken',
        'reminder_body' => 'Het is meer dan een jaar geleden dat u uw beschermingsvoorkeuren voor :community heeft ingesteld. Neem even de tijd om ze te bekijken en te bevestigen dat ze nog van toepassing zijn, of trek voorkeuren in die niet meer van toepassing zijn.',
        'reminder_cta' => 'Controleer voorkeuren',
        'escalation_subject' => 'Beoordeling van de bescherming van een lid staat nog open',
        'escalation_title' => 'Jaarlijkse beoordeling van bescherming staat nog open',
        'escalation_body' => ':name heeft 30 dagen niet gereageerd op een verzoek om de eigen beschermingsvoorkeuren na te kijken. De voorkeuren blijven actief; het lid heeft het recht deze te behouden. Neem rechtstreeks contact op als u wilt vragen hoe het gaat.',
        'escalation_cta' => 'Bekijk het lid in het beschermingsdashboard',
    ],
];
