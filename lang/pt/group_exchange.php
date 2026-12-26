<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

// Group exchange messages shown to members (hour splits, the community fund).
return [
    'problem' => [
        'split_type_invalid' => 'Escolha um dos cinco tipos de troca de grupo.',
        'no_givers' => 'Adicione pelo menos uma pessoa que dá tempo.',
        'no_receivers' => 'Adicione pelo menos uma pessoa que recebe tempo.',
        'hours_missing' => 'Indique para cada pessoa um número de horas superior a zero.',
        'earned_exceeds_paid' => 'As pessoas que dão tempo ganhariam :earned horas, mas quem participa pagaria apenas :paid. Num workshop ou aula, cada participante paga o tempo que recebe, por isso tem de pagar pelo menos o que é ganho. Se várias pessoas dão o seu tempo a uma só pessoa, escolha antes «Uma equipa ajuda alguém».',
        'unbalanced' => 'As horas ganhas (:earned) têm de ser iguais às horas pagas (:paid). Altere alguns números para que coincidam.',
        'too_many_participants' => 'Uma troca de grupo pode ter no máximo :max pessoas.',
        'participant_unavailable' => 'Uma destas pessoas não pode participar neste momento. Remova-a e tente novamente.',
    ],
    // Shown to a coordinator deciding about an exchange.
    'approval' => [
        'changed' => 'O organizador alterou esta troca depois de a ter aberto. Leia-a novamente antes de decidir.',
        'not_waiting' => 'Esta troca não está à espera de uma decisão. Talvez alguém já tenha decidido ou o organizador a tenha cancelado.',
        'contact_not_allowed' => 'Duas das pessoas nesta troca não podem estar em contacto uma com a outra, por isso não pode ser aprovada tal como está. Pode recusá-la e dizer ao organizador o que deve mudar.',
        'too_long' => 'Use no máximo :max caracteres.',
    ],
    // Shown to someone taking part, or to the organiser.
    'decline' => [
        'organiser' => 'É quem organiza esta troca, por isso não a pode recusar. Pode cancelá-la ou retirar-se dela.',
        'closed' => 'Esta troca já foi concluída ou cancelada.',
        'not_in' => 'Não participa nesta troca.',
        'notice' => 'Fora desta troca depois de recusar: :names. Verifique as pessoas e as horas antes de a troca avançar.',
    ],
    // Shown while an exchange is open. `effect` always follows `own`, `others` or both.
    'credits' => [
        'own' => 'Ainda não tem créditos de tempo suficientes para pagar a sua parte.',
        'others' => 'Ainda sem créditos de tempo suficientes para pagar a respetiva parte: :names.',
        'effect' => 'A troca pode avançar na mesma, mas só poderá ser concluída quando todas as pessoas que pagam tiverem créditos suficientes.',
    ],
    'ledger' => [
        'to_fund' => 'Troca de grupo «:title» — horas restantes para o Fundo Comunitário',
    ],
    'fund' => [
        'description' => 'Horas restantes da troca de grupo «:title»',
    ],
    'start_changed' => 'Esta troca mudou desde que a abriu. Verifique as pessoas e as horas e depois inicie-a.',
];
