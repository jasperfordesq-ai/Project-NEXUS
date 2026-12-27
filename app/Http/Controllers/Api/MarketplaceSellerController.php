<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Http\Controllers\Api;

use App\Core\TenantContext;
use App\Models\MarketplaceShippingOption;
use App\Services\MarketplaceConfigurationService;
use App\Services\MarketplacePaymentService;
use App\Services\MarketplaceSellerService;
use App\Services\MarketplaceShippingOptionService;
use Illuminate\Http\JsonResponse;

/**
 * MarketplaceSellerController — Seller profiles and dashboard for the marketplace module.
 *
 * Endpoints (v2):
 *   GET  /v2/marketplace/sellers/{id}           show()          — authenticated seller profile
 *   GET  /v2/marketplace/sellers/{id}/listings   listings()      — authenticated seller listings
 *   POST /v2/marketplace/seller/profile          updateProfile() — create/update own profile (auth)
 *   GET  /v2/marketplace/seller/dashboard        dashboard()     — seller dashboard stats (auth)
 *   GET  /v2/marketplace/seller/onboard/status   onboardStatus() — Stripe onboarding status (auth)
 */
class MarketplaceSellerController extends BaseApiController
{
    protected bool $isV2Api = true;

    /**
     * Ensure the marketplace feature is enabled for the current tenant.
     */
    private function ensureFeature(): void
    {
        if (!TenantContext::hasFeature('marketplace')) {
            throw new \Illuminate\Http\Exceptions\HttpResponseException(
                $this->respondWithError('FEATURE_DISABLED', __('api.marketplace_feature_disabled'), null, 403)
            );
        }
    }

    // -----------------------------------------------------------------
    //  GET /v2/marketplace/sellers/{id}
    // -----------------------------------------------------------------

    /**
     * Get a seller profile for an authenticated marketplace member.
     */
    public function show(int $id): JsonResponse
    {
        $this->ensureFeature();
        $userId = $this->requireAuth();
        $this->rateLimit('marketplace_seller_view', 60, 60);

        $seller = MarketplaceSellerService::findForViewer($id, $userId);
        $profile = $seller !== null
            ? MarketplaceSellerService::getMemberProfile((int) $seller->id, $userId)
            : null;

        if ($profile === null) {
            return $this->respondWithError('NOT_FOUND', __('api.marketplace_seller_profile_not_found'), null, 404);
        }

        return $this->respondWithData($profile);
    }

    // -----------------------------------------------------------------
    //  GET /v2/marketplace/sellers/{id}/listings
    // -----------------------------------------------------------------

    /**
     * Get a seller's listings for an authenticated marketplace member.
     */
    public function listings(int $id): JsonResponse
    {
        $this->ensureFeature();
        $userId = $this->requireAuth();
        $this->rateLimit('marketplace_seller_listings', 60, 60);

        $profile = MarketplaceSellerService::findForViewer($id, $userId);
        if (!$profile) {
            return $this->respondWithError('NOT_FOUND', __('api.marketplace_seller_profile_not_found'), null, 404);
        }

        $limit = $this->queryInt('per_page', 20, 1, 100);
        $cursor = $this->query('cursor');

        $result = MarketplaceSellerService::getSellerListings($profile->user_id, $userId, $limit, $cursor);

        return $this->respondWithCollection(
            $result['items'] ?? [],
            $result['cursor'] ?? null,
            $limit,
            $result['has_more'] ?? false
        );
    }

    /**
     * GET /v2/marketplace/sellers/{id}/ratings - The buyers' ratings that
     * `avg_rating` and `total_ratings` on the seller page are made of.
     */
    public function ratings(int $id): JsonResponse
    {
        $this->ensureFeature();
        $userId = $this->requireAuth();
        $this->rateLimit('marketplace_seller_view', 60, 60);

        $profile = MarketplaceSellerService::findForViewer($id, $userId);
        if (!$profile) {
            return $this->respondWithError('NOT_FOUND', __('api.marketplace_seller_profile_not_found'), null, 404);
        }

        $limit = $this->queryInt('per_page', 20, 1, 100);
        $result = MarketplaceSellerService::getRatings((int) $profile->user_id, $userId, $limit, $this->query('cursor'));

        return $this->respondWithCollection($result['items'], $result['cursor'], $limit, $result['has_more']);
    }

