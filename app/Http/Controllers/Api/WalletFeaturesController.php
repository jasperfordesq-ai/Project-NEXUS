<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Http\Controllers\Api;

use Illuminate\Http\JsonResponse;
use App\Services\BlockUserService;
use App\Support\Members\MemberProfileVisibility;
use Illuminate\Support\Facades\DB;
use App\Core\TenantContext;
use App\Services\CommunityFundService;
use App\Services\TransactionCategoryService;
use App\Services\ExchangeRatingService;
use App\Services\CreditDonationService;
use App\Services\StartingBalanceService;
use App\Services\TransactionExportService;

/**
 * WalletFeaturesController -- Extended wallet: community fund, categories,
 * ratings, donations, statements.
 *
 * Fully migrated from ob_start() delegation to direct service calls.
 */
class WalletFeaturesController extends BaseApiController
{
    protected bool $isV2Api = true;

    public function __construct(
        private readonly CommunityFundService $communityFundService,
        private readonly CreditDonationService $creditDonationService,
        private readonly ExchangeRatingService $exchangeRatingService,
        private readonly StartingBalanceService $startingBalanceService,
        private readonly TransactionCategoryService $transactionCategoryService,
        private readonly TransactionExportService $transactionExportService,
    ) {}

    // ============================================
    // COMMUNITY FUND (W1)
    // ============================================

    // 🔴 The six gates below ask `hasModule('wallet')`, NOT `hasFeature('wallet')`.
    //
    // `wallet` lives in `TenantFeatureConfig::MODULE_DEFAULTS`, not in `FEATURE_DEFAULTS`.
    // `hasFeature('wallet')` therefore returned false for EVERY tenant on the platform,
    // always — `mergeFeatureDefaults()` starts from the feature defaults, and `wallet` is
    // simply not a key there, so nothing could ever make it true short of a tenant writing
    // a `wallet` key into its `features` JSON by hand. No tenant does.
    //
    // Consequence, found by walking the mobile wallet on 2026-08-22: a member donates a
    // credit, the fund account records it (`community_fund_accounts` balance 1.00,
    // `community_fund_transactions` row written), and the balance endpoint answers
    // `{"balance": 0, "enabled": false}`. The mobile wallet duly shows FUND 0h / DEPOSITED
    // 0h / DONATED 0h, so the member's donation is invisible to them and to everyone else.
    // Deposit, withdraw, the fund's own donate route and the transaction-category endpoints
    // were dead the same way.
    //
    // The member-facing `donate()` at the bottom of this controller is NOT gated, which is
    // why donating worked while seeing the result did not.

    /** GET /api/v2/wallet/community-fund/balance */
    public function communityFundBalance(): JsonResponse
    {
        $this->requireAuth();

        if (!TenantContext::hasModule('wallet')) {
            return $this->respondWithData(['balance' => 0, 'enabled' => false]);
        }

        $data = $this->communityFundService->getBalance();

        return $this->respondWithData($data);
    }

    /** GET /api/v2/wallet/community-fund/transactions */
    public function communityFundTransactions(): JsonResponse
    {
        $this->requireAuth();

        if (!TenantContext::hasModule('wallet')) {
            return $this->respondWithData(['balance' => 0, 'enabled' => false]);
        }

        $limit = $this->queryInt('limit', 20, 1, 100);
        $offset = $this->queryInt('offset', 0, 0);

        // F-104: members see totals and movements; only admins see who and why.
        $result = $this->communityFundService->getTransactions($limit, $offset, !$this->callerIsAdminTier());

        return $this->respondWithData($result['items'], ['total' => $result['total']]);
    }

    /** POST /api/v2/wallet/community-fund/deposit */
    public function communityFundDeposit(): JsonResponse
    {
        $userId = $this->requireAuth();
        $this->requireAdmin();

        if (!TenantContext::hasModule('wallet')) {
            return $this->respondWithData(['balance' => 0, 'enabled' => false]);
        }

        $data = $this->getAllInput();

        if (empty($data['amount']) || (float) $data['amount'] <= 0) {
            return $this->error(__('api.amount_gt_zero'), 400);
        }
        if (self::hasSubCentPrecision($data['amount'])) {
            return $this->error(__('api.wallet_transfer_amount_precision'), 400);
        }

        $result = $this->communityFundService->adminDeposit(
            $userId,
            (float) $data['amount'],
            $data['description'] ?? ''
        );

        if (!$result['success']) {
            return $this->error($result['error'], 400);
        }

        return $this->respondWithData(
            ['balance' => $result['balance']],
            null,
            200
        );
    }

