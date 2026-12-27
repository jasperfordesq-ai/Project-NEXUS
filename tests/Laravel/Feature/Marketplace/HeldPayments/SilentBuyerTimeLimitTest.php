<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Marketplace\HeldPayments;

use App\Core\TenantContext;
use App\Services\MarketplaceEscrowService;
use App\Services\MarketplaceRatingService;
use App\Services\MarketplaceUnconfirmedDeliveryService;
use Illuminate\Support\Facades\DB;

/** O-353 part 3 — a silent buyer no longer keeps the seller's money held for ever. */
final class SilentBuyerTimeLimitTest extends HeldPaymentTestCase
{
    public function test_reminders_then_delivered_then_paid_once(): void
    {
        $held = $this->heldOrder('shipped');

        $this->days(6);
        $this->assertSame(0, $this->told($held, 'delivery_reminder'));
        $this->days(2);
        $this->assertSame(1, $this->told($held, 'delivery_reminder'));
        $this->assertSame(0, $this->told($held, 'delivery_final_reminder'));
        $this->days(7);
        $this->assertSame(1, $this->told($held, 'delivery_final_reminder'));
        $this->assertSame('shipped', $this->orderStatus($held['order']));
        $this->days(7);
        $this->assertSame('delivered', $this->orderStatus($held['order']));
        $this->assertNull(DB::table('marketplace_orders')->where('id', $held['order'])->value('buyer_confirmed_at'),
            'the record must not claim the buyer confirmed');
        $this->assertSame(1, $this->told($held, 'assumed_delivered_buyer'));
        $this->assertSame(1, $this->told($held, 'assumed_delivered_seller', $this->seller->id));
        $this->days(13);
        $this->assertCount(0, $this->stripe->transfers, 'the buyer still has the 14 days to report a problem');
        $this->days(2);
        $this->run_();

        $this->assertCount(1, $this->stripe->transfers);
        $this->assertSame('completed', $this->orderStatus($held['order']));
    }

    public function test_each_reminder_goes_out_once_however_often_the_job_runs(): void
    {
        $held = $this->heldOrder('shipped');
        $this->days(8);
        $this->run_();
        $this->run_();

        $this->assertSame(1, $this->told($held, 'delivery_reminder'));
        $this->assertCount(1, array_filter($this->mail->sent, fn (array $m): bool => $m['to'] === $this->buyer->email));
    }

    public function test_a_reminder_that_did_not_arrive_never_counts(): void
    {
        $held = $this->heldOrder('shipped');
        $this->mail->works = false;
        foreach (range(1, 8) as $_) {
            $this->days(10);
        }

        $this->assertSame('shipped', $this->orderStatus($held['order']));
        $this->assertCount(0, $this->stripe->transfers);
    }

    public function test_an_order_already_stuck_starts_with_a_reminder(): void
    {
        $held = $this->heldOrder('shipped', ['seller_confirmed_at' => now()->subDays(400)]);
        $this->run_();

        $this->assertSame(1, $this->told($held, 'delivery_reminder'));
        $this->assertSame('shipped', $this->orderStatus($held['order']));
        $this->assertCount(0, $this->stripe->transfers);
    }

    /** @return array<string,array{int}> */
    public static function lateReports(): array
    {
        return ['before it is treated as delivered' => [20], 'inside the last 14 days' => [30]];
    }

    #[\PHPUnit\Framework\Attributes\DataProvider('lateReports')]
    public function test_a_reported_problem_stops_the_payment(int $day): void
    {
        $held = $this->heldOrder('shipped');
        foreach (range(1, $day) as $_) {
            $this->days(1);
        }
        MarketplaceRatingService::openDispute($held['order'], (int) $this->buyer->id, [
            'reason' => 'not_received', 'description' => 'It never came.',
        ], $this->testTenantId);
        $this->days(30);
        $this->days(30);

        $this->assertCount(0, $this->stripe->transfers);
        $this->assertSame('disputed', $this->orderStatus($held['order']));
    }

    private function closeWithoutDeciding(array $held, int $daysOpen): void
    {
        $dispute = MarketplaceRatingService::openDispute($held['order'], (int) $this->buyer->id, [
            'reason' => 'not_received', 'description' => 'It never came.',
        ], $this->testTenantId);
        $this->travel($daysOpen)->days();
        app(\App\Services\MarketplaceDisputeService::class)->resolve((int) $dispute->id, (int) $this->admin()->id, [
            'resolution' => 'closed', 'resolution_notes' => 'They are sorting it out.', 'refund_amount' => null,
        ]);
        $this->run_();
    }

