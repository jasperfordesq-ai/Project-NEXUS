<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Http\Controllers\Api;

use App\Exceptions\PollRefusedException;
use App\Exceptions\SafeguardingPolicyException;
use App\Services\PollService;
use App\Services\PollCreationReceiptService;
use App\Services\PollRankingService;
use App\Services\PollExportService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Response;

/**
 * PollsController — Eloquent-powered community polls with voting support.
 *
 * Fully migrated from legacy delegation to Eloquent via PollService.
 */
class PollsController extends BaseApiController
{
    protected bool $isV2Api = true;

    public function __construct(
        private readonly PollService $pollService,
        private readonly PollRankingService $rankingService,
        private readonly PollExportService $exportService,
    ) {}

    // -----------------------------------------------------------------
    //  GET /api/v2/polls
    // -----------------------------------------------------------------

    public function index(): JsonResponse
    {
        $userId = $this->getUserId();
        $mine = $this->query('mine') === '1';

        // `limit` is what the older clients send for per_page.
        $limit = $this->queryInt('per_page', null, 1, 100) ?? $this->queryInt('limit', 20, 1, 100);
        $status = $this->query('status');
        $filters = [
            // "My polls" is a history, so it includes closed ones unless asked otherwise.
            'status' => in_array($status, ['open', 'closed', 'all'], true) ? $status : ($mine ? 'all' : 'open'),
            'limit' => $limit,
            'viewer_id' => $userId,
            'user_id' => $mine ? $userId : $this->queryInt('user_id'),
            'event_id' => $this->queryInt('event_id'),
        ];
        foreach (['cursor', 'category'] as $key) {
            if (is_string($this->query($key)) && $this->query($key) !== '') {
                $filters[$key] = $this->query($key);
            }
        }

        $result = $this->pollService->getAll($filters);

        return $this->respondWithCollection($result['items'], $result['cursor'], $limit, $result['has_more']);
    }

    // -----------------------------------------------------------------
    //  GET /api/v2/polls/{id}
    // -----------------------------------------------------------------

    public function show(int $id): JsonResponse
    {
        $userId = $this->getUserId();

        $poll = $this->pollService->getById($id, $userId);

        if (! $poll) {
            return $this->respondWithError('RESOURCE_NOT_FOUND', __('api.poll_not_found'), null, 404);
        }

        return $this->respondWithData($poll);
    }

    // -----------------------------------------------------------------
    //  POST /api/v2/polls
    // -----------------------------------------------------------------

    public function store(): JsonResponse
    {
        $userId = $this->getUserId();
        $this->rateLimit('poll_create', 5, 60);

        $data = $this->getAllInput();
        $identity = $this->pollCreationIdentity($data);
        if ($identity === false) {
            return $this->respondWithError('VALIDATION_FAILED', __('api.invalid_input'), 'idempotency_key', 422);
        }

        try {
            $creation = $identity === null
                ? ['poll' => $this->pollService->create($userId, $data), 'replayed' => false]
                : PollCreationReceiptService::create($userId, $identity, fn () => $this->pollService->create($userId, $data));
        } catch (PollRefusedException $e) {
            return $this->pollRefused($e);
        } catch (\InvalidArgumentException) {
            return $this->respondWithError('IDEMPOTENCY_CONFLICT', __('api.invalid_input'), 'idempotency_key', 409);
        } catch (\DomainException) {
            return $this->respondWithError('IDEMPOTENCY_RESULT_GONE', __('api.invalid_input'), 'idempotency_key', 409);
        }

        return $this->respondWithData(
            $this->pollService->getById((int) $creation['poll']->id, $userId),
            null,
            $creation['replayed'] ? 200 : 201,
        );
    }

    // -----------------------------------------------------------------
    //  PUT /api/v2/polls/{id}
    // -----------------------------------------------------------------

    public function update(int $id): JsonResponse
    {
        $userId = $this->getUserId();
        $this->rateLimit('poll_update', 10, 60);

        try {
            $poll = $this->pollService->update($id, $userId, $this->getAllInput());
        } catch (PollRefusedException $e) {
            return $this->pollRefused($e);
        }

        if (! $poll) {
            return $this->respondWithError('RESOURCE_NOT_FOUND', __('api.poll_not_found_or_not_owned'), null, 404);
        }

        $result = $this->pollService->getById($id, $userId);

        return $this->respondWithData($result);
    }

    // -----------------------------------------------------------------
    //  POST /api/v2/polls/{id}/close
    // -----------------------------------------------------------------

    public function close(int $id): JsonResponse
    {
        $userId = $this->getUserId();
        $this->rateLimit('poll_close', 10, 60);

        if (! $this->pollService->close($id, $userId)) {
            return $this->respondWithError('RESOURCE_NOT_FOUND', __('api.poll_not_found_or_not_owned'), null, 404);
        }

        return $this->respondWithData($this->pollService->getById($id, $userId));
    }

    // -----------------------------------------------------------------
    //  DELETE /api/v2/polls/{id}
    // -----------------------------------------------------------------

    public function destroy(int $id): JsonResponse
    {
        $userId = $this->getUserId();
        $this->rateLimit('poll_delete', 5, 60);

        $deleted = $this->pollService->delete($id, $userId);

        if (! $deleted) {
            return $this->respondWithError('RESOURCE_NOT_FOUND', __('api.poll_not_found_or_not_owned'), null, 404);
        }

        return $this->noContent();
    }

