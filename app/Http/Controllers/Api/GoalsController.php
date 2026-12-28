<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Http\Controllers\Api;

use App\Exceptions\SafeguardingPolicyException;
use App\I18n\LocaleContext;
use App\Models\Goal;
use App\Models\Notification;
use App\Models\User;
use App\Services\BlockUserService;
use App\Services\GoalService;
use App\Services\GoalCreationReceiptService;
use App\Services\GoalCheckinService;
use App\Services\GoalProgressService;
use App\Services\GoalTemplateService;
use App\Services\GoalReminderService;
use Illuminate\Http\JsonResponse;
use App\Support\UserDisplayName;
use App\Support\WithheldAuthor;

/**
 * GoalsController — Eloquent-powered CRUD and progress tracking for member goals.
 *
 * Fully migrated from legacy delegation to Eloquent via GoalService.
 */
class GoalsController extends BaseApiController
{
    protected bool $isV2Api = true;

    public function __construct(
        private readonly GoalService $goalService,
        private readonly GoalCheckinService $checkinService,
        private readonly GoalProgressService $progressService,
        private readonly GoalTemplateService $templateService,
        private readonly GoalReminderService $reminderService,
    ) {}

    /**
     * Enrich a goal array with computed fields the frontend expects.
     *
     * Maps nested relations to flat fields: user_name, user_avatar,
     * buddy_id, buddy_name, buddy_avatar, progress_percentage.
     */
    private function enrichGoal(array $goal): array
    {
        // Flatten user relation
        $user = $goal['user'] ?? null;
        $goal['user_name'] = $user
            ? UserDisplayName::resolve($user)
            : null;
        $goal['user_avatar'] = $user['avatar_url'] ?? null;

        // Map mentor → buddy fields (frontend uses buddy_id, backend stores mentor_id)
        $mentor = $goal['mentor'] ?? null;
        $goal['buddy_id'] = $goal['mentor_id'] ?? null;
        $goal['buddy_name'] = $mentor
            ? UserDisplayName::resolve($mentor)
            : null;
        $goal['buddy_avatar'] = $mentor['avatar_url'] ?? null;

        // Compute progress percentage
        $target = (float) ($goal['target_value'] ?? 0);
        $current = (float) ($goal['current_value'] ?? 0);
        $goal['progress_percentage'] = $target > 0 ? min(100.0, ($current / $target) * 100) : 0.0;
        $goal['streak_count'] = (int) ($goal['streak_count'] ?? 0);
        $goal['best_streak_count'] = (int) ($goal['best_streak_count'] ?? 0);

        return $goal;
    }

    private function canViewGoal(Goal $goal, int $userId): bool
    {
        $ownerId = (int) $goal->user_id;
        if ($ownerId === $userId) {
            return true;
        }
        // F-785: a suspended owner, or a block either way, closes it to the other member.
        if (! WithheldAuthor::mayOpen($ownerId, $userId, (int) $goal->tenant_id)
            || BlockUserService::isBlockedEither($userId, $ownerId)) {
            return false;
        }

        return (bool) $goal->is_public || (int) ($goal->mentor_id ?? 0) === $userId;
    }

    // -----------------------------------------------------------------
    //  GET /api/v2/goals
    // -----------------------------------------------------------------

    public function index(): JsonResponse
    {
        $userId = $this->getUserId();

        $filters = [
            'user_id'    => $this->queryInt('user_id', $userId),
            'status'     => $this->query('status', 'all'),
            'visibility' => $this->query('visibility', 'all'),
            'limit'      => $this->queryInt('per_page', 20, 1, 100),
        ];

        if ($this->query('cursor')) {
            $filters['cursor'] = $this->query('cursor');
        }

        // If querying another user's goals, only show public
        if ($filters['user_id'] !== $userId) {
            $filters['visibility'] = 'public';
            $filters['viewer_id'] = $userId;
        }

        $result = $this->goalService->getAll($filters);

        $items = array_map(function (array $goal) use ($userId) {
            $goal = $this->enrichGoal($goal);
            $goal['is_owner'] = ((int) ($goal['user_id'] ?? 0) === $userId);
            $goal['is_buddy'] = ((int) ($goal['mentor_id'] ?? 0) === $userId && ($goal['mentor_id'] ?? null) !== null);
            return $goal;
        }, $result['items']);
        $items = $this->withBuddyRequestState($items, $userId);

        return $this->respondWithCollection(
            $items,
            $result['cursor'],
            $filters['limit'],
            $result['has_more']
        );
    }

    // -----------------------------------------------------------------
    //  GET /api/v2/goals/{id}
    // -----------------------------------------------------------------

