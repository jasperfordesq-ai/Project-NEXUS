<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Http\Controllers\Api;

use App\Core\TenantContext;
use App\Services\ImageUploadService;
use App\Services\MerchantOnboardingService;
use Illuminate\Http\JsonResponse;

/**
 * MerchantOnboardingController — Self-serve business onboarding wizard (AG48).
 *
 * Endpoints (v2, all auth-required):
 *   GET  /v2/merchant-onboarding/status   status()     — current wizard state
 *   POST /v2/merchant-onboarding/step-1   saveStep1()  — business identity
 *   POST /v2/merchant-onboarding/step-2   saveStep2()  — location & opening hours
 *   POST /v2/merchant-onboarding/step-3   saveStep3()  — profile & cover images
 *   POST /v2/merchant-onboarding/complete complete()   — finalise wizard + badge
 *
 * Feature gate: marketplace must be enabled for the tenant.
 *
 * Do NOT modify MarketplaceSellerController.php — this is a separate controller
 * dedicated to the onboarding wizard flow only.
 */
class MerchantOnboardingController extends BaseApiController
{
    protected bool $isV2Api = true;

    public function __construct(private readonly ImageUploadService $imageUploadService)
    {
    }

    // ─────────────────────────────────────────────────────────────────────────
    //  Guards
    // ─────────────────────────────────────────────────────────────────────────

    private function ensureFeature(): ?JsonResponse
    {
        if (!TenantContext::hasFeature('marketplace')) {
            return $this->respondForbidden(
                'The marketplace feature is not enabled for this community.',
                'FEATURE_DISABLED'
            );
        }
        return null;
    }

    private function ensureAuth(): ?JsonResponse
    {
        if (!auth()->check()) {
            return $this->respondUnauthorized();
        }
        return null;
    }

    private function tenantId(): int
    {
        return (int) TenantContext::getId();
    }

    private function userId(): int
    {
        return (int) auth()->id();
    }

    // ─────────────────────────────────────────────────────────────────────────
    //  GET /v2/merchant-onboarding/status
    // ─────────────────────────────────────────────────────────────────────────

    /**
     * Return the current onboarding status for the authenticated user.
     */
    public function status(): JsonResponse
    {
        if ($err = $this->ensureAuth()) {
            return $err;
        }
        if ($err = $this->ensureFeature()) {
            return $err;
        }

        $status = MerchantOnboardingService::getOnboardingStatus(
            $this->tenantId(),
            $this->userId()
        );

        return $this->respondWithData($status);
    }

    // ─────────────────────────────────────────────────────────────────────────
    //  POST /v2/merchant-onboarding/step-1
    // ─────────────────────────────────────────────────────────────────────────

    /**
     * Save Step 1 — Business identity.
     *
     * Body: {
     *   business_name: string (required for seller_type=business),
     *   display_name:  string,
     *   bio:           string,
     *   seller_type:   'private'|'business',
     *   business_registration?: string
     * }
     */
    public function saveStep1(): JsonResponse
    {
        if ($err = $this->ensureAuth()) {
            return $err;
        }
        if ($err = $this->ensureFeature()) {
            return $err;
        }

        $sent = request()->validate([
            'business_name'         => 'nullable|string|max:200',
            'display_name'          => 'nullable|string|max:100',
            'bio'                   => 'nullable|string|max:2000',
            'seller_type'           => 'nullable|in:private,business',
            'business_registration' => 'nullable|string|max:100',
        ]);

        // A business name or number sent empty has been cleared; the rest is never emptied here.
        $data = array_filter(
            ['seller_type' => $sent['seller_type'] ?? 'business'] + $sent,
            static fn ($value, string $key): bool => $value !== null || in_array($key, ['business_name', 'business_registration'], true),
            ARRAY_FILTER_USE_BOTH,
        );

        $profile = MerchantOnboardingService::saveStep1(
            $this->tenantId(),
            $this->userId(),
            $data
        );

        return $this->respondWithData(['profile' => $profile]);
    }

    // ─────────────────────────────────────────────────────────────────────────
    //  POST /v2/merchant-onboarding/step-2
    // ─────────────────────────────────────────────────────────────────────────

    /**
     * Save Step 2 — Location and opening hours.
     *
     * Body: {
     *   business_address: { street, city, postal_code, country },
     *   opening_hours?:   { mon?: {open, close}|null, tue?: ..., sun?: ... }
     * }
     */
    public function saveStep2(): JsonResponse
    {
        if ($err = $this->ensureAuth()) {
            return $err;
        }
        if ($err = $this->ensureFeature()) {
            return $err;
        }

        $data = [];

        $address = $this->input('business_address');
        if ($address !== null) {
            $data['business_address'] = $address;
        }

        $hours = $this->input('opening_hours');
        if ($hours !== null) {
            $hours = self::openingHours($hours);
            if ($hours === null) {
                return $this->respondWithError('VALIDATION_ERROR', __('api.marketplace_opening_hours_format'), 'opening_hours', 422);
            }
            $data['opening_hours'] = $hours;
        }

        $profile = MerchantOnboardingService::saveStep2(
            $this->tenantId(),
            $this->userId(),
            $data
        );

        return $this->respondWithData(['profile' => $profile]);
    }

