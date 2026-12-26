<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Http\Controllers\Api;

use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;
use App\Core\TenantContext;
use App\Services\GroupExchangeApprovalService;
use App\Services\GroupExchangeService;
use App\Services\GroupExchangeSplitCalculator;
use App\Services\MessageService;
use App\Support\UserDisplayName;

/**
 * GroupExchangeController -- Group time exchanges.
 *
 * Converted from legacy delegation to direct static service calls.
 */
class GroupExchangeController extends BaseApiController
{
    protected bool $isV2Api = true;

    public function __construct(
        private readonly GroupExchangeService $groupExchangeService,
    ) {}

    /** GET /api/v2/group-exchanges */
    public function index(): JsonResponse
    {
        $userId = $this->requireAuth();

        $filters = [
            'status' => $this->query('status'),
            'limit' => $this->queryInt('limit', 20, 1, 100),
            'offset' => $this->queryInt('offset', 0, 0),
        ];

        $result = $this->groupExchangeService->listForUser($userId, $filters);

        // The collection MUST be the top-level `data` array (not nested under a
        // second `data` key) — the React client unwraps one level, so a nested
        // envelope makes every list read as empty. has_more travels in meta.
        return $this->respondWithData($result['items'], [
            'has_more' => $result['has_more'],
        ]);
    }

    /** POST /api/v2/group-exchanges */
    public function store(): JsonResponse
    {
        $userId = $this->requireAuth();

        $data = $this->getAllInput();

        $headerKey = request()->header('Idempotency-Key');
        $bodyKey = $data['idempotency_key'] ?? null;
        if (($headerKey !== null && ! is_string($headerKey))
            || ($bodyKey !== null && ! is_string($bodyKey))
            || ($headerKey !== null && $bodyKey !== null
                && ! hash_equals(trim($headerKey), trim($bodyKey)))) {
            return $this->respondWithError(
                'IDEMPOTENCY_INVALID',
                __('event_registration.idempotency_invalid'),
                'idempotency_key',
                422,
            );
        }
        if (is_string($headerKey) && trim($headerKey) !== '') {
            $data['idempotency_key'] = trim($headerKey);
        }

        if ($invalidKind = $this->invalidKindResponse($data)) {
            return $invalidKind;
        }

        if (empty($data['title'])) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.title_required'), 'title', 400);
        }

