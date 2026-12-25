<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Http\Controllers\Api;

use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;
use App\Core\TenantContext;
use App\Services\ExchangeService;
use App\Services\BrokerControlConfigService;
use App\Services\ExchangeWorkflowService;
use App\Support\Members\MemberProfileVisibility;

/**
 * ExchangesController -- Time credit exchange lifecycle (create, accept, decline, confirm).
 *
 * Core CRUD uses Eloquent via ExchangeService; complex state transitions delegate to legacy.
 */
class ExchangesController extends BaseApiController
{
    protected bool $isV2Api = true;

    /** @var array<int, string> First names already looked up this request (F-084). */
    private array $publicPartyNames = [];

    /**
     * Whether a viewer sees surnames, by viewer id. Keyed by viewer because a
     * controller object can outlive one request (E-122: a single flag answered
     * for the first caller was reused for the next one).
     *
     * @var array<int, bool>
     */
    private array $viewerSeesSurnames = [];

    public function __construct(
        private readonly ExchangeService $exchangeService,
        private readonly BrokerControlConfigService $brokerControlConfigService,
        private readonly ExchangeWorkflowService $exchangeWorkflowService,
    ) {}

    /** GET /api/v2/exchanges/config — exchange workflow configuration */
    public function config(): JsonResponse
    {
        $this->requireAuth();

        $config = $this->brokerControlConfigService->getConfig('exchange_workflow');
        $directMessaging = $this->brokerControlConfigService->isDirectMessagingEnabled();

        return $this->respondWithData([
            'exchange_workflow_enabled' => $this->brokerControlConfigService->isExchangeWorkflowEnabled(),
            'direct_messaging_enabled' => $directMessaging,
            'require_broker_approval'  => $config['require_broker_approval'] ?? false,
            'max_hour_variance_percent' => $config['max_hour_variance_percent'] ?? BrokerControlConfigService::DEFAULT_MAX_HOUR_VARIANCE_PERCENT,
        ]);
    }

    /** GET /api/v2/exchanges/check?listing_id={id} — check active exchange for listing */
    public function check(): JsonResponse
    {
        $userId = $this->requireAuth();

        $listingId = $this->queryInt('listing_id');
        if (!$listingId || $listingId <= 0) {
            return $this->respondWithError('VALIDATION_REQUIRED_FIELD', __('api.missing_required_field', ['field' => 'listing_id']), 'listing_id', 400);
        }

        $exchange = $this->exchangeWorkflowService->getActiveExchangeForListing($userId, $listingId);

        return $this->respondWithData($exchange ? [
            'id'             => (int) $exchange['id'],
            'status'         => $exchange['status'],
            'proposed_hours' => (float) $exchange['proposed_hours'],
            'role'           => (int) $exchange['requester_id'] === $userId ? 'requester' : 'provider',
            'created_at'     => $exchange['created_at'],
        ] : null);
    }

    /**
     * GET /api/v2/exchanges/needs-attention-count — exchanges genuinely waiting on
     * the user to act (accept a request, confirm completion, or review a completed
     * exchange). Drives the dashboard "needs your attention" card. Returns a count
     * plus a short preview list. Never counts raw wallet transactions.
     */
    public function needsAttentionCount(): JsonResponse
    {
        $userId = $this->requireAuth();

        if (!$this->brokerControlConfigService->isExchangeWorkflowEnabled()) {
            return $this->respondWithData(['count' => 0, 'items' => []]);
        }

        return $this->respondWithData([
            'count' => $this->exchangeService->countNeedingAttention($userId),
            'items' => $this->exchangeService->getNeedingAttention($userId, 5),
        ]);
    }

