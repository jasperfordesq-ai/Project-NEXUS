<?php

// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use Illuminate\Support\Facades\DB;

/**
 * E-145 r3-xtenant-01 — a bank enquiry (Stripe `warning_*`) withdraws no money,
 * so it must not take the seller's money back, and `warning_closed` ends it in
 * the seller's favour.
 */
final class R3Xtenant01BankInquiryTest extends MarketplaceStripeWebhookTestCase
{
    public function test_an_inquiry_leaves_a_paid_out_seller_paid_and_closing_it_restores_the_order(): void
    {
        $order = $this->order('paid_out', 'completed');

        $this->dispute($order, 'warning_needs_response');
        $this->dispute($order, 'warning_under_review');
        $this->assertSame([], $this->stripe->posts, 'No money may move for a bank enquiry.');
        $this->assertSame('disputed', $this->orderStatus($order));

        $this->dispute($order, 'warning_closed');

        $this->assertSame([], $this->stripe->posts);
        $this->assertSame('completed', $this->orderStatus($order));
        $payment = $this->payment($order);
        $this->assertSame('paid', $payment->payout_status);
        $this->assertSame(9.5, (float) $payment->seller_payout);
        $this->assertSame('released', $this->escrow($order)->status);
    }

    public function test_closing_an_inquiry_puts_held_money_back_as_it_was(): void
    {
        $order = $this->order('held');
        $before = $this->escrow($order);

        $this->dispute($order, 'warning_needs_response');
        $this->assertSame('disputed', $this->escrow($order)->status, 'Held money must not be released during an enquiry.');
        $this->dispute($order, 'warning_closed');

        $this->assertSame('shipped', $this->orderStatus($order));
        $escrow = $this->escrow($order);
        $this->assertSame('held', $escrow->status);
        $this->assertSame((string) $before->release_after, (string) $escrow->release_after);
        $this->assertSame(9.5, (float) $escrow->amount);
        $this->assertSame([], $this->stripe->posts);
    }

    public function test_closing_an_inquiry_restores_a_direct_payment_order(): void
    {
        $order = $this->order('destination');

        $this->dispute($order, 'warning_needs_response');
        $this->dispute($order, 'warning_closed');

        $this->assertSame('shipped', $this->orderStatus($order));
        $payment = $this->payment($order);
        $this->assertSame('paid', $payment->payout_status);
        $this->assertSame(9.5, (float) $payment->seller_payout);
        $this->assertSame([], $this->stripe->posts);
    }

    public function test_a_reversal_already_recorded_for_an_inquiry_is_paid_back_when_it_closes(): void
    {
        $order = $this->order('paid_out', 'completed');
        // As left by the code before this fix: the enquiry took the money back.
        $payment = $this->payment($order);
        DB::table('marketplace_orders')->where('id', $order->id)->update(['status' => 'disputed']);
        DB::table('marketplace_payments')->where('id', $payment->id)->update([
            'seller_payout' => 0, 'payout_status' => 'failed', 'stripe_dispute_id' => "dp_{$order->key}",
            'stripe_dispute_status' => 'warning_under_review', 'dispute_previous_order_status' => 'completed',
        ]);
        DB::table('marketplace_payment_refunds')->insert([
            'tenant_id' => $payment->tenant_id, 'payment_id' => $payment->id,
            'stripe_refund_id' => "dispute:dp_{$order->key}", 'amount' => 0, 'platform_fee_reversal' => 0,
            'seller_payout_reversal' => 9.5, 'reason' => 'stripe_dispute_hold',
            'created_at' => now(), 'updated_at' => now(),
        ]);

        $this->dispute($order, 'warning_closed');
        $this->dispute($order, 'warning_closed');

        $this->assertSame(['/v1/transfers 950'], $this->stripe->posts, 'The seller is paid back exactly once.');
        $payment = $this->payment($order);
        $this->assertSame('paid', $payment->payout_status);
        $this->assertSame(9.5, (float) $payment->seller_payout);
        $this->assertSame('completed', $this->orderStatus($order));
    }

    public function test_an_inquiry_that_becomes_a_real_dispute_still_takes_the_money_back_once(): void
    {
        foreach ([['warning_needs_response'], ['warning_needs_response', 'warning_closed']] as $earlier) {
            $order = $this->order('paid_out', 'completed');
            $this->stripe->posts = [];
            foreach ($earlier as $status) {
                $this->dispute($order, $status);
            }
            $this->dispute($order, 'needs_response');
            $this->dispute($order, 'under_review');

            $this->assertSame(["/v1/transfers/{$order->transfer}/reversals 950"], $this->stripe->posts);
            $this->assertSame('disputed', $this->orderStatus($order));
            $this->assertSame(0.0, (float) $this->payment($order)->seller_payout);

            $this->dispute($order, 'won');
            $this->assertSame('/v1/transfers 950', $this->stripe->posts[1] ?? null);
            $this->assertSame(9.5, (float) $this->payment($order)->seller_payout);
            $this->assertSame('completed', $this->orderStatus($order));
        }
    }

    public function test_an_order_refunded_during_an_inquiry_stays_refunded_when_it_closes(): void
    {
        // Refunding the buyer is the usual way to settle a bank enquiry.
        foreach (['paid_out', 'held'] as $state) {
            $order = $this->order($state);
            $this->dispute($order, 'warning_needs_response');
            $this->assertSame(200, $this->webhook('charge.refunded', $this->refundedCharge($order)));
            $this->stripe->posts = [];

            $this->dispute($order, 'warning_closed');

            $this->assertSame([], $this->stripe->posts);
            $this->assertSame('refunded', $this->orderStatus($order));
            $this->assertSame('refunded', $this->escrow($order)->status);
            $payment = $this->payment($order);
            $this->assertSame('failed', $payment->payout_status, 'A payout that was taken back is not paid.');
            $this->assertSame(0.0, (float) $payment->seller_payout);
        }
    }
}
