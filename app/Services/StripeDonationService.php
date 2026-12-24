<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use App\Services\Payments\HostedCheckoutService;
use App\Core\EmailTemplateBuilder;
use App\Core\Mailer;
use App\Core\TenantContext;
use App\I18n\LocaleContext;
use App\Models\VolDonation;
use App\Models\VolGivingDay;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use App\Support\Names\NameReason;
use App\Support\UserDisplayName;

/**
 * StripeDonationService — Stripe payment processing for monetary donations.
 *
 * Handles PaymentIntent creation, webhook event processing (succeeded, failed,
 * refunded), admin-initiated refunds, and donation receipt generation.
 *
 * All financial state changes use DB::transaction(). All Stripe API calls are
 * wrapped in try/catch with Log::error. Amounts are stored as decimals in DB
 * and sent as cents (smallest currency unit) to Stripe.
 */
class StripeDonationService
{
    /**
     * Stripe currencies with NO minor unit — the amount is charged as whole
     * units (e.g. ¥500 is amount=500, not 50000). Charging these ×100 overbills
     * the donor 100×. https://stripe.com/docs/currencies#zero-decimal
     */
    private const ZERO_DECIMAL_CURRENCIES = [
        'bif', 'clp', 'djf', 'gnf', 'jpy', 'kmf', 'krw', 'mga',
        'pyg', 'rwf', 'ugx', 'vnd', 'vuv', 'xaf', 'xof', 'xpf',
    ];

    /** Stripe currencies charged in thousandths (three decimal places). */
    private const THREE_DECIMAL_CURRENCIES = ['bhd', 'jod', 'kwd', 'omr', 'tnd'];

    /**
     * Convert a decimal amount to Stripe's smallest-unit integer for the given
     * currency, honouring zero- and three-decimal currencies.
     */
    private static function toStripeMinorUnits(float $amount, string $currency): int
    {
        $currency = strtolower($currency);

        if (in_array($currency, self::ZERO_DECIMAL_CURRENCIES, true)) {
            return (int) round($amount);
        }

        if (in_array($currency, self::THREE_DECIMAL_CURRENCIES, true)) {
            // Stripe requires three-decimal amounts to be a multiple of 10.
            return (int) (round($amount * 100) * 10);
        }

        return (int) round($amount * 100);
    }

    /**
     * Inverse of toStripeMinorUnits(): convert a Stripe smallest-unit integer
     * back to the decimal amount stored on vol_donations.amount.
     */
    private static function fromStripeMinorUnits(int $minorUnits, string $currency): float
    {
        $currency = strtolower($currency);

        if (in_array($currency, self::ZERO_DECIMAL_CURRENCIES, true)) {
            return (float) $minorUnits;
        }

        if (in_array($currency, self::THREE_DECIMAL_CURRENCIES, true)) {
            return $minorUnits / 1000;
        }

        return $minorUnits / 100;
    }

    /**
     * Create a Stripe PaymentIntent and a pending donation record.
     *
     * @param int   $userId   Authenticated user ID
     * @param int   $tenantId Current tenant ID
     * @param array $data     Keys: amount (decimal), currency (3-letter ISO),
     *                        giving_day_id?, opportunity_id?, community_project_id?,
     *                        message?, is_anonymous?, fund_code?, gift_aid?
     * @return array{client_secret: string, donation_id: int}
     *
     * @throws \RuntimeException On Stripe API failure
     * @throws \InvalidArgumentException On validation failure
     */
    public static function createPaymentIntent(int $userId, int $tenantId, array $data): array
    {
        return self::startCardDonation($userId, $tenantId, $data, null);
    }

    /**
     * Hosted payment page for a card donation (accessible site — no JavaScript).
     *
     * Everything up to the payment is the card-form path, unchanged: the same
     * validation, currency rule, campaign check, organisation, Stripe account and
     * pending donation row. Only the last step differs: a Stripe Checkout Session
     * on the same account, carrying the same metadata, so the existing
     * payment_intent.succeeded handling completes the donation (it adopts the
     * intent by the donation number). A donation is a new row each time, so there
     * is no session to reuse; a double submission is stopped by the caller.
     *
     * @param array{success_url:string, cancel_url:string} $returnUrls
     * @return array{checkout_url:string, donation_id:int}
     */
    public static function createCheckoutSession(int $userId, int $tenantId, array $data, array $returnUrls): array
    {
        return self::startCardDonation($userId, $tenantId, $data, $returnUrls);
    }