    public function show(int $id): JsonResponse
    {
        $userId = $this->getUserId();

        $goal = $this->goalService->getById($id);

        if (! $goal) {
            return $this->respondWithError('RESOURCE_NOT_FOUND', __('api.goal_not_found'), null, 404);
        }

        if (! $this->canViewGoal($goal, $userId)) {
            return $this->respondWithError('RESOURCE_FORBIDDEN', __('api.goal_is_private'), null, 403);
        }

        $data = $this->enrichGoal($goal->toArray());
        $data['is_owner'] = ((int) $goal->user_id === $userId);
        $data['is_buddy'] = ((int) ($goal->mentor_id ?? 0) === $userId && $goal->mentor_id !== null);
        $data = $this->withBuddyRequestState([$data], $userId)[0];

        return $this->respondWithData($data);
    }

    // -----------------------------------------------------------------
    //  POST /api/v2/goals
    // -----------------------------------------------------------------

    public function store(): JsonResponse
    {
        $userId = $this->getUserId();
        $this->rateLimit('goal_create', 10, 60);

        $data = $this->getAllInput();
        $identity = $this->goalCreationIdentity($data);
        if ($identity === false) {
            return $this->respondWithError('VALIDATION_FAILED', __('api.invalid_input'), 'idempotency_key', 422);
        }

        if (empty(trim($data['title'] ?? ''))) {
            return $this->respondWithError('VALIDATION_REQUIRED_FIELD', __('api.title_required'), 'title', 400);
        }

        try {
            $creation = $identity === null
                ? ['goal' => $this->goalService->create($userId, $data), 'replayed' => false]
                : GoalCreationReceiptService::create(
                    $userId, 'goal', null, $identity,
                    fn () => $this->goalService->create($userId, $data),
                );
            $goal = $creation['goal'];
        } catch (\InvalidArgumentException) {
            return $this->respondWithError('IDEMPOTENCY_CONFLICT', __('api.invalid_input'), 'idempotency_key', 409);
        } catch (\DomainException) {
            return $this->respondWithError('IDEMPOTENCY_RESULT_GONE', __('api.invalid_input'), 'idempotency_key', 409);
        }
        $result = $this->enrichGoal($goal->load(['user:id,first_name,last_name,profile_type,organization_name,avatar_url', 'mentor:id,first_name,last_name,profile_type,organization_name,avatar_url'])->toArray());
        $result['is_owner'] = true;

        // Record feed activity (only for public goals)
        if (!$creation['replayed'] && (!empty($data['is_public']) || ($goal->is_public ?? false))) {
            try {
                app(\App\Services\FeedActivityService::class)->recordActivity(
                    \App\Core\TenantContext::getId(),
                    $userId,
                    'goal',
                    $goal->id,
                    [
                        'title'   => $data['title'] ?? null,
                        'content' => $data['description'] ?? null,
                    ]
                );
            } catch (\Throwable $e) {
                \Log::warning('Feed activity recording failed', ['type' => 'goal', 'id' => $goal->id, 'error' => $e->getMessage()]);
            }
        }

        return $this->respondWithData($result, null, $creation['replayed'] ? 200 : 201);
    }

    // -----------------------------------------------------------------
    //  PUT /api/v2/goals/{id}
    // -----------------------------------------------------------------

    public function update(int $id): JsonResponse
    {
        $userId = $this->getUserId();
        $this->rateLimit('goal_update', 20, 60);

        // Completion has history, milestone, XP and notification effects. A
        // generic status update must not bypass that canonical transition.
        if ($this->input('status') === 'completed') {
            return $this->complete($id);
        }

        $goal = $this->goalService->update($id, $userId, $this->getAllInput());

        if (! $goal) {
            return $this->respondWithError('RESOURCE_NOT_FOUND', __('api.goal_not_found_or_not_owned'), null, 404);
        }

        $data = $this->enrichGoal($goal->load(['user:id,first_name,last_name,profile_type,organization_name,avatar_url', 'mentor:id,first_name,last_name,profile_type,organization_name,avatar_url'])->toArray());
        $data['is_owner'] = true;

        return $this->respondWithData($data);
    }

    // -----------------------------------------------------------------
    //  DELETE /api/v2/goals/{id}
    // -----------------------------------------------------------------

    public function destroy(int $id): JsonResponse
    {
        $userId = $this->getUserId();
        $this->rateLimit('goal_delete', 10, 60);

        $deleted = $this->goalService->delete($id, $userId);

        if (! $deleted) {
            return $this->respondWithError('RESOURCE_NOT_FOUND', __('api.goal_not_found_or_not_owned'), null, 404);
        }

        return $this->noContent();
    }

