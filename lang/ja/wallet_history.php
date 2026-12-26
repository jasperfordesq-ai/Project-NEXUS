<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

// What the wallet history and the downloaded statement say about each row.
return [
    'kind' => [
        'transfer' => '送信',
        'exchange' => '交換',
        'exchange_reversal' => '交換の取り消し',
        'donation' => '寄付',
        'community_fund' => 'コミュニティ基金',
        'starting_balance' => '開始残高',
        'opening_balance' => '以前のタイムバンクからの残高',
        'admin_grant' => '管理者からの付与',
        'volunteer' => 'ボランティア',
        'job_completion' => '仕事の完了',
        'event_attendance_reward' => 'イベントへの参加',
        'event_attendance_reversal' => 'イベント参加の取り消し',
        'marketplace_purchase' => 'マーケットでの購入',
        'marketplace_refund' => 'マーケットからの返金',
        'community_delivery' => 'コミュニティ配達',
        'federation' => '別のコミュニティ',
        'other' => 'その他',
    ],
    'status' => [
        'pending' => '保留中',
        'completed' => '完了',
        'cancelled' => 'キャンセル済み',
        'disputed' => '確認中',
    ],
    'statement' => [
        'date' => '日付',
        'type' => '種類',
        'description' => '内容',
        'other_party' => '相手',
        'debit' => '出金',
        'credit' => '入金',
        'status' => '状態',
        'date_invalid' => '実在する日付を「年-月-日」の形で入力してください（例：2026-03-31）。',
    ],
    'line' => [
        'exchange' => '交換：:title',
        'exchange_reversal' => '交換の取り消し：:title',
        'reason' => '理由：:reason',
        'donation' => '寄付：:message',
        'fund_donation' => 'コミュニティ基金への寄付',
        'fund_donation_message' => 'コミュニティ基金への寄付：:message',
        'fund_grant' => 'コミュニティ基金からのクレジット',
        'welcome_credits' => 'ウェルカムクレジット',
        'admin_grant' => '管理者が追加したクレジット',
        'admin_removal' => '管理者が差し引いたクレジット',
        'volunteer_for' => ':organisation でのボランティア',
        'organisation_deposit' => ':organisation のウォレットへの入金',
    ],
    'organisation' => '団体',
];