    /**
     * @param array{success_url:string, cancel_url:string}|null $hosted null = card form
     */
    private static function startCardDonation(int $userId, int $tenantId, array $data, ?array $hosted): array
    {
        // Two decimals, as the amount is recorded, so the card is charged the same figure.
        $amount = round((float) ($data['amount'] ?? 0), 2);
        if ($amount < 0.50) {
            throw new \InvalidArgumentException('Donation amount must be at least 0.50.');
        }
        if ($amount > 99_999_999.99) { // The most a donation record can hold.
            throw new \InvalidArgumentException(__('api.validation_failed'));
        }

        $tenantCurrency = strtolower(trim((string) TenantContext::runForTenant($tenantId, fn () => TenantContext::getCurrency())));
        $currency = strtolower(trim((string) ($data['currency'] ?? $tenantCurrency)));

        if (strlen($currency) !== 3) {
            throw new \InvalidArgumentException('Currency must be a 3-letter ISO code.');
        }
        // Donations must be in the community's configured currency. Accepting an
        // arbitrary client-supplied currency (a) enabled the zero-decimal 100×
        // mischarge and (b) let a donor inflate a giving day's single-currency
        // running total with a cheap foreign currency (raised_amount sums the
        // raw numeric amount regardless of currency).
        if ($tenantCurrency !== '' && strlen($tenantCurrency) === 3 && $currency !== $tenantCurrency) {
            throw new \InvalidArgumentException(
                __('api.vol_donation_currency_mismatch', ['currency' => strtoupper($tenantCurrency)])
            );
        }

        // The campaign must belong to this community. Until 2026-10-05 the id
        // was stored unchecked, so a stray or foreign id produced a donation
        // linked to a campaign the community could not see.
        $givingDayId = isset($data['giving_day_id']) ? (int) $data['giving_day_id'] : null;
        $givingDayTitle = null;
        if ($givingDayId !== null) {
            $givingDayTitle = DB::table('vol_giving_days')
                ->where('tenant_id', $tenantId)
                ->where('id', $givingDayId)
                ->value('title');
            if ($givingDayTitle === null) {
                throw new \InvalidArgumentException(__('api.vol_giving_day_not_found'));
            }
            $givingDayTitle = (string) $givingDayTitle;
        }

        // The opportunity and community project must belong to this community
        // too (GHSA-4vw7-mwwm-6xq8): both ids were stored unchecked, so a member
        // could persist a donation pointing at another community's record.
        // Checked here, before any Stripe call or donation row.
        $opportunityId = isset($data['opportunity_id']) ? (int) $data['opportunity_id'] : null;
        if ($opportunityId !== null && ! DB::table('vol_opportunities')
            ->where('tenant_id', $tenantId)
            ->where('id', $opportunityId)
            ->exists()) {
            throw new \InvalidArgumentException(__('api.vol_opportunity_not_found'));
        }
        $communityProjectId = isset($data['community_project_id']) ? (int) $data['community_project_id'] : null;
        if ($communityProjectId !== null && ! DB::table('vol_community_projects')
            ->where('tenant_id', $tenantId)
            ->where('id', $communityProjectId)
            ->exists()) {
            throw new \InvalidArgumentException(__('api.vol_project_not_found'));
        }

        // Which organisation the gift benefits — from the campaign, else the
        // opportunity — resolved server-side and shared with the pledge path so
        // the donation row and the Stripe metadata always agree.
        $organisation = VolunteerDonationService::resolveDonationOrganisation(
            $tenantId,
            $givingDayId,
            $opportunityId,
        );

        // Resolve the ACTING user by global id only. $userId is requireAuth()
        // (the caller themselves) and users.id is the global PK, so there is no
        // IDOR. Do NOT tenant-scope this self-lookup: a platform super-admin /
        // cross-tenant actor whose home tenant differs from the request tenant
        // would otherwise be invisible here and get a spurious 'User not found'
        // 500 on a perfectly valid donation. All donation/record writes below stay
        // tenant-scoped.
        $user = DB::table('users')
            ->where('id', $userId)
            ->first(['id', 'first_name', 'last_name', 'profile_type', 'organization_name', 'email', 'stripe_customer_id']);

        if (!$user) {
            throw new \RuntimeException('User not found.');
        }

        $client = StripeService::client();
        $tenantStripeAccountId = DonationStripeAccountService::accountIdForTenantReadyForCharges($tenantId);
        $paymentRoute = DonationStripeAccountService::routeForAccountId($tenantStripeAccountId);

        // Platform fallback can reuse the platform customer. Direct Connect
        // donations create the PaymentIntent in the tenant account, where the
        // platform customer ID would be invalid unless separately mapped.
        $stripeCustomerId = $tenantStripeAccountId ? null : $user->stripe_customer_id;

        if (! $tenantStripeAccountId && empty($stripeCustomerId)) {
            try {
                $customer = $client->customers->create([
                    'email' => $user->email,
                    'name' => UserDisplayName::full($user, NameReason::EXTERNAL_PROCESSOR),
                    'metadata' => [
                        'nexus_user_id' => $userId,
                        'nexus_tenant_id' => $tenantId,
                    ],
                ]);
                $stripeCustomerId = $customer->id;

                // Persist against the same global actor row the SELECT resolved.
                // Tenant-scoping this UPDATE would match 0 rows for a cross-tenant
                // actor, so the new Stripe customer id would never save and every
                // donation would mint a fresh orphan customer.
                DB::table('users')
                    ->where('id', $userId)
                    ->update(['stripe_customer_id' => $stripeCustomerId]);
            } catch (\Exception $e) {
                Log::error('Stripe: failed to create customer', [
                    'user_id' => $userId,
                    'tenant_id' => $tenantId,
                    'error' => $e->getMessage(),
                ]);
                throw new \RuntimeException('Failed to create Stripe customer: ' . $e->getMessage());
            }
        }

        $tenant = DB::table('tenants')
            ->where('id', $tenantId)
            ->first(['name', 'slug']);
        $tenantName = (string) (($tenant->name ?? null) ?: 'Community');
        $tenantSlug = (string) (($tenant->slug ?? null) ?: '');

        $historyRefs = static fn (int $donationId): array => [
            'giving_day_id' => $givingDayId,
            'donation_id' => $donationId,
            'organization_id' => $organisation['id'] ?? null,
        ];

        // The pending donation row is created BEFORE the PaymentIntent, so the
        // PaymentIntent can carry the platform donation number (nexus_donation_id)
        // and a Stripe record can always be traced back to its donation. The
        // intent id is stored on the row straight after; a webhook that lands
        // in between is matched by the donation number (findDonationForIntent).
        $donation = DB::transaction(function () use (
            $tenantId, $userId, $data, $amount, $currency, $user, $tenantStripeAccountId, $paymentRoute,
            $givingDayId, $opportunityId, $communityProjectId, $organisation, $historyRefs
        ) {
            $giftAid = self::normalizeGiftAidDeclaration($data, $currency);

            $attributes = [
                'tenant_id' => $tenantId,
                'user_id' => $userId,
                'opportunity_id' => $opportunityId,
                'community_project_id' => $communityProjectId,
                'giving_day_id' => $givingDayId,
                'organization_id' => $organisation['id'] ?? null,
                'fund_code' => self::normalizeFundCode($data['fund_code'] ?? null),
                'amount' => $amount,
                'currency' => strtoupper($currency),
                'payment_method' => 'stripe',
                'payment_reference' => '',
                'payment_route' => $paymentRoute,
                // E-122: the payment record keeps the donor's full name (receipts, reconciliation).
                'donor_name' => UserDisplayName::full($user, NameReason::LEGAL_RECORD),
                'donor_email' => $user->email ?? '',
                'message' => trim($data['message'] ?? ''),
                'is_anonymous' => !empty($data['is_anonymous']) ? 1 : 0,
                'status' => 'pending',
                'gift_aid_claim_status' => $giftAid['claim_status'],
                'gift_aid_declaration_name' => $giftAid['declaration_name'],
                'gift_aid_address_line1' => $giftAid['address_line1'],
                'gift_aid_address_line2' => $giftAid['address_line2'],
                'gift_aid_town' => $giftAid['town'],
                'gift_aid_postcode' => $giftAid['postcode'],
                'gift_aid_country' => $giftAid['country'],
                'gift_aid_consented_at' => $giftAid['consented_at'],
                'stripe_payment_intent_id' => null,
                'stripe_account_id' => $tenantStripeAccountId,
                'created_at' => now(),
            ];

            $donation = VolDonation::create(self::filterVolDonationColumns($attributes));
            FundraisingHistoryService::record(
                $tenantId, 'donation_started', FundraisingHistoryService::ACTOR_MEMBER, $userId,
                $historyRefs((int) $donation->id), $amount, strtoupper($currency), ['payment_method' => 'stripe'],
            );

            return $donation;
        });

        $intentDescription = self::paymentDescription($tenantName, $organisation, $givingDayTitle);
        $intentMetadata = array_merge([
            'nexus_tenant_id' => (string) $tenantId,
            'nexus_tenant_name' => $tenantName,
            'nexus_tenant_slug' => $tenantSlug,
            'nexus_user_id' => (string) $userId,
            'nexus_donation_id' => (string) $donation->id,
            'nexus_donation_type' => 'monetary',
            'nexus_payment_route' => $paymentRoute,
            'nexus_stripe_account_id' => $tenantStripeAccountId ?: 'platform_default',
        ], self::attributionMetadata($organisation, $givingDayId, $givingDayTitle));

        if ($hosted !== null) {
            return self::openDonationCheckout(
                $donation, $tenantId, $amount, $currency, $intentDescription, $intentMetadata,
                $stripeCustomerId ?: null, (string) ($user->email ?? ''), $tenantStripeAccountId ?: null,
                $hosted, $historyRefs,
            );
        }

        // Create PaymentIntent
        try {
            $paymentIntentParams = [
                'amount' => self::toStripeMinorUnits($amount, $currency),
                'currency' => $currency,
                'description' => $intentDescription,
                'metadata' => $intentMetadata,
            ];

            if ($stripeCustomerId) {
                $paymentIntentParams['customer'] = $stripeCustomerId;
            }

            $stripeOptions = $tenantStripeAccountId ? ['stripe_account' => $tenantStripeAccountId] : [];
            $paymentIntent = $stripeOptions
                ? $client->paymentIntents->create($paymentIntentParams, $stripeOptions)
                : $client->paymentIntents->create($paymentIntentParams);
        } catch (\Exception $e) {
            // The attempt stays on record as failed, with a history entry, so
            // the trail never has a gift that silently disappeared.
            DB::transaction(function () use ($donation, $tenantId, $historyRefs, $e) {
                $affected = DB::table('vol_donations')
                    ->where('id', $donation->id)
                    ->where('tenant_id', $tenantId)
                    ->where('status', 'pending')
                    ->update(['status' => 'failed']);
                if ($affected > 0) {
                    FundraisingHistoryService::record(
                        $tenantId, 'donation_payment_not_started', FundraisingHistoryService::ACTOR_SYSTEM, null,
                        $historyRefs((int) $donation->id), null, null, ['error' => get_class($e)],
                    );
                }
            });
            Log::error('Stripe: failed to create PaymentIntent', [
                'donation_id' => $donation->id,
                'user_id' => $userId,
                'tenant_id' => $tenantId,
                'stripe_account_id' => $tenantStripeAccountId,
                'amount' => $amount,
                'currency' => $currency,
                'error' => $e->getMessage(),
            ]);
            throw new \RuntimeException('Failed to create payment intent: ' . $e->getMessage());
        }

        DB::table('vol_donations')
            ->where('id', $donation->id)
            ->where('tenant_id', $tenantId)
            ->whereNull('stripe_payment_intent_id')
            ->update(['stripe_payment_intent_id' => $paymentIntent->id]);

        Log::info('Stripe: PaymentIntent created for donation', [
            'donation_id' => $donation->id,
            'payment_intent_id' => $paymentIntent->id,
            'user_id' => $userId,
            'tenant_id' => $tenantId,
            'payment_route' => $paymentRoute,
            'stripe_account_id' => $tenantStripeAccountId,
            'organization_id' => $organisation['id'] ?? null,
            'giving_day_id' => $givingDayId,
            'amount' => $amount,
            'currency' => $currency,
        ]);

        // stripe_account_id is part of the contract, not diagnostics: a
        // PaymentIntent created on a connected account can only be confirmed
        // by Stripe.js initialised with that account (`stripeAccount`), so the
        // browser must be told which account the client_secret belongs to.
        return [
            'client_secret' => $paymentIntent->client_secret,
            'donation_id' => $donation->id,
            'stripe_account_id' => $tenantStripeAccountId,
        ];
    }