    /** GET /api/v2/exchanges — list user's exchanges */
    public function index(): JsonResponse
    {
        $userId = $this->requireAuth();

        if (!$this->brokerControlConfigService->isExchangeWorkflowEnabled()) {
            return $this->respondWithError('FEATURE_DISABLED', __('api.exchange_feature_disabled'), null, 400);
        }

        $filters = [
            'limit' => $this->queryInt('per_page', 20, 1, 100),
        ];
        if ($this->query('status')) {
            $filters['status'] = $this->query('status');
        }
        if ($this->query('cursor')) {
            $filters['cursor'] = $this->query('cursor');
        }

        $result = $this->exchangeService->getAll($userId, $filters);

        $this->primePublicPartyNames($result['items'], $userId);
        $formatted = array_map(fn ($item) => $this->formatExchange($item), $result['items']);

        return $this->respondWithCollection(
            $formatted,
            $result['cursor'],
            $filters['limit'],
            $result['has_more']
        );
    }

    /** GET /api/v2/exchanges/{id} — single exchange with history */
    public function show(int $id): JsonResponse
    {
        $userId = $this->requireAuth();

        $exchange = $this->exchangeWorkflowService->getExchange($id);

        if (!$exchange) {
            return $this->respondWithError('NOT_FOUND', __('api.exchange_not_found'), null, 404);
        }

        if ((int) $exchange['requester_id'] !== $userId && (int) $exchange['provider_id'] !== $userId) {
            return $this->respondWithError('NOT_FOUND', __('api.exchange_not_found'), null, 404);
        }

        $history = $this->exchangeWorkflowService->getExchangeHistory($id);

        $formatted = $this->formatExchange($exchange);
        $formatted['status_history'] = array_map(fn ($h) => [
            'action'     => $h['action'],
            'actor_role' => $h['actor_role'],
            'actor_name' => $h['actor_name'] ?? null,
            'old_status' => $h['old_status'],
            'new_status' => $h['new_status'],
            'notes'      => $h['notes'],
            'created_at' => $h['created_at'],
        ], $history);

        return $this->respondWithData($formatted);
    }

    /** POST /api/v2/exchanges — create exchange request */
    public function store(): JsonResponse
    {
        $userId = $this->requireAuth();
        $this->rateLimit('exchange_create', 10, 60);

        if (!$this->brokerControlConfigService->isExchangeWorkflowEnabled()) {
            return $this->respondWithError('FEATURE_DISABLED', __('api.exchange_feature_disabled'), null, 400);
        }

        $data = $this->getAllInput();

        if (empty($data['listing_id'])) {
            return $this->respondWithError('VALIDATION_REQUIRED_FIELD', __('api.missing_required_field', ['field' => 'listing_id']), 'listing_id', 400);
        }

        // Check compliance requirements
        $violations = $this->exchangeWorkflowService->checkComplianceRequirements((int) $data['listing_id'], $userId);
        if (!empty($violations)) {
            return $this->respondWithError('COMPLIANCE_VIOLATION', implode(' ', $violations), null, 403);
        }

        try {
            $exchangeId = $this->exchangeWorkflowService->createRequest(
                $userId,
                (int) $data['listing_id'],
                [
                    'proposed_hours' => $data['proposed_hours'] ?? null,
                    'prep_time'      => $data['prep_time'] ?? null,
                    'message'        => $data['message'] ?? null,
                ]
            );
        } catch (\RuntimeException $e) {
            if (str_contains($e->getMessage(), 'LISTING_OWNER_UNAVAILABLE')) {
                // The owner left this community; a request would sit stuck in
                // pending_provider forever because they can never see it.
                return $this->respondWithError('LISTING_OWNER_UNAVAILABLE', __('api.listing_owner_unavailable'), null, 409);
            }
            throw $e;
        }

        if (!$exchangeId) {
            // E-145 journeys-04: a request on your own listing is refused for a
            // reason the member can act on, so say it rather than "please try
            // again" (which only invites the same refusal). Other refusals,
            // including the contact policy, keep the deliberately vague message.
            $ownerId = DB::table('listings')
                ->where('id', (int) $data['listing_id'])
                ->where('tenant_id', TenantContext::getId())
                ->value('user_id');
            if ($ownerId !== null && (int) $ownerId === $userId) {
                return $this->respondWithError('EXCHANGE_OWN_LISTING', __('govuk_alpha.listings.own_listing'), 'listing_id', 400);
            }
            // Gone, or hidden from this member: the answer its own page gives.
            if (\App\Services\ListingService::getById((int) $data['listing_id'], false, $userId) === null) {
                return $this->respondWithError('NOT_FOUND', __('api.listing_not_found'), 'listing_id', 404);
            }

            return $this->respondWithError('EXCHANGE_ERROR', __('api.exchange_create_failed'), null, 400);
        }

        $exchange = $this->exchangeWorkflowService->getExchange($exchangeId);

        return $this->respondWithData($this->formatExchange($exchange), null, 201);
    }