    // -----------------------------------------------------------------
    //  POST /api/v2/goals/{id}/progress
    // -----------------------------------------------------------------

    public function progress(int $id): JsonResponse
    {
        $userId = $this->getUserId();
        $this->rateLimit('goal_progress', 30, 60);

        $increment = $this->input('increment');
        $expectedCurrent = $this->input('expected_current_value');
        $desiredCurrent = $this->input('desired_current_value');

        if ($increment === null) {
            return $this->respondWithError('VALIDATION_REQUIRED_FIELD', __('api.increment_required'), 'increment', 400);
        }

        if (($desiredCurrent !== null && (!is_numeric($desiredCurrent) || (float) $desiredCurrent < 0))
            || ($expectedCurrent !== null && !is_numeric($expectedCurrent))) {
            return $this->respondWithError('VALIDATION_FAILED', __('api.invalid_input'), 'desired_current_value', 422);
        }

        try {
            $progress = $this->goalService->updateProgressWithResult(
                $id,
                $userId,
                (float) $increment,
                $expectedCurrent === null ? null : (float) $expectedCurrent,
                $desiredCurrent === null ? null : (float) $desiredCurrent,
            );
        } catch (\InvalidArgumentException) {
            return $this->respondWithError('GOAL_PROGRESS_CONFLICT', __('api.invalid_input'), 'expected_current_value', 409);
        }
        $goal = $progress['goal'];

        if (! $goal) {
            return $this->respondWithError('RESOURCE_NOT_FOUND', __('api.goal_not_found_or_not_owned'), null, 404);
        }

        // Notify the buddy/mentor of progress updates
        if (!$progress['replay']) {
            try {
                $mentorId = $goal->mentor_id ? (int) $goal->mentor_id : null;
                if ($mentorId && $mentorId !== $userId) {
                    $owner = User::find($userId);
                    $mentor = User::find($mentorId);
                    LocaleContext::withLocale($mentor, function () use ($owner, $goal, $mentorId, $id) {
                        $ownerName = ($owner ? \App\Support\Names\RecipientName::of($owner, null, '') : '') ?: __('emails.common.fallback_someone'); // E-122: first name
                        $goalTitle = $goal->title ?? 'their goal';

                        // If progress caused auto-completion, send completion message
                        if ($goal->status === 'completed') {
                            Notification::createNotification(
                                $mentorId,
                                __('api_controllers_3.goals.completed_mentor', ['name' => $ownerName, 'title' => $goalTitle]),
                                "/goals/{$id}",
                                'goal_completed'
                            );
                            \App\Services\NotificationDispatcher::fanOutPush((int) $mentorId, 'goal_completed', __('api_controllers_3.goals.completed_mentor', ['name' => $ownerName, 'title' => $goalTitle]), "/goals/{$id}");
                        } else {
                            Notification::createNotification(
                                $mentorId,
                                __('api_controllers_3.goals.progress_mentor', ['name' => $ownerName, 'title' => $goalTitle]),
                                "/goals/{$id}",
                                'goal_progress'
                            );
                            \App\Services\NotificationDispatcher::fanOutPush((int) $mentorId, 'goal_progress', __('api_controllers_3.goals.progress_mentor', ['name' => $ownerName, 'title' => $goalTitle]), "/goals/{$id}");
                        }
                    });
                }
            } catch (\Throwable $e) {
                \Log::warning('Goal progress notification failed', ['goal' => $id, 'error' => $e->getMessage()]);
            }
        }

        // If auto-completed via progress, also notify the owner (achievement)
        if (!$progress['replay']) {
            try {
                if ($goal->status === 'completed') {
                    Notification::createNotification(
                        $userId,
                        __('api_controllers_3.goals.completed_self', ['title' => $goal->title]),
                        "/goals/{$id}",
                        'goal_completed'
                    );
                    \App\Services\NotificationDispatcher::fanOutPush((int) $userId, 'goal_completed', __('api_controllers_3.goals.completed_self', ['title' => $goal->title]), "/goals/{$id}");
                }
            } catch (\Throwable $e) {
                \Log::warning('Goal auto-completion notification failed', ['goal' => $id, 'error' => $e->getMessage()]);
            }
        }

        $data = $this->enrichGoal($goal->load(['user:id,first_name,last_name,profile_type,organization_name,avatar_url', 'mentor:id,first_name,last_name,profile_type,organization_name,avatar_url'])->toArray());
        $data['is_owner'] = true;
        $data['idempotent_replay'] = $progress['replay'];

        return $this->respondWithData($data);
    }

