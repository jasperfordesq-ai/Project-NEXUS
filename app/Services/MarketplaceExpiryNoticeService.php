<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Services;

use App\Core\EmailTemplateBuilder;
use App\Core\TenantContext;
use App\I18n\FormattingLocale;
use App\I18n\LocaleContext;
use App\Models\Notification;
use App\Support\SwitchedOnCommunities;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * Tells sellers that a marketplace item is about to end, and that it has ended.
 *
 * Each is said once per end date, as one bell and one email covering all of a
 * seller's items due in the same run. Renewing gives an item a new end date, so
 * its seller is told again when that comes round. Ending the item itself is the
 * job of `marketplace:expire-listings`; this class never changes an item.
 */
final class MarketplaceExpiryNoticeService
{
    public const EVENT_ENDING = 'ending';
    public const EVENT_ENDED = 'ended';

    /** Items ending on any of the next three days, or later today, are mentioned together. */
    public const DAYS_BEFORE = 3;

    /** How far back an ended item is still news, so an outage loses nothing but old items stay quiet. */
    private const DAYS_AFTER = 3;

    private const MAX_EMAIL_ATTEMPTS = 5;

    private const TABLE = 'marketplace_listing_expiry_notices';

    /** Run hourly through the day. @return array{sellers: int, errors: int} */
    public static function sendDue(): array
    {
        $result = ['sellers' => 0, 'errors' => 0];

        foreach ([self::EVENT_ENDING, self::EVENT_ENDED] as $event) {
            $sellers = self::dueItems($event)->get()
                ->unique(static fn (object $item): string => $item->tenant_id . ':' . $item->user_id);

            foreach ($sellers as $seller) {
                $tenantId = (int) $seller->tenant_id;
                try {
                    $told = TenantContext::runForTenant($tenantId, static function () use ($event, $tenantId, $seller): bool {
                        if (! TenantContext::hasFeature('marketplace')) {
                            return false;
                        }
                        // Read again: they may have renewed or sold something while others were being told.
                        $items = self::dueItems($event)
                            ->where('item.tenant_id', $tenantId)
                            ->where('item.user_id', (int) $seller->user_id)
                            ->get();
                        if ($items->isEmpty()) {
                            return false;
                        }
                        LocaleContext::withLocale($items[0]->preferred_language, static fn () => self::tellSeller($event, $items));

                        return true;
                    });
                    $result['sellers'] += $told ? 1 : 0;
                } catch (\Throwable $exception) {
                    $result['errors']++;
                    Log::error('MarketplaceExpiryNotice: seller could not be told', [
                        'event' => $event,
                        'tenant_id' => $tenantId,
                        'user_id' => $seller->user_id,
                        'error' => $exception->getMessage(),
                    ]);
                }
            }
        }

        return $result;
    }

    /** Items whose seller still has a bell or an email to come about this event. */
    private static function dueItems(string $event): Builder
    {
        $query = DB::table('marketplace_listings as item')
            ->join('users as seller', static function ($join): void {
                $join->on('seller.id', '=', 'item.user_id')->on('seller.tenant_id', '=', 'item.tenant_id');
            })
            ->leftJoin(self::TABLE . ' as notice', static function ($join) use ($event): void {
                $join->on('notice.marketplace_listing_id', '=', 'item.id')
                    ->on('notice.tenant_id', '=', 'item.tenant_id')
                    ->on('notice.item_expires_at', '=', 'item.expires_at')
                    ->where('notice.event', '=', $event);
            })
            ->where('seller.status', 'active')
            // A suspended seller is refused a renewal, so there is nothing to ask of them.
            ->whereNotExists(static function (Builder $suspended): void {
                $suspended->select(DB::raw(1))
                    ->from('marketplace_seller_profiles as shop')
                    ->whereColumn('shop.user_id', 'item.user_id')
                    ->whereColumn('shop.tenant_id', 'item.tenant_id')
                    ->where('shop.is_suspended', 1);
            })
            ->where(static function (Builder $outstanding): void {
                $outstanding->whereNull('notice.bell_at')
                    ->orWhere(static function (Builder $email): void {
                        $email->whereNull('notice.email_at')
                            ->where('notice.email_attempts', '<', self::MAX_EMAIL_ATTEMPTS);
                    });
            })
            ->orderBy('item.expires_at')
            ->orderBy('item.id')
            ->select([
                'item.id', 'item.tenant_id', 'item.user_id', 'item.title', 'item.expires_at',
                'seller.email', 'seller.first_name', 'seller.name', 'seller.preferred_language',
                'notice.bell_at', 'notice.email_at', 'notice.email_attempts',
            ]);
        SwitchedOnCommunities::only($query, 'item.tenant_id');

        if ($event === self::EVENT_ENDED) {
            return $query->where('item.status', 'expired')
                // One still waiting for a moderator ends too, and only its seller can bring it back.
                ->whereIn('item.moderation_status', ['approved', 'pending'])
                ->whereBetween('item.expires_at', [now()->subDays(self::DAYS_AFTER), now()]);
        }

        return $query->where('item.status', 'active')
            ->where('item.moderation_status', 'approved')
            ->where('item.expires_at', '>', now())
            ->where('item.expires_at', '<', now()->addDays(self::DAYS_BEFORE + 1)->startOfDay())
            // Someone who put it up for a day or two has only just chosen that date.
            ->whereRaw('COALESCE(item.renewed_at, item.created_at) <= ?', [now()->subDay()]);
    }

