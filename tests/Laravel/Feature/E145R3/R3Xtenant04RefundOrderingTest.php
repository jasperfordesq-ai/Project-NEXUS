<?php

// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use Illuminate\Support\Facades\DB;

/**
 * E-145 r3-xtenant-04 — (a) a refund message that overtakes the payment message
 * is not forgotten; (b) after a won dispute the seller's money sits on the new
 * transfer, so a later refund takes it back from there.
 */
final class R3Xtenant04RefundOrderingTest extends MarketplaceStripeWebhookTestCase
{
    public function test_a_refund_before_the_payment_message_is_retried_and_then_recorded(): void
    {
        $order = $this->order(null);
        $refund = $this->refundedCharge($order);

        $this->assertSame(500, $this->webhook('charge.refunded', $refund, "evt_refund_{$order->key}"));
        $this->assertSame(200, $this->webhook('payment_intent.succeeded', $this->stripe->intents[$order->pi]));
        // Stripe delivers the refused message again under the same event id.
        $this->assertSame(200, $this->webhook('charge.refunded', $refund, "evt_refund_{$order->key}"));

        $this->assertSame('refunded', $this->orderStatus($order));
        $payment = $this->payment($order);
        $this->assertSame(10.0, (float) $payment->refund_amount);
        $this->assertSame(0.0, (float) $payment->seller_payout);
        $this->assertSame('refunded', $this->escrow($order)->status);
    }

    public function test_a_hosted_checkout_order_is_recognised_before_its_payment_is_linked(): void
    {
        $order = $this->order(null);
        DB::table('marketplace_orders')->where('id', $order->id)->update(['payment_intent_id' => null]);

        $this->assertSame(500, $this->webhook('charge.refunded', $this->refundedCharge($order)));
    }

    public function test_charges_that_are_not_an_awaited_marketplace_payment_are_accepted(): void
    {
        $order = $this->order(null);

        // Someone else's charge.
        $this->assertSame(200, $this->webhook('charge.refunded', $this->refundedCharge($order, 1000, [
            'id' => 'ch_unrelated', 'payment_intent' => "pi_unrelated_{$order->key}", 'metadata' => [],
        ])));
        // Metadata naming our order, but the order belongs to another payment.
        $this->assertSame(200, $this->webhook('charge.refunded', $this->refundedCharge($order, 1000, [
            'id' => 'ch_unrelated', 'payment_intent' => "pi_unrelated_{$order->key}",
        ])));
        // Metadata naming another community.
        DB::table('marketplace_orders')->where('id', $order->id)->update(['payment_intent_id' => null]);
        $this->assertSame(200, $this->webhook('charge.refunded', $this->refundedCharge($order, 1000, [
            'metadata' => ['nexus_tenant_id' => '999999'] + $order->metadata,
        ])));
        // An order that will never get a payment row must not be retried for ever.
        DB::table('marketplace_orders')->where('id', $order->id)
            ->update(['payment_intent_id' => $order->pi, 'status' => 'cancelled']);
        $this->assertSame(200, $this->webhook('charge.refunded', $this->refundedCharge($order)));
    }

    public function test_a_refund_after_a_won_dispute_reverses_the_new_transfer(): void
    {
        $order = $this->order('paid_out', 'completed');
        $this->dispute($order, 'needs_response');
        $this->dispute($order, 'won');
        $newTransfer = (string) array_key_last($this->stripe->transfers);
        $this->assertNotSame($order->transfer, $newTransfer);
        $this->assertSame($newTransfer, $this->payment($order)->payout_id);

        $this->assertSame(200, $this->webhook('charge.refunded', $this->refundedCharge($order)));

        $this->assertSame("/v1/transfers/{$newTransfer}/reversals 950", end($this->stripe->posts));
        $payment = $this->payment($order);
        $this->assertSame(10.0, (float) $payment->refund_amount);
        $this->assertSame(0.0, (float) $payment->seller_payout);
        $this->assertSame('refunded', $this->orderStatus($order));
    }

    public function test_the_first_transfer_stays_current_while_it_holds_most_of_the_money(): void
    {
        $order = $this->order('paid_out', 'completed');
        $this->dispute($order, 'needs_response', 200);
        $this->dispute($order, 'won', 200);

        $this->assertSame($order->transfer, $this->payment($order)->payout_id);
        $this->assertSame(200, $this->webhook('charge.refunded', $this->refundedCharge($order, 500)));
        $this->assertSame("/v1/transfers/{$order->transfer}/reversals 475", end($this->stripe->posts));
    }
}