    /** POST /api/v2/exchanges/{id}/accept — provider accepts */
    public function accept(int $id): JsonResponse
    {
        $userId = $this->requireAuth();

        $exchange = $this->exchangeWorkflowService->getExchange($id);
        if (!$exchange) {
            return $this->respondWithError('NOT_FOUND', __('api.exchange_not_found'), null, 404);
        }

        if ((int) $exchange['provider_id'] !== $userId) {
            return $this->respondWithError('FORBIDDEN', __('api.exchange_provider_only_accept'), null, 403);
        }

        $violations = $this->exchangeWorkflowService->checkComplianceRequirements((int) $exchange['listing_id'], $userId);
        if (!empty($violations)) {
            return $this->respondWithError('COMPLIANCE_VIOLATION', implode(' ', $violations), null, 403);
        }

        $success = $this->exchangeWorkflowService->acceptRequest($id, $userId);
        if (!$success) {
            return $this->respondWithError('EXCHANGE_ERROR', __('api.exchange_accept_failed'), null, 400);
        }

        $exchange = $this->exchangeWorkflowService->getExchange($id);

        return $this->respondWithData($this->formatExchange($exchange));
    }

    /** POST /api/v2/exchanges/{id}/decline — provider declines */
    public function decline(int $id): JsonResponse
    {
        $userId = $this->requireAuth();

        $exchange = $this->exchangeWorkflowService->getExchange($id);
        if (!$exchange) {
            return $this->respondWithError('NOT_FOUND', __('api.exchange_not_found'), null, 404);
        }

        if ((int) $exchange['provider_id'] !== $userId) {
            return $this->respondWithError('FORBIDDEN', __('api.exchange_provider_only_decline'), null, 403);
        }

        $reason = $this->input('reason', '');

        $success = $this->exchangeWorkflowService->declineRequest($id, $userId, $reason);
        if (!$success) {
            return $this->respondWithError('EXCHANGE_ERROR', __('api.exchange_decline_failed'), null, 400);
        }

        return $this->respondWithData(['message' => __('api.exchange_declined')]);
    }

    /** POST /api/v2/exchanges/{id}/start — mark as in progress */
    public function start($id): JsonResponse
    {
        $userId = $this->requireAuth();
        $id = (int) $id;

        $exchange = $this->exchangeWorkflowService->getExchange($id);
        if (!$exchange) {
            return $this->respondWithError('NOT_FOUND', __('api.exchange_not_found'), null, 404);
        }

        if ((int) $exchange['requester_id'] !== $userId && (int) $exchange['provider_id'] !== $userId) {
            return $this->respondWithError('NOT_FOUND', __('api.exchange_not_found'), null, 404);
        }

        $success = $this->exchangeWorkflowService->startProgress($id, $userId);
        if (!$success) {
            return $this->respondWithError('EXCHANGE_ERROR', __('api.exchange_start_failed'), null, 400);
        }

        $exchange = $this->exchangeWorkflowService->getExchange($id);

        return $this->respondWithData($this->formatExchange($exchange));
    }

    /** POST /api/v2/exchanges/{id}/complete — mark ready for confirmation */
    public function complete($id): JsonResponse
    {
        $userId = $this->requireAuth();
        $id = (int) $id;

        $exchange = $this->exchangeWorkflowService->getExchange($id);
        if (!$exchange) {
            return $this->respondWithError('NOT_FOUND', __('api.exchange_not_found'), null, 404);
        }

        if ((int) $exchange['requester_id'] !== $userId && (int) $exchange['provider_id'] !== $userId) {
            return $this->respondWithError('NOT_FOUND', __('api.exchange_not_found'), null, 404);
        }

        $success = $this->exchangeWorkflowService->markReadyForConfirmation($id, $userId);
        if (!$success) {
            return $this->respondWithError('EXCHANGE_ERROR', __('api.exchange_complete_failed'), null, 400);
        }

        $exchange = $this->exchangeWorkflowService->getExchange($id);

        return $this->respondWithData($this->formatExchange($exchange));
    }