    // -----------------------------------------------------------------
    //  POST /api/v2/goals/{id}/complete
    // -----------------------------------------------------------------

    public function complete(int $id): JsonResponse
    {
        $userId = $this->getUserId();
        $this->rateLimit('goal_complete', 10, 60);

        $completion = $this->goalService->completeWithResult($id, $userId);
        $goal = $completion['goal'];

        if (! $goal) {
            return $this->respondWithError('RESOURCE_NOT_FOUND', __('api.goal_not_found_or_not_owned'), null, 404);
        }

        // Notify the goal owner (achievement notification)
        if (! $completion['replay']) {
            try {
                $goalTitle = $goal->title ?? 'your goal';
                Notification::createNotification(
                    $userId,
                    __('api_controllers_3.goals.completed_self', ['title' => $goalTitle]),
                    "/goals/{$id}",
                    'goal_completed'
                );
                \App\Services\NotificationDispatcher::fanOutPush((int) $userId, 'goal_completed', __('api_controllers_3.goals.completed_self', ['title' => $goalTitle]), "/goals/{$id}");
            } catch (\Throwable $e) {
                \Log::warning('Goal completion notification failed', ['goal' => $id, 'error' => $e->getMessage()]);
            }
        }

        // Notify the buddy/mentor if one exists
        if (! $completion['replay']) {
            try {
                $mentorId = $goal->mentor_id ? (int) $goal->mentor_id : null;
                if ($mentorId && $mentorId !== $userId) {
                    $owner = User::find($userId);
                    $mentor = User::find($mentorId);
                    LocaleContext::withLocale($mentor, function () use ($owner, $goal, $mentorId, $id) {
                        $ownerName = ($owner ? \App\Support\Names\RecipientName::of($owner, null, '') : '') ?: __('emails.common.fallback_someone'); // E-122: first name
                        Notification::createNotification(
                            $mentorId,
                            __('api_controllers_3.goals.completed_mentor', ['name' => $ownerName, 'title' => $goal->title]),
                            "/goals/{$id}",
                            'goal_completed'
                        );
                        \App\Services\NotificationDispatcher::fanOutPush((int) $mentorId, 'goal_completed', __('api_controllers_3.goals.completed_mentor', ['name' => $ownerName, 'title' => $goal->title]), "/goals/{$id}");
                    });
                }
            } catch (\Throwable $e) {
                \Log::warning('Goal buddy completion notification failed', ['goal' => $id, 'error' => $e->getMessage()]);
            }
        }

        $data = $this->enrichGoal($goal->load(['user:id,first_name,last_name,profile_type,organization_name,avatar_url', 'mentor:id,first_name,last_name,profile_type,organization_name,avatar_url'])->toArray());
        $data['is_owner'] = true;
        $data['idempotent_replay'] = $completion['replay'];

        return $this->respondWithData($data);
    }

    // -----------------------------------------------------------------
    //  GET /api/v2/goals/discover
    // -----------------------------------------------------------------

    public function discover(): JsonResponse
    {
        $userId = $this->getUserId();

        $filters = [
            'limit' => $this->queryInt('per_page', 20, 1, 100),
        ];

        if ($this->query('cursor')) {
            $filters['cursor'] = $this->query('cursor');
        }

        $result = $this->goalService->getPublicForBuddy($userId, $filters);

        $items = array_map(function (array $goal) use ($userId) {
            $goal = $this->enrichGoal($goal);
            $goal['is_owner'] = ((int) ($goal['user_id'] ?? 0) === $userId);
            $goal['is_buddy'] = false;
            return $goal;
        }, $result['items']);
        $items = $this->withBuddyRequestState($items, $userId);

        return $this->respondWithCollection($items, $result['cursor'], $filters['limit'], $result['has_more']);
    }

    // -----------------------------------------------------------------
    //  GET /api/v2/goals/mentoring
    // -----------------------------------------------------------------

    public function mentoring(): JsonResponse
    {
        $userId = $this->getUserId();

        $filters = [
            'limit' => $this->queryInt('per_page', 20, 1, 100),
        ];

        if ($this->query('cursor')) {
            $filters['cursor'] = $this->query('cursor');
        }

        $result = $this->goalService->getGoalsAsMentor($userId, $filters);

        $items = array_map(function (array $goal) use ($userId) {
            $goal = $this->enrichGoal($goal);
            $goal['is_owner'] = ((int) ($goal['user_id'] ?? 0) === $userId);
            $goal['is_buddy'] = true;
            return $goal;
        }, $result['items']);

        return $this->respondWithCollection($items, $result['cursor'], $filters['limit'], $result['has_more']);
    }

