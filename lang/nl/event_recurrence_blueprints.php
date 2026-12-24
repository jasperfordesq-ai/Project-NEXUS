<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

return array (
  'tab' => 'Toekomstige instelling',
  'title' => 'Instelling voor toekomstige momenten',
  'description' => 'Kies welke evenementdefinities worden toegepast wanneer nieuwe momenten worden aangemaakt.',
  'definition_only_title' => 'Alleen definities',
  'definition_only_description' => 'Dit kopieert nooit deelnemers, registraties, aanwezigheid, betalingen, herinneringen, analyses of bezorggeschiedenis en wijzigt geen bestaande momenten.',
  'effective_from_label' => 'Geldig vanaf herhalingsidentiteit',
  'effective_from_help' => 'Deze stabiele identiteit hoort bij het geselecteerde moment en wordt niet opnieuw berekend uit een gewijzigde starttijd.',
  'sections_title' => 'Definities om door te geven',
  'sections_description' => 'Elke sectie wordt expliciet gekozen. Teamtoewijzingen worden nooit automatisch geselecteerd.',
  'sections' => 
  array (
    'agenda' => 
    array (
      'label' => 'Programma',
      'description' => 'Geplande sessies, sprekers en definities van beschermde bronnen.',
    ),
    'ticket_types' => 
    array (
      'label' => 'Tickettypen',
      'description' => 'Gratis of conceptticketdefinities en hun verkoopvensters.',
    ),
    'registration' => 
    array (
      'label' => 'Registratie',
      'description' => 'Registratie-instellingen en het huidige gepubliceerde formulier.',
    ),
    'safety' => 
    array (
      'label' => 'Veiligheidseisen',
      'description' => 'De huidige gepubliceerde veiligheids- en toelatingseisen.',
    ),
    'staff' => 
    array (
      'label' => 'Teamtoewijzingen',
      'description' => 'Opt-in met hoog risico: actieve rollen doorgeven aan nieuwe toekomstige momenten.',
    ),
  ),
  'section_not_permitted' => 'Uw evenementrol mag deze sectie niet doorgeven.',
  'no_sections_title' => 'Selecteer ten minste één sectie',
  'no_sections_description' => 'Een voorbeeld is vereist voordat de toekomstige instelling kan worden opgeslagen.',
  'preview_button' => 'Voorbeeld toekomstige instelling',
  'previewing' => 'Voorbeeld voorbereiden',
  'preview_title' => 'Voorbeeld van definities',
  'preview_description' => 'Controleer de begrensde aantallen en conflicten vóór bevestiging.',
  'preview_expires' => 'Voorbeeld verloopt op :date',
  'review_button' => 'Controleren en bevestigen',
  'refresh_preview' => 'Voorbeeld vernieuwen',
  'conflicts_title' => 'Los eerst deze conflicten op',
  'conflicts' => 
  array (
    'definition_limit_exceeded' => ':section overschrijdt de veilige definitielimiet (:count gevonden).',
    'speaker_limit_exceeded' => 'Het programma overschrijdt de veilige sprekerslimiet (:count gevonden).',
    'invalid_speaker_reference' => 'Het programma bevat :count ongeldige sprekerverwijzing.',
    'resource_limit_exceeded' => 'Het programma overschrijdt de veilige bronnenlimiet (:count gevonden).',
    'unsupported_active_time_credit_ticket' => ':count actief tijdkrediet-tickettype kan niet worden doorgegeven.',
    'published_form_missing' => 'Het gepubliceerde registratieformulier kon niet worden geverifieerd.',
    'question_limit_exceeded' => 'Het gepubliceerde formulier overschrijdt de veilige vragenlimiet (:count gevonden).',
    'published_requirement_version_missing' => 'De gepubliceerde versie van de veiligheidseisen kon niet worden geverifieerd.',
    'invalid_staff_reference' => ':count teamtoewijzing verwijst naar een niet-beschikbaar lid.',
    'nonportable_staff_expiry' => ':count teamtoewijzing verloopt vóór het toekomstige moment en kan niet worden doorgegeven.',
  ),
  'counts' => 
  array (
    'none' => 'Geen definities gevonden in de geselecteerde secties.',
    'sessions' => 'Sessies',
    'speakers' => 'Sprekers',
    'resources' => 'Bronnen',
    'ticket_types' => 'Tickettypen',
    'registration_settings' => 'Aanmeldingsinstellingen',
    'published_forms' => 'Gepubliceerde formulieren',
    'form_questions' => 'Formuliervragen',
    'safety_requirements' => 'Veiligheidseisen',
    'staff_assignments' => 'Teamtoewijzingen',
  ),
  'errors' => 
  array (
    'preview_error' => 
    array (
      'title' => 'Voorbeeld kon niet worden voorbereid',
      'description' => 'Controleer de geselecteerde definities en probeer opnieuw.',
    ),
    'preview_expired' => 
    array (
      'title' => 'Voorbeeld verlopen',
      'description' => 'Vernieuw het voorbeeld vóór bevestiging. Er is niets opgeslagen.',
    ),
    'preview_stale' => 
    array (
      'title' => 'Definities zijn na het voorbeeld gewijzigd',
      'description' => 'Maak een nieuw voorbeeld met de nieuwste definities.',
    ),
    'commit_conflict' => 
    array (
      'title' => 'Toekomstige instelling is niet opgeslagen',
      'description' => 'Een andere versie of conflicterende aanvraag is eerst opgeslagen. Vernieuw en controleer opnieuw.',
    ),
    'commit_error' => 
    array (
      'title' => 'Toekomstige instelling kon niet worden opgeslagen',
      'description' => 'Uw stabiele herhaalsleutel blijft behouden. Bevestig opnieuw of vernieuw een verlopen voorbeeld.',
    ),
  ),
  'success_created_title' => 'Toekomstige instelling opgeslagen',
  'success_created_description' => 'Onveranderlijke definitieversie :version geldt alleen voor nieuw aangemaakte toekomstige momenten.',
  'success_replay_title' => 'Toekomstige instelling was al opgeslagen',
  'success_replay_description' => 'Versie :version komt overeen met deze herhaling. Er is geen duplicaat aangemaakt.',
  'history_title' => 'Onveranderlijke versiegeschiedenis',
  'history_description' => 'Elke opgeslagen versie blijft bewaard met begrensde aantallen en de effectieve herhalingsidentiteit.',
  'history_loading' => 'Geschiedenis laden',
  'history_error_title' => 'Geschiedenis kon niet worden geladen',
  'history_error_description' => 'Probeer opnieuw om de onveranderlijke versies op te halen.',
  'history_empty_title' => 'Nog geen toekomstige versies',
  'history_empty_description' => 'Na bevestiging van een voorbeeld verschijnt hier een versie.',
  'history_list_label' => 'Versies van toekomstige momentinstellingen',
  'history_version' => 'Versie :version',
  'history_sections' => 'Opgenomen definities',
  'immutable' => 'Onveranderlijk',
  'history_load_more' => 'Meer versies laden',
  'history_loading_more' => 'Meer versies laden',
  'load_more_error_title' => 'Meer versies konden niet worden geladen',
  'load_more_error_description' => 'Probeer de volgende pagina opnieuw te laden.',
  'retry' => 'Opnieuw proberen',
  'time_unknown' => 'Tijd niet vastgelegd',
  'confirm_title' => 'Toekomstige instelling bevestigen',
  'confirm_scope_title' => 'Alleen nieuwe momenten',
  'confirm_scope_description' => 'Deze versie gaat in vanaf de getoonde identiteit. Bestaande momenten en deelnemersgegevens veranderen niet.',
  'staff_risk_title' => 'Doorgifte van teamrollen is geselecteerd',
  'staff_risk_description' => 'Actieve rollen kunnen operationele toegang geven op elk nieuw moment. Controleer deze opt-in zorgvuldig.',
  'confirm_ack' => 'Ik bevestig deze definitieversie alleen voor de toekomst',
  'confirm_ack_description' => 'Ik heb secties, aantallen, conflicten en effectieve herhalingsidentiteit gecontroleerd.',
  'cancel' => 'Annuleren',
  'commit_button' => 'Onveranderlijke versie opslaan',
  'committing' => 'Versie opslaan',
);
