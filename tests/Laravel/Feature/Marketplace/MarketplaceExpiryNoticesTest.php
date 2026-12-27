<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Marketplace;

use App\Core\TenantContext;
use App\Models\MarketplaceListing;
use App\Models\User;
use App\Services\EmailDispatchService;
use App\Services\MarketplaceExpiryNoticeService;
use App\Services\MarketplaceListingService;
use App\Services\TenantFeatureConfig;
use App\Services\TenantSettingsService;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Laravel\TestCase;

/** A seller hears that an item is about to end, and that it has ended. */
final class MarketplaceExpiryNoticesTest extends TestCase
{
    use DatabaseTransactions;

    private const ACTIVE_LINK = '/marketplace/my-listings?tab=active';
    private const EXPIRED_LINK = '/marketplace/my-listings?tab=expired';

    /** @var object{sent: list<array{to:string,subject:string,body:string,options:array<string,mixed>}>, works: bool, onSend: ?\Closure} */
    private object $mail;
    private User $seller;

    protected function setUp(): void
    {
        parent::setUp();
        Carbon::setTestNow('2027-02-10 09:00:00');
        $this->setMarketplace(true);
        TenantContext::setById($this->testTenantId);
        $this->mail = new class extends EmailDispatchService {
            /** @var list<array{to:string,subject:string,body:string,options:array<string,mixed>}> */
            public array $sent = [];
            public bool $works = true;
            public ?\Closure $onSend = null;

            public function send(string $to, string $subject, string $body, array $options = []): bool
            {
                $this->sent[] = compact('to', 'subject', 'body', 'options');
                if ($this->onSend !== null) {
                    ($this->onSend)();
                }

                return $this->works;
            }
        };
        app()->instance(EmailDispatchService::class, $this->mail);
        $this->seller = $this->member();
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        parent::tearDown();
    }

    // ---- Before the end ----------------------------------------------------

    public function test_a_seller_is_told_once_about_three_days_before_an_item_ends(): void
    {
        $item = $this->item(['title' => 'Garden <b>spade</b>', 'expires_at' => '2027-02-13 18:00:00']);

        $this->send();
        $this->send();

        $bells = $this->bells();
        $this->assertCount(1, $bells);
        $this->assertSame('marketplace_listing', $bells[0]->type);
        $this->assertSame(self::ACTIVE_LINK, $bells[0]->link);
        $this->assertStringContainsString('Garden <b>spade</b>', $bells[0]->message);
        $this->assertStringContainsString('13 Feb 2027', $bells[0]->message);

        $this->assertCount(1, $this->mail->sent);
        $this->assertSame($this->seller->email, $this->mail->sent[0]['to']);
        $this->assertSame('marketplace_listing', $this->mail->sent[0]['options']['category']);
        $this->assertSame($this->testTenantId, $this->mail->sent[0]['options']['tenant_id']);
        $this->assertStringContainsString('Garden &lt;b&gt;spade&lt;/b&gt;', $this->mail->sent[0]['body']);
        $this->assertStringNotContainsString('<b>spade</b>', $this->mail->sent[0]['body']);
        $this->assertStringContainsString('/marketplace/my-listings?tab=active', $this->mail->sent[0]['body']);
        $this->assertSame('active', MarketplaceListing::query()->findOrFail($item)->status);
    }

    public function test_an_item_with_longer_to_go_says_nothing_yet(): void
    {
        $this->item(['expires_at' => '2027-02-14 00:00:01']);
        $this->send();
        $this->assertNothingSent();
    }

    public function test_items_ending_together_make_one_message(): void
    {
        $this->item(['title' => 'Kettle', 'expires_at' => '2027-02-12 10:00:00']);
        $this->item(['title' => 'Toaster', 'expires_at' => '2027-02-13 10:00:00']);

        $this->send();

        $this->assertCount(1, $this->bells());
        $this->assertCount(1, $this->mail->sent);
        $this->assertStringContainsString('Kettle (12 Feb 2027)', $this->mail->sent[0]['body']);
        $this->assertStringContainsString('Toaster (13 Feb 2027)', $this->mail->sent[0]['body']);
    }

    public function test_the_date_is_the_one_on_the_communitys_own_calendar(): void
    {
        app(TenantSettingsService::class)->set($this->testTenantId, 'general.timezone', 'Pacific/Auckland');
        $this->item(['expires_at' => '2027-02-12 18:00:00']);
        $this->send();
        $this->assertStringContainsString('13 Feb 2027', $this->bells()[0]->message);
    }

