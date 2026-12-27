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
        'subject' => 'محجوز لك: :title',
        'body' => '<strong>:title</strong> محجوز لك. أرسل رسالة إلى <strong>:name</strong> للاتفاق على موعد الاستلام.',
        'bell' => '«:title» محجوز لك. أرسل رسالة إلى :name للاتفاق على موعد الاستلام.',
    ],
    'claimed_seller' => [
        'subject' => 'حجز :name غرضك: :title',
        'body' => 'حجز <strong>:name</strong> الغرض <strong>:title</strong>. أرسل رسالة للاتفاق على موعد الاستلام.',
        'bell' => 'حجز :name الغرض «:title». أرسل رسالة للاتفاق على موعد الاستلام.',
    ],
    'handed_over_buyer' => [
        'subject' => 'هل استلمت :title؟',
        'body' => 'يقول <strong>:name</strong> إنك استلمت <strong>:title</strong>. إذا كان لديك، فيرجى وضع علامة "تم الاستلام" عليه. إذا كانت هناك مشكلة، فيرجى الإبلاغ عنها.',
        'bell' => 'يقول :name إنك استلمت «:title». يرجى وضع علامة "تم الاستلام" عليه أو الإبلاغ عن مشكلة.',
    ],
    'claim_collected_seller' => [
        'subject' => 'تم استلام :title',
        'body' => 'وضع <strong>:name</strong> علامة "تم الاستلام" على <strong>:title</strong>. لا يلزمك فعل أي شيء آخر.',
        'bell' => 'وضع :name علامة "تم الاستلام" على «:title».',
    ],
    'collected_seller' => [
        'subject' => 'تم استلام :title',
        'body' => 'وضع <strong>:name</strong> علامة "تم الاستلام" على <strong>:title</strong>. سيكتمل الطلب خلال 14 يومًا ما لم يُبلَّغ عن مشكلة.',
        'bell' => 'وضع :name علامة "تم الاستلام" على «:title».',
    ],
    'claim_cancelled' => [
        'subject' => 'أُلغي الحجز: :title',
        'body' => 'أُلغي حجز <strong>:title</strong>.',
        'bell' => 'أُلغي حجز «:title».',
    ],
    'claim_completed' => [
        'subject' => 'انتهى كل شيء: :title',
        'body' => 'تم تسليم <strong>:title</strong>. لا يلزمك فعل أي شيء آخر.',
        'bell' => 'تم تسليم «:title». لا يلزمك فعل أي شيء آخر.',
    ],
    'collect_final_reminder' => [
        'subject' => 'يرجى إخبارنا بشأن :title',
        'body' => 'لم نعرف بعد ما إذا كنت قد استلمت <strong>:title</strong>. إذا لم يصلنا رد بحلول <strong>:date</strong>، فسيُعتبر أنه قد استُلم. إذا كانت هناك مشكلة، فيرجى الإبلاغ عنها قبل ذلك.',
        'bell' => 'سيُعتبر «:title» مُستلَمًا في :date ما لم تبلغ عن مشكلة.',
    ],
    'assumed_collected_buyer' => [
        'subject' => 'يُعتبر :title الآن مُستلَمًا',
        'body' => 'لم يصلنا رد منك بشأن <strong>:title</strong>، لذلك يُعتبر الآن مُستلَمًا. سيُدفع للبائع بعد <strong>:date</strong> ما لم تبلغ عن مشكلة قبل ذلك.',
        'bell' => 'يُعتبر «:title» الآن مُستلَمًا. يمكنك الإبلاغ عن مشكلة حتى :date.',
    ],
    'assumed_collected_seller' => [
        'subject' => 'يُعتبر :title الآن مُستلَمًا',
        'body' => 'لم يذكر المشتري ما إذا كان قد استلم <strong>:title</strong>، لذلك يُعتبر الآن مُستلَمًا. ستتلقى المبلغ بعد <strong>:date</strong> ما لم يبلغ المشتري عن مشكلة قبل ذلك.',
        'bell' => 'يُعتبر «:title» الآن مُستلَمًا. ستتلقى المبلغ بعد :date ما لم يبلغ المشتري عن مشكلة.',
    ],
    'not_collected_seller' => [
        'subject' => 'هل تم استلام :title؟',
        'body' => 'دُفع ثمن <strong>:title</strong> قبل أسبوع على الأقل، لكنه غير مُعلَّم على أنه استُلم. إذا كان لدى المشتري، فيرجى وضع علامة "تم الاستلام" عليه. لا يمكن الدفع لك قبل ذلك.',
        'bell' => '«:title» مدفوع لكنه غير مُعلَّم على أنه استُلم. إذا كان لدى المشتري، فيرجى وضع علامة "تم الاستلام" عليه.',
    ],
    'delivery_offered' => [
        'subject' => 'يمكن لـ :name توصيل :title',
        'body' => 'عرض <strong>:name</strong> توصيل <strong>:title</strong>. أرصدة الوقت: <strong>:credits</strong>. افتح طلبك للرد.',
        'bell' => 'عرض :name توصيل «:title». افتح طلبك للرد.',
    ],
    'delivery_accepted' => [
        'subject' => 'قُبل عرضك للتوصيل: :title',
        'body' => 'قبل <strong>:name</strong> عرضك لتوصيل <strong>:title</strong>. أرسل رسالة للاتفاق على التفاصيل. أرصدة الوقت: <strong>:credits</strong>.',
        'bell' => 'قبل :name عرضك لتوصيل «:title». أرسل رسالة للاتفاق على التفاصيل.',
    ],
    'delivery_withdrawn' => [
        'subject' => 'لم يعد :name يوصل :title',
        'body' => 'لم يعد بإمكان <strong>:name</strong> توصيل <strong>:title</strong>. لم تُرسل أي أرصدة وقت. يمكن للأعضاء الآخرين تقديم عروض من جديد.',
        'bell' => 'لم يعد بإمكان :name توصيل «:title». يمكن للأعضاء الآخرين تقديم عروض من جديد.',
    ],
    'delivery_cancelled' => [
        'subject' => 'لم تعد مكلفًا بتوصيل :title',
        'body' => 'لم يعد <strong>:name</strong> بحاجة إلى أن توصل <strong>:title</strong>. لم تُرسل أي أرصدة وقت.',
        'bell' => 'لم يعد :name بحاجة إلى أن توصل «:title».',
    ],
    'ending_one' => [
        'subject' => 'ينتهي الإعلان في :date: :title',
        'body' => 'سيُزال <strong>:title</strong> من السوق في <strong>:date</strong>. إذا كان الغرض لا يزال لديك، فجدّد الإعلان ليبقى معروضًا.',
        'bell' => 'سيُزال «:title» من السوق في :date. إذا كان الغرض لا يزال لديك، فجدّد الإعلان ليبقى معروضًا.',
    ],
    'ending_many' => [
        'subject' => 'بعض أغراضك في السوق ينتهي عرضها قريبًا',
        'body' => 'ستُزال هذه الأغراض من السوق قريبًا. جدّد إعلانات الأغراض التي لا تزال لديك لتبقى معروضة.',
        'bell' => 'سيُزال بعض أغراضك من السوق قريبًا. جدّد إعلانات الأغراض التي لا تزال لديك لتبقى معروضة.',
    ],
    'ended_one' => [
        'subject' => 'انتهى هذا الإعلان: :title',
        'body' => 'بلغ <strong>:title</strong> تاريخ الانتهاء وهو غير معروض الآن. إذا كان الغرض لا يزال لديك، فجدّد الإعلان لإعادته إلى العرض.',
        'bell' => 'بلغ «:title» تاريخ الانتهاء وهو غير معروض الآن. إذا كان الغرض لا يزال لديك، فجدّد الإعلان لإعادته إلى العرض.',
    ],
    'ended_many' => [
        'subject' => 'انتهت بعض إعلاناتك في السوق',
        'body' => 'بلغت هذه الأغراض تاريخ الانتهاء وهي غير معروضة الآن. جدّد إعلانات الأغراض التي لا تزال لديك لإعادتها إلى العرض.',
        'bell' => 'بلغت بعض أغراضك تاريخ الانتهاء وهي غير معروضة الآن. جدّد إعلانات الأغراض التي لا تزال لديك لإعادتها إلى العرض.',
    ],
    'see_items' => 'عرض أغراضك',
    'see_details' => 'عرض التفاصيل',
    'complete_purchase' => 'إكمال الشراء',
    'see_offers' => 'عرض عروضك',
    'claim_instead_of_offer' => 'هذا الغرض مجاني. احجزه بدلًا من تقديم عرض.',
];