    /**
     * The PaymentIntent description a finance team sees in the Stripe
     * dashboard and payouts export. Names the organisation the gift benefits
     * and the campaign, so a donation can be reconciled without opening the
     * platform. Stripe caps descriptions; 500 characters is well inside it.
     *
     * @param array{id:int,name:string}|null $organisation
     */
    /**
     * The donation a PaymentIntent belongs to. The donation row is created
     * BEFORE the PaymentIntent (so Stripe can carry its number) and the intent
     * id is saved a moment later, so a webhook can land in between. Fall back
     * to the donation number in the metadata — only for a card donation in the
     * same community that has no intent id yet — and adopt the intent id onto it.
     */
    private static function findDonationForIntent(object $paymentIntent, ?int $metaTenantId): ?object
    {
        $piId = (string) $paymentIntent->id;

        $query = DB::table('vol_donations')->where('stripe_payment_intent_id', $piId);
        if ($metaTenantId) {
            $query->where('tenant_id', $metaTenantId);
        }
        $donation = $query->first();
        if ($donation || !$metaTenantId) {
            return $donation;
        }

        $donationId = (int) ($paymentIntent->metadata->nexus_donation_id ?? 0);
        if ($donationId <= 0) {
            return null;
        }

        $adopted = DB::table('vol_donations')
            ->where('id', $donationId)
            ->where('tenant_id', $metaTenantId)
            ->where('payment_method', 'stripe')
            ->whereNull('stripe_payment_intent_id')
            ->update(['stripe_payment_intent_id' => $piId]);

        return $adopted > 0
            ? DB::table('vol_donations')->where('id', $donationId)->where('tenant_id', $metaTenantId)->first()
            : null;
    }

    /**
     * The record numbers a donation's history entries carry.
     *
     * @return array{giving_day_id: ?int, donation_id: int, organization_id: ?int}
     */
    private static function historyRefs(object $donation): array
    {
        return [
            'giving_day_id' => !empty($donation->giving_day_id) ? (int) $donation->giving_day_id : null,
            'donation_id' => (int) $donation->id,
            'organization_id' => !empty($donation->organization_id) ? (int) $donation->organization_id : null,
        ];
    }

    private static function paymentDescription(string $tenantName, ?array $organisation, ?string $givingDayTitle): string
    {
        $description = $organisation !== null
            ? "Donation to {$organisation['name']} via {$tenantName}"
            : "Donation to {$tenantName}";

        if ($givingDayTitle !== null && $givingDayTitle !== '') {
            $description .= " - {$givingDayTitle}";
        }

        return mb_substr($description, 0, 500);
    }

    /**
     * Which organisation and campaign a donation is for, as PaymentIntent
     * metadata. `nexus_beneficiary` is always set, so a Stripe report can
     * split organisation gifts from community gifts on one key; the others are
     * omitted when they do not apply (Stripe treats an empty value as "unset").
     * Stripe limits a metadata value to 500 characters.
     *
     * @param array{id:int,name:string}|null $organisation
     * @return array<string, string>
     */
    private static function attributionMetadata(?array $organisation, ?int $givingDayId, ?string $givingDayTitle): array
    {
        $metadata = [
            'nexus_beneficiary' => $organisation !== null ? 'organization' : 'community',
        ];
        if ($organisation !== null) {
            $metadata['nexus_organization_id'] = (string) $organisation['id'];
            $metadata['nexus_organization_name'] = mb_substr($organisation['name'], 0, 500);
        }
        if ($givingDayId !== null) {
            $metadata['nexus_giving_day_id'] = (string) $givingDayId;
            if ($givingDayTitle !== null && $givingDayTitle !== '') {
                $metadata['nexus_giving_day_title'] = mb_substr($givingDayTitle, 0, 500);
            }
        }

        return $metadata;
    }

    private static function normalizeFundCode(mixed $value): string
    {
        $fundCode = strtolower(trim((string) $value));
        if ($fundCode === '') {
            return 'general';
        }

        $fundCode = preg_replace('/[^a-z0-9_-]+/', '-', $fundCode) ?: 'general';

        return substr(trim($fundCode, '-_'), 0, 80) ?: 'general';
    }