    /** @param Collection<int, \stdClass> $items One seller's items, in the seller's language */
    private static function tellSeller(string $event, Collection $items): void
    {
        self::remember($event, $items);

        $forBell = $items->whereNull('bell_at');
        if ($forBell->isNotEmpty()) {
            DB::transaction(static function () use ($event, $forBell): void {
                self::sendBell($event, $forBell);
                self::notices($event, $forBell)->update(['bell_at' => now(), 'updated_at' => now()]);
            });
        }

        $forEmail = $items->filter(static fn (object $item): bool => $item->email_at === null
            && (int) $item->email_attempts < self::MAX_EMAIL_ATTEMPTS);
        if ($forEmail->isEmpty()) {
            return;
        }
        $address = trim((string) $items[0]->email);
        if ($address === '' || EmailDispatchService::isUnroutableRecipient($address)) {
            // Nothing to try again: the bell is all this seller can be sent.
            self::notices($event, $forEmail)->update(['email_attempts' => self::MAX_EMAIL_ATTEMPTS, 'updated_at' => now()]);
            return;
        }
        // Counted before sending, so a send that crashes the run is not repeated for ever.
        self::notices($event, $forEmail)->increment('email_attempts', 1, ['updated_at' => now()]);
        if (self::sendEmail($event, $forEmail, $address)) {
            self::notices($event, $forEmail)->update(['email_at' => now(), 'updated_at' => now()]);
        }
    }

    /** @param Collection<int, \stdClass> $items */
    private static function sendBell(string $event, Collection $items): void
    {
        $first = $items->first();
        Notification::create([
            'tenant_id' => (int) $first->tenant_id,
            'user_id' => (int) $first->user_id,
            'message' => __(self::wording($event, $items) . '.bell', self::params($first)),
            'link' => self::link($event),
            'type' => 'marketplace_listing',
            'created_at' => now(),
        ]);
    }

    /** @param Collection<int, \stdClass> $items */
    private static function sendEmail(string $event, Collection $items, string $address): bool
    {
        $first = $items->first();
        $wording = self::wording($event, $items);
        $params = self::params($first);
        $safeParams = array_map(static fn (string $value): string => htmlspecialchars($value, ENT_QUOTES, 'UTF-8'), $params);

        $email = EmailTemplateBuilder::make()
            ->title(__("{$wording}.subject", $params))
            ->greeting($first->first_name ?: ($first->name ?: __('emails.common.fallback_name')))
            ->paragraph(__("{$wording}.body", $safeParams));
        if ($items->count() > 1) {
            $email->bulletList($items->map(static fn (object $item): string => sprintf(
                '%s (%s)',
                htmlspecialchars((string) $item->title, ENT_QUOTES, 'UTF-8'),
                self::params($item)['date'],
            ))->values()->all());
        }
        $html = $email
            ->button(__('marketplace_notices.see_items'), TenantContext::getFrontendUrl() . TenantContext::getSlugPrefix() . self::link($event))
            ->render();

        return EmailDispatchService::sendRaw(
            $address,
            __("{$wording}.subject", $params),
            $html,
            null,
            null,
            null,
            'marketplace_listing',
            ['tenant_id' => (int) $first->tenant_id],
        );
    }

    /** @param Collection<int, \stdClass> $items */
    private static function wording(string $event, Collection $items): string
    {
        return "marketplace_notices.{$event}_" . ($items->count() === 1 ? 'one' : 'many');
    }

    /** @return array{title: string, date: string} */
    private static function params(object $item): array
    {
        return [
            'title' => (string) $item->title,
            'date' => Carbon::parse($item->expires_at)
                ->setTimezone(app(EventCalendarService::class)->tenantTimezone())
                ->locale(FormattingLocale::carbon())
                ->isoFormat('ll'),
        ];
    }

    /** The seller's own list, where every app has the button to renew. */
    private static function link(string $event): string
    {
        return '/marketplace/my-listings?tab=' . ($event === self::EVENT_ENDED ? 'expired' : 'active');
    }

    /** @param Collection<int, \stdClass> $items */
    private static function remember(string $event, Collection $items): void
    {
        DB::table(self::TABLE)->insertOrIgnore($items->map(static fn (object $item): array => [
            'tenant_id' => (int) $item->tenant_id,
            'marketplace_listing_id' => (int) $item->id,
            'event' => $event,
            'item_expires_at' => $item->expires_at,
            'created_at' => now(),
            'updated_at' => now(),
        ])->values()->all());
    }

    /**
     * The rows for these items at the end dates that were read, not at a new one
     * set by a renewal that arrived meanwhile.
     *
     * @param Collection<int, \stdClass> $items
     */
    private static function notices(string $event, Collection $items): Builder
    {
        return DB::table(self::TABLE)
            ->where('tenant_id', (int) $items->first()->tenant_id)
            ->where('event', $event)
            ->where(static function (Builder $any) use ($items): void {
                foreach ($items as $item) {
                    $any->orWhere(static fn (Builder $one) => $one
                        ->where('marketplace_listing_id', (int) $item->id)
                        ->where('item_expires_at', $item->expires_at));
                }
            });
    }
}