    public function test_an_item_renewed_while_others_are_being_told_is_left_alone(): void
    {
        $this->item(['expires_at' => '2027-02-12 10:00:00']);
        $other = $this->member();
        $renewed = $this->item(['user_id' => $other->id, 'expires_at' => '2027-02-12 11:00:00']);
        $this->mail->onSend = static fn () => DB::table('marketplace_listings')
            ->where('id', $renewed)->update(['expires_at' => '2027-03-12 11:00:00']);

        $this->send();

        $this->assertCount(1, $this->mail->sent);
        $this->assertSame(0, DB::table('notifications')->where('user_id', $other->id)->where('type', 'marketplace_listing')->count());
    }

    public function test_an_item_put_up_in_the_last_day_is_not_said_to_be_ending(): void
    {
        $this->item(['renewed_at' => now()->subHours(3), 'expires_at' => '2027-02-11 06:00:00']);
        $this->send();
        $this->assertNothingSent();
    }

    public function test_a_renewed_item_is_told_about_again_at_its_new_end_date(): void
    {
        $item = $this->item(['expires_at' => '2027-02-12 10:00:00']);
        $this->send();
        MarketplaceListingService::renew(MarketplaceListing::query()->findOrFail($item), 30);
        $this->send();
        $this->assertCount(1, $this->bells());

        Carbon::setTestNow('2027-03-10 09:00:00');
        $this->send();
        $this->assertCount(2, $this->bells());
        $this->assertCount(2, $this->mail->sent);
    }

    // ---- At the end --------------------------------------------------------

    public function test_a_seller_is_told_once_when_an_item_has_ended(): void
    {
        $this->item(['title' => 'Lamp', 'expires_at' => '2027-02-10 08:50:00']);
        $this->artisan('marketplace:expire-listings')->assertSuccessful();

        $this->send();
        $this->send();

        $bells = $this->bells();
        $this->assertCount(1, $bells);
        $this->assertSame(self::EXPIRED_LINK, $bells[0]->link);
        $this->assertStringContainsString('Lamp', $bells[0]->message);
        $this->assertCount(1, $this->mail->sent);
        $this->assertStringContainsString('/marketplace/my-listings?tab=expired', $this->mail->sent[0]['body']);
    }

    /** The demo items on the live site ended months before this existed. */
    public function test_items_that_ended_before_this_week_are_left_alone(): void
    {
        $this->item(['status' => 'expired', 'expires_at' => '2027-02-07 08:59:00']);
        $this->send();
        $this->assertNothingSent();
    }

    // ---- Who hears nothing -------------------------------------------------

    /** @return array<string, array{array<string, mixed>}> */
    public static function itemsNobodyNeedsToHearAbout(): array
    {
        $soon = '2027-02-12 10:00:00';
        $ended = '2027-02-10 08:00:00';

        return [
            'sold' => [['status' => 'sold', 'expires_at' => $soon]],
            'reserved' => [['status' => 'reserved', 'expires_at' => $soon]],
            'draft' => [['status' => 'draft', 'expires_at' => $soon]],
            'removed' => [['status' => 'removed', 'expires_at' => $ended]],
            'still with the moderators' => [['moderation_status' => 'pending', 'expires_at' => $soon]],
            'taken down by a moderator' => [['status' => 'expired', 'moderation_status' => 'rejected', 'expires_at' => $ended]],
            'no end date' => [['expires_at' => null]],
        ];
    }

    /** @param array<string, mixed> $item */
    #[DataProvider('itemsNobodyNeedsToHearAbout')]
    public function test_nothing_is_sent_about(array $item): void
    {
        $this->item($item);
        $this->send();
        $this->assertNothingSent();
    }

    public function test_a_seller_who_cannot_renew_is_not_asked_to(): void
    {
        $this->item(['expires_at' => '2027-02-12 10:00:00']);
        DB::table('marketplace_seller_profiles')->insert([
            'tenant_id' => $this->testTenantId, 'user_id' => $this->seller->id, 'seller_type' => 'private',
            'display_name' => 'Sam', 'is_suspended' => 1, 'created_at' => now(), 'updated_at' => now(),
        ]);
        $this->send();
        $this->assertNothingSent();

        DB::table('marketplace_seller_profiles')->where('user_id', $this->seller->id)->delete();
        $this->seller->forceFill(['status' => 'suspended'])->save();
        $this->send();
        $this->assertNothingSent();
    }

    public function test_nothing_is_sent_while_the_marketplace_or_the_community_is_off(): void
    {
        $this->item(['expires_at' => '2027-02-12 10:00:00']);
        $this->setMarketplace(false);
        $this->send();
        $this->assertNothingSent();

        $this->setMarketplace(true);
        DB::table('tenants')->where('id', $this->testTenantId)->update(['is_active' => 0]);
        $this->send();
        $this->assertNothingSent();
    }