    /**
     * GET /v2/marketplace/sellers/{id}/shipping-options - Public active shipping options.
     */
    public function shippingOptionsForSeller(int $id): JsonResponse
    {
        $this->ensureFeature();
        $userId = $this->requireAuth();
        $this->rateLimit('marketplace_seller_shipping_public', 60, 60);

        $profile = MarketplaceSellerService::findForViewer($id, $userId, toFinishAPurchase: true);

        if (!$profile) {
            return $this->respondWithError('NOT_FOUND', __('api.marketplace_seller_profile_not_found'), null, 404);
        }

        $options = MarketplaceShippingOptionService::getSellerOptions($profile->id);

        return $this->respondWithData($options);
    }

    // -----------------------------------------------------------------
    //  POST /v2/marketplace/seller/profile
    // -----------------------------------------------------------------

    /**
     * Create or update the authenticated user's seller profile.
     */
    public function updateProfile(): JsonResponse
    {
        $this->ensureFeature();
        $this->rateLimit('marketplace_seller_update', 30, 60);

        $userId = $this->requireAuth();

        $validated = request()->validate([
            'display_name' => 'nullable|string|max:100',
            'bio' => 'nullable|string|max:1000',
            'seller_type' => 'nullable|string|in:private,business',
            'business_name' => 'nullable|string|max:200|required_if:seller_type,business',
        ]);

        $profile = MarketplaceSellerService::getOrCreateProfile($userId);
        $profile = MarketplaceSellerService::update($profile, $validated);

        return $this->respondWithData($profile->toArray());
    }

    // -----------------------------------------------------------------
    //  GET /v2/marketplace/seller/dashboard
    // -----------------------------------------------------------------

    /**
     * Get seller dashboard stats for the authenticated user.
     */
    public function dashboard(): JsonResponse
    {
        $this->ensureFeature();
        $this->rateLimit('marketplace_seller_dashboard', 60, 60);

        $userId = $this->requireAuth();

        // Ensure the seller profile exists
        MarketplaceSellerService::getOrCreateProfile($userId);

        $stats = MarketplaceSellerService::getDashboardStats($userId);

        return $this->respondWithData($stats);
    }

    // -----------------------------------------------------------------
    //  GET /v2/marketplace/seller/onboard/status
    // -----------------------------------------------------------------

    /**
     * Get Stripe Connect onboarding status for the authenticated seller.
     */
    public function onboardStatus(): JsonResponse
    {
        $this->ensureFeature();
        $this->rateLimit('marketplace_seller_onboard', 30, 60);

        $userId = $this->requireAuth();

        $profile = MarketplaceSellerService::getOrCreateProfile($userId);
        $stripeStatus = MarketplacePaymentService::checkOnboardingStatus($userId);

        return $this->respondWithData([
            'stripe_account_id' => $profile->stripe_account_id,
            'stripe_onboarding_complete' => (bool) $stripeStatus['onboarded'],
            'details_submitted' => (bool) $stripeStatus['details_submitted'],
            'charges_enabled' => (bool) $stripeStatus['charges_enabled'],
            'payouts_enabled' => (bool) $stripeStatus['payouts_enabled'],
        ]);
    }

    // -----------------------------------------------------------------
    //  Shipping Options (Phase 4 — MKT31)
    // -----------------------------------------------------------------

    /**
     * GET /v2/marketplace/seller/shipping-options — List seller's shipping options.
     */
    public function shippingOptions(): JsonResponse
    {
        $this->ensureFeature();
        $this->rateLimit('marketplace_seller_shipping', 60, 60);

        $userId = $this->requireAuth();
        $profile = MarketplaceSellerService::getOrCreateProfile($userId);

        $options = MarketplaceShippingOptionService::getSellerOptions($profile->id);

        return $this->respondWithData($options);
    }