    /**
     * @param array<string, mixed> $attributes
     * @return array<string, mixed>
     */
    private static function filterVolDonationColumns(array $attributes): array
    {
        static $columns = null;

        if ($columns === null) {
            $columns = array_flip(\Illuminate\Support\Facades\Schema::getColumnListing('vol_donations'));
        }

        return array_intersect_key($attributes, $columns);
    }

    /**
     * Normalise a donor's Gift Aid declaration into vol_donations columns.
     *
     * Gift Aid is a UK/HMRC scheme: only donations made in GBP can be
     * claimed, so a declaration is only marked 'ready' when the donation
     * currency is GBP in addition to the GB address requirements. Non-GBP
     * donations are recorded as 'not_eligible' regardless of address.
     *
     * @param string $currency 3-letter ISO currency code of the donation (any case)
     * @return array{claim_status:string,declaration_name:?string,address_line1:?string,address_line2:?string,town:?string,postcode:?string,country:?string,consented_at:?string}
     */
    private static function normalizeGiftAidDeclaration(array $data, string $currency): array
    {
        $giftAid = is_array($data['gift_aid'] ?? null) ? $data['gift_aid'] : [];
        $enabled = !empty($data['gift_aid_enabled']) || !empty($giftAid['enabled']);
        $country = strtoupper(trim((string) ($giftAid['country'] ?? $data['gift_aid_country'] ?? 'GB')));
        $name = trim((string) ($giftAid['declaration_name'] ?? $data['gift_aid_declaration_name'] ?? ''));
        $line1 = trim((string) ($giftAid['address_line1'] ?? $data['gift_aid_address_line1'] ?? ''));
        $line2 = trim((string) ($giftAid['address_line2'] ?? $data['gift_aid_address_line2'] ?? ''));
        $town = trim((string) ($giftAid['town'] ?? $data['gift_aid_town'] ?? ''));
        $postcode = strtoupper(trim((string) ($giftAid['postcode'] ?? $data['gift_aid_postcode'] ?? '')));
        $isGbp = strtolower(trim($currency)) === 'gbp';
        $ready = $enabled && $isGbp && $country === 'GB' && $name !== '' && $line1 !== '' && $postcode !== '';

        return [
            'claim_status' => $ready ? 'ready' : 'not_eligible',
            'declaration_name' => $ready ? $name : null,
            'address_line1' => $ready ? $line1 : null,
            'address_line2' => $ready && $line2 !== '' ? $line2 : null,
            'town' => $ready && $town !== '' ? $town : null,
            'postcode' => $ready ? $postcode : null,
            'country' => $ready ? 'GB' : null,
            'consented_at' => $ready ? now()->toDateTimeString() : null,
        ];
    }

    /**
     * The hosted-page tail of startCardDonation(). A failure leaves the attempt
     * on record as failed with a history entry, exactly as the card form does.
     *
     * @param array<string,string> $metadata
     * @param array{success_url:string, cancel_url:string} $hosted
     * @return array{checkout_url:string, donation_id:int}
     */
    private static function openDonationCheckout(
        object $donation,
        int $tenantId,
        float $amount,
        string $currency,
        string $description,
        array $metadata,
        ?string $stripeCustomerId,
        string $donorEmail,
        ?string $tenantStripeAccountId,
        array $hosted,
        \Closure $historyRefs,
    ): array {
        try {
            $session = HostedCheckoutService::create([
                'kind' => HostedCheckoutService::KIND_DONATION,
                'amount_minor' => self::toStripeMinorUnits($amount, $currency),
                'currency' => $currency,
                'name' => $description,
                'description' => $description,
                'metadata' => $metadata,
                'customer' => $stripeCustomerId,
                'customer_email' => $stripeCustomerId ? null : ($donorEmail !== '' ? $donorEmail : null),
                'stripe_account' => $tenantStripeAccountId,
                'success_url' => $hosted['success_url'],
                'cancel_url' => $hosted['cancel_url'],
                'idempotency_key' => "vol-donation-checkout-{$tenantId}-{$donation->id}",
                'client_reference_id' => "donation:{$donation->id}",
            ]);
        } catch (\Throwable $e) {
            DB::transaction(function () use ($donation, $tenantId, $historyRefs, $e) {
                $affected = DB::table('vol_donations')
                    ->where('id', $donation->id)
                    ->where('tenant_id', $tenantId)
                    ->where('status', 'pending')
                    ->update(['status' => 'failed']);
                if ($affected > 0) {
                    FundraisingHistoryService::record(
                        $tenantId, 'donation_payment_not_started', FundraisingHistoryService::ACTOR_SYSTEM, null,
                        $historyRefs((int) $donation->id), null, null, ['error' => get_class($e)],
                    );
                }
            });
            Log::error('Stripe: failed to create donation checkout', [
                'donation_id' => $donation->id,
                'tenant_id' => $tenantId,
                'stripe_account_id' => $tenantStripeAccountId,
                'error' => $e->getMessage(),
            ]);
            throw new \RuntimeException('Failed to create checkout session: ' . $e->getMessage());
        }

        DB::table('vol_donations')
            ->where('id', $donation->id)
            ->where('tenant_id', $tenantId)
            ->update(['stripe_checkout_session_id' => (string) $session->id]);

        Log::info('Stripe: Checkout Session created for donation', [
            'donation_id' => $donation->id,
            'checkout_session_id' => $session->id,
            'tenant_id' => $tenantId,
            'stripe_account_id' => $tenantStripeAccountId,
        ]);

        return [
            'checkout_url' => (string) $session->url,
            'donation_id' => (int) $donation->id,
        ];
    }

    /**
     * A member back from the hosted page before the webhook arrives: ask Stripe.
     * The donation is completed ONLY when Stripe reports the session paid and its
     * payment intent succeeded, through the same locked, idempotent
     * handlePaymentSucceeded() the webhook uses. Returns the donation's status,
     * or null when it is not this member's donation.
     */
    public static function reconcileCheckout(int $donationId, int $userId, int $tenantId): ?string
    {
        $donation = DB::table('vol_donations')
            ->where('id', $donationId)
            ->where('tenant_id', $tenantId)
            ->where('user_id', $userId)
            ->first();
        if (!$donation) {
            return null;
        }

        if ($donation->status === 'pending' && !empty($donation->stripe_checkout_session_id)) {
            $account = !empty($donation->stripe_account_id) ? (string) $donation->stripe_account_id : null;
            $session = HostedCheckoutService::retrieve((string) $donation->stripe_checkout_session_id, $account);
            $piId = $session ? HostedCheckoutService::paymentIntentId($session) : null;
            if ($session && (string) ($session->payment_status ?? '') === 'paid' && $piId !== null) {
                try {
                    $pi = StripeService::client()->paymentIntents->retrieve(
                        $piId,
                        [],
                        $account ? ['stripe_account' => $account] : []
                    );
                    if ((string) ($pi->status ?? '') === 'succeeded') {
                        self::handlePaymentSucceeded($pi);
                    }
                } catch (\Throwable $e) {
                    Log::warning('Stripe donation: hosted payment status check failed', [
                        'donation_id' => $donationId,
                        'error' => $e->getMessage(),
                    ]);
                }
            }
            $donation = DB::table('vol_donations')->where('id', $donationId)->where('tenant_id', $tenantId)->first();
        }

        return $donation ? (string) $donation->status : null;
    }

