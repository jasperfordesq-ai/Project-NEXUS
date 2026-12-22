<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Http\Controllers\Api;

use App\Models\ActivityLog;
use App\Models\Poll;
use App\Services\PollService;
use Illuminate\Http\JsonResponse;

/**
 * Poll moderation for admins, brokers and coordinators. Covers every poll of
 * the community, group polls and hidden ones included. A broker may not close
 * or delete a poll they created: another member of staff does that.
 */
class AdminPollsController extends BaseApiController
{
    protected bool $isV2Api = true;

    public function __construct(
        private readonly PollService $pollService,
    ) {}

    /**
     * GET /api/v2/admin/polls
     *
     * Query params: search, status (open|closed|hidden), page, limit
     */
    public function index(): JsonResponse
    {
        $viewerId = $this->requireBrokerOrAdmin();

        $page = $this->queryInt('page', 1, 1);
        $limit = $this->queryInt('limit', 50, 1, 200);
        $search = $this->query('search');
        $status = $this->query('status');
        $result = $this->pollService->staffList([
            'search' => is_string($search) ? $search : null,
            'status' => is_string($status) ? $status : null,
            'page' => $page,
            'limit' => $limit,
        ], $viewerId);

        return $this->respondWithPaginatedCollection($result['items'], $result['total'], $page, $limit);
    }

    /** GET /api/v2/admin/polls/{id} */
    public function show(int $id): JsonResponse
    {
        $poll = $this->pollService->staffPoll($id, $this->requireBrokerOrAdmin());

        return $poll === null ? $this->pollNotFound() : $this->respondWithData($poll);
    }

    /** POST /api/v2/admin/polls/{id}/close. Closing a closed poll changes nothing. */
    public function close(int $id): JsonResponse
    {
        $staffId = $this->requireBrokerOrAdmin();
        if ($refusal = $this->refusalFor($id, $staffId)) {
            return $refusal;
        }

        if ($this->pollService->closePoll($id, $staffId)) {
            ActivityLog::log($staffId, 'close_poll', "Closed poll #{$id}");
        }
        $poll = $this->pollService->staffPoll($id, $staffId);

        return $poll === null ? $this->pollNotFound() : $this->respondWithData($poll);
    }

    /** DELETE /api/v2/admin/polls/{id} */
    public function destroy(int $id): JsonResponse
    {
        $staffId = $this->requireBrokerOrAdmin();
        if ($refusal = $this->refusalFor($id, $staffId)) {
            return $refusal;
        }

        if (! $this->pollService->deletePoll($id)) {
            return $this->pollNotFound();
        }
        ActivityLog::log($staffId, 'delete_poll', "Deleted poll #{$id}");

        return $this->respondWithData(['deleted' => true, 'id' => $id]);
    }

    private function refusalFor(int $id, int $staffId): ?JsonResponse
    {
        $creatorId = Poll::query()->whereKey($id)->value('user_id');
        if ($creatorId === null) {
            return $this->pollNotFound();
        }
        if ((int) $creatorId === $staffId && ! $this->callerIsAdminTier()) {
            return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.broker_cannot_moderate_own_content'), null, 403);
        }

        return null;
    }

    private function pollNotFound(): JsonResponse
    {
        return $this->respondWithError('NOT_FOUND', __('api.poll_not_found'), null, 404);
    }
}
