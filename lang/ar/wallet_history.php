<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

// What the wallet history and the downloaded statement say about each row.
return [
    'kind' => [
        'transfer' => 'تحويل',
        'exchange' => 'تبادل',
        'exchange_reversal' => 'تبادل تم التراجع عنه',
        'donation' => 'تبرع',
        'community_fund' => 'صندوق المجتمع',
        'starting_balance' => 'الرصيد الابتدائي',
        'opening_balance' => 'رصيد من بنك الوقت السابق',
        'admin_grant' => 'تغيير أجراه أحد المسؤولين',
        'volunteer' => 'عمل تطوعي',
        'job_completion' => 'عمل مكتمل',
        'event_attendance_reward' => 'حضور فعالية',
        'event_attendance_reversal' => 'تم إلغاء حضور الفعالية',
        'marketplace_purchase' => 'شراء من السوق',
        'marketplace_refund' => 'استرداد من السوق',
        'community_delivery' => 'توصيل مجتمعي',
        'federation' => 'مجتمع آخر',
        'other' => 'أخرى',
    ],
    'status' => [
        'pending' => 'قيد الانتظار',
        'completed' => 'مكتملة',
        'cancelled' => 'ملغاة',
        'disputed' => 'متنازع عليها',
    ],
    'statement' => [
        'date' => 'التاريخ',
        'type' => 'النوع',
        'description' => 'الوصف',
        'other_party' => 'الطرف الآخر',
        'debit' => 'مدين',
        'credit' => 'دائن',
        'status' => 'الحالة',
        'date_invalid' => 'استخدم تاريخًا صحيحًا مكتوبًا بالشكل سنة-شهر-يوم، مثل 2026-03-31.',
    ],
    'line' => [
        'exchange' => 'تبادل: :title',
        'exchange_reversal' => 'تبادل تم التراجع عنه: :title',
        'reason' => 'السبب: :reason',
        'donation' => 'تبرع: :message',
        'fund_donation' => 'تبرع لصندوق المجتمع',
        'fund_donation_message' => 'تبرع لصندوق المجتمع: :message',
        'fund_grant' => 'رصيد من صندوق المجتمع',
        'welcome_credits' => 'رصيد ترحيبي',
        'admin_grant' => 'رصيد أضافه أحد المسؤولين',
        'admin_removal' => 'رصيد خصمه أحد المسؤولين',
        'volunteer_for' => 'عمل تطوعي لدى :organisation',
        'organisation_deposit' => 'إيداع في محفظة :organisation',
    ],
    'organisation' => 'منظمة',
];