    /** checkout.session.completed: store the intent id against its donation. */
    public static function linkCheckoutPaymentIntent(string $checkoutSessionId, string $paymentIntentId): void
    {
        DB::table('vol_donations')
            ->where('stripe_checkout_session_id', $checkoutSessionId)
            ->whereNull('stripe_payment_intent_id')
            ->update(['stripe_payment_intent_id' => $paymentIntentId]);
    }

    /**
     * checkout.session.expired: the member never paid. The pending donation is
     * closed as failed, with a history entry, as when a payment cannot start.
     */
    public static function handleCheckoutExpired(string $checkoutSessionId): void
    {
        $donation = DB::table('vol_donations')
            ->where('stripe_checkout_session_id', $checkoutSessionId)
            ->first();
        if (!$donation) {
            return;
        }

        DB::transaction(function () use ($donation) {
            $affected = DB::table('vol_donations')
                ->where('id', $donation->id)
                ->where('tenant_id', $donation->tenant_id)
                // A session only expires unpaid; a declined card may already have
                // linked its intent id, so the id is not part of the test.
                ->where('status', 'pending')
                ->update(['status' => 'failed']);
            if ($affected > 0) {
                FundraisingHistoryService::record(
                    (int) $donation->tenant_id, 'donation_payment_not_started', FundraisingHistoryService::ACTOR_STRIPE, null,
                    self::historyRefs($donation), null, null, ['reason' => 'checkout_expired'],
                );
            }
        });
    }

    /**
     * Handle a payment_intent.succeeded webhook event.
     *
     * Marks the donation as completed and increments giving day totals.
     * Idempotent: skips if donation is already completed.
     *
     * @param object $paymentIntent Stripe PaymentIntent object from webhook
     */
    public static function handlePaymentSucceeded(object $paymentIntent): void
    {
        $piId = $paymentIntent->id ?? null;

        if (!$piId) {
            Log::warning('Stripe donation: payment_intent.succeeded with no ID');
            return;
        }

        // Tenant scoping: derive tenant from PaymentIntent metadata when present,
        // and cross-check against the donation record to prevent cross-tenant
        // mix-ups on lookup-by-PI (PI IDs are globally unique, but defense-in-depth).
        $metaTenantId = isset($paymentIntent->metadata->nexus_tenant_id)
            ? (int) $paymentIntent->metadata->nexus_tenant_id
            : null;

        $donation = self::findDonationForIntent($paymentIntent, $metaTenantId);

        if (!$donation) {
            Log::info('Stripe donation: no matching donation for PaymentIntent', [
                'payment_intent_id' => $piId,
                'meta_tenant_id' => $metaTenantId,
            ]);
            return;
        }

        // Idempotent: skip if already completed
        if ($donation->status === 'completed') {
            Log::info('Stripe donation: already completed, skipping', [
                'donation_id' => $donation->id,
                'payment_intent_id' => $piId,
            ]);
            // Email failure must NOT fail the webhook: the money state is
            // already correct, and throwing makes Stripe retry the event for
            // days (a suppressed/bounced donor address fails permanently).
            // The failure marker (receipt_email_failed_at) is kept for ops.
            if (empty($donation->receipt_email_sent_at) && !self::sendDonationReceiptEmail($donation)) {
                Log::warning('Stripe donation: receipt email not sent (will not fail webhook)', [
                    'donation_id' => $donation->id,
                ]);
            }
            return;
        }

        $transitioned = DB::transaction(function () use ($donation, $piId) {
            // Re-read under lock. The status pre-check above runs OUTSIDE this
            // transaction, so a concurrent/late charge.refunded or a reclaimed-
            // and-replayed event could have moved the row. Only pending →
            // completed is valid; a completed/refunded/failed row must not be
            // re-completed or re-increment the giving day.
            $locked = DB::table('vol_donations')
                ->where('id', $donation->id)
                ->where('tenant_id', $donation->tenant_id)
                ->lockForUpdate()
                ->first();

            if (!$locked || $locked->status !== 'pending') {
                return false;
            }

            DB::table('vol_donations')
                ->where('id', $donation->id)
                ->where('tenant_id', $donation->tenant_id)
                ->where('status', 'pending')
                ->update(['status' => 'completed']);

            // Increment giving day raised_amount if applicable
            if (!empty($locked->giving_day_id)) {
                DB::table('vol_giving_days')
                    ->where('id', $locked->giving_day_id)
                    ->where('tenant_id', $donation->tenant_id)
                    ->increment('raised_amount', (float) $locked->amount);
            }

            FundraisingHistoryService::record(
                (int) $locked->tenant_id, 'donation_paid', FundraisingHistoryService::ACTOR_STRIPE, null,
                self::historyRefs($locked), (float) $locked->amount, $locked->currency, null, (string) $piId,
            );

            return true;
        });

        if (!$transitioned) {
            // Another path (late refund, replayed event) already resolved this
            // donation — do not send a fresh receipt or admin notification.
            Log::info('Stripe donation: succeeded event skipped (not pending)', [
                'donation_id' => $donation->id,
                'payment_intent_id' => $piId,
            ]);
            return;
        }

        Log::info('Stripe donation: payment succeeded', [
            'donation_id' => $donation->id,
            'payment_intent_id' => $piId,
            'amount' => $donation->amount,
        ]);

        if (!self::sendDonationReceiptEmail($donation)) {
            Log::warning('Stripe donation: receipt email not sent (will not fail webhook)', [
                'donation_id' => $donation->id,
            ]);
        }

        // Notify tenant admins that a donation was received. Only on first
        // completion (this branch) so re-delivered webhook events don't re-notify.
        // Self-isolating, but guarded again here: a notification failure must
        // never fail the webhook or Stripe retries the event for days.
        try {
            DonationAdminNotificationService::notifyDonationReceived($donation);
        } catch (\Throwable $e) {
            Log::warning('Stripe donation: admin notification failed (will not fail webhook)', [
                'donation_id' => $donation->id,
                'error' => $e->getMessage(),
            ]);
        }
        // The organisation a campaign raises money for hears about each gift.
        // Self-isolating: never throws.
        FundraisingNotificationService::giftReceived((int) $donation->tenant_id, (int) $donation->id);
    }