    public function test_closing_a_problem_gives_the_buyer_the_last_step_again(): void
    {
        $held = $this->heldOrder('shipped');
        $this->days(8);
        $this->days(7);
        $this->assertSame(1, $this->told($held, 'delivery_final_reminder'));
        $this->closeWithoutDeciding($held, 10);

        $this->assertSame('shipped', $this->orderStatus($held['order']));
        $this->days(6);
        $this->assertSame('shipped', $this->orderStatus($held['order']));
        $this->days(2);
        $this->assertSame('delivered', $this->orderStatus($held['order']));
    }

    public function test_closing_a_problem_on_a_delivered_order_gives_the_fourteen_days_again(): void
    {
        $held = $this->heldOrder('delivered', ['auto_complete_at' => now()->addDays(4)]);
        $this->closeWithoutDeciding($held, 20);

        $this->assertCount(0, $this->stripe->transfers);
        $this->days(13);
        $this->assertCount(0, $this->stripe->transfers);
        $this->days(2);
        $this->assertCount(1, $this->stripe->transfers);
    }

    public function test_a_sent_order_with_a_later_collection_waits_for_it(): void
    {
        $held = $this->heldOrder('shipped');
        $this->pickup($held['order'], now()->addDays(30));
        $this->days(20);
        $this->assertSame(0, $this->told($held, 'delivery_reminder'));
        $this->days(11);
        $this->assertSame(1, $this->told($held, 'delivery_reminder'));
    }

    public function test_an_email_that_keeps_failing_is_not_tried_for_ever(): void
    {
        $held = $this->heldOrder('shipped');
        $this->mail->works = false;
        $this->days(8);
        foreach (range(1, 30) as $_) {
            $this->travel(1)->hours();
            $this->run_();
        }

        $this->assertSame(24, (int) DB::table('marketplace_order_notification_deliveries')
            ->where('order_id', $held['order'])->where('event', 'delivery_reminder')->max('attempts'));
        $this->assertSame('shipped', $this->orderStatus($held['order']));
    }

    public function test_an_order_never_sent_is_never_paid_and_the_seller_is_reminded_once(): void
    {
        $held = $this->heldOrder('paid');
        foreach (range(1, 20) as $_) {
            $this->days(20);
        }

        $this->assertSame('paid', $this->orderStatus($held['order']));
        $this->assertCount(0, $this->stripe->transfers);
        $this->assertSame(1, $this->told($held, 'not_sent_seller', $this->seller->id));
        $this->assertSame(0, $this->told($held, 'delivery_reminder'));
    }

    public function test_a_scanned_collection_starts_the_fourteen_days(): void
    {
        $held = $this->heldOrder('paid');
        $code = $this->pickup($held['order'], now()->addHour());

        \App\Services\MarketplacePickupSlotService::scanQr($code, (int) $this->seller->id);

        $this->assertSame('delivered', $this->orderStatus($held['order']));
        $this->assertSame(1, $this->told($held, 'collected_buyer'));
        $this->days(13);
        $this->assertCount(0, $this->stripe->transfers);
        $this->days(2);
        $this->assertCount(1, $this->stripe->transfers);
    }

    public function test_a_collection_scanned_before_this_change_is_picked_up(): void
    {
        $held = $this->heldOrder('paid');
        $this->pickup($held['order'], now()->subDays(90), 'picked_up');
        $this->run_();

        $this->assertSame('delivered', $this->orderStatus($held['order']));
        $this->assertCount(0, $this->stripe->transfers, 'the buyer still gets 14 days from now');
    }

    public function test_a_collection_booked_for_later_brings_no_seller_reminder(): void
    {
        $held = $this->heldOrder('paid');
        $this->pickup($held['order'], now()->addDays(30));
        $this->days(10);

        $this->assertSame(0, $this->told($held, 'not_sent_seller', $this->seller->id));
    }

