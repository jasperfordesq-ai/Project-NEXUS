<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

// Group exchange messages shown to members (hour splits, the community fund).
return [
    'problem' => [
        'split_type_invalid' => '5種類のグループ交換のうち、どれか1つを選んでください。',
        'no_givers' => '時間を提供する人を1人以上追加してください。',
        'no_receivers' => '時間を受け取る人を1人以上追加してください。',
        'hours_missing' => 'すべての人に0より大きい時間数を入力してください。',
        'earned_exceeds_paid' => '時間を提供する人は:earned時間を得ますが、参加者が支払うのは:paid時間だけです。ワークショップや講座では、参加者は受け取った時間分を支払うため、得られる時間以上を支払う必要があります。複数の人が1人のために時間を提供する場合は、「チームで誰かを手伝う」を選んでください。',
        'unbalanced' => '得る時間（:earned）と支払う時間（:paid）は同じでなければなりません。数字を変更して一致させてください。',
        'too_many_participants' => 'グループ交換に参加できるのは最大:max人です。',
        'participant_unavailable' => '現在参加できない方が含まれています。その方を外して、もう一度お試しください。',
    ],
    // Shown to a coordinator deciding about an exchange.
    'approval' => [
        'changed' => 'あなたが開いた後に、主催者がこの交換を変更しました。もう一度読んでから判断してください。',
        'not_waiting' => 'この交換は判断待ちではありません。すでに誰かが判断したか、主催者が取り消した可能性があります。',
        'contact_not_allowed' => 'この交換には、互いに連絡を取ることができない方が2名含まれているため、このままでは承認できません。拒否して、変更が必要な点を主催者に伝えることができます。',
        'too_long' => ':max文字以内で入力してください。',
    ],
    // Shown to someone taking part, or to the organiser.
    'decline' => [
        'organiser' => 'あなたはこの交換の主催者なので、辞退できません。交換を取り消すか、自分を参加者から外すことができます。',
        'closed' => 'この交換はすでに完了したか、取り消されています。',
        'not_in' => 'あなたはこの交換に参加していません。',
        'notice' => '辞退したため、この交換から外れた方：:names。実施する前に、参加者と時間を確認してください。',
    ],
    // Shown while an exchange is open. `effect` always follows `own`, `others` or both.
    'credits' => [
        'own' => 'あなたの分を支払うためのタイムクレジットがまだ足りません。',
        'others' => '自分の分を支払うためのタイムクレジットがまだ足りない方：:names。',
        'effect' => '交換はこのまま進められますが、支払う方全員のクレジットが足りるまで完了できません。',
    ],
    'ledger' => [
        'to_fund' => 'グループ交換「:title」— 余った時間をコミュニティ基金へ',
    ],
    'fund' => [
        'description' => 'グループ交換「:title」で余った時間',
    ],
    'start_changed' => 'あなたが開いた後に、この交換は変更されました。参加者と時間を確認してから開始してください。',
];