    private static function sendDonationReceiptEmail(object $donation): bool
    {
        try {
            $donorEmail = $donation->donor_email ?? null;
            $donorName  = $donation->donor_name ?? null;
            $donorLocale = null;

            // Fall back to fetching from users table if donation row lacks email,
            // and always pull preferred_language for recipient-locale rendering.
            if (!empty($donation->user_id)) {
                $userRow = DB::table('users')
                    ->where('id', $donation->user_id)
                    ->where('tenant_id', $donation->tenant_id)
                    ->select(['email', 'first_name', 'last_name', 'profile_type', 'organization_name', 'name', 'preferred_language'])
                    ->first();
                if ($userRow) {
                    $donorLocale = $userRow->preferred_language ?? null;
                    if (empty($donorEmail)) {
                        $donorEmail = $userRow->email ?? '';
                        // E-122: the donor's own name, on their own receipt.
                        $donorName  = $donorName ?: (UserDisplayName::full($userRow, NameReason::SELF) ?: ($userRow->name ?? ''));
                    }
                }
            }

            if (empty($donorEmail)) {
                self::markDonationReceiptEmailAttempt($donation, false);
                return false;
            }

                // Set tenant context if running from webhook (no active context)
                $previousTenantId = TenantContext::currentId();

                try {
                    if ($donation->tenant_id) {
                        TenantContext::setById((int) $donation->tenant_id);
                    }

                    // Render the receipt in the donor's preferred_language so subject,
                    // CTA, info card labels, and body all match THEIR locale rather
                    // than the queue worker's default.
                    $sent = false;
                    LocaleContext::withLocale($donorLocale, function () use (&$sent, $donation, $donorEmail, $donorName) {
                        $tenantName    = TenantContext::getSetting('site_name', 'Project NEXUS');
                        $baseUrl       = TenantContext::getFrontendUrl();
                        $basePath      = TenantContext::getSlugPrefix();
                        $accountUrl    = $baseUrl . $basePath . '/settings';
                        $amountDisplay = number_format((float) $donation->amount, 2) . ' ' . strtoupper($donation->currency ?? 'EUR');
                        $dateDisplay   = \Carbon\Carbon::now()->locale(\App\I18n\FormattingLocale::carbon())->isoFormat('LL');
                        $firstName     = explode(' ', trim($donorName ?: __('emails.common.fallback_name')))[0];

                        $infoCard = [
                            __('emails_created.donation.label_amount') => $amountDisplay,
                            __('emails_created.donation.label_date')   => $dateDisplay,
                        ];

                        $html = EmailTemplateBuilder::make()
                            ->theme('success')
                            ->title(__('emails_created.donation.title'))
                            ->previewText(__('emails_created.donation.preview', ['community' => $tenantName]))
                            ->greeting($firstName)
                            ->paragraph(__('emails_created.donation.body', ['community' => $tenantName]))
                            ->infoCard($infoCard)
                            ->button(__('emails_created.donation.cta'), $accountUrl)
                            ->render();

                        $sent = \App\Services\EmailDispatchService::sendRaw(
                            $donorEmail,
                            __('emails_created.donation.subject', ['community' => $tenantName]),
                            $html,
                            null,
                            null,
                            null,
                            'donation_receipt',
                            ['tenant_id' => (int) $donation->tenant_id]
                        );

                        if (!$sent) {
                            Log::warning('[StripeDonationService] donation receipt email returned false', [
                                'donation_id' => $donation->id ?? null,
                            ]);
                        }
                    });

                    self::markDonationReceiptEmailAttempt($donation, $sent);

                    return $sent;
                } finally {
                    if ($previousTenantId !== null) {
                        TenantContext::setById($previousTenantId);
                    } else {
                        TenantContext::reset();
                    }
                }
        } catch (\Throwable $e) {
            self::markDonationReceiptEmailAttempt($donation, false);
            Log::warning('[StripeDonationService] donation receipt email failed: ' . $e->getMessage());
        }

        return false;
    }

    private static function markDonationReceiptEmailAttempt(object $donation, bool $sent): void
    {
        DB::table('vol_donations')
            ->where('id', $donation->id)
            ->where('tenant_id', $donation->tenant_id)
            ->update([
                'receipt_email_sent_at' => $sent ? now() : null,
                'receipt_email_failed_at' => $sent ? null : now(),
            ]);
    }

    /**
     * Handle a payment_intent.payment_failed webhook event.
     *
     * Marks the donation as failed.
     *
     * @param object $paymentIntent Stripe PaymentIntent object from webhook
     */
    public static function handlePaymentFailed(object $paymentIntent): void
    {
        $piId = $paymentIntent->id ?? null;

        if (!$piId) {
            Log::warning('Stripe donation: payment_intent.payment_failed with no ID');
            return;
        }

        $metaTenantId = isset($paymentIntent->metadata->nexus_tenant_id)
            ? (int) $paymentIntent->metadata->nexus_tenant_id
            : null;

        $donation = self::findDonationForIntent($paymentIntent, $metaTenantId);

        if (!$donation) {
            Log::info('Stripe donation: no matching donation for failed PaymentIntent', [
                'payment_intent_id' => $piId,
                'meta_tenant_id' => $metaTenantId,
            ]);
            return;
        }

        // On a hosted payment page a declined card is not the end: the member can
        // try another card on the same page, and a failed donation can never be
        // completed later. Only the page expiring closes it (handleCheckoutExpired).
        if (!empty($donation->stripe_checkout_session_id ?? null)) {
            Log::info('Stripe donation: payment_failed ignored on an open hosted page', [
                'donation_id' => $donation->id,
                'payment_intent_id' => $piId,
            ]);
            return;
        }

        // Only pending → failed. Stripe does not guarantee event ordering, so a
        // late payment_failed from a first attempt must never clobber a donation
        // already completed (or refunded) by a later attempt's succeeded event.
        $affected = DB::transaction(function () use ($donation, $piId) {
            $affected = DB::table('vol_donations')
                ->where('id', $donation->id)
                ->where('tenant_id', $donation->tenant_id)
                ->where('status', 'pending')
                ->update(['status' => 'failed']);
            if ($affected > 0) {
                FundraisingHistoryService::record(
                    (int) $donation->tenant_id, 'donation_failed', FundraisingHistoryService::ACTOR_STRIPE, null,
                    self::historyRefs($donation), (float) $donation->amount, $donation->currency, null, (string) $piId,
                );
            }

            return $affected;
        });

        Log::warning('Stripe donation: payment failed', [
            'donation_id' => $donation->id,
            'payment_intent_id' => $piId,
            'applied' => $affected > 0,
        ]);
    }

    /**
     * Handle a charge.refunded webhook event.
     *
     * Marks the donation as refunded and decrements giving day totals.
     *
     * @param object $charge Stripe Charge object from webhook
     */
    public static function handleChargeRefunded(object $charge): void
    {
        $piId = $charge->payment_intent ?? null;

        if (!$piId) {
            Log::warning('Stripe donation: charge.refunded with no payment_intent');
            return;
        }

        // Pull tenant from charge.metadata if Stripe copied it from the PI
        $metaTenantId = isset($charge->metadata->nexus_tenant_id)
            ? (int) $charge->metadata->nexus_tenant_id
            : null;

        $query = DB::table('vol_donations')->where('stripe_payment_intent_id', $piId);
        if ($metaTenantId) {
            $query->where('tenant_id', $metaTenantId);
        }
        $donation = $query->first();

        if (!$donation) {
            Log::info('Stripe donation: no matching donation for refunded charge', [
                'payment_intent_id' => $piId,
                'meta_tenant_id' => $metaTenantId,
            ]);
            return;
        }

        if ($donation->status === 'refunded') {
            Log::info('Stripe donation: already refunded, skipping', [
                'donation_id' => $donation->id,
            ]);
            return;
        }

        // charge.refunded also fires for PARTIAL refunds. A partial refund must
        // not flip the donation to refunded (it is still partly a live gift),
        // but the refunded slice has to leave the money reporting: the giving
        // day total is decremented by the delta and the Gift Aid layer claims
        // only the retained amount (2026-07-10 audit M1 — over-claim risk).
        $amountRefunded = (int) ($charge->amount_refunded ?? 0);
        $chargeAmount = (int) ($charge->amount ?? 0);
        if ($chargeAmount <= 0 || $amountRefunded <= 0) {
            Log::warning('Stripe donation: charge.refunded with no usable amounts', [
                'donation_id' => $donation->id,
                'amount_refunded' => $amountRefunded,
                'charge_amount' => $chargeAmount,
            ]);
            return;
        }

        if ($amountRefunded < $chargeAmount) {
            $currency = strtolower((string) ($charge->currency ?? $donation->currency ?? ''));
            self::applyPartialDonationRefund(
                $donation,
                self::fromStripeMinorUnits($amountRefunded, $currency),
                isset($charge->id) ? (string) $charge->id : null,
            );
            return;
        }

        // Shared, idempotent refund-ledger step (see applyDonationRefund): the
        // admin createRefund() path and this charge.refunded webhook may race, so
        // both converge on a single decrement under a row lock.
        self::applyDonationRefund(
            $donation,
            FundraisingHistoryService::ACTOR_STRIPE,
            null,
            isset($charge->id) ? (string) $charge->id : null,
        );

        Log::info('Stripe donation: charge refunded', [
            'donation_id' => $donation->id,
            'payment_intent_id' => $piId,
            'amount' => $donation->amount,
        ]);
    }