    // -----------------------------------------------------------------
    //  POST /api/v2/goals/{id}/buddy
    // -----------------------------------------------------------------

    public function buddy(int $id): JsonResponse
    {
        $userId = $this->getUserId();
        $this->rateLimit('goal_buddy', 10, 60);

        // F-004 (E-038): this creates a pending request; the goal owner must
        // accept it (acceptBuddyRequest) before the caller becomes the buddy.
        try {
            $offer = $this->goalService->offerBuddy($id, $userId);
        } catch (SafeguardingPolicyException $e) {
            return $this->safeguardingPolicyError($e);
        }

        if (! $offer) {
            return $this->respondWithError('RESOURCE_CONFLICT', __('api.cannot_become_buddy'), null, 409);
        }

        $goal = $offer['goal'];

        // Ask the goal owner to accept or decline.
        try {
            $goalOwnerId = (int) $goal->user_id;
            $buddy = User::find($userId);
            $goalOwner = User::find($goalOwnerId);
            LocaleContext::withLocale($goalOwner, function () use ($buddy, $goal, $goalOwnerId, $id) {
                $buddyName = ($buddy ? \App\Support\Names\RecipientName::of($buddy, null, '') : '') ?: __('emails.common.fallback_someone'); // E-122: first name
                $message = __('api_controllers_3.goals.buddy_requested_owner', ['name' => $buddyName, 'title' => $goal->title]);
                Notification::createNotification($goalOwnerId, $message, "/goals/{$id}", 'goal_buddy');
                \App\Services\NotificationDispatcher::fanOutPush($goalOwnerId, 'goal_buddy', $message, "/goals/{$id}");
            });
        } catch (\Throwable $e) {
            \Log::warning('Goal buddy request notification failed', ['goal' => $id, 'error' => $e->getMessage()]);
        }

        $data = $this->enrichGoal($goal->toArray());
        $data['is_owner'] = false;
        $data['is_buddy'] = false;
        $data['buddy_request_pending'] = true;

        return $this->respondWithData([
            'status'     => 'pending',
            'request_id' => $offer['request_id'],
            'message'    => __('api_controllers_3.goals.buddy_request_sent'),
            'goal'       => $data,
        ]);
    }

    // -----------------------------------------------------------------
    //  Buddy requests — owner decides (F-004, E-038)
    // -----------------------------------------------------------------

    /** GET /api/v2/goals/{id}/buddy-requests — pending offers, owner only. */
    public function buddyRequests(int $id): JsonResponse
    {
        $userId = $this->getUserId();

        $result = $this->goalService->listBuddyRequests($id, $userId);

        return match ($result['status']) {
            'ok'        => $this->respondWithData($result['requests'] ?? []),
            'forbidden' => $this->respondWithError('RESOURCE_FORBIDDEN', __('api_controllers_3.goals.buddy_request_owner_only'), null, 403),
            default     => $this->respondWithError('RESOURCE_NOT_FOUND', __('api.goal_not_found'), null, 404),
        };
    }

    /** POST /api/v2/goals/{id}/buddy-requests/{requestId}/accept */
    public function acceptBuddyRequest(int $id, int $requestId): JsonResponse
    {
        $userId = $this->getUserId();
        $this->rateLimit('goal_buddy_decision', 20, 60);

        try {
            $result = $this->goalService->acceptBuddyRequest($id, $requestId, $userId);
        } catch (SafeguardingPolicyException $e) {
            return $this->safeguardingPolicyError($e);
        }

        if ($result['status'] !== 'accepted') {
            return $this->buddyDecisionError($result['status']);
        }

        /** @var Goal $goal */
        $goal = $result['goal'];
        $requesterId = (int) $result['requester_id'];

        try {
            $owner = User::find($userId);
            $requester = User::find($requesterId);
            LocaleContext::withLocale($requester, function () use ($owner, $goal, $requesterId, $id) {
                $ownerName = ($owner ? \App\Support\Names\RecipientName::of($owner, null, '') : '') ?: __('emails.common.fallback_someone'); // E-122: first name
                $message = __('api_controllers_3.goals.buddy_request_accepted_requester', ['name' => $ownerName, 'title' => $goal->title]);
                Notification::createNotification($requesterId, $message, "/goals/{$id}", 'goal_buddy');
                \App\Services\NotificationDispatcher::fanOutPush($requesterId, 'goal_buddy', $message, "/goals/{$id}");
            });
        } catch (\Throwable $e) {
            \Log::warning('Goal buddy accept notification failed', ['goal' => $id, 'error' => $e->getMessage()]);
        }

        $data = $this->enrichGoal($goal->toArray());
        $data['is_owner'] = true;
        $data['is_buddy'] = false;
        $data['pending_buddy_requests_count'] = 0;

        return $this->respondWithData([
            'status'  => 'accepted',
            'message' => __('api_controllers_3.goals.buddy_request_accepted'),
            'goal'    => $data,
        ]);
    }