    /** POST /api/v2/wallet/community-fund/withdraw */
    public function communityFundWithdraw(): JsonResponse
    {
        $userId = $this->requireAuth();
        $this->requireAdmin();

        if (!TenantContext::hasModule('wallet')) {
            return $this->respondWithData(['balance' => 0, 'enabled' => false]);
        }

        $data = $this->getAllInput();

        if (empty($data['recipient_id'])) {
            return $this->error('recipient_id is required', 400);
        }

        if (empty($data['amount']) || (float) $data['amount'] <= 0) {
            return $this->error(__('api.amount_gt_zero'), 400);
        }
        if (self::hasSubCentPrecision($data['amount'])) {
            return $this->error(__('api.wallet_transfer_amount_precision'), 400);
        }

        $result = $this->communityFundService->adminWithdraw(
            $userId,
            (int) $data['recipient_id'],
            (float) $data['amount'],
            $data['description'] ?? ''
        );

        if (!$result['success']) {
            return $this->error($result['error'], 400);
        }

        return $this->respondWithData(['balance' => $result['balance']]);
    }

    /** POST /api/v2/wallet/community-fund/donate */
    public function communityFundDonate(): JsonResponse
    {
        $userId = $this->requireAuth();
        // Same guards as donate(): rate limit, cap, and double-submit lock —
        // this is the same irreversible credit transfer under a second route.
        $this->rateLimit('wallet_donate', 10, 60);

        if (!TenantContext::hasModule('wallet')) {
            return $this->respondWithData(['balance' => 0, 'enabled' => false]);
        }

        $data = $this->getAllInput();

        if (empty($data['amount']) || (float) $data['amount'] <= 0) {
            return $this->error(__('api.amount_gt_zero'), 400);
        }
        if ((float) $data['amount'] > 1000) {
            return $this->error(__('api.amount_out_of_range'), 400);
        }
        if (self::hasSubCentPrecision($data['amount'])) {
            return $this->error(__('api.wallet_transfer_amount_precision'), 400);
        }

        $lock = \Illuminate\Support\Facades\Cache::lock(
            sprintf('wallet_donate:%d:%d', TenantContext::getId(), $userId),
            10
        );
        if (! $lock->get()) {
            return $this->respondWithError('DUPLICATE_REQUEST', __('api.wallet_transfer_duplicate'), null, 429);
        }

        try {
            $result = $this->creditDonationService->donateToCommunityFund(
                $userId,
                (float) $data['amount'],
                $data['message'] ?? ''
            );
        } finally {
            $lock->release();
        }

        if (!$result['success']) {
            return $this->error($result['error'], 400);
        }

        return $this->respondWithData(['message' => __('api_controllers_2.wallet.donation_successful')]);
    }

    // ============================================
    // TRANSACTION CATEGORIES (W8)
    // ============================================

    /** GET /api/v2/wallet/categories */
    public function listCategories(): JsonResponse
    {
        $this->requireAuth();

        if (!TenantContext::hasModule('wallet')) {
            return $this->respondWithData(['balance' => 0, 'enabled' => false]);
        }

        $categories = $this->transactionCategoryService->getAll();

        return $this->respondWithData($categories);
    }

    /** POST /api/v2/wallet/categories */
    public function createCategory(): JsonResponse
    {
        $this->requireAuth();
        $this->requireAdmin();

        $data = $this->getAllInput();

        if (empty($data['name'])) {
            return $this->error(__('api_controllers_2.wallet.name_required'), 400);
        }

        $id = $this->transactionCategoryService->create($data);

        if (!$id) {
            return $this->error(__('api_controllers_2.wallet.create_category_failed'), 500);
        }

        $category = $this->transactionCategoryService->getById($id);

        return $this->respondWithData($category, null, 201);
    }