    public function test_a_neighbour_delivery_the_buyer_confirmed_counts_as_confirmed(): void
    {
        $held = $this->heldOrder('paid', ['shipping_method' => 'community_delivery']);
        DB::table('marketplace_delivery_offers')->insert([
            'tenant_id' => $this->testTenantId, 'order_id' => $held['order'], 'deliverer_id' => $this->admin()->id,
            'time_credits' => 1, 'status' => 'completed', 'completed_at' => now(), 'wallet_transaction_id' => 1,
            'created_at' => now(), 'updated_at' => now(),
        ]);
        $this->run_();

        $this->assertSame('delivered', $this->orderStatus($held['order']));
        $this->assertNotNull(DB::table('marketplace_orders')->where('id', $held['order'])->value('buyer_confirmed_at'));
    }

    public function test_orders_without_held_money_are_left_alone(): void
    {
        $held = $this->heldOrder('shipped');
        DB::table('marketplace_escrow')->where('id', $held['escrow'])->delete();
        foreach (range(1, 6) as $_) {
            $this->days(10);
        }

        $this->assertSame('shipped', $this->orderStatus($held['order']));
        $this->assertCount(0, $this->mail->sent);
    }

    public function test_nothing_moves_while_the_community_or_its_marketplace_is_off(): void
    {
        $held = $this->heldOrder('shipped');
        DB::table('tenants')->where('id', $this->testTenantId)->update(['is_active' => 0]);
        $this->days(10);
        $this->assertSame(0, $this->told($held, 'delivery_reminder'));

        DB::table('tenants')->where('id', $this->testTenantId)->update(['is_active' => 1]);
        $features = json_decode((string) DB::table('tenants')->where('id', $this->testTenantId)->value('features'), true);
        DB::table('tenants')->where('id', $this->testTenantId)->update(['features' => json_encode(['marketplace' => false] + $features)]);
        $this->days(10);
        $this->assertSame(0, $this->told($held, 'delivery_reminder'), 'the buyer could not open the page to report a problem');
    }

    public function test_the_reminder_is_in_the_buyers_language(): void
    {
        DB::table('users')->where('id', $this->buyer->id)->update(['preferred_language' => 'de']);
        $held = $this->heldOrder('shipped', ['tracking_number' => 'TRACK1']);
        $number = (string) DB::table('marketplace_orders')->where('id', $held['order'])->value('order_number');
        $this->days(8);

        app()->setLocale('de');
        $this->assertSame(__('emails_misc.marketplace_order.delivery_reminder_subject', ['order_number' => $number]), $this->mail->sent[0]['subject']);
        app()->setLocale('en');
        $this->assertNotSame(__('emails_misc.marketplace_order.delivery_reminder_subject', ['order_number' => $number]), $this->mail->sent[0]['subject']);
    }

    private function days(int $days): void
    {
        $this->travel($days)->days();
        $this->run_();
    }

    private function run_(): void
    {
        MarketplaceUnconfirmedDeliveryService::processDue();
        MarketplaceEscrowService::processAutoReleases();
        TenantContext::setById($this->testTenantId);
    }

    /** @param array{order:int} $held */
    private function told(array $held, string $event, ?int $userId = null): int
    {
        return DB::table('marketplace_order_notification_deliveries')
            ->where('order_id', $held['order'])->where('event', $event)
            ->where('user_id', $userId ?? $this->buyer->id)
            ->where('channel', 'email')->where('status', 'delivered')->count();
    }

    private function pickup(int $orderId, \DateTimeInterface $end, string $status = 'reserved'): string
    {
        $slot = (int) DB::table('marketplace_pickup_slots')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'seller_id' => DB::table('marketplace_seller_profiles')->where('user_id', $this->seller->id)->value('id'),
            'slot_start' => $end, 'slot_end' => $end, 'capacity' => 1, 'booked_count' => 1,
            'created_at' => now(), 'updated_at' => now(),
        ]);
        $code = 'QR' . uniqid();
        DB::table('marketplace_pickup_reservations')->insert([
            'tenant_id' => $this->testTenantId, 'slot_id' => $slot,
            'listing_id' => DB::table('marketplace_orders')->where('id', $orderId)->value('marketplace_listing_id'),
            'order_id' => $orderId, 'buyer_user_id' => $this->buyer->id, 'qr_code' => $code, 'status' => $status,
            'reserved_at' => now(), 'picked_up_at' => $status === 'picked_up' ? now() : null,
            'created_at' => now(), 'updated_at' => now(),
        ]);

        return $code;
    }
}
