<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Http\Controllers\Api;

use App\Core\TenantContext;
use App\Services\AuditLogService;
use App\Services\GroupExchangeApprovalService;
use App\Services\GroupExchangeService;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Auth;

/**
 * Group exchanges waiting for a coordinator, for the broker panel.
 *
 * Always the caller's own community. A coordinator who organises or takes part
 * in an exchange cannot read or decide it here (the F-436 rule for one-to-one
 * exchanges), and it is not in their queue or their counts.
 */
class BrokerGroupExchangeController extends BaseApiController
{
    protected bool $isV2Api = true;

    private const NOTES_MAX = 1000;

    public function __construct(
        private readonly GroupExchangeService $exchanges,
        private readonly GroupExchangeApprovalService $approvals,
        private readonly AuditLogService $auditLog,
    ) {}

    /** GET /api/v2/admin/broker/group-exchanges?status=waiting|approved|refused */
    public function index(): JsonResponse
    {
        $viewerId = $this->requireBrokerOrAdmin();
        $view = (string) $this->query('status', 'waiting');
        if (! in_array($view, ['waiting', GroupExchangeApprovalService::APPROVED, GroupExchangeApprovalService::REFUSED], true)) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.invalid_status'), 'status', 422);
        }
        $page = (int) $this->queryInt('page', 1, 1);
        $perPage = (int) $this->queryInt('per_page', 20, 1, 100);
        $queue = $this->approvals->queue($viewerId, (int) TenantContext::getId(), $view, $page, $perPage);

        return $this->respondWithPaginatedCollection($queue['items'], $queue['total'], $page, $perPage);
    }

    /** GET /api/v2/admin/broker/group-exchanges/{id} */
    public function show(int $id): JsonResponse
    {
        $viewerId = $this->requireBrokerOrAdmin();
        $exchange = $this->exchanges->get($id);
        // A draft is still being written, and is nobody's business yet.
        if ($exchange === null
            || ($exchange['status'] !== GroupExchangeApprovalService::WAITING && $exchange['broker_decision'] === null)) {
            return $this->respondWithError('NOT_FOUND', __('api.group_exchange_not_found'), null, 404);
        }
        if ($exchange['organizer_id'] === $viewerId
            || in_array($viewerId, array_column($exchange['participants'], 'user_id'), true)) {
            return $this->respondWithError('FORBIDDEN', __('api.cannot_broker_own_exchange'), null, 403);
        }

        return $this->respondWithData($this->approvals->forCoordinator($exchange, $viewerId, $this->viewerRole()));
    }

    /** POST /api/v2/admin/broker/group-exchanges/{id}/approve */
    public function approve(int $id): JsonResponse
    {
        $viewerId = $this->requireBrokerOrAdmin();
        $notes = $this->text('notes');
        if (mb_strlen($notes) > self::NOTES_MAX) {
            return $this->tooLong('notes');
        }
        $result = $this->exchanges->approveByCoordinator($id, $viewerId, $this->text('approval_token'), $notes !== '' ? $notes : null);
        if (! $result['success']) {
            return $this->refused($result);
        }
        $this->auditLog->log('group_exchange_approved', null, $viewerId, ['group_exchange_id' => $id, 'notes' => $notes, 'actor_role' => $this->viewerRole()]);

        return $this->respondWithData(['id' => $id, 'status' => 'pending_confirmation']);
    }

    /** POST /api/v2/admin/broker/group-exchanges/{id}/reject */
    public function reject(int $id): JsonResponse
    {
        $viewerId = $this->requireBrokerOrAdmin();
        $reason = $this->text('reason');
        if ($reason === '') {
            return $this->respondWithError('VALIDATION_ERROR', __('api.reason_required_reject_exchange'), 'reason', 400);
        }
        if (mb_strlen($reason) > self::NOTES_MAX) {
            return $this->tooLong('reason');
        }
        $result = $this->exchanges->refuseByCoordinator($id, $viewerId, $reason);
        if (! $result['success']) {
            return $this->refused($result);
        }
        $this->auditLog->log('group_exchange_rejected', null, $viewerId, ['group_exchange_id' => $id, 'reason' => $reason, 'actor_role' => $this->viewerRole()]);

        return $this->respondWithData(['id' => $id, 'status' => 'cancelled']);
    }

    /** @param array{success: bool, code?: string, error?: string} $result */
    private function refused(array $result): JsonResponse
    {
        $code = $result['code'] ?? 'VALIDATION_ERROR';

        return $this->respondWithError($code, (string) ($result['error'] ?? __('api.generic_error')), null, match ($code) {
            'NOT_FOUND' => 404,
            'FORBIDDEN' => 403,
            'EXCHANGE_CHANGED', 'CONTACT_NOT_ALLOWED' => 409,
            'SAFEGUARDING_POLICY_UNAVAILABLE' => 503,
            default => 400,
        });
    }

    private function tooLong(string $field): JsonResponse
    {
        return $this->respondWithError('VALIDATION_ERROR', __('group_exchange.approval.too_long', ['max' => self::NOTES_MAX]), $field, 422);
    }

    private function text(string $field): string
    {
        $value = $this->input($field, '');

        return is_string($value) ? trim($value) : '';
    }

    private function viewerRole(): string
    {
        $role = (string) (Auth::user()->role ?? '');

        // Anyone else let in is an administrator, sometimes by flag alone on a row whose role still says member.
        return in_array($role, ['broker', 'coordinator'], true) ? $role : 'admin';
    }
}