    /** PUT /api/v2/wallet/categories/{id} */
    public function updateCategory(int $id): JsonResponse
    {
        $this->requireAuth();
        $this->requireAdmin();

        $data = $this->getAllInput();

        $success = $this->transactionCategoryService->update($id, $data);

        if (!$success) {
            return $this->error(__('api_controllers_2.wallet.update_category_failed'), 400);
        }

        $category = $this->transactionCategoryService->getById($id);

        return $this->respondWithData($category);
    }

    /** DELETE /api/v2/wallet/categories/{id} */
    public function deleteCategory(int $id): JsonResponse
    {
        $this->requireAuth();
        $this->requireAdmin();

        $success = $this->transactionCategoryService->delete($id);

        if (!$success) {
            return $this->error(__('api_controllers_2.wallet.cannot_delete_category'), 400);
        }

        return $this->respondWithData(['message' => __('api_controllers_2.wallet.category_deleted')]);
    }

    // ============================================
    // EXCHANGE RATINGS (W10)
    // ============================================

    /** POST /api/v2/wallet/exchanges/{eid}/rate */
    public function rateExchange(int $eid): JsonResponse
    {
        $userId = $this->requireAuth();

        $data = $this->getAllInput();

        if (empty($data['rating'])) {
            return $this->error(__('api_controllers_2.wallet.rating_required'), 400);
        }

        try {
            $result = $this->exchangeRatingService->submitRating(
                $eid,
                $userId,
                (int) $data['rating'],
                $data['comment'] ?? null
            );
        } catch (\App\Exceptions\SafeguardingPolicyException $e) {
            return $this->safeguardingPolicyError($e);
        }

        if (!$result['success']) {
            return $this->error($result['error'], 400);
        }

        $ratings = $this->exchangeRatingService->getRatingsForExchange($eid);

        return $this->respondWithData($ratings, null, 201);
    }

    /** GET /api/v2/wallet/exchanges/{eid}/ratings */
    public function exchangeRatings(int $eid): JsonResponse
    {
        $userId = $this->requireAuth();

        // F-103: ratings name the rater and carry their comment — parties only.
        $canView = $this->exchangeRatingService->canViewRatings($eid, $userId, $this->callerIsAdminTier());
        if ($canView === null) {
            return $this->respondWithError('NOT_FOUND', __('api.exchange_not_found'), null, 404);
        }
        if (!$canView) {
            return $this->respondWithError('FORBIDDEN', __('api.access_denied'), null, 403);
        }

        $ratings = $this->exchangeRatingService->getRatingsForExchange($eid);
        $hasRated = $this->exchangeRatingService->hasRated($eid, $this->getUserId());

        return $this->respondWithData([
            'ratings' => $ratings,
            'has_rated' => $hasRated,
        ]);
    }

    /** GET /api/v2/wallet/users/{userId}/rating */
    public function userRating(int $userId): JsonResponse
    {
        $this->requireAuth();

        if ($refusal = $this->refuseIfProfileHidden($userId)) {
            return $refusal;
        }

        $rating = $this->exchangeRatingService->getUserRating($userId);

        return $this->respondWithData($rating);
    }

    // ============================================
    // CREDIT DONATIONS (W6)
    // ============================================

