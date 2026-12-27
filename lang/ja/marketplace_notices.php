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
        'subject' => 'あなたのために取り置き中：:title',
        'body' => '<strong>:title</strong> はあなたのために取り置かれています。<strong>:name</strong> さんにメッセージを送って、受け取りの日時を決めてください。',
        'bell' => '「:title」はあなたのために取り置かれています。:name さんにメッセージを送って、受け取りの日時を決めてください。',
    ],
    'claimed_seller' => [
        'subject' => ':name さんが受け取りを希望しています：:title',
        'body' => '<strong>:name</strong> さんが <strong>:title</strong> の受け取りを希望しています。メッセージを送って、受け渡しの日時を決めてください。',
        'bell' => ':name さんが「:title」の受け取りを希望しています。メッセージを送って、受け渡しの日時を決めてください。',
    ],
    'handed_over_buyer' => [
        'subject' => ':title を受け取りましたか？',
        'body' => '<strong>:name</strong> さんから、あなたが <strong>:title</strong> を受け取ったと連絡がありました。お手元にある場合は、受け取り済みにしてください。問題がある場合は、問題を報告してください。',
        'bell' => ':name さんから、あなたが「:title」を受け取ったと連絡がありました。受け取り済みにするか、問題を報告してください。',
    ],
    'claim_collected_seller' => [
        'subject' => ':title が受け取られました',
        'body' => '<strong>:name</strong> さんが <strong>:title</strong> を受け取り済みにしました。これ以上の手続きは必要ありません。',
        'bell' => ':name さんが「:title」を受け取り済みにしました。',
    ],
    'collected_seller' => [
        'subject' => ':title が受け取られました',
        'body' => '<strong>:name</strong> さんが <strong>:title</strong> を受け取り済みにしました。問題の報告がなければ、注文は14日後に完了します。',
        'bell' => ':name さんが「:title」を受け取り済みにしました。',
    ],
    'claim_cancelled' => [
        'subject' => '取り置きがキャンセルされました：:title',
        'body' => '<strong>:title</strong> の取り置きがキャンセルされました。',
        'bell' => '「:title」の取り置きがキャンセルされました。',
    ],
    'claim_completed' => [
        'subject' => '完了しました：:title',
        'body' => '<strong>:title</strong> の受け渡しが終わりました。これ以上の手続きは必要ありません。',
        'bell' => '「:title」の受け渡しが終わりました。これ以上の手続きは必要ありません。',
    ],
    'collect_final_reminder' => [
        'subject' => ':title についてお知らせください',
        'body' => '<strong>:title</strong> を受け取ったかどうか、まだ確認できていません。<strong>:date</strong> までにご連絡がない場合は、受け取り済みとして扱われます。問題がある場合は、それまでに問題を報告してください。',
        'bell' => '問題の報告がなければ、「:title」は :date に受け取り済みとして扱われます。',
    ],
    'assumed_collected_buyer' => [
        'subject' => ':title は受け取り済みとして扱われます',
        'body' => '<strong>:title</strong> についてご連絡がなかったため、受け取り済みとして扱われます。それまでに問題の報告がなければ、<strong>:date</strong> を過ぎると出品者に支払われます。',
        'bell' => '「:title」は受け取り済みとして扱われます。:date まで問題を報告できます。',
    ],
    'assumed_collected_seller' => [
        'subject' => ':title は受け取り済みとして扱われます',
        'body' => '購入者から <strong>:title</strong> を受け取ったかどうかの連絡がなかったため、受け取り済みとして扱われます。それまでに購入者から問題の報告がなければ、<strong>:date</strong> を過ぎると支払われます。',
        'bell' => '「:title」は受け取り済みとして扱われます。購入者から問題の報告がなければ、:date を過ぎると支払われます。',
    ],
    'not_collected_seller' => [
        'subject' => ':title は受け取られましたか？',
        'body' => '<strong>:title</strong> は1週間以上前に支払われましたが、受け取り済みになっていません。購入者に渡している場合は、受け取り済みにしてください。それまでは支払いを受けられません。',
        'bell' => '「:title」は支払い済みですが、受け取り済みになっていません。購入者に渡している場合は、受け取り済みにしてください。',
    ],
    'delivery_offered' => [
        'subject' => ':name さんが :title を配達できます',
        'body' => '<strong>:name</strong> さんが <strong>:title</strong> の配達を申し出ています。タイムクレジット：<strong>:credits</strong>。注文を開いて返事をしてください。',
        'bell' => ':name さんが「:title」の配達を申し出ています。注文を開いて返事をしてください。',
    ],
    'delivery_accepted' => [
        'subject' => '配達の申し出が承諾されました：:title',
        'body' => '<strong>:name</strong> さんが <strong>:title</strong> の配達の申し出を承諾しました。メッセージを送って、詳細を決めてください。タイムクレジット：<strong>:credits</strong>。',
        'bell' => ':name さんが「:title」の配達の申し出を承諾しました。メッセージを送って、詳細を決めてください。',
    ],
    'delivery_withdrawn' => [
        'subject' => ':name さんは :title を配達できなくなりました',
        'body' => '<strong>:name</strong> さんは <strong>:title</strong> を配達できなくなりました。タイムクレジットは送られていません。ほかのメンバーが再び申し出ることができます。',
        'bell' => ':name さんは「:title」を配達できなくなりました。ほかのメンバーが再び申し出ることができます。',
    ],
    'delivery_cancelled' => [
        'subject' => ':title の配達は不要になりました',
        'body' => '<strong>:name</strong> さんへの <strong>:title</strong> の配達は不要になりました。タイムクレジットは送られていません。',
        'bell' => ':name さんへの「:title」の配達は不要になりました。',
    ],
    'ending_one' => [
        'subject' => ':date に終了します：:title',
        'body' => '<strong>:title</strong> は <strong>:date</strong> にマーケットプレイスでの掲載が終了します。まだお手元にある場合は、更新すると掲載を続けられます。',
        'bell' => '「:title」は :date にマーケットプレイスでの掲載が終了します。まだお手元にある場合は、更新すると掲載を続けられます。',
    ],
    'ending_many' => [
        'subject' => 'まもなく掲載が終了する出品があります',
        'body' => '次の出品は、まもなくマーケットプレイスでの掲載が終了します。まだお手元にあるものは、更新すると掲載を続けられます。',
        'bell' => 'まもなくマーケットプレイスでの掲載が終了する出品があります。まだお手元にあるものは、更新すると掲載を続けられます。',
    ],
    'ended_one' => [
        'subject' => '掲載が終了しました：:title',
        'body' => '<strong>:title</strong> は終了日を迎えたため、掲載されていません。まだお手元にある場合は、更新すると再び掲載できます。',
        'bell' => '「:title」は終了日を迎えたため、掲載されていません。まだお手元にある場合は、更新すると再び掲載できます。',
    ],
    'ended_many' => [
        'subject' => '掲載が終了した出品があります',
        'body' => '次の出品は終了日を迎えたため、掲載されていません。まだお手元にあるものは、更新すると再び掲載できます。',
        'bell' => '終了日を迎えたため、掲載されていない出品があります。まだお手元にあるものは、更新すると再び掲載できます。',
    ],
    'see_items' => '出品を見る',
    'see_details' => '詳細を見る',
    'complete_purchase' => '購入を完了する',
    'see_offers' => 'オファーを見る',
    'claim_instead_of_offer' => 'この品物は無料です。オファーではなく、受け取りを申し込んでください。',
];
