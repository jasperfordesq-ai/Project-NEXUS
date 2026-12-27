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
        'subject' => 'Reserved for you: :title',
        'body' => '<strong>:title</strong> is reserved for you. Message <strong>:name</strong> to arrange collection.',
        'bell' => '“:title” is reserved for you. Message :name to arrange collection.',
    ],
    'claimed_seller' => [
        'subject' => ':name has claimed your item: :title',
        'body' => '<strong>:name</strong> has claimed <strong>:title</strong>. Message them to arrange collection.',
        'bell' => ':name has claimed “:title”. Message them to arrange collection.',
    ],
    'handed_over_buyer' => [
        'subject' => 'Have you collected :title?',
        'body' => '<strong>:name</strong> says that you have collected <strong>:title</strong>. If you have it, please mark it as collected. If something is wrong, please report a problem.',
        'bell' => ':name says that you have collected “:title”. Please mark it as collected, or report a problem.',
    ],
    'claim_collected_seller' => [
        'subject' => ':title has been collected',
        'body' => '<strong>:name</strong> has marked <strong>:title</strong> as collected. There is nothing more for you to do.',
        'bell' => ':name has marked “:title” as collected.',
    ],
    'collected_seller' => [
        'subject' => ':title has been collected',
        'body' => '<strong>:name</strong> has marked <strong>:title</strong> as collected. The order will be completed in 14 days unless they report a problem.',
        'bell' => ':name has marked “:title” as collected.',
    ],
    'claim_cancelled' => [
        'subject' => 'Claim cancelled: :title',
        'body' => 'The claim on <strong>:title</strong> has been cancelled.',
        'bell' => 'The claim on “:title” has been cancelled.',
    ],
    'claim_completed' => [
        'subject' => 'All done: :title',
        'body' => '<strong>:title</strong> has been handed over. Nothing more is needed from you.',
        'bell' => '“:title” has been handed over. Nothing more is needed from you.',
    ],
    'collect_final_reminder' => [
        'subject' => 'Please tell us about :title',
        'body' => 'We have not heard whether you have collected <strong>:title</strong>. If we hear nothing by <strong>:date</strong>, it will be treated as collected. If something is wrong, please report a problem before then.',
        'bell' => '“:title” will be treated as collected on :date unless you report a problem.',
    ],
    'assumed_collected_buyer' => [
        'subject' => ':title is now treated as collected',
        'body' => 'We did not hear from you about <strong>:title</strong>, so it is now treated as collected. The seller will be paid after <strong>:date</strong> unless you report a problem before then.',
        'bell' => '“:title” is now treated as collected. You can report a problem until :date.',
    ],
    'assumed_collected_seller' => [
        'subject' => ':title is now treated as collected',
        'body' => 'The buyer did not say whether they have collected <strong>:title</strong>, so it is now treated as collected. You will be paid after <strong>:date</strong> unless the buyer reports a problem before then.',
        'bell' => '“:title” is now treated as collected. You will be paid after :date unless the buyer reports a problem.',
    ],
    'not_collected_seller' => [
        'subject' => 'Has :title been collected?',
        'body' => '<strong>:title</strong> was paid for at least a week ago, but it has not been marked as collected. If the buyer has it, please mark it as collected. You cannot be paid until then.',
        'bell' => '“:title” is paid for but not marked as collected. If the buyer has it, please mark it as collected.',
    ],
    'delivery_offered' => [
        'subject' => ':name can deliver :title',
        'body' => '<strong>:name</strong> has offered to deliver <strong>:title</strong>. Time credits: <strong>:credits</strong>. Open your order to answer.',
        'bell' => ':name has offered to deliver “:title”. Open your order to answer.',
    ],
    'delivery_accepted' => [
        'subject' => 'Your offer to deliver was accepted: :title',
        'body' => '<strong>:name</strong> has accepted your offer to deliver <strong>:title</strong>. Message them to arrange it. Time credits: <strong>:credits</strong>.',
        'bell' => ':name has accepted your offer to deliver “:title”. Message them to arrange it.',
    ],
    'delivery_withdrawn' => [
        'subject' => 'No longer delivered by :name: :title',
        'body' => '<strong>:name</strong> can no longer deliver <strong>:title</strong>. No time credits were sent. Other members can offer again.',
        'bell' => ':name can no longer deliver “:title”. Other members can offer again.',
    ],
    'delivery_cancelled' => [
        'subject' => 'You are no longer delivering :title',
        'body' => '<strong>:name</strong> no longer needs you to deliver <strong>:title</strong>. No time credits were sent.',
        'bell' => ':name no longer needs you to deliver “:title”.',
    ],
    'ending_one' => [
        'subject' => 'Ending on :date: :title',
        'body' => '<strong>:title</strong> will come off the marketplace on <strong>:date</strong>. If you still have the item, renew it to keep it on show.',
        'bell' => '“:title” will come off the marketplace on :date. If you still have the item, renew it to keep it on show.',
    ],
    'ending_many' => [
        'subject' => 'Some of your marketplace items end soon',
        'body' => 'These items will come off the marketplace soon. Renew the ones you still have to keep them on show.',
        'bell' => 'Some of your items will come off the marketplace soon. Renew the ones you still have to keep them on show.',
    ],
    'ended_one' => [
        'subject' => 'This item has ended: :title',
        'body' => '<strong>:title</strong> has reached its end date and is not on show. If you still have the item, renew it to put it back.',
        'bell' => '“:title” has reached its end date and is not on show. If you still have the item, renew it to put it back.',
    ],
    'ended_many' => [
        'subject' => 'Some of your marketplace items have ended',
        'body' => 'These items have reached their end date and are not on show. Renew the ones you still have to put them back.',
        'bell' => 'Some of your items have reached their end date and are not on show. Renew the ones you still have to put them back.',
    ],
    'see_items' => 'See your items',
    'see_details' => 'See the details',
    'complete_purchase' => 'Complete your purchase',
    'see_offers' => 'See your offers',
    'claim_instead_of_offer' => 'This item is free. Claim it instead of making an offer.',
];