    // -----------------------------------------------------------------
    //  POST /api/v2/polls/{id}/vote
    // -----------------------------------------------------------------

    public function vote(int $id): JsonResponse
    {
        $userId = $this->getUserId();
        $this->rateLimit('poll_vote', 20, 60);

        $optionId = $this->input('option_id');

        if (empty($optionId)) {
            return $this->respondWithError('VALIDATION_REQUIRED_FIELD', __('api.social_option_id_required'), 'option_id', 400);
        }

        try {
            $success = $this->pollService->vote($id, (int) filter_var($optionId, FILTER_VALIDATE_INT), $userId);
        } catch (SafeguardingPolicyException $e) {
            return $this->safeguardingPolicyError($e);
        } catch (PollRefusedException $e) {
            return $this->pollRefused($e);
        }

        if (! $success) {
            $poll = $this->pollService->getById($id, $userId);
            if ((int) ($poll['user_vote_option_id'] ?? 0) !== (int) $optionId) {
                return $this->respondWithError('ALREADY_VOTED', __('api.poll_already_voted'), null, 409);
            }
            $poll['idempotent_replay'] = true;
            return $this->respondWithData($poll);
        }

        $poll = $this->pollService->getById($id, $userId);

        return $this->respondWithData($poll);
    }

    // -----------------------------------------------------------------
    //  POST /api/v2/polls/{id}/rank
    // -----------------------------------------------------------------

    public function rank(int $id): JsonResponse
    {
        $userId = $this->getUserId();
        $this->rateLimit('poll_rank', 20, 60);

        $rankings = $this->input('rankings');

        if (empty($rankings) || ! is_array($rankings)) {
            return $this->respondWithError('VALIDATION_REQUIRED_FIELD', __('api.poll_rankings_required'), 'rankings', 400);
        }

        try {
            $submission = $this->rankingService->submitRankingWithResult($id, $userId, $rankings);
        } catch (SafeguardingPolicyException $e) {
            return $this->safeguardingPolicyError($e);
        } catch (PollRefusedException $e) {
            return $this->pollRefused($e);
        }

        if (! $submission['accepted']) {
            return $this->respondWithError('ALREADY_VOTED', __('api.poll_already_ranked'), null, 409);
        }

        $poll = $this->pollService->getById($id, $userId);

        return $this->respondWithData([
            'poll'           => $poll,
            'ranked_results' => $poll['ranked_result'] ?? null,
            'results_visible' => (bool) ($poll['results_visible'] ?? false),
            'idempotent_replay' => $submission['replayed'],
        ]);
    }

    // -----------------------------------------------------------------
    //  GET /api/v2/polls/{id}/ranked-results
    // -----------------------------------------------------------------

    public function rankedResults(int $id): JsonResponse
    {
        $userId = $this->getUserId();

        $poll = $this->pollService->getById($id, $userId);
        if (! $poll) {
            return $this->respondWithError('RESOURCE_NOT_FOUND', __('api.poll_not_found'), null, 404);
        }

        if (($poll['poll_type'] ?? 'standard') !== 'ranked') {
            return $this->respondWithError('VALIDATION_INVALID_VALUE', __('api.poll_not_ranked_choice'), null, 400);
        }

        return $this->respondWithData([
            'poll'           => $poll,
            'ranked_results' => $poll['ranked_result'],
            'my_rankings'    => $poll['user_rankings'] ?: null,
            'results_visible' => $poll['results_visible'],
        ]);
    }

    // -----------------------------------------------------------------
    //  GET /api/v2/polls/{id}/export
    // -----------------------------------------------------------------

    public function export(int $id): JsonResponse|Response
    {
        $userId = $this->getUserId();
        $this->rateLimit('poll_export', 10, 60);

        $csv = $this->exportService->exportToCsv($id, $userId);

        if ($csv === null) {
            return $this->respondWithError('RESOURCE_NOT_FOUND', __('api.poll_not_found_or_unauthorized'), null, 404);
        }

        return response($csv, 200, [
            'Content-Type'        => 'text/csv; charset=utf-8',
            'Content-Disposition' => 'attachment; filename="poll-' . $id . '-export.csv"',
        ]);
    }

    // -----------------------------------------------------------------
    //  GET /api/v2/polls/categories
    // -----------------------------------------------------------------

    public function categories(): JsonResponse
    {
        return $this->respondWithData($this->pollService->getCategories($this->getUserId()));
    }

    private function pollRefused(PollRefusedException $e): JsonResponse
    {
        return $this->respondWithError($e->errorCode, $e->getMessage(), $e->field, $e->httpStatus);
    }

    /** @return array{key_hash:string,request_hash:string}|null|false */
    private function pollCreationIdentity(array $intent): array|null|false
    {
        $header = request()->header('Idempotency-Key');
        $body = $intent['idempotency_key'] ?? request()->input('idempotency_key');
        if ($header !== null && $body !== null && !hash_equals(trim((string) $header), trim((string) $body))) {
            return false;
        }
        unset($intent['idempotency_key']);
        return PollCreationReceiptService::identity($header ?? $body, $intent);
    }
}
