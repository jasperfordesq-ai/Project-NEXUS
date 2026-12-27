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
        'subject' => 'Zarezerwowane dla Ciebie: :title',
        'body' => 'Przedmiot <strong>:title</strong> jest zarezerwowany dla Ciebie. Napisz wiadomość do: <strong>:name</strong>, aby umówić odbiór.',
        'bell' => 'Przedmiot „:title” jest zarezerwowany dla Ciebie. Napisz wiadomość do: :name, aby umówić odbiór.',
    ],
    'claimed_seller' => [
        'subject' => ':name rezerwuje Twój przedmiot: :title',
        'body' => '<strong>:name</strong> rezerwuje przedmiot <strong>:title</strong>. Wyślij wiadomość, aby umówić odbiór.',
        'bell' => ':name rezerwuje przedmiot „:title”. Wyślij wiadomość, aby umówić odbiór.',
    ],
    'handed_over_buyer' => [
        'subject' => 'Czy przedmiot został odebrany? :title',
        'body' => '<strong>:name</strong> informuje, że przedmiot <strong>:title</strong> został już przez Ciebie odebrany. Jeśli tak jest, oznacz go jako odebrany. Jeśli coś jest nie tak, zgłoś problem.',
        'bell' => ':name informuje, że przedmiot „:title” został już przez Ciebie odebrany. Oznacz go jako odebrany lub zgłoś problem.',
    ],
    'claim_collected_seller' => [
        'subject' => 'Przedmiot odebrany: :title',
        'body' => '<strong>:name</strong> potwierdza odbiór przedmiotu <strong>:title</strong>. Nie musisz robić nic więcej.',
        'bell' => ':name potwierdza odbiór przedmiotu „:title”.',
    ],
    'collected_seller' => [
        'subject' => 'Przedmiot odebrany: :title',
        'body' => '<strong>:name</strong> potwierdza odbiór przedmiotu <strong>:title</strong>. Zamówienie zostanie zakończone za 14 dni, chyba że zostanie zgłoszony problem.',
        'bell' => ':name potwierdza odbiór przedmiotu „:title”.',
    ],
    'claim_cancelled' => [
        'subject' => 'Rezerwacja anulowana: :title',
        'body' => 'Rezerwacja przedmiotu <strong>:title</strong> została anulowana.',
        'bell' => 'Rezerwacja przedmiotu „:title” została anulowana.',
    ],
    'claim_completed' => [
        'subject' => 'Wszystko gotowe: :title',
        'body' => 'Przedmiot <strong>:title</strong> został przekazany. Nie musisz robić nic więcej.',
        'bell' => 'Przedmiot „:title” został przekazany. Nie musisz robić nic więcej.',
    ],
    'collect_final_reminder' => [
        'subject' => 'Daj nam znać w sprawie: :title',
        'body' => 'Nie wiemy, czy przedmiot <strong>:title</strong> został już przez Ciebie odebrany. Jeśli nie otrzymamy wiadomości do <strong>:date</strong>, zostanie uznany za odebrany. Jeśli coś jest nie tak, zgłoś problem przed tą datą.',
        'bell' => 'Przedmiot „:title” zostanie uznany za odebrany dnia :date, chyba że zgłosisz problem.',
    ],
    'assumed_collected_buyer' => [
        'subject' => 'Przedmiot uznany za odebrany: :title',
        'body' => 'Nie otrzymaliśmy od Ciebie wiadomości o przedmiocie <strong>:title</strong>, dlatego jest teraz uznany za odebrany. Sprzedawca otrzyma zapłatę po <strong>:date</strong>, chyba że wcześniej zgłosisz problem.',
        'bell' => 'Przedmiot „:title” jest teraz uznany za odebrany. Możesz zgłosić problem do :date.',
    ],
    'assumed_collected_seller' => [
        'subject' => 'Przedmiot uznany za odebrany: :title',
        'body' => 'Kupujący nie potwierdził odbioru przedmiotu <strong>:title</strong>, dlatego jest teraz uznany za odebrany. Otrzymasz zapłatę po <strong>:date</strong>, chyba że kupujący wcześniej zgłosi problem.',
        'bell' => 'Przedmiot „:title” jest teraz uznany za odebrany. Otrzymasz zapłatę po :date, chyba że kupujący zgłosi problem.',
    ],
    'not_collected_seller' => [
        'subject' => 'Czy przedmiot został odebrany? :title',
        'body' => 'Przedmiot <strong>:title</strong> opłacono co najmniej tydzień temu, ale nie jest oznaczony jako odebrany. Jeśli kupujący już go ma, oznacz go jako odebrany. Do tego czasu nie możesz otrzymać zapłaty.',
        'bell' => 'Przedmiot „:title” jest opłacony, ale nie jest oznaczony jako odebrany. Jeśli kupujący już go ma, oznacz go jako odebrany.',
    ],
    'delivery_offered' => [
        'subject' => ':name może dostarczyć: :title',
        'body' => '<strong>:name</strong> proponuje dostarczenie przedmiotu <strong>:title</strong>. Kredyty czasu: <strong>:credits</strong>. Otwórz zamówienie, aby odpowiedzieć.',
        'bell' => ':name proponuje dostarczenie przedmiotu „:title”. Otwórz zamówienie, aby odpowiedzieć.',
    ],
    'delivery_accepted' => [
        'subject' => 'Twoja propozycja dostawy została przyjęta: :title',
        'body' => '<strong>:name</strong> przyjmuje Twoją propozycję dostarczenia przedmiotu <strong>:title</strong>. Wyślij wiadomość, aby ustalić szczegóły. Kredyty czasu: <strong>:credits</strong>.',
        'bell' => ':name przyjmuje Twoją propozycję dostarczenia przedmiotu „:title”. Wyślij wiadomość, aby ustalić szczegóły.',
    ],
    'delivery_withdrawn' => [
        'subject' => ':name nie dostarczy już: :title',
        'body' => '<strong>:name</strong> nie może już dostarczyć przedmiotu <strong>:title</strong>. Nie wysłano żadnych kredytów czasu. Inni członkowie mogą ponownie zgłosić propozycję.',
        'bell' => ':name nie może już dostarczyć przedmiotu „:title”. Inni członkowie mogą ponownie zgłosić propozycję.',
    ],
    'delivery_cancelled' => [
        'subject' => 'Nie musisz już dostarczać: :title',
        'body' => '<strong>:name</strong> nie potrzebuje już, aby przedmiot <strong>:title</strong> był przez Ciebie dostarczony. Nie wysłano żadnych kredytów czasu.',
        'bell' => ':name nie potrzebuje już, aby przedmiot „:title” był przez Ciebie dostarczony.',
    ],
    'ending_one' => [
        'subject' => 'Koniec :date: :title',
        'body' => 'Przedmiot <strong>:title</strong> zniknie z rynku dnia <strong>:date</strong>. Jeśli nadal go masz, odnów ogłoszenie, aby pozostało widoczne.',
        'bell' => 'Przedmiot „:title” zniknie z rynku dnia :date. Jeśli nadal go masz, odnów ogłoszenie, aby pozostało widoczne.',
    ],
    'ending_many' => [
        'subject' => 'Niektóre z Twoich ogłoszeń na rynku wkrótce się skończą',
        'body' => 'Te przedmioty wkrótce znikną z rynku. Odnów ogłoszenia tych, które nadal masz, aby pozostały widoczne.',
        'bell' => 'Niektóre z Twoich przedmiotów wkrótce znikną z rynku. Odnów ogłoszenia tych, które nadal masz, aby pozostały widoczne.',
    ],
    'ended_one' => [
        'subject' => 'To ogłoszenie wygasło: :title',
        'body' => 'Ogłoszenie <strong>:title</strong> osiągnęło datę końcową i nie jest widoczne. Jeśli nadal masz ten przedmiot, odnów je, aby znów było widoczne.',
        'bell' => 'Ogłoszenie „:title” osiągnęło datę końcową i nie jest widoczne. Jeśli nadal masz ten przedmiot, odnów je, aby znów było widoczne.',
    ],
    'ended_many' => [
        'subject' => 'Niektóre z Twoich ogłoszeń na rynku wygasły',
        'body' => 'Te ogłoszenia osiągnęły datę końcową i nie są widoczne. Odnów ogłoszenia przedmiotów, które nadal masz, aby znów były widoczne.',
        'bell' => 'Niektóre z Twoich ogłoszeń osiągnęły datę końcową i nie są widoczne. Odnów ogłoszenia przedmiotów, które nadal masz, aby znów były widoczne.',
    ],
    'see_items' => 'Zobacz swoje przedmioty',
    'see_details' => 'Zobacz szczegóły',
    'complete_purchase' => 'Dokończ zakup',
    'see_offers' => 'Zobacz swoje oferty',
    'claim_instead_of_offer' => 'Ten przedmiot jest za darmo. Zarezerwuj go zamiast składać ofertę.',
];