    /**
     * Idempotently mark a donation refunded and decrement its giving-day total
     * exactly once, under a row lock. Shared by the admin createRefund() path and
     * the charge.refunded webhook — the admin refund itself fires that webhook, so
     * either may run first and both must converge on a single decrement. A refund
     * racing a still-pending donation does not drive the total negative (only a
     * locked 'completed' row is decremented).
     */
    private static function applyDonationRefund(
        object $donation,
        string $actorKind = FundraisingHistoryService::ACTOR_STRIPE,
        ?int $actorUserId = null,
        ?string $stripeObjectId = null,
    ): void {
        DB::transaction(function () use ($donation, $actorKind, $actorUserId, $stripeObjectId) {
            $locked = DB::table('vol_donations')
                ->where('id', $donation->id)
                ->where('tenant_id', $donation->tenant_id)
                ->lockForUpdate()
                ->first();

            if (!$locked || $locked->status === 'refunded') {
                return;
            }

            $wasCompleted = $locked->status === 'completed';

            $update = ['status' => 'refunded'];
            if (property_exists($locked, 'amount_refunded')) {
                $update['amount_refunded'] = (float) $locked->amount;
            }
            // A declaration already submitted to HMRC needs an adjustment on the
            // next claim — flag it (keeping gift_aid_claimed_at as evidence).
            if (($locked->gift_aid_claim_status ?? null) === 'claimed') {
                $update['gift_aid_claim_status'] = 'refund_after_claim';
            }

            DB::table('vol_donations')
                ->where('id', $donation->id)
                ->where('tenant_id', $donation->tenant_id)
                ->update($update);

            if ($wasCompleted && !empty($locked->giving_day_id)) {
                // A prior PARTIAL refund already took its slice out of the
                // giving day — only the still-unaccounted remainder comes off
                // now, or the two paths together would over-decrement.
                $alreadyRefunded = (float) ($locked->amount_refunded ?? 0);
                $remainder = round((float) $locked->amount - $alreadyRefunded, 2);
                if ($remainder > 0) {
                    DB::table('vol_giving_days')
                        ->where('id', $locked->giving_day_id)
                        ->where('tenant_id', $donation->tenant_id)
                        ->decrement('raised_amount', $remainder);
                }
            }

            // The amount is what THIS refund reverses: the whole gift, less any
            // earlier partial refund already recorded.
            FundraisingHistoryService::record(
                (int) $locked->tenant_id, 'donation_refunded', $actorKind, $actorUserId,
                self::historyRefs($locked),
                round((float) $locked->amount - (float) ($locked->amount_refunded ?? 0), 2),
                $locked->currency, null, $stripeObjectId,
            );
        });
    }

    /**
     * Idempotently record a PARTIAL refund. Stripe's charge.amount_refunded is
     * cumulative across all refunds of a charge, so each webhook delivery is
     * delta-applied under a row lock: replays and repeated partial refunds
     * decrement the giving day exactly once per refunded slice. The donation
     * deliberately stays `completed` — only the refunded portion leaves the
     * reporting (Gift Aid nets amount_refunded out at the export layer).
     *
     * @param object $donation       Pre-read vol_donations row
     * @param float  $refundedTotal  Cumulative refunded amount in donation currency
     */
    private static function applyPartialDonationRefund(object $donation, float $refundedTotal, ?string $chargeId = null): void
    {
        if (!Schema::hasColumn('vol_donations', 'amount_refunded')) {
            Log::warning('Stripe donation: partial refund received but vol_donations.amount_refunded is missing — run migrations; reporting stays overstated', [
                'donation_id' => $donation->id,
            ]);
            return;
        }

        DB::transaction(function () use ($donation, $refundedTotal, $chargeId) {
            $locked = DB::table('vol_donations')
                ->where('id', $donation->id)
                ->where('tenant_id', $donation->tenant_id)
                ->lockForUpdate()
                ->first();

            if (!$locked || $locked->status === 'refunded') {
                return;
            }

            $newTotal = min(round($refundedTotal, 2), (float) $locked->amount);
            $delta = round($newTotal - (float) ($locked->amount_refunded ?? 0), 2);
            if ($delta <= 0) {
                return;
            }

            $update = ['amount_refunded' => $newTotal];
            // Already submitted to HMRC → the next claim needs an adjustment,
            // exactly as for full refunds. A still-'ready' row stays ready: the
            // export claims amount − amount_refunded, so it can never over-claim.
            if (($locked->gift_aid_claim_status ?? null) === 'claimed') {
                $update['gift_aid_claim_status'] = 'refund_after_claim';
            }

            DB::table('vol_donations')
                ->where('id', $donation->id)
                ->where('tenant_id', $donation->tenant_id)
                ->update($update);

            // Only a completed donation ever incremented the giving day, so only
            // then is there anything to take back out.
            if ($locked->status === 'completed' && !empty($locked->giving_day_id)) {
                DB::table('vol_giving_days')
                    ->where('id', $locked->giving_day_id)
                    ->where('tenant_id', $donation->tenant_id)
                    ->decrement('raised_amount', $delta);
            }

            FundraisingHistoryService::record(
                (int) $locked->tenant_id, 'donation_partially_refunded', FundraisingHistoryService::ACTOR_STRIPE, null,
                self::historyRefs($locked), $delta, $locked->currency, ['refunded_total' => $newTotal], $chargeId,
            );

            Log::info('Stripe donation: partial refund recorded', [
                'donation_id' => $donation->id,
                'amount_refunded_total' => $newTotal,
                'delta' => $delta,
            ]);
        });
    }