    /**
     * POST /api/v2/exchanges/{id}/dispute — a member reports a problem with their exchange.
     *
     * 🔴 Journey 3.20. Until this, nothing on the platform could raise a dispute: brokers
     * had `resolve-dispute` with nothing to resolve unless the automatic hours-variance
     * rule fired, and the general reports table cannot name an exchange at all.
     *
     * Refuses with NOT_FOUND for anyone who is not one of the two parties, so a stranger
     * cannot discover that an exchange exists. Everything else is decided in the service,
     * against the same transition map every other exchange action uses.
     */
    public function dispute($id): JsonResponse
    {
        $userId = $this->requireAuth();
        $id = (int) $id;

        $reason = trim((string) $this->input('reason', ''));
        if ($reason === '') {
            return $this->respondWithError(
                'VALIDATION_REQUIRED_FIELD',
                __('api.exchange_dispute_reason_required'),
                'reason',
                400
            );
        }

        $result = ExchangeWorkflowService::raiseDispute(
            $id,
            $userId,
            $reason,
            (string) $this->input('details', '')
        );

        if (!($result['ok'] ?? false)) {
            $error = (string) ($result['error'] ?? 'INVALID_STATE');
            if ($error === 'NOT_FOUND') {
                return $this->respondWithError('NOT_FOUND', __('api.exchange_not_found'), null, 404);
            }
            if ($error === 'INVALID_REASON') {
                return $this->respondWithError(
                    'VALIDATION_REQUIRED_FIELD',
                    __('api.exchange_dispute_reason_required'),
                    'reason',
                    422
                );
            }
            // ALREADY_DISPUTED and INVALID_STATE are both "not from here": a broker is
            // already looking at it, or the exchange is finished, cancelled or unstarted.
            return $this->respondWithError('EXCHANGE_ERROR', __('api.exchange_dispute_failed'), null, 409);
        }

        // Same shape as confirm(): the formatted exchange plus a message, so a client can
        // re-render the screen from the response instead of re-fetching it.
        $exchange = $this->exchangeWorkflowService->getExchange($id);

        return $this->respondWithData(array_merge(
            $this->formatExchange($exchange),
            ['message' => __('api.exchange_dispute_raised')],
        ));
    }