    /** POST /api/v2/goals/{id}/buddy-requests/{requestId}/decline */
    public function declineBuddyRequest(int $id, int $requestId): JsonResponse
    {
        $userId = $this->getUserId();
        $this->rateLimit('goal_buddy_decision', 20, 60);

        $result = $this->goalService->declineBuddyRequest($id, $requestId, $userId);

        if ($result['status'] !== 'declined') {
            return $this->buddyDecisionError($result['status']);
        }

        return $this->respondWithData([
            'status'  => 'declined',
            'message' => __('api_controllers_3.goals.buddy_request_declined'),
        ]);
    }

    private function buddyDecisionError(string $status): JsonResponse
    {
        return match ($status) {
            'forbidden' => $this->respondWithError('RESOURCE_FORBIDDEN', __('api_controllers_3.goals.buddy_request_owner_only'), null, 403),
            'conflict'  => $this->respondWithError('RESOURCE_CONFLICT', __('api_controllers_3.goals.buddy_request_unavailable'), null, 409),
            default     => $this->respondWithError('RESOURCE_NOT_FOUND', __('api_controllers_3.goals.buddy_request_unavailable'), null, 404),
        };
    }

    /**
     * Add the caller's buddy-request state to goal rows: `buddy_request_pending`
     * (the caller has offered and is waiting) and, on the caller's own goals,
     * `pending_buddy_requests_count`.
     *
     * @param  list<array<string,mixed>>  $items
     * @return list<array<string,mixed>>
     */
    private function withBuddyRequestState(array $items, int $userId): array
    {
        $goalIds = array_values(array_map(fn (array $g): int => (int) ($g['id'] ?? 0), $items));
        $pendingForCaller = array_flip($this->goalService->pendingBuddyRequestGoalIds($userId, $goalIds));
        $ownGoalIds = array_values(array_map(
            fn (array $g): int => (int) $g['id'],
            array_filter($items, fn (array $g): bool => (int) ($g['user_id'] ?? 0) === $userId)
        ));
        $counts = $this->goalService->pendingBuddyRequestCounts($ownGoalIds);

        return array_map(function (array $goal) use ($pendingForCaller, $counts, $userId): array {
            $goalId = (int) ($goal['id'] ?? 0);
            $goal['buddy_request_pending'] = isset($pendingForCaller[$goalId]);
            if ((int) ($goal['user_id'] ?? 0) === $userId) {
                $goal['pending_buddy_requests_count'] = $counts[$goalId] ?? 0;
            }

            return $goal;
        }, $items);
    }

    public function buddyNudge(int $id): JsonResponse
    {
        $userId = $this->getUserId();
        $this->rateLimit('goal_buddy_nudge', 20, 60);

        try {
            $note = $this->goalService->createBuddyNote($id, $userId, $this->getAllInput());
        } catch (SafeguardingPolicyException $e) {
            return $this->safeguardingPolicyError($e);
        }
        if (! $note) {
            return $this->respondWithError('RESOURCE_FORBIDDEN', __('api.goal_buddy_required'), null, 403);
        }

        try {
            $goal = $this->goalService->getById($id);
            if ($goal) {
                $buddy = User::find($userId);
                $ownerId = (int) $goal->user_id;
                $owner = User::find($ownerId);
                LocaleContext::withLocale($owner, function () use ($buddy, $goal, $ownerId, $id, $note) {
                    $buddyName = ($buddy ? \App\Support\Names\RecipientName::of($buddy, null, '') : '') ?: __('emails.common.fallback_someone'); // E-122: first name
                    $pushBody = __('api_controllers_3.goals.buddy_action_owner', [
                        'name' => $buddyName,
                        'title' => $goal->title,
                        'action' => __('api_controllers_3.goals.buddy_action_' . ($note['type'] ?? 'encouragement')),
                    ]);
                    Notification::createNotification(
                        $ownerId,
                        $pushBody,
                        "/goals/{$id}",
                        'goal_buddy'
                    );
                    \App\Services\NotificationDispatcher::fanOutPush((int) $ownerId, 'goal_buddy', $pushBody, "/goals/{$id}");
                });
            }
        } catch (\Throwable $e) {
            \Log::warning('Goal buddy nudge notification failed', ['goal' => $id, 'error' => $e->getMessage()]);
        }

        return $this->respondWithData($note, null, 201);
    }