    // ---- Delivery ----------------------------------------------------------

    public function test_an_email_that_fails_is_tried_again_without_a_second_bell(): void
    {
        $this->item(['expires_at' => '2027-02-12 10:00:00']);
        $this->mail->works = false;
        $this->send();
        $this->mail->works = true;
        $this->send();
        $this->send();

        $this->assertCount(1, $this->bells());
        $this->assertCount(2, $this->mail->sent);
    }

    public function test_an_email_that_keeps_failing_is_given_up_on(): void
    {
        $this->item(['expires_at' => '2027-02-12 10:00:00']);
        $this->mail->works = false;
        for ($run = 0; $run < 8; $run++) {
            $this->send();
        }
        $this->assertCount(5, $this->mail->sent);
        $this->assertCount(1, $this->bells());
    }

    public function test_the_messages_are_in_the_sellers_own_language(): void
    {
        $this->seller->forceFill(['preferred_language' => 'de'])->save();
        $this->item(['title' => 'Spaten', 'expires_at' => '2027-02-12 10:00:00']);
        app()->setLocale('en');

        $this->send();

        $german = __('marketplace_notices.ending_one.subject', ['title' => 'Spaten', 'date' => '|'], 'de');
        $english = __('marketplace_notices.ending_one.subject', ['title' => 'Spaten', 'date' => '|'], 'en');
        $this->assertNotSame($english, $german);
        [$before, $after] = explode('|', $german);
        $this->assertStringStartsWith($before, $this->mail->sent[0]['subject']);
        $this->assertStringEndsWith($after, $this->mail->sent[0]['subject']);
        $this->assertSame('en', app()->getLocale());
    }

    public function test_the_messages_go_out_hourly_by_day_and_never_at_night(): void
    {
        Artisan::call('list');
        $event = collect(app(Schedule::class)->events())
            ->first(static fn ($e): bool => is_string($e->command) && str_contains($e->command, 'marketplace:send-expiry-notices'));
        $this->assertNotNull($event);
        $this->assertSame('0 8-20 * * *', $event->expression);

        $this->artisan('marketplace:send-expiry-notices')->assertSuccessful();
    }

    // ---- What the seller's own list says -----------------------------------

    public function test_only_the_seller_sees_the_end_date_in_a_list(): void
    {
        $this->item(['expires_at' => '2027-02-12 10:00:00']);
        $path = '/v2/marketplace/listings?status=active&user_id=' . $this->seller->id;

        Sanctum::actingAs($this->seller);
        $this->assertStringStartsWith('2027-02-12T10:00:00', (string) $this->apiGet($path)->assertOk()->json('data.0.expires_at'));

        Sanctum::actingAs($this->member());
        $seen = $this->apiGet($path)->assertOk()->json('data.0');
        $this->assertNotEmpty($seen);
        $this->assertArrayNotHasKey('expires_at', $seen);
    }

    // ---- Helpers -----------------------------------------------------------

    private function send(): void
    {
        MarketplaceExpiryNoticeService::sendDue();
        TenantContext::setById($this->testTenantId);
    }

    private function assertNothingSent(): void
    {
        $this->assertCount(0, $this->bells());
        $this->assertCount(0, $this->mail->sent);
    }

    /** @return list<object> */
    private function bells(): array
    {
        return DB::table('notifications')->where('user_id', $this->seller->id)->orderBy('id')->get()->all();
    }

    private function setMarketplace(bool $on): void
    {
        DB::table('tenants')->where('id', $this->testTenantId)->update([
            'features' => json_encode(['marketplace' => $on] + TenantFeatureConfig::FEATURE_DEFAULTS, JSON_THROW_ON_ERROR),
        ]);
    }

    private function member(): User
    {
        return User::factory()->forTenant($this->testTenantId)->create([
            'first_name' => 'Sam', 'email' => 'seller-' . uniqid() . '@example.com',
            'status' => 'active', 'is_approved' => true, 'preferred_language' => 'en',
        ]);
    }

    /** @param array<string, mixed> $overrides */
    private function item(array $overrides): int
    {
        return (int) DB::table('marketplace_listings')->insertGetId($overrides + [
            'tenant_id' => $this->testTenantId, 'user_id' => $this->seller->id,
            'title' => 'Item', 'description' => 'An item for the end date tests.',
            'price_currency' => 'EUR', 'price_type' => 'free', 'quantity' => 1,
            'shipping_available' => 0, 'local_pickup' => 1, 'delivery_method' => 'pickup', 'seller_type' => 'private',
            'status' => 'active', 'moderation_status' => 'approved',
            'created_at' => now()->subDays(27), 'updated_at' => now()->subDays(27),
        ]);
    }
}