    /** POST /api/v2/exchanges/{id}/confirm — confirm hours */
    public function confirm($id): JsonResponse
    {
        $userId = $this->requireAuth();
        $id = (int) $id;

        $exchange = $this->exchangeWorkflowService->getExchange($id);
        if (!$exchange) {
            return $this->respondWithError('NOT_FOUND', __('api.exchange_not_found'), null, 404);
        }

        if ((int) $exchange['requester_id'] !== $userId && (int) $exchange['provider_id'] !== $userId) {
            return $this->respondWithError('NOT_FOUND', __('api.exchange_not_found'), null, 404);
        }

        $hours = (float) $this->input('hours', 0);
        if ($hours <= 0) {
            return $this->respondWithError('VALIDATION_REQUIRED_FIELD', __('api.exchange_hours_gt_zero'), 'hours', 400);
        }

        try {
            $success = $this->exchangeWorkflowService->confirmCompletion($id, $userId, $hours);
        } catch (\RuntimeException $e) {
            // The final confirmation triggers the credit transfer; if the requester
            // can't cover it the transfer rolls back cleanly (no credits move) — but
            // that previously surfaced as an opaque 500. Return a typed 4xx so the
            // counterparty sees a clear, actionable reason.
            if (str_contains($e->getMessage(), 'INSUFFICIENT_BALANCE')) {
                return $this->respondWithError('INSUFFICIENT_BALANCE', __('api.insufficient_balance'), null, 422);
            }
            if (str_contains($e->getMessage(), 'EXCHANGE_PARTY_UNAVAILABLE')) {
                // One side moved community (or was deleted) mid-exchange; the
                // credit transfer cannot land, so nothing was moved.
                return $this->respondWithError('EXCHANGE_PARTY_UNAVAILABLE', __('api.exchange_party_unavailable'), null, 409);
            }
            if (str_contains($e->getMessage(), 'EXCHANGE_PARTY_CANNOT_RECEIVE')) {
                // F-442: the party who would be paid has been suspended or
                // banned, so the credit cannot land. Nothing moved and the
                // exchange is still confirmable once the suspension is lifted.
                return $this->respondWithError('EXCHANGE_PARTY_CANNOT_RECEIVE', __('api.wallet_transfer_recipient_inactive'), null, 409);
            }
            throw $e;
        }
        if (!$success) {
            return $this->respondWithError('EXCHANGE_ERROR', __('api.exchange_confirm_failed'), null, 400);
        }

        $exchange = $this->exchangeWorkflowService->getExchange($id);

        $message = __('api.exchange_hours_confirmed');
        $extra = [];
        if ($exchange['status'] === 'completed') {
            $message = __('api.exchange_completed_credits');
            $extra['thanks'] = $this->yearOfExchangesFor($userId);
        } elseif ($exchange['status'] === 'disputed') {
            $message = __('api.exchange_disputed_broker');
        }

        return $this->respondWithData(array_merge($this->formatExchange($exchange), ['message' => $message], $extra));
    }

    /**
     * The thank-you the website shows when a member's confirmation completes an
     * exchange (AWID feedback, Nov 2026: "warmth, and community"): how many
     * different people they have exchanged time with this calendar year, and
     * how many hours. Counted from their completed exchange transactions in this
     * community only (the workflow writes one per completed exchange; direct
     * transfers are not exchanges). Only the member's own figures.
     *
     * @return array{neighbours_this_year: int, hours_this_year: float}
     */
    private function yearOfExchangesFor(int $userId): array
    {
        $row = DB::table('transactions')
            ->where('tenant_id', TenantContext::getId())
            ->where('transaction_type', 'exchange')
            ->where('status', 'completed')
            ->where('created_at', '>=', now()->startOfYear())
            ->where(fn ($q) => $q->where('sender_id', $userId)->orWhere('receiver_id', $userId))
            ->selectRaw(
                'COUNT(DISTINCT CASE WHEN sender_id = ? THEN receiver_id ELSE sender_id END) AS neighbours, COALESCE(SUM(amount), 0) AS hours',
                [$userId]
            )
            ->first();

        return [
            'neighbours_this_year' => (int) ($row->neighbours ?? 0),
            'hours_this_year' => round((float) ($row->hours ?? 0), 2),
        ];
    }

    /** DELETE /api/v2/exchanges/{id} — cancel exchange */
    public function cancel($id): JsonResponse
    {
        $userId = $this->requireAuth();
        $id = (int) $id;

        $exchange = $this->exchangeWorkflowService->getExchange($id);
        if (!$exchange) {
            return $this->respondWithError('NOT_FOUND', __('api.exchange_not_found'), null, 404);
        }

        if ((int) $exchange['requester_id'] !== $userId && (int) $exchange['provider_id'] !== $userId) {
            return $this->respondWithError('NOT_FOUND', __('api.exchange_not_found'), null, 404);
        }

        $reason = $this->input('reason', '');

        $success = $this->exchangeWorkflowService->cancelExchange($id, $userId, $reason);
        if (!$success) {
            return $this->respondWithError('EXCHANGE_ERROR', __('api.exchange_cancel_failed'), null, 400);
        }

        return $this->respondWithData(['message' => __('api.exchange_cancelled')]);
    }