    // -----------------------------------------------------------------
    //  Check-ins
    // -----------------------------------------------------------------

    public function createCheckin(int $id): JsonResponse
    {
        $userId = $this->getUserId();
        $this->rateLimit('goal_checkin', 20, 60);

        $goal = $this->goalService->getById($id);
        if (! $goal || (int) $goal->user_id !== $userId) {
            return $this->respondWithError('RESOURCE_NOT_FOUND', __('api.goal_not_found_or_not_owned'), null, 404);
        }

        $checkin = $this->checkinService->create($id, $userId, $this->getAllInput());

        // Notify the buddy/mentor about the check-in
        try {
            $mentorId = $goal->mentor_id ? (int) $goal->mentor_id : null;
            if ($mentorId && $mentorId !== $userId) {
                $owner = User::find($userId);
                $mentor = User::find($mentorId);
                LocaleContext::withLocale($mentor, function () use ($owner, $goal, $mentorId, $id) {
                    $ownerName = ($owner ? \App\Support\Names\RecipientName::of($owner, null, '') : '') ?: __('emails.common.fallback_someone'); // E-122: first name
                    Notification::createNotification(
                        $mentorId,
                        __('api_controllers_3.goals.checkin_mentor', ['name' => $ownerName, 'title' => $goal->title]),
                        "/goals/{$id}",
                        'goal_checkin'
                    );
                });
            }
        } catch (\Throwable $e) {
            \Log::warning('Goal check-in notification failed', ['goal' => $id, 'error' => $e->getMessage()]);
        }

        return $this->respondWithData($checkin->toArray(), null, 201);
    }

    public function listCheckins(int $id): JsonResponse
    {
        $userId = $this->getUserId();

        $goal = $this->goalService->getById($id);
        if (! $goal) {
            return $this->respondWithError('RESOURCE_NOT_FOUND', __('api.goal_not_found'), null, 404);
        }

        if (! $this->canViewGoal($goal, $userId)) {
            return $this->respondWithError('RESOURCE_FORBIDDEN', __('api.goal_is_private'), null, 403);
        }

        $filters = [
            'limit' => $this->queryInt('per_page', 20, 1, 100),
        ];

        if ($this->query('cursor')) {
            $filters['cursor'] = $this->query('cursor');
        }

        $result = $this->checkinService->getByGoalId($id, $filters);

        return $this->respondWithCollection($result['items'], $result['cursor'], $filters['limit'], $result['has_more']);
    }

    // -----------------------------------------------------------------
    //  Progress history
    // -----------------------------------------------------------------

    public function history(int $id): JsonResponse
    {
        $userId = $this->getUserId();

        $goal = $this->goalService->getById($id);
        if (! $goal) {
            return $this->respondWithError('RESOURCE_NOT_FOUND', __('api.goal_not_found'), null, 404);
        }

        if (! $this->canViewGoal($goal, $userId)) {
            return $this->respondWithError('RESOURCE_FORBIDDEN', __('api.goal_is_private'), null, 403);
        }

        $filters = [
            'limit' => $this->queryInt('per_page', 50, 1, 100),
        ];

        if ($this->query('cursor')) {
            $filters['cursor'] = $this->query('cursor');
        }

        if ($this->query('event_type')) {
            $filters['event_type'] = $this->query('event_type');
        }

        $result = $this->progressService->getProgressHistory($id, $filters);

        return $this->respondWithCollection($result['items'], $result['cursor'], $filters['limit'], $result['has_more']);
    }

    public function historySummary(int $id): JsonResponse
    {
        $userId = $this->getUserId();

        $goal = $this->goalService->getById($id);
        if (! $goal) {
            return $this->respondWithError('RESOURCE_NOT_FOUND', __('api.goal_not_found'), null, 404);
        }

        if (! $this->canViewGoal($goal, $userId)) {
            return $this->respondWithError('RESOURCE_FORBIDDEN', __('api.goal_is_private'), null, 403);
        }

        $summary = $this->progressService->getSummary($id);

        return $this->respondWithData($summary);
    }

    public function insights(int $id): JsonResponse
    {
        $userId = $this->getUserId();

        $goal = $this->goalService->getById($id);
        if (! $goal) {
            return $this->respondWithError('RESOURCE_NOT_FOUND', __('api.goal_not_found'), null, 404);
        }

        if (! $this->canViewGoal($goal, $userId)) {
            return $this->respondWithError('RESOURCE_FORBIDDEN', __('api.goal_is_private'), null, 403);
        }

        return $this->respondWithData($this->progressService->getInsights($id));
    }