    /** POST /api/v2/wallet/donate */
    public function donate(): JsonResponse
    {
        $userId = $this->requireAuth();
        // Irreversible credit transfer: rate-limited (parity with the Stripe
        // donation path), amount-capped (parity with the accessible-frontend
        // donation cap and the org-wallet deposit cap), and double-submit
        // guarded — a double-clicked donate button must not transfer twice.
        $this->rateLimit('wallet_donate', 10, 60);

        $data = $this->getAllInput();

        if (empty($data['amount']) || (float) $data['amount'] <= 0) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.amount_gt_zero'), 'amount', 400);
        }
        if ((float) $data['amount'] > 1000) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.amount_out_of_range'), 'amount', 400);
        }
        // F-166: balances are stored to 2 dp and the debit and the credit round
        // independently, so 0.015 used to debit 0.01 and credit 0.02. Same
        // precision rule as WalletService::transfer.
        if (self::hasSubCentPrecision($data['amount'])) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.wallet_transfer_amount_precision'), 'amount', 400);
        }

        // Anti-double-submit across time, not just across concurrent requests. The lock
        // below stops two donations landing in the same ten seconds; it cannot stop the
        // mobile app's "the request timed out, tap Donate again" case a minute later,
        // which used to donate twice (mobile audit 2026-09-07, B/F-03). The client sends
        // one `idempotency_key` per intended donation (header or body, like transfer);
        // the key is bound to the donation's content so a reused key with a different
        // amount or recipient is still treated as a new donation. A replay returns the
        // original success without moving credits again. Fails OPEN on cache trouble —
        // never block a legitimate donation on cache flakiness.
        $recipientType = $data['recipient_type'] ?? 'community_fund';
        $idemKey = trim((string) ($data['idempotency_key'] ?? request()->header('Idempotency-Key', '')));
        $idemCacheKey = null;
        $fingerprint = null;
        if ($idemKey !== '') {
            $fingerprint = sha1(implode('|', [
                $idemKey,
                (string) $recipientType,
                (string) ($data['recipient_id'] ?? ''),
                (string) (float) $data['amount'],
                (string) ($data['message'] ?? ''),
            ]));
            $idemCacheKey = sprintf('wallet_donate:idem:%d:%d:%s', TenantContext::getId(), $userId, $fingerprint);
            if (DB::table('credit_donations')->where('tenant_id', TenantContext::getId())
                ->where('donor_id', $userId)->where('idempotency_fingerprint', $fingerprint)->exists()) {
                return $this->respondWithData(['message' => __('api_controllers_2.wallet.donation_successful'), 'replayed' => true], null, 201);
            }
            try {
                $replay = \Illuminate\Support\Facades\Cache::get($idemCacheKey);
                if (is_array($replay) && ($replay['status'] ?? null) === 'completed') {
                    return $this->respondWithData(['message' => __('api_controllers_2.wallet.donation_successful'), 'replayed' => true], null, 201);
                }
            } catch (\Throwable $e) {
                $idemCacheKey = null;
            }
        }

        $lock = \Illuminate\Support\Facades\Cache::lock(
            sprintf('wallet_donate:%d:%d', TenantContext::getId(), $userId),
            10
        );
        if (! $lock->get()) {
            return $this->respondWithError('DUPLICATE_REQUEST', __('api.wallet_transfer_duplicate'), null, 429);
        }

        try {

            if ($recipientType === 'user') {
                if (empty($data['recipient_id'])) {
                    return $this->respondWithError('VALIDATION_ERROR', __('api.recipient_id_required_for_user'), 'recipient_id', 400);
                }

                $result = $this->creditDonationService->donateToMember(
                    $userId,
                    (int) $data['recipient_id'],
                    (float) $data['amount'],
                    $data['message'] ?? '',
                    $fingerprint
                );
            } else {
                $result = $this->creditDonationService->donateToCommunityFund(
                    $userId,
                    (float) $data['amount'],
                    $data['message'] ?? '',
                    $fingerprint
                );
            }
        } catch (\App\Exceptions\SafeguardingPolicyException $e) {
            return $this->safeguardingPolicyError($e);
        } finally {
            $lock->release();
        }

        if (($result['code'] ?? null) === 'AMOUNT_OVER_LIMIT') {
            return $this->respondWithError('VALIDATION_ERROR', $result['error'], 'amount', 400);
        }
        if (!$result['success']) {
            return $this->respondWithError('DONATION_FAILED', $result['error'], null, 400);
        }

        if ($idemCacheKey !== null) {
            try {
                // 24 hours, matching the transfer path's explicit-key window.
                \Illuminate\Support\Facades\Cache::put($idemCacheKey, ['status' => 'completed'], 86400);
            } catch (\Throwable $e) {
                // best-effort — a failed cache write only weakens replay protection
            }
        }

        return $this->respondWithData(['message' => __('api_controllers_2.wallet.donation_successful')], null, 201);
    }

    /**
     * F-166: true when an amount carries more than two decimal places. Balances
     * are DECIMAL(…,2); a sub-cent amount rounds differently on the debit and the
     * credit side and mints (or destroys) a cent per operation.
     */
    private static function hasSubCentPrecision(mixed $amount): bool
    {
        $value = (float) $amount;

        return round($value, 2) != $value;
    }

    /** GET /api/v2/wallet/donation-history */
    public function donationHistory(): JsonResponse
    {
        $userId = $this->requireAuth();

        $limit = $this->queryInt('limit', 20, 1, 100);
        $offset = $this->queryInt('offset', 0, 0);

        $result = $this->creditDonationService->getDonationHistory($userId, $limit, $offset);

        return $this->respondWithData($result['items'], ['total' => $result['total']]);
    }

    // ============================================
    // STARTING BALANCES (W7)
    // ============================================

    /** GET /api/v2/wallet/starting-balance */
    public function getStartingBalance(): JsonResponse
    {
        $this->requireAuth();

        $amount = $this->startingBalanceService->getStartingBalance();

        return $this->respondWithData(['starting_balance' => $amount]);
    }

    /** POST /api/v2/wallet/starting-balance */
    public function setStartingBalance(): JsonResponse
    {
        $this->requireAuth();
        $this->requireAdmin();

        $data = $this->getAllInput();

        if (!isset($data['amount'])) {
            return $this->error(__('api_controllers_2.wallet.amount_required'), 400);
        }

        $amount = max(0, (float) $data['amount']);

        try {
            $this->startingBalanceService->setStartingBalance($amount);
        } catch (\Exception $e) {
            return $this->error(__('api_controllers_2.wallet.starting_balance_failed'), 500);
        }

        return $this->respondWithData([
            'starting_balance' => $amount,
            'message' => __('api_controllers_2.wallet.starting_balance_updated'),
        ]);
    }

    // ============================================
    // TRANSACTION STATEMENTS (W5)
    // ============================================

    /**
     * GET /api/v2/wallet/statement
     *
     * Query params: start_date, end_date (YYYY-MM-DD, both inclusive), type
     * (all|sent|received|pending, or one stored transaction type).
     */
    public function statement(): JsonResponse
    {
        $userId = $this->requireAuth();
        $this->rateLimit('wallet_statement', 10, 60);

        $filters = [
            'startDate' => $this->query('start_date'),
            'endDate' => $this->query('end_date'),
            'type' => $this->query('type'),
        ];

        $filters = array_filter($filters, function ($v) {
            return $v !== null && $v !== '';
        });

        foreach (['startDate' => 'start_date', 'endDate' => 'end_date'] as $key => $field) {
            $date = $filters[$key] ?? null;
            if ($date !== null && (! is_string($date) || preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $date, $m) !== 1
                || ! checkdate((int) $m[2], (int) $m[3], (int) $m[1]))) {
                return $this->respondWithError('VALIDATION_ERROR', __('wallet_history.statement.date_invalid'), $field, 400);
            }
        }

        $result = $this->transactionExportService->exportPersonalStatementCSV($userId, $filters);

        if (!$result['success']) {
            return $this->error($result['message'] ?? __('errors.generic.export_failed'), 400);
        }

        // Send CSV download directly (bypasses JSON response)
        $this->transactionExportService->sendCSVDownload($result['csv'], $result['filename']);

        // This line won't be reached in production (sendCSVDownload exits),
        // but provides a fallback for testing environments
        return $this->respondWithData(['message' => __('api_controllers_2.wallet.statement_exported')]);
    }

    /**
     * F-246 (E-055): this is part of the member's profile, so the profile
     * route's gate (GET /v2/users/{id}) applies — a block in either direction
     * is refused with 403, and the member's privacy_profile choice with the
     * same 404 PROFILE_PRIVATE. The owner is never refused.
     */
    private function refuseIfProfileHidden(int $ownerId): ?JsonResponse
    {
        $viewerId = $this->getOptionalUserId();
        if ($viewerId !== null && $viewerId === $ownerId) {
            return null;
        }
        if ($viewerId !== null && BlockUserService::isBlockedEither($viewerId, $ownerId)) {
            return $this->respondWithError('FORBIDDEN', __('api.forbidden'), null, 403);
        }
        if (! MemberProfileVisibility::canView($ownerId, $viewerId)) {
            return $this->respondWithError('PROFILE_PRIVATE', __('api.user_profile_private'), null, 404);
        }

        return null;
    }
}