    /**
     * POST /v2/marketplace/seller/shipping-options — Create a shipping option.
     */
    public function createShippingOption(): JsonResponse
    {
        $this->ensureFeature();
        if (! MarketplaceConfigurationService::allowShipping()) {
            return $this->respondWithError(
                'FEATURE_DISABLED',
                __('api.marketplace_shipping_disabled'),
                null,
                403,
            );
        }
        $this->rateLimit('marketplace_seller_shipping', 30, 60);

        $userId = $this->requireAuth();
        $profile = MarketplaceSellerService::getOrCreateProfile($userId);

        $validated = request()->validate([
            'courier_name' => 'required|string|max:100',
            'courier_code' => 'nullable|string|max:50',
            'price' => 'required|numeric|min:0',
            'currency' => 'nullable|string|max:3',
            'estimated_days' => 'nullable|integer|min:1|max:365',
            'is_default' => 'nullable|boolean',
        ]);

        try {
            $option = MarketplaceShippingOptionService::createOption($profile->id, $validated);
        } catch (\InvalidArgumentException $e) {
            return $this->respondWithError('VALIDATION_ERROR', $e->getMessage(), null, 422);
        }

        return $this->respondWithData([
            'id' => $option->id,
            'courier_name' => $option->courier_name,
            'courier_code' => $option->courier_code,
            'price' => (float) $option->price,
            'currency' => $option->currency,
            'estimated_days' => $option->estimated_days,
            'is_default' => $option->is_default,
            'is_active' => $option->is_active,
        ], null, 201);
    }

    /**
     * PUT /v2/marketplace/seller/shipping-options/{id} — Update a shipping option.
     */
    public function updateShippingOption(int $id): JsonResponse
    {
        $this->ensureFeature();
        if (! MarketplaceConfigurationService::allowShipping()) {
            return $this->respondWithError(
                'FEATURE_DISABLED',
                __('api.marketplace_shipping_disabled'),
                null,
                403,
            );
        }
        $this->rateLimit('marketplace_seller_shipping', 30, 60);

        $userId = $this->requireAuth();
        $profile = MarketplaceSellerService::getOrCreateProfile($userId);

        $option = MarketplaceShippingOption::where('id', $id)
            ->where('seller_id', $profile->id)
            ->first();

        if (!$option) {
            return $this->respondWithError('NOT_FOUND', __('api.marketplace_shipping_option_not_found'), null, 404);
        }

        $validated = request()->validate([
            'courier_name' => 'sometimes|string|max:100',
            'courier_code' => 'nullable|string|max:50',
            'price' => 'sometimes|numeric|min:0',
            'currency' => 'nullable|string|max:3',
            'estimated_days' => 'nullable|integer|min:1|max:365',
            'is_default' => 'nullable|boolean',
            'is_active' => 'nullable|boolean',
        ]);

        try {
            $updated = MarketplaceShippingOptionService::updateOption($option, $validated);
        } catch (\InvalidArgumentException $e) {
            return $this->respondWithError('VALIDATION_ERROR', $e->getMessage(), null, 422);
        }

        return $this->respondWithData([
            'id' => $updated->id,
            'courier_name' => $updated->courier_name,
            'courier_code' => $updated->courier_code,
            'price' => (float) $updated->price,
            'currency' => $updated->currency,
            'estimated_days' => $updated->estimated_days,
            'is_default' => $updated->is_default,
            'is_active' => $updated->is_active,
        ]);
    }

    /**
     * DELETE /v2/marketplace/seller/shipping-options/{id} — Delete a shipping option.
     */
    public function deleteShippingOption(int $id): JsonResponse
    {
        $this->ensureFeature();
        $this->rateLimit('marketplace_seller_shipping', 30, 60);

        $userId = $this->requireAuth();
        $profile = MarketplaceSellerService::getOrCreateProfile($userId);

        try {
            MarketplaceShippingOptionService::deleteOption($id, $profile->id);
        } catch (\InvalidArgumentException $e) {
            return $this->respondWithError('NOT_FOUND', $e->getMessage(), null, 404);
        }

        return $this->noContent();
    }
}