    // -----------------------------------------------------------------
    //  Templates
    // -----------------------------------------------------------------

    public function templates(): JsonResponse
    {
        $this->getUserId();

        $filters = [
            'limit' => $this->queryInt('per_page', 50, 1, 100),
        ];

        if ($this->query('category')) {
            $filters['category'] = $this->query('category');
        }

        if ($this->query('cursor')) {
            $filters['cursor'] = $this->query('cursor');
        }

        $result = $this->templateService->getAll($filters);

        return $this->respondWithCollection($result['items'], $result['cursor'], $filters['limit'], $result['has_more']);
    }

    public function templateCategories(): JsonResponse
    {
        $this->getUserId();

        $categories = $this->templateService->getCategories();

        return $this->respondWithData($categories);
    }

    public function createTemplate(): JsonResponse
    {
        $userId = $this->requireAdmin();
        $this->rateLimit('goal_template_create', 10, 60);

        $data = $this->getAllInput();

        if (empty(trim($data['title'] ?? ''))) {
            return $this->respondWithError('VALIDATION_REQUIRED_FIELD', __('api.title_required'), 'title', 400);
        }

        $template = $this->templateService->create($userId, $data);

        return $this->respondWithData($template->toArray(), null, 201);
    }

    public function createFromTemplate(int $templateId): JsonResponse
    {
        $userId = $this->getUserId();
        $this->rateLimit('goal_create', 10, 60);

        $input = $this->getAllInput();
        $identity = $this->goalCreationIdentity(['template_id' => $templateId] + $input);
        if ($identity === false) {
            return $this->respondWithError('VALIDATION_FAILED', __('api.invalid_input'), 'idempotency_key', 422);
        }
        try {
            $creation = $identity === null
                ? ['goal' => $this->templateService->createGoalFromTemplate($templateId, $userId, $input), 'replayed' => false]
                : GoalCreationReceiptService::create(
                    $userId, 'template', $templateId, $identity,
                    fn () => $this->templateService->createGoalFromTemplate($templateId, $userId, $input),
                );
            $goal = $creation['goal'];
        } catch (\InvalidArgumentException) {
            return $this->respondWithError('IDEMPOTENCY_CONFLICT', __('api.invalid_input'), 'idempotency_key', 409);
        } catch (\DomainException) {
            return $this->respondWithError('IDEMPOTENCY_RESULT_GONE', __('api.invalid_input'), 'idempotency_key', 409);
        }

        if (! $goal) {
            return $this->respondWithError('RESOURCE_NOT_FOUND', __('api.template_not_found'), null, 404);
        }

        $data = $goal->toArray();
        $data['is_owner'] = true;

        return $this->respondWithData($data, null, $creation['replayed'] ? 200 : 201);
    }

    // -----------------------------------------------------------------
    //  Reminders
    // -----------------------------------------------------------------

    public function getReminder(int $id): JsonResponse
    {
        $userId = $this->getUserId();

        $reminder = $this->reminderService->getReminder($id, $userId);

        return $this->respondWithData($reminder);
    }

    public function setReminder(int $id): JsonResponse
    {
        $userId = $this->getUserId();
        $this->rateLimit('goal_reminder', 20, 60);

        $reminder = $this->reminderService->setReminder($id, $userId, $this->getAllInput());

        if ($reminder === []) {
            return $this->respondWithError('NOT_FOUND', __('api.goal_not_found'), null, 404);
        }

        return $this->respondWithData($reminder);
    }

    public function deleteReminder(int $id): JsonResponse
    {
        $userId = $this->getUserId();

        // Resolve the goal inside this community first. A foreign or missing
        // id previously answered 204 (CrossCommunityAccessSweepTest).
        if (! $this->goalService->getById($id)) {
            return $this->respondWithError('RESOURCE_NOT_FOUND', __('api.goal_not_found'), null, 404);
        }

        $this->reminderService->deleteReminder($id, $userId);

        return $this->noContent();
    }

    /** @return array{key_hash:string,request_hash:string}|null|false */
    private function goalCreationIdentity(array $intent): array|null|false
    {
        $header = request()->header('Idempotency-Key');
        $body = $intent['idempotency_key'] ?? request()->input('idempotency_key');
        if ($header !== null && $body !== null && !hash_equals(trim((string) $header), trim((string) $body))) {
            return false;
        }
        unset($intent['idempotency_key']);
        return GoalCreationReceiptService::identity((string) ($header ?? $body ?? ''), $intent);
    }
}