    /**
     * Format exchange for API response.
     */
    private function formatExchange(array $exchange): array
    {
        return [
            'id'            => (int) $exchange['id'],
            'listing_id'    => (int) $exchange['listing_id'],
            'requester_id'  => (int) $exchange['requester_id'],
            'provider_id'   => (int) $exchange['provider_id'],
            'listing'       => [
                'id'    => (int) $exchange['listing_id'],
                'title' => $exchange['listing_title'] ?? null,
                'type'  => $exchange['listing_type'] ?? null,
            ],
            'requester'     => [
                'id'     => (int) $exchange['requester_id'],
                'name'   => $this->partyName((int) $exchange['requester_id'], $exchange['requester_name'] ?? null),
                'avatar' => $exchange['requester_avatar'] ?? null,
            ],
            'provider'      => [
                'id'     => (int) $exchange['provider_id'],
                'name'   => $this->partyName((int) $exchange['provider_id'], $exchange['provider_name'] ?? null),
                'avatar' => $exchange['provider_avatar'] ?? null,
            ],
            'proposed_hours'           => (float) $exchange['proposed_hours'],
            'prep_time'                => isset($exchange['prep_time']) && $exchange['prep_time'] !== null ? (float) $exchange['prep_time'] : null,
            'final_hours'              => $exchange['final_hours'] ? (float) $exchange['final_hours'] : null,
            'status'                   => $exchange['status'],
            'risk_level'               => $exchange['risk_level'] ?? null,
            'message'                  => $exchange['requester_notes'] ?? null,
            'requester_confirmed_at'   => $this->exchangeTimestamp($exchange['requester_confirmed_at'] ?? null),
            'requester_confirmed_hours' => $exchange['requester_confirmed_hours'] ? (float) $exchange['requester_confirmed_hours'] : null,
            'provider_confirmed_at'    => $this->exchangeTimestamp($exchange['provider_confirmed_at'] ?? null),
            'provider_confirmed_hours' => $exchange['provider_confirmed_hours'] ? (float) $exchange['provider_confirmed_hours'] : null,
            'broker_notes'             => $exchange['broker_notes'] ?? null,
            'created_at'               => $this->exchangeTimestamp($exchange['created_at']),
        ];
    }

    /**
     * F-084 (E-027): the other party is shown by first name (an organisation
     * by its trading name) unless the viewer is an administrator, the rule
     * the member profile and directory apply. The viewer's own name is
     * unchanged.
     */
    private function partyName(int $partyId, ?string $storedName): ?string
    {
        $viewerId = $this->getOptionalUserId();
        if ($storedName === null || $partyId === (int) $viewerId) {
            return $storedName;
        }
        if ($this->viewerSeesSurnames((int) $viewerId)) {
            return $storedName;
        }
        if (! array_key_exists($partyId, $this->publicPartyNames)) {
            $this->publicPartyNames += MemberProfileVisibility::publicNames([$partyId], $this->getTenantId());
        }

        return $this->publicPartyNames[$partyId] ?? $storedName;
    }

    /** Staff of the community see full names (E-122: brokers and coordinators too). */
    private function viewerSeesSurnames(int $viewerId): bool
    {
        return $this->viewerSeesSurnames[$viewerId]
            ??= MemberProfileVisibility::viewerSeesSurnames($viewerId > 0 ? $viewerId : null);
    }

    /**
     * One name lookup for a page of exchanges.
     *
     * @param list<array<string, mixed>> $items
     */
    private function primePublicPartyNames(array $items, int $viewerId): void
    {
        if ($items === [] || $this->viewerSeesSurnames($viewerId)) {
            return;
        }
        $ids = [];
        foreach ($items as $item) {
            foreach (['requester_id', 'provider_id'] as $key) {
                $id = (int) ($item[$key] ?? 0);
                if ($id > 0 && $id !== $viewerId) {
                    $ids[] = $id;
                }
            }
        }
        $this->publicPartyNames += MemberProfileVisibility::publicNames($ids, $this->getTenantId());
    }

    private function exchangeTimestamp(?string $value): ?string
    {
        // Query-builder dates lack the timezone carried by Eloquent history dates.
        return $value === null ? null : \Illuminate\Support\Carbon::parse($value, config('app.timezone'))->toISOString();
    }
}