    /**
     * The hours with every time as HH:MM, or null when one cannot be read.
     *
     * Versions of the phone app from before 2027 have plain text boxes for
     * these, so "9", "9:00" and "9.30" arrive as typed. Closing may be earlier
     * than opening: that is a shop open past midnight.
     *
     * @return array<string, array{open: string, close: string}|null>|null
     */
    private static function openingHours(mixed $hours): ?array
    {
        if (! is_array($hours)) {
            return null;
        }
        $time = static fn (mixed $value): ?string => is_scalar($value)
            && preg_match('/^\s*(\d{1,2})(?:[:.](\d{2}))?(?::\d{2})?\s*$/', (string) $value, $parts)
            && (int) $parts[1] < 24 && (int) ($parts[2] ?? 0) < 60
                ? sprintf('%02d:%02d', (int) $parts[1], (int) ($parts[2] ?? 0))
                : null;
        $tidy = [];
        foreach ($hours as $day => $times) {
            if ($times === null) {
                $tidy[$day] = null;
                continue;
            }
            $open = is_array($times) ? $time($times['open'] ?? null) : null;
            $close = is_array($times) ? $time($times['close'] ?? null) : null;
            if ($open === null || $close === null) {
                return null;
            }
            $tidy[$day] = ['open' => $open, 'close' => $close];
        }

        return $tidy;
    }

    // ─────────────────────────────────────────────────────────────────────────
    //  POST /v2/merchant-onboarding/step-3
    // ─────────────────────────────────────────────────────────────────────────

    /**
     * Save Step 3 — Profile photo and optional cover image (already-uploaded URLs).
     *
     * Body: {
     *   avatar_url?:       string,
     *   cover_image_url?:  string
     * }
     */
    public function saveStep3(): JsonResponse
    {
        if ($err = $this->ensureAuth()) {
            return $err;
        }
        if ($err = $this->ensureFeature()) {
            return $err;
        }

        $avatarUrl     = $this->input('avatar_url');
        $coverImageUrl = $this->input('cover_image_url');

        if (empty($avatarUrl)) {
            return $this->respondWithError(
                'VALIDATION_ERROR',
                'avatar_url is required.',
                'avatar_url'
            );
        }

        $profile = MerchantOnboardingService::saveStep3(
            $this->tenantId(),
            $this->userId(),
            (string) $avatarUrl,
            $coverImageUrl ? (string) $coverImageUrl : null
        );

        return $this->respondWithData(['profile' => $profile]);
    }

    // ─────────────────────────────────────────────────────────────────────────
    //  POST /v2/merchant-onboarding/complete
    // ─────────────────────────────────────────────────────────────────────────

    /**
     * POST /v2/merchant-onboarding/image - Upload an image for step 3.
     */
    public function uploadImage(): JsonResponse
    {
        if ($err = $this->ensureAuth()) {
            return $err;
        }
        if ($err = $this->ensureFeature()) {
            return $err;
        }

        $this->rateLimit('merchant_onboarding_image_upload', 20, 60);

        $request = request();
        $field = match (true) {
            $request->hasFile('avatar') => 'avatar',
            $request->hasFile('cover_image') => 'cover_image',
            $request->hasFile('image') => 'image',
            default => null,
        };

        if ($field === null) {
            return $this->respondWithError(
                'VALIDATION_ERROR',
                __('api.no_image_uploaded'),
                'image',
                422
            );
        }

        try {
            $uploaded = $this->imageUploadService->upload(
                $request->file($field),
                'marketplace/sellers'
            );
        } catch (\InvalidArgumentException) {
            return $this->respondWithError(
                'VALIDATION_ERROR',
                __('api.failed_upload_image'),
                $field,
                422
            );
        }

        return $this->respondWithData($uploaded);
    }

    /**
     * Finalise the onboarding wizard.
     *
     * Sets onboarding_completed_at and grants the 'marktplatz_partner' badge.
     */
    public function complete(): JsonResponse
    {
        if ($err = $this->ensureAuth()) {
            return $err;
        }
        if ($err = $this->ensureFeature()) {
            return $err;
        }

        $result = MerchantOnboardingService::completeOnboarding(
            $this->tenantId(),
            $this->userId()
        );

        return $this->respondWithData($result);
    }
}
