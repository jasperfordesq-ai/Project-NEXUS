<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

return [
    'errors' => [
        'vetting_required' => 'Ta rozmowa została wstrzymana przez zasadę ochrony społeczności. Zanim napiszesz do tego członka, Twoja społeczność musi mieć odnotowane aktualne potwierdzenie statusu :types. Poproś koordynatora lub administratora społeczności o zapisanie tego statusu wyłącznie jako metadanych. Nie wysyłaj ani nie przesyłaj żadnego dokumentu weryfikacyjnego.',
        'vetting_required_title' => 'Wymagana weryfikacja związana z ochroną',
        'vetting_required_detail' => 'Z tym członkiem w ramach tego rodzaju interakcji mogą kontaktować się wyłącznie osoby, których społeczność odnotowała aktualny status :types. Zapis zawiera wyłącznie metadane; nie należy wysyłać ani przesyłać żadnego dokumentu.',
        'vetting_required_action' => 'Otwórz pomoc',
        'contact_restricted' => 'Z tym członkiem można się skontaktować wyłącznie za pośrednictwem koordynatora. Nic nie zostało wysłane. Możesz poprosić koordynatora o pomoc w nawiązaniu kontaktu.',
        'contact_restricted_title' => 'Kontakt poprzez koordynatora',
        'contact_restricted_detail' => 'Kontakt z tym członkiem odbywa się za pośrednictwem koordynatora. Możesz poprosić koordynatora o pomoc w nawiązaniu kontaktu.',
        'contact_via_coordinator' => 'Ze względu na dokonany wybór dotyczący bezpieczeństwa możesz kontaktować się wyłącznie z koordynatorami i członkami, których weryfikacja została zarejestrowana przez tę społeczność. Nic nie zostało wysłane. Koordynator może pomóc w nawiązaniu kontaktu.',
        'contact_via_coordinator_title' => 'Możesz skontaktować się z koordynatorami i zweryfikowanymi członkami',
        'contact_via_coordinator_detail' => 'Ze względu na dokonany wybór dotyczący bezpieczeństwa możesz kontaktować się z koordynatorami i członkami, których weryfikację odnotowała ta społeczność. Poproś koordynatora, jeśli potrzebujesz pomocy w skontaktowaniu się z tym członkiem.',
        'contact_restricted_action' => 'Otwórz pomoc',
        'coordination_not_required' => 'Bezpośredni kontakt z tym członkiem jest obecnie dostępny — nie potrzebujesz koordynatora, aby go nawiązać. Odśwież stronę i spróbuj ponownie wysłać wiadomość.',
        'coordination_request_failed' => 'Nie udało się wysłać Twojej prośby do koordynatora. Spróbuj ponownie za chwilę.',
        'vetting_check_failed' => 'Nie udało się potwierdzić Twojego statusu weryfikacji w tej chwili. Spróbuj ponownie za chwilę.',
        'policy_unavailable' => 'Nie możemy teraz potwierdzić polityki ochrony społeczności. Żadna wiadomość nie została wysłana. Spróbuj ponownie wkrótce.',
        'blocked_interaction' => 'Nie możesz wchodzić w interakcje z tym członkiem.',
        'interaction_not_allowed' => 'Polityka ochrony społeczności odbiorcy nie pozwala na tę bezpośrednią interakcję. Poproś koordynatora o pomoc.',
        'policy_unavailable_title' => 'Weryfikacja związana z ochroną jest chwilowo niedostępna',
        'policy_unavailable_detail' => 'Projekt NEXUS nie mógł bezpiecznie ocenić zasad kontaktu, więc ta interakcja została wstrzymana.',
        'policy_unavailable_action' => 'Sprawdź ponownie',
        'listing_role_confirmation_required' => 'To ogłoszenie wymaga osobnej, potwierdzonej przez społeczność decyzji Enhanced DBS dla tej roli. Potwierdzenie do kontaktu przez wiadomości nie spełnia wymagań ochrony związanych z daną rolą.',
        'listing_role_feature_unavailable' => 'W tym miejscu nie można jeszcze włączyć sprawdzania rejestrów karnych dla poszczególnych ról. Potwierdzenie kontaktu przez komunikator celowo nie jest ponownie wykorzystywane do potwierdzenia roli.',
        'compliance_policy_unavailable' => 'W tej chwili nie możemy bezpiecznie potwierdzić wymagań dotyczących ochrony dla tego ogłoszenia. Spróbuj ponownie później lub skontaktuj się ze swoim koordynatorem.',
        'statement_required' => 'Zanim zadeklarujesz, że ta społeczność pracuje z dziećmi lub dorosłymi wymagającymi szczególnego wsparcia, potrzebny jest plik PDF z Oświadczeniem o ochronie dzieci. Prześlij go, aby kontynuować.',
        'invalid_file' => 'Nie można odczytać przesłanego pliku. Spróbuj ponownie, korzystając z prawidłowego pliku PDF.',
        'pdf_required' => 'Oświadczenie o ochronie musi być plikiem PDF.',
        'file_too_large' => 'Plik oświadczenia o ochronie jest za duży. Maksymalny rozmiar to 10 MB.',
        'storage_failed' => 'Nie udało się zapisać przesłanego pliku. Spróbuj ponownie.',
        'statement_missing' => 'Ta społeczność nie ma zapisanego oświadczenia o ochronie.',
        'file_missing' => 'Nie można znaleźć na serwerze pliku oświadczenia o ochronie. Prześlij go ponownie.',
        'revoke_failed' => 'Nie udało się cofnąć tej preferencji. Być może została już cofnięta.',
    ],
    'vetting_types' => [
        'dbs_basic' => 'Podstawowy DBS',
        'dbs_standard' => 'Standardowy DBS',
        'dbs_enhanced' => 'Rozszerzony DBS',
        'garda_vetting' => 'Kontrola Gardy',
        'access_ni' => 'AccessNI (Irlandia Północna)',
        'pvg_scotland' => 'PVG Szkocja',
        'international' => 'Międzynarodowa kontrola przeszłości',
        'other' => 'Inna weryfikacja',
        'uk_safeguarding_clearance' => 'Weryfikacja w zakresie ochrony (Wielka Brytania)',
    ],
    'jurisdictions' => [
        'unconfigured' => 'Nie ustawiono kraju dla zasad ochrony',
        'united_kingdom' => 'Zjednoczone Królestwo — krajowy pakiet zasad',
        'england_wales' => 'Anglia i Walia',
        'scotland' => 'Szkocja',
        'northern_ireland' => 'Irlandia Północna',
        'ireland' => 'Republika Irlandii',
        'custom' => 'Własna jurysdykcja',
    ],
    'attestations' => [
        'dbs_enhanced' => 'Potwierdzono Enhanced DBS do kontaktu z członkami objętymi ochroną',
        'pvg_scotland' => 'Potwierdzono status PVG do kontaktu z członkami objętymi ochroną',
        'access_ni' => 'Potwierdzono status AccessNI do kontaktu z członkami objętymi ochroną',
        'garda_vetting' => 'Potwierdzono Garda Vetting do kontaktu z członkami objętymi ochroną',
        'uk_safeguarding_clearance' => 'Potwierdzono weryfikację w zakresie ochrony (Wielka Brytania) dla chronionego kontaktu członkowskiego',
    ],
    'confirmation' => [
        'title' => 'Twoje preferencje dotyczące ochrony zostały zapisane',
        'intro' => 'Dziękujemy za podzielenie się tym. Oto podsumowanie tego, co wybrano, kto może to zobaczyć i co zostanie w związku z tym włączone.',
        'your_selections' => 'Twoje wybory',
        'no_selections' => 'Nie wybrano żadnych opcji ochrony.',
        'who_can_see_heading' => 'Kto może to zobaczyć',
        'who_can_see_body' => 'Tylko koordynatorzy społeczności i administratorzy mogą zobaczyć te preferencje. Inni członkowie nie mogą. Każdy dostęp jest rejestrowany.',
        'what_activates_heading' => 'Co w rezultacie się aktywuje',
        'activation_broker_review' => 'Koordynator sprawdzi i zatwierdzi dopasowania lub wymiany objęte ochroną, jeśli wymagają tego wybrane przez Ciebie preferencje. Nie daje to koordynatorowi dostępu do treści wiadomości.',
        'activation_match_approval' => 'Koordynator zatwierdzi dopasowania z Twoim udziałem, zanim zostaną zaproponowane drugiej osobie.',
        'activation_discovery_hidden' => 'Członkowie bez weryfikacji zarejestrowanej przez tę społeczność nie mogą wysyłać Ci wiadomości, odpowiadać na Twoje wiadomości, wysyłać Ci kredytów czasowych ani rozpoczynać z Tobą wymiany.',
        'activation_notification' => 'Koordynator został powiadomiony i skontaktuje się z Tobą, aby omówić, w jaki sposób możemy pomóc.',
        'activation_none' => 'Po wybraniu tych opcji nie zostaną aktywowane żadne automatyczne zabezpieczenia. Twoje preferencje są rejestrowane i udostępniane koordynatorowi.',
        'revoke_heading' => 'Jak je zmienić lub odwołać w dowolnym momencie',
        'revoke_body' => 'Możesz sprawdzić lub odwołać dowolne z tych preferencji w dowolnym momencie w ustawieniach swojego profilu. Nie musisz prosić o to administratora.',
        'revoke_cta' => 'Przejdź do ustawień ochrony',
        'continue_cta' => 'Kontynuuj',
    ],
    'settings' => [
        'page_title' => 'Preferencje ochrony',
        'intro' => 'Przejrzyj lub cofnij preferencje ochrony, które zostały ustawione podczas dołączania do społeczności. Widzą je Twoi koordynatorzy, ale nie inni członkowie.',
        'no_preferences' => 'Nie masz aktywnych preferencji ochrony. Możesz je ustawić w dowolnym momencie na stronie pomocy dotyczącej ochrony.',
        'selected_on' => 'Wybrano w dniu :date',
        'revoke_button' => 'Cofnij',
        'revoke_confirm_title' => 'Cofnąć tę preferencję?',
        'revoke_confirm_body' => 'Ta preferencja nie będzie już mieć zastosowania do Twojego konta. Twoi koordynatorzy zostaną powiadomieni o zmianie.',
        'revoke_confirm_yes' => 'Tak, odwołaj',
        'revoke_confirm_no' => 'Zachowaj to',
        'revoked_toast' => 'Preferencja cofnięta.',
        'revoke_error_toast' => 'Coś poszło nie tak. Spróbuj ponownie.',
        'switch_heading' => 'Dostępna jest delikatniejsza opcja',
        'switch_body' => 'Wybrano opcję, w której mogą się z Tobą kontaktować wyłącznie członkowie, których weryfikację odnotowała ta społeczność. Przez to prawie nikt nie może do Ciebie dotrzeć. Możesz zamiast tego wybrać, aby koordynator czuwał nad Twoimi wymianami i przedstawiał Cię członkom, a inni członkowie będą mogli znowu do Ciebie pisać.',
        'switch_button' => 'Przełącz na pośrednictwo koordynatora',
        'switched_toast' => 'Zrobione. Koordynator będzie obserwował Twoje wymiany, a członkowie będą mogli ponownie wysyłać Ci wiadomości.',
        'switch_not_held' => 'Nie masz ustawienia tylko dla zweryfikowanych członków, więc nie ma czego zmieniać.',
        'switch_unavailable' => 'Pośrednictwo koordynatora nie jest jeszcze dostępne w tej społeczności. Skontaktuj się z koordynatorem.',
    ],
    'effects' => [
        'broker_approval' => 'Koordynator przygląda się każdej zorganizowanej przez Ciebie wymianie, zanim się ona rozpocznie. Nie może czytać Twoich wiadomości.',
        'restricts_messaging' => 'Inni członkowie nie mogą wysyłać Ci wiadomości, rozpoczynać z Tobą wymiany ani Cię oznaczać. Koordynatorzy zawsze mogą się z Tobą skontaktować, a Ty możesz skontaktować się z nimi. Grupy, do których należysz, działają normalnie.',
        'restricts_matching' => 'Sugerowane dopasowania między Tobą a innymi członkami są najpierw sprawdzane przez koordynatora.',
        'vetted_only' => 'Tylko koordynatorzy i członkowie, dla których ta społeczność zarejestrowała :vetting, mogą wysyłać Ci wiadomości, odpowiadać, wysyłać Ci kredyty czasowe lub rozpoczynać z Tobą wymianę. Tylko z nimi możesz się kontaktować. Wszyscy inni są zablokowani. Grupy, do których należysz, działają normalnie.',
        'vetted_count' => '{0} W tej chwili żaden członek nie zarejestrował tutaj :vetting, więc na razie mogą się z Tobą skontaktować tylko koordynatorzy.|{1} W tej chwili tylko 1 członek zarejestrował tutaj :vetting.|[2,*] :count członków zarejestrowało tutaj w tej chwili :vetting.',
        'notify_coordinator' => 'Koordynator zostaje poinformowany o Twoim wyborze, więc może się z Tobą skontaktować, jeśli będziesz czegoś potrzebować.',
        'no_home_visits' => 'Koordynatorzy wiedzą, że nie chcesz wizyt domowych, chyba że je zorganizują.',
        'check_before_helping' => 'Koordynator zostaje o tym poinformowany i potwierdzi, czy konieczna jest weryfikacja (:vetting). Do tego czasu prosimy nie organizować przez bank czasu pomocy z udziałem dzieci lub dorosłych wymagających szczególnego wsparcia.',
        'informational' => 'Dla pozostałych członków nic się nie zmienia. Twoja odpowiedź pomoże koordynatorom udzielić Ci wsparcia.',
        'declined' => 'Nic się nie zmienia. Koordynatorzy widzą, że zapoznałeś się z tym krokiem.',
        'vetting_fallback' => 'weryfikacja',
    ],
    'presets' => [
        'common' => [
            'help_text' => 'Ta społeczność poważnie podchodzi do kwestii ochrony. Jeśli potrzebujesz dodatkowej opieki podczas korzystania z banku czasu, daj nam znać poniżej, a nasi koordynatorzy pomogą. Każdy wybór informuje Cię dokładnie, co robi, zanim go wybierzesz.',
            'options' => [
                'is_vulnerable_adult' => [
                    'label' => 'Uważam się za osobę dorosłą wymagającą szczególnego wsparcia i chcę otrzymać dodatkową pomoc',
                    'description' => 'Aby zapewnić Ci bezpieczeństwo, tylko koordynatorzy i członkowie, których weryfikacja została zarejestrowana przez tę społeczność, będą mogli się z Tobą skontaktować, a Ty będziesz mógł kontaktować się tylko z nimi. Koordynator skontaktuje się z Tobą.',
                ],
                'coordinator_introductions' => [
                    'label' => 'Chciałbym, aby koordynator obserwował moje wymiany i pomagał przedstawiać mnie członkom',
                    'description' => 'Dobry wybór, jeśli chcesz czuć się pewniej, nie odcinając się od innych. Inni członkowie nadal mogą do Ciebie pisać.',
                ],
                'requires_vetted_partners' => [
                    'label' => 'Tylko członkowie, których weryfikacja zarejestrowała ta społeczność, mogą się ze mną kontaktować',
                ],
                'requires_coordinator_contact' => [
                    'label' => 'Chcę, aby cały kontakt organizował dla mnie koordynator, zamiast członków piszących do mnie bezpośrednio',
                    'description' => 'Koordynator zorganizuje w Twoim imieniu kontakt i wymiany, a także może pozwolić wybranym członkom na kontakt z Tobą. Inni członkowie nie będą mogli skontaktować się z Tobą bezpośrednio.',
                ],
                'no_home_visits' => [
                    'label' => 'Nie chcę, aby członkowie odwiedzali mój dom, chyba że koordynator to zaaranżował',
                    'description' => 'Koordynatorzy zostają o tym poinformowani, aby mogli pomóc w zorganizowaniu wizyty w Twoim domu i upewnić się, że zastosowano odpowiednie zabezpieczenia.',
                ],
                'works_with_children' => [
                    'label' => 'Planuję oferować usługi, które mogą obejmować dzieci lub młodzież (poniżej 18 lat)',
                ],
                'works_with_vulnerable_adults' => [
                    'label' => 'Planuję zaoferować pomoc obejmującą dzieci lub dorosłych wymagających szczególnego wsparcia (na przykład korepetycje dla dziecka członka lub opieka osobista)',
                ],
                'none_apply' => [
                    'label' => 'Żadna z tych sytuacji mnie nie dotyczy',
                    'description' => 'Zapoznałem lub zapoznałam się z powyższymi opcjami i żadna z nich nie dotyczy mojej sytuacji. Zostanie to odnotowane, aby koordynatorzy wiedzieli, że ten krok został przeze mnie sprawdzony i rozważony.',
                ],
            ],
        ],
        'ireland' => [
            'name' => 'Irlandia',
            'vetting_authority' => 'Krajowe Biuro Weryfikacji',
            'options' => [
                'requires_vetted_partners' => [
                    'description' => 'W Irlandii Garda Vetting załatwia się przez organizację, na potrzeby konkretnej roli. Liczy się tu tylko weryfikacja odnotowana przez tę społeczność, a nie ta, którą ktoś ma z pracy lub z innej grupy.',
                ],
                'requires_coordinator_contact' => [
                    'description' => 'Koordynator zorganizuje w Twoim imieniu kontakt i wymiany, a także może pozwolić wybranym członkom na kontakt z Tobą. Inni członkowie nie będą mogli skontaktować się z Tobą bezpośrednio.',
                ],
                'works_with_children' => [
                    'description' => 'Koordynator może omówić z Tobą wymogi Garda Vetting. W Irlandii niektóre działania z udziałem dzieci wymagają weryfikacji na mocy ustawy National Vetting Bureau Act z 2012 roku.',
                ],
                'works_with_vulnerable_adults' => [
                    'description' => 'Koordynator zostanie o tym poinformowany. W Irlandii część regularnej pracy z dziećmi lub osobami wymagającymi szczególnego wsparcia wymaga weryfikacji Garda Vetting, którą może zorganizować wyłącznie zarejestrowana organizacja, a nauczanie, coaching lub mentoring dzieci wymaga jej zawsze. Prosimy nie organizować tego rodzaju pomocy poprzez bank czasu, dopóki koordynator nie potwierdzi, co jest potrzebne.',
                ],
            ],
        ],
        'united_kingdom' => [
            'name' => 'Zjednoczone Królestwo',
            'vetting_authority' => 'DBS, Disclosure Scotland i AccessNI',
            'options' => [
                'requires_vetted_partners' => [
                    'description' => 'W Wielkiej Brytanii oznacza to sprawdzenie Enhanced DBS, PVG lub AccessNI odnotowane przez tę społeczność. Sprawdzenie, które ktoś ma z pracy lub z innej grupy, nie liczy się tutaj.',
                ],
                'works_with_children' => [
                    'description' => 'Koordynator oceni rolę i obowiązujące przepisy danej części Wielkiej Brytanii, a następnie zdecyduje, które sprawdzenie w zakresie ochrony jest właściwe zgodnie z prawem.',
                ],
                'works_with_vulnerable_adults' => [
                    'description' => 'Koordynator zostanie o tym poinformowany i potwierdzi, czy do tego, co planujesz, konieczna jest kontrola Enhanced DBS, PVG lub AccessNI. Prosimy nie organizować tego rodzaju pomocy poprzez bank czasu, dopóki koordynator tego nie potwierdzi.',
                ],
            ],
        ],
        'england_wales' => [
            'name' => 'Anglia i Walia',
            'vetting_authority' => 'Disclosure and Barring Service (DBS)',
            'options' => [
                'requires_vetted_partners' => [
                    'description' => 'W Anglii i Walii oznacza to sprawdzenie Enhanced DBS odnotowane przez tę społeczność. Sprawdzenie, które ktoś ma z pracy lub z innej grupy, nie liczy się tutaj.',
                ],
                'works_with_children' => [
                    'description' => 'Koordynator może omówić z Tobą wymogi sprawdzenia DBS.',
                ],
                'works_with_vulnerable_adults' => [
                    'description' => 'Koordynator zostanie o tym poinformowany i potwierdzi, czy w związku z Twoim planem konieczna jest kontrola DBS. Prosimy nie organizować tego rodzaju pomocy poprzez bank czasu, dopóki koordynator tego nie potwierdzi.',
                ],
            ],
        ],
        'scotland' => [
            'name' => 'Szkocja',
            'vetting_authority' => 'Disclosure Scotland (program PVG)',
            'options' => [
                'is_vulnerable_adult' => [
                    'label' => 'Uważam się za osobę dorosłą wymagającą szczególnego wsparcia lub ochrony i mogę potrzebować dodatkowej pomocy w zakresie ochrony',
                ],
                'requires_vetted_partners' => [
                    'description' => 'W Szkocji oznacza to członkostwo w programie PVG odnotowane przez tę społeczność. Członkostwo, które ktoś posiada poprzez swoją pracę lub inną grupę, nie liczy się tutaj.',
                ],
                'works_with_children' => [
                    'description' => 'Koordynator może omówić z Tobą członkostwo w programie PVG.',
                ],
                'works_with_vulnerable_adults' => [
                    'label' => 'Planuję zaoferować pomoc obejmującą dzieci lub dorosłych objętych ochroną (na przykład korepetycje dla dziecka członka lub opieka osobista)',
                ],
            ],
        ],
        'northern_ireland' => [
            'name' => 'Irlandia Północna',
            'vetting_authority' => 'AccessNI (Irlandia Północna)',
            'options' => [
                'requires_vetted_partners' => [
                    'description' => 'W Irlandii Północnej oznacza to sprawdzenie AccessNI odnotowane przez tę społeczność. Sprawdzenie, które ktoś ma z pracy lub z innej grupy, nie liczy się tutaj.',
                ],
                'works_with_children' => [
                    'description' => 'Koordynator może omówić z Tobą sprawdzenie AccessNI.',
                ],
                'works_with_vulnerable_adults' => [
                    'description' => 'Koordynator zostanie o tym poinformowany i potwierdzi, czy w związku z Twoim planem konieczna jest kontrola AccessNI. Prosimy nie organizować tego rodzaju pomocy poprzez bank czasu, dopóki koordynator tego nie potwierdzi.',
                ],
            ],
        ],
        'custom' => [
            'name' => 'Niestandardowe',
        ],
    ],
    'review' => [
        'jurisdiction_changed_member' => 'Twoja społeczność zmieniła jurysdykcję ochronną. Twoja istniejąca ochrona pozostaje aktywna, ale sprawdź zaktualizowaną treść w Ustawieniach.',
        'jurisdiction_changed_staff' => 'Zmieniła się jurysdykcja w zakresie ochrony. Ochrona członków, których to dotyczy, pozostaje aktywna i wymaga teraz sprawdzenia przez członków.',
        'attestation_policy_rotated_member' => 'Twoja społeczność rozpoczęła przegląd zasad ochrony. Twój koordynator musi ponownie potwierdzić Twój prywatny status kontaktu; nie oznacza to wygaśnięcia certyfikatu.',
        'reminder_subject' => 'Sprawdź swoje preferencje dotyczące ochrony',
        'reminder_title' => 'Czas sprawdzić swoje preferencje dotyczące ochrony',
        'reminder_body' => 'Minął ponad rok, odkąd ustawiono Twoje preferencje dotyczące ochrony w :community. Poświęć chwilę na ich przejrzenie i potwierdzenie, że nadal obowiązują, lub wycofaj te, które już nie obowiązują.',
        'reminder_cta' => 'Przejrzyj preferencje',
        'escalation_subject' => 'Zaległy przegląd ochrony członka',
        'escalation_title' => 'Zaległy roczny przegląd ochrony',
        'escalation_body' => ':name nie odpowiada od 30 dni na prośbę o sprawdzenie swoich preferencji dotyczących ochrony. Preferencje pozostają aktywne – członek ma prawo je zachować. Jeśli chcesz zapytać, co u tej osoby słychać, skontaktuj się z nią bezpośrednio.',
        'escalation_cta' => 'Zobacz członka w panelu ochrony',
    ],
];