    /**
     * Create a refund for a completed donation (admin action).
     *
     * @param int      $donationId  Donation ID to refund
     * @param int      $tenantId    Current tenant ID (security check)
     * @param int|null $actorUserId The community admin who pressed Refund (history + Stripe metadata)
     * @return array{success: bool, refund_id: string}
     *
     * @throws \RuntimeException On Stripe API failure or invalid state
     */
    public static function createRefund(int $donationId, int $tenantId, ?int $actorUserId = null): array
    {
        // F-292: one refund attempt per donation at a time, and the donation's
        // state is read INSIDE that claim — two overlapping admin requests used
        // to both pass the `completed` check and both call Stripe.
        $lock = Cache::lock("vol-donation-refund:{$tenantId}:{$donationId}", 120);
        if (! $lock->get()) {
            throw new \RuntimeException('A refund for this donation is already being processed.');
        }

        try {
            return self::createRefundClaimed($donationId, $tenantId, $actorUserId);
        } finally {
            $lock->release();
        }
    }

    /**
     * @return array{success: bool, refund_id: string}
     */
    private static function createRefundClaimed(int $donationId, int $tenantId, ?int $actorUserId): array
    {
        $donation = DB::table('vol_donations')
            ->where('id', $donationId)
            ->where('tenant_id', $tenantId)
            ->first();

        if (!$donation) {
            throw new \RuntimeException('Donation not found.');
        }

        if ($donation->status !== 'completed') {
            throw new \RuntimeException('Only completed donations can be refunded.');
        }

        if (empty($donation->stripe_payment_intent_id)) {
            throw new \RuntimeException('Donation has no associated Stripe payment.');
        }

        $client = StripeService::client();
        $stripeAccountId = DonationStripeAccountService::normalizeAccountId($donation->stripe_account_id ?? null);

        try {
            // The refund carries the same trail as the payment, so the Stripe
            // dashboard shows which donation was refunded and by whom.
            $refundParams = [
                'payment_intent' => $donation->stripe_payment_intent_id,
                'metadata' => array_filter([
                    'nexus_tenant_id' => (string) $tenantId,
                    'nexus_donation_id' => (string) $donationId,
                    'nexus_giving_day_id' => !empty($donation->giving_day_id) ? (string) $donation->giving_day_id : null,
                    'nexus_organization_id' => !empty($donation->organization_id) ? (string) $donation->organization_id : null,
                    'nexus_refunded_by_user_id' => $actorUserId ? (string) $actorUserId : null,
                ]),
            ];
            $stripeOptions = DonationStripeAccountService::stripeOptionsForAccountId($stripeAccountId);
            // F-292: a stable key per donation, so a repeated request is the
            // SAME refund to Stripe rather than a second one it must reject.
            $stripeOptions['idempotency_key'] = "vol-donation-refund-{$tenantId}-{$donationId}";
            $refund = $client->refunds->create($refundParams, $stripeOptions);
        } catch (\Exception $e) {
            Log::error('Stripe: failed to create refund', [
                'donation_id' => $donationId,
                'payment_intent_id' => $donation->stripe_payment_intent_id,
                'stripe_account_id' => $stripeAccountId,
                'error' => $e->getMessage(),
            ]);
            throw new \RuntimeException('Failed to process refund: ' . $e->getMessage());
        }

        // Idempotent under a row lock: creating the Stripe refund above fires a
        // charge.refunded webhook that handleChargeRefunded() also processes.
        // Re-reading the locked row here (instead of trusting the stale pre-Stripe
        // read) ensures the giving day is decremented exactly once whichever path
        // commits first (VOL-BE-003).
        FundraisingHistoryService::record(
            $tenantId, 'donation_refund_requested', FundraisingHistoryService::ACTOR_COMMUNITY_ADMIN, $actorUserId,
            self::historyRefs($donation), (float) $donation->amount, $donation->currency, null, (string) $refund->id,
        );
        self::applyDonationRefund(
            $donation,
            FundraisingHistoryService::ACTOR_COMMUNITY_ADMIN,
            $actorUserId,
            (string) $refund->id,
        );

        Log::info('Stripe donation: admin refund processed', [
            'donation_id' => $donationId,
            'refund_id' => $refund->id,
            'payment_route' => DonationStripeAccountService::routeForAccountId($stripeAccountId),
            'stripe_account_id' => $stripeAccountId,
            'amount' => $donation->amount,
        ]);

        return [
            'success' => true,
            'refund_id' => $refund->id,
        ];
    }

    /**
     * Get a formatted donation receipt.
     *
     * Accessible by the donor or by an admin of the same tenant.
     *
     * @param int $donationId Donation ID
     * @param int $userId     Requesting user ID
     * @param int $tenantId   Current tenant ID
     * @return array|null Receipt data or null if not found/not authorized
     */
    public static function getDonationReceipt(int $donationId, int $userId, int $tenantId): ?array
    {
        $donation = DB::table('vol_donations')
            ->where('id', $donationId)
            ->where('tenant_id', $tenantId)
            ->first();

        if (!$donation) {
            return null;
        }

        // Check authorization: must be the donor or an admin
        $isOwner = (int) $donation->user_id === $userId;
        $isAdmin = false;

        if (!$isOwner) {
            $user = DB::table('users')
                ->where('id', $userId)
                ->where('tenant_id', $tenantId)
                ->first(['role', 'is_super_admin', 'is_tenant_super_admin']);

            if ($user) {
                $isAdmin = in_array($user->role ?? '', ['admin', 'tenant_admin', 'super_admin', 'god'], true)
                    || !empty($user->is_super_admin)
                    || !empty($user->is_tenant_super_admin);
            }
        }

        if (!$isOwner && !$isAdmin) {
            return null;
        }

        $tenant = TenantContext::get();
        $tenantName = $tenant['name'] ?? 'Community';

        // Build donor display name
        $donorName = $donation->donor_name ?? '';
        if ($donation->is_anonymous) {
            $donorName = __('api.vol_activity_donor_anonymous');
        }

        // Name the organisation and campaign the gift went to. Shown whatever
        // the organisation's current status — the gift still went to it.
        $organisationName = !empty($donation->organization_id)
            ? DB::table('vol_organizations')
                ->where('tenant_id', $tenantId)
                ->where('id', (int) $donation->organization_id)
                ->value('name')
            : null;
        $givingDayTitle = !empty($donation->giving_day_id)
            ? DB::table('vol_giving_days')
                ->where('tenant_id', $tenantId)
                ->where('id', (int) $donation->giving_day_id)
                ->value('title')
            : null;

        return [
            'donation_id' => $donation->id,
            'organization_name' => $organisationName !== null ? (string) $organisationName : null,
            'giving_day_title' => $givingDayTitle !== null ? (string) $givingDayTitle : null,
            'donor_name' => $donorName,
            'donor_email' => $donation->is_anonymous ? null : ($donation->donor_email ?? null),
            'amount' => number_format((float) $donation->amount, 2, '.', ''),
            'currency' => $donation->currency,
            'status' => $donation->status,
            'payment_method' => $donation->payment_method,
            'payment_reference' => $donation->stripe_payment_intent_id ?? $donation->payment_reference ?? '',
            'message' => $donation->message ?? '',
            'tenant_name' => $tenantName,
            'date' => $donation->created_at,
            'is_anonymous' => (bool) $donation->is_anonymous,
        ];
    }
}