        if (empty($data['total_hours']) || (float) $data['total_hours'] <= 0) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.total_hours_gt_zero'), 'total_hours', 400);
        }

        $id = $this->groupExchangeService->create($userId, $data);

        if (!$id) {
            $creationError = $this->groupExchangeService->getLastCreationError();
            if ($creationError === 'PARTICIPANT_UNAVAILABLE') {
                // One answer for a suspended, deleted or unknown account, so it reveals nothing.
                return $this->respondWithError($creationError, __('group_exchange.problem.participant_unavailable'), 'participants', 422);
            }
            if ($creationError !== null) {
                $creationStatus = match ($creationError) {
                    'IDEMPOTENCY_CONFLICT' => 409,
                    'IDEMPOTENCY_INVALID' => 422,
                    default => 500,
                };
                return $this->respondWithError(
                    $creationError,
                    $creationError === 'IDEMPOTENCY_CONFLICT'
                        ? __('event_registration.idempotency_conflict')
                        : ($creationError === 'IDEMPOTENCY_INVALID'
                            ? __('event_registration.idempotency_invalid')
                            : __('api.generic_error')),
                    'idempotency_key',
                    $creationStatus,
                );
            }
            if ($restriction = $this->groupExchangeService->getLastContactRestriction()) {
                $error = MessageService::buildSafeguardingError([
                    'code' => $restriction->code,
                    'required_vetting_types' => $restriction->requiredAttestationCodes,
                    'required_vetting_labels' => $restriction->requiredAttestationLabels,
                ]);

                return $this->respondWithError(
                    $restriction->code,
                    (string) $error['message'],
                    null,
                    $restriction->isUnavailable() ? 503 : 403,
                );
            }

            return $this->respondWithError('INTERNAL_ERROR', __('api.server_error'), null, 500);
        }

        $exchange = $this->groupExchangeService->get($id);

        return $this->respondWithData($this->forMember($exchange, $userId), null, 201);
    }

    /**
     * POST /api/v2/group-exchanges/preview
     *
     * What every person would earn or pay, and the community fund's share, for
     * a draft that has not been saved. A split that cannot go ahead is a 200
     * with `problem` set, so the form can explain it while the member edits.
     */
    public function preview(): JsonResponse
    {
        $userId = $this->requireAuth();

        $data = $this->getAllInput();
        if ($invalidKind = $this->invalidKindResponse($data)) {
            return $invalidKind;
        }
        if (is_array($data['participants'] ?? null)
            && count($data['participants']) > GroupExchangeService::PREVIEW_MAX_PARTICIPANTS) {
            return $this->respondWithError(
                'TOO_MANY_PARTICIPANTS',
                __('group_exchange.problem.too_many_participants', ['max' => GroupExchangeService::PREVIEW_MAX_PARTICIPANTS]),
                'participants',
                422,
            );
        }

        return $this->respondWithData($this->groupExchangeService->preview($data, $userId));
    }

    /** GET /api/v2/group-exchanges/{id} */
    public function show(int $id): JsonResponse
    {
        $userId = $this->requireAuth();

        $exchange = $this->groupExchangeService->get($id);

        if (!$exchange) {
            return $this->respondWithError('NOT_FOUND', __('api.group_exchange_not_found'), null, 404);
        }

        if (!$this->canViewExchange($exchange, $userId)) {
            return $this->respondWithError('FORBIDDEN', __('api.group_exchange_forbidden'), null, 403);
        }

        // Detail and split are read under the same exchange lock as the terms token.

        return $this->respondWithData($this->forMember($exchange, $userId));
    }

    /** PUT /api/v2/group-exchanges/{id} */
    public function update(int $id): JsonResponse
    {
        $userId = $this->requireAuth();

        $exchange = $this->groupExchangeService->get($id);

        if (!$exchange) {
            return $this->respondWithError('NOT_FOUND', __('api.group_exchange_not_found'), null, 404);
        }

        if ((int) $exchange['organizer_id'] !== $userId) {
            return $this->respondWithError('FORBIDDEN', __('api.organizer_only_update'), null, 403);
        }

        if (in_array($exchange['status'], ['completed', 'cancelled'], true)) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.cannot_update_completed_exchange'), null, 400);
        }

        $data = $this->getAllInput();
        if ($invalidKind = $this->invalidKindResponse($data)) {
            return $invalidKind;
        }
        if (!$this->groupExchangeService->update($id, $data)) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.cannot_update_completed_exchange'), null, 400);
        }

        $updated = $this->groupExchangeService->get($id);

        return $this->respondWithData($this->forMember($updated, $userId));
    }

    /** DELETE /api/v2/group-exchanges/{id} */
    public function destroy(int $id): JsonResponse
    {
        $userId = $this->requireAuth();

        $exchange = $this->groupExchangeService->get($id);

        if (!$exchange) {
            return $this->respondWithError('NOT_FOUND', __('api.group_exchange_not_found'), null, 404);
        }

        if ((int) $exchange['organizer_id'] !== $userId) {
            return $this->respondWithError('FORBIDDEN', __('api.organizer_only_cancel'), null, 403);
        }

        if (!$this->groupExchangeService->cancel($id)) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.cannot_update_completed_exchange'), null, 400);
        }

        return $this->respondWithData(['message' => __('api_controllers_1.group_exchange.exchange_cancelled')]);
    }

    /** POST /api/v2/group-exchanges/{id}/participants */
    public function addParticipant($id): JsonResponse
    {
        $userId = $this->requireAuth();

        $exchange = $this->groupExchangeService->get((int) $id);

        if (!$exchange) {
            return $this->respondWithError('NOT_FOUND', __('api.group_exchange_not_found'), null, 404);
        }

        if ((int) $exchange['organizer_id'] !== $userId) {
            return $this->respondWithError('FORBIDDEN', __('api.organizer_only_update'), null, 403);
        }

        $data = $this->getAllInput();

        if (empty($data['user_id']) || empty($data['role'])) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.user_id_and_role_required'), null, 400);
        }

        // Review I1: a person added later with no hours to a workshop (anyone)
        // or a team (a helper) gets the exchange's pre-filled number — the
        // session length / hours per helper — instead of 0, which would block
        // the exchange from ever starting. They can still be given other hours.
        $hours = (float) ($data['hours'] ?? 0);
        if ($hours <= 0
            && ($exchange['split_type'] === 'workshop'
                || ($exchange['split_type'] === 'team' && $data['role'] === 'provider'))) {
            $hours = (float) $exchange['total_hours'];
        }

        $ok = $this->groupExchangeService->addParticipant(
            (int) $id,
            (int) $data['user_id'],
            $data['role'],
            $hours,
            (float) ($data['weight'] ?? 1.0)
        );

        if (!$ok) {
            if ($restriction = $this->groupExchangeService->getLastContactRestriction()) {
                $error = MessageService::buildSafeguardingError([
                    'code' => $restriction->code,
                    'required_vetting_types' => $restriction->requiredAttestationCodes,
                    'required_vetting_labels' => $restriction->requiredAttestationLabels,
                ]);

                return $this->respondWithError(
                    $restriction->code,
                    (string) $error['message'],
                    null,
                    $restriction->isUnavailable() ? 503 : 403,
                );
            }

            return $this->respondWithError('VALIDATION_ERROR', __('api.failed_add_participant'), null, 400);
        }

        $updated = $this->groupExchangeService->get((int) $id);

        return $this->respondWithData($this->forMember($updated, $userId));
    }

    /** DELETE /api/v2/group-exchanges/{id}/participants/{userId} */
    public function removeParticipant($id, $userId): JsonResponse
    {
        $actingUserId = $this->requireAuth();

        $exchange = $this->groupExchangeService->get((int) $id);

        if (!$exchange) {
            return $this->respondWithError('NOT_FOUND', __('api.group_exchange_not_found'), null, 404);
        }

        if ((int) $exchange['organizer_id'] !== $actingUserId) {
            return $this->respondWithError('FORBIDDEN', __('api.organizer_only_update'), null, 403);
        }

        if (!$this->groupExchangeService->removeParticipant((int) $id, (int) $userId)) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.cannot_update_completed_exchange'), null, 400);
        }

        $updated = $this->groupExchangeService->get((int) $id);

        return $this->respondWithData($this->forMember($updated, $actingUserId));
    }

    /** POST /api/v2/group-exchanges/{id}/start */
    public function start(int $id): JsonResponse
    {
        $userId = $this->requireAuth();

        $exchange = $this->groupExchangeService->get($id);

        if (!$exchange) {
            return $this->respondWithError('NOT_FOUND', __('api.group_exchange_not_found'), null, 404);
        }

        if ((int) $exchange['organizer_id'] !== $userId) {
            return $this->respondWithError('FORBIDDEN', __('api.organizer_only_update'), null, 403);
        }

        $token = request()->input('terms_token');
        $result = $this->groupExchangeService->start($id, is_string($token) ? $token : null);

        if (!$result['success']) {
            $code = (string) ($result['code'] ?? 'VALIDATION_ERROR');
            // 'BLOCKED' is SafeguardingInteractionPolicy's own refusal code
            // (F-336). BaseApiController::safeguardingPolicyError() maps it to
            // 403; this explicit list must agree, or a refusal that is really a
            // block is reported as a bad request.
            $status = match ($code) {
                'SAFEGUARDING_POLICY_UNAVAILABLE' => 503,
                'TERMS_CHANGED' => 409,
                'VETTING_REQUIRED', 'SAFEGUARDING_CONTACT_RESTRICTED', 'BLOCKED' => 403,
                default => 400,
            };

            return $this->respondWithError($code, $result['error'], null, $status);
        }

        $updated = $this->groupExchangeService->get($id);

        return $this->respondWithData($this->forMember($updated, $userId));
    }

    /** POST /api/v2/group-exchanges/{id}/confirm */
    public function confirm(int $id): JsonResponse
    {
        $userId = $this->requireAuth();

        $exchange = $this->groupExchangeService->get($id);

        if (!$exchange) {
            return $this->respondWithError('NOT_FOUND', __('api.group_exchange_not_found'), null, 404);
        }

        if (!$this->isExchangeParticipant($exchange, $userId)) {
            return $this->respondWithError('FORBIDDEN', __('api.group_exchange_participant_required'), null, 403);
        }

        if (!$this->groupExchangeService->confirmParticipation($id, $userId, is_string(request()->input('terms_token')) ? request()->input('terms_token') : null)) {
            if ($this->groupExchangeService->hadTermsMismatch()) {
                return $this->respondWithError('TERMS_CHANGED', __('api.group_exchange_terms_changed'), null, 409);
            }
            if ($restriction = $this->groupExchangeService->getLastContactRestriction()) {
                $error = MessageService::buildSafeguardingError([
                    'status' => $restriction->status,
                    'code' => $restriction->code,
                    'required_vetting_types' => $restriction->requiredAttestationCodes,
                    'required_vetting_labels' => $restriction->requiredAttestationLabels,
                    'can_request_coordinator' => $restriction->canRequestCoordinator,
                ]);
                $status = $restriction->isUnavailable() ? 503 : 403;

                return $this->respondWithError($error['code'], $error['message'], null, $status);
            }

            return $this->respondWithError('VALIDATION_ERROR', __('api.group_exchange_confirm_failed'), null, 400);
        }

        $updated = $this->groupExchangeService->get($id);

        return $this->respondWithData($this->forMember($updated, $userId));
    }

    /**
     * POST /api/v2/group-exchanges/{id}/decline
     *
     * The answer is only that it worked: afterwards the person is not in the
     * exchange and can no longer open it.
     */
    public function decline(int $id): JsonResponse
    {
        $result = $this->groupExchangeService->decline($id, $this->requireAuth());
        if (! $result['success']) {
            $code = (string) ($result['code'] ?? 'VALIDATION_ERROR');

            return $this->respondWithError($code, (string) ($result['error'] ?? ''), null, match ($code) {
                'NOT_FOUND' => 404,
                'FORBIDDEN' => 403,
                'EXCHANGE_CLOSED' => 409,
                default => 400,
            });
        }

        return $this->respondWithData(['declined' => true]);
    }

    /** POST /api/v2/group-exchanges/{id}/complete */
    public function complete(int $id): JsonResponse
    {
        $userId = $this->requireAuth();

        $exchange = $this->groupExchangeService->get($id);

        if (!$exchange) {
            return $this->respondWithError('NOT_FOUND', __('api.group_exchange_not_found'), null, 404);
        }

        if ((int) $exchange['organizer_id'] !== $userId) {
            return $this->respondWithError('FORBIDDEN', __('api.organizer_only_complete'), null, 403);
        }

        try {
            $result = $this->groupExchangeService->complete($id);
        } catch (\RuntimeException $e) {
            if ($e->getMessage() === 'GROUP_EXCHANGE_PARTY_CANNOT_RECEIVE') {
                // F-476: a participant who would be paid has been suspended or
                // banned, or is no longer a member of this community, so the
                // credit cannot land. The whole settlement rolled back, so no
                // balance moved and no credits were destroyed; the exchange is
                // still completable once the account is active again.
                return $this->respondWithError('GROUP_EXCHANGE_PARTY_CANNOT_RECEIVE', __('api.wallet_transfer_recipient_inactive'), null, 409);
            }
            if ($e->getMessage() === 'GROUP_EXCHANGE_PARTY_INSUFFICIENT_BALANCE') {
                // E-145 money-03: a paying participant no longer has enough
                // credits. The settlement rolled back, so nothing moved; tell
                // the organiser who is short (first name only) instead of a 500.
                $short = DB::table('users')
                    ->where('id', $e->getCode())
                    ->where('tenant_id', TenantContext::getId())
                    ->first(['id', 'first_name', 'profile_type', 'organization_name']);
                $name = $short !== null ? UserDisplayName::publicName($short) : '';

                return $this->respondWithError(
                    'GROUP_EXCHANGE_PARTY_INSUFFICIENT_BALANCE',
                    $name !== ''
                        ? __('api.group_exchange_party_insufficient_balance', ['name' => $name])
                        : __('api.insufficient_balance'),
                    null,
                    409
                );
            }
            throw $e;
        }

        if (!$result['success']) {
            $code = (string) ($result['code'] ?? 'VALIDATION_ERROR');
            // 'BLOCKED' — see start() above.
            $status = $code === 'SAFEGUARDING_POLICY_UNAVAILABLE'
                ? 503
                : (in_array($code, ['VETTING_REQUIRED', 'SAFEGUARDING_CONTACT_RESTRICTED', 'BLOCKED'], true) ? 403 : 400);

            return $this->respondWithError($code, $result['error'], null, $status);
        }

        return $this->respondWithData([
            'message' => __('api_controllers_1.group_exchange.exchange_completed'),
            'transaction_ids' => $result['transaction_ids'],
        ]);
    }

    /**
     * A split_type outside the five kinds used to be stored as '' (the
     * connection is not strict, so MariaDB blanks an unknown enum value), which
     * left an exchange no kind could settle. Refuse it in plain words instead.
     */
    private function invalidKindResponse(array $data): ?JsonResponse
    {
        if (! array_key_exists('split_type', $data) || $data['split_type'] === null) {
            return null;
        }
        if (is_string($data['split_type']) && in_array($data['split_type'], GroupExchangeSplitCalculator::KINDS, true)) {
            return null;
        }

        return $this->respondWithError(
            'SPLIT_TYPE_INVALID',
            __('group_exchange.problem.split_type_invalid'),
            'split_type',
            422,
        );
    }

    /**
     * What a member may read. What a coordinator wrote is for the organiser alone,
     * and only when it is the reason for a refusal; notes made on approving, and
     * who decided, stay with staff.
     */
    private function forMember(?array $exchange, int $userId): ?array
    {
        if ($exchange === null) {
            return null;
        }
        $isOrganizer = (int) $exchange['organizer_id'] === $userId;
        $refused = $exchange['broker_decision'] === GroupExchangeApprovalService::REFUSED;
        $exchange['coordinator_decision'] = $isOrganizer ? $exchange['broker_decision'] : null;
        $exchange['broker_notes'] = $isOrganizer && $refused ? $exchange['broker_notes'] : null;
        $exchange['broker_id'] = null;
        // The organiser can change it while it waits, into something nobody can approve.
        $exchange['waiting_problem'] = $isOrganizer && $exchange['status'] === GroupExchangeApprovalService::WAITING
            ? $this->groupExchangeService->peopleOrHoursProblem((int) $exchange['id'])
            : null;
        $exchange['can_decline'] = $this->groupExchangeService->canDecline($exchange, $userId);
        $exchange['declined_notice'] = $this->groupExchangeService->declinedNotice($exchange, $userId);
        $exchange['credit_warning'] = $this->groupExchangeService->creditWarning($exchange, $userId);
        unset($exchange['broker_decision'], $exchange['broker_decided_at'], $exchange['approval_requested_at']);

        return $exchange;
    }

    private function canViewExchange(array $exchange, int $userId): bool
    {
        return (int) $exchange['organizer_id'] === $userId || $this->isExchangeParticipant($exchange, $userId);
    }

    private function isExchangeParticipant(array $exchange, int $userId): bool
    {
        foreach ($exchange['participants'] ?? [] as $participant) {
            if ((int) ($participant['user_id'] ?? 0) === $userId) {
                return true;
            }
        }

        return false;
    }
}
