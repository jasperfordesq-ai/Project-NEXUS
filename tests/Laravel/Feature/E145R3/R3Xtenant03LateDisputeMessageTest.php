<?php

// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use Illuminate\Support\Facades\DB;
use PHPUnit\Framework\Attributes\DataProvider;

/**
 * E-145 r3-xtenant-03 — Stripe does not promise the order of its messages. Once
 * a dispute is recorded as ended, an older "still open" message changes nothing.
 */
final class R3Xtenant03LateDisputeMessageTest extends MarketplaceStripeWebhookTestCase
{
    /** @return array<string,array{string,list<string>,string}> */
    public static function lateMessages(): array
    {
        return [
            'paid out, won is the first message' => ['paid_out', ['won'], 'needs_response'],
            'paid out, won after open' => ['paid_out', ['needs_response', 'won'], 'under_review'],
            'paid out, lost' => ['paid_out', ['needs_response', 'lost'], 'under_review'],
            'paid out, lost is the first message' => ['paid_out', ['lost'], 'needs_response'],
            'paid out, enquiry closed first' => ['paid_out', ['warning_closed'], 'warning_under_review'],
            'paid out, enquiry closed then won' => ['paid_out', ['warning_closed', 'won'], 'needs_response'],
            'held, won is the first message' => ['held', ['won'], 'needs_response'],
            'held, won after open' => ['held', ['needs_response', 'won'], 'under_review'],
            'held, enquiry closed' => ['held', ['warning_needs_response', 'warning_closed'], 'warning_under_review'],
            'direct payment, won is the first message' => ['destination', ['won'], 'needs_response'],
        ];
    }

    /** @param list<string> $messages */
    #[DataProvider('lateMessages')]
    public function test_a_late_open_message_changes_nothing(string $state, array $messages, string $late): void
    {
        $order = $this->order($state);
        foreach ($messages as $status) {
            $this->dispute($order, $status);
        }
        $before = $this->books($order);

        $this->dispute($order, $late);

        $this->assertEquals($before, $this->books($order));
        $this->assertNotSame('disputed', $this->orderStatus($order));
    }

    public function test_a_dispute_won_before_final_messages_were_recorded_per_dispute_stays_won(): void
    {
        $order = $this->order('paid_out');
        // Won as the first message, recorded by the code before this fix.
        DB::table('marketplace_payments')->where('order_id', $order->id)->update([
            'stripe_dispute_id' => "dp_{$order->key}", 'stripe_dispute_status' => 'won',
        ]);

        $this->dispute($order, 'needs_response');

        $this->assertSame([], $this->stripe->posts);
        $this->assertSame('shipped', $this->orderStatus($order));
    }

    public function test_a_second_dispute_on_the_same_payment_is_still_processed(): void
    {
        $order = $this->order('paid_out');
        $this->dispute($order, 'won');

        $this->assertSame(200, $this->webhook('charge.dispute.created', [
            'id' => "dp_second_{$order->key}", 'object' => 'dispute', 'charge' => $order->charge,
            'amount' => 1000, 'currency' => 'eur', 'status' => 'needs_response',
        ]));

        $this->assertSame('disputed', $this->orderStatus($order));
        $this->assertCount(1, $this->stripe->posts);
    }

    /** @return array<string,mixed> */
    private function books(object $order): array
    {
        $payment = (array) $this->payment($order);
        $escrow = (array) $this->escrow($order);
        unset($payment['updated_at'], $escrow['updated_at']);

        return [
            'order' => $this->orderStatus($order), 'payment' => $payment, 'escrow' => $escrow,
            'stripe' => $this->stripe->posts,
        ];
    }
}
