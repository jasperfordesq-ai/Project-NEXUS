<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use App\Core\AudioUploader;
use App\Core\TenantContext;
use App\Events\SafeguardingContactAttemptBlocked;
use App\Events\SafeguardingCoordinationRequested;
use App\Models\Message;
use App\Models\User;
use App\Support\EmojiConstants;
use App\Support\Members\MemberProfileVisibility;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use App\Support\UserDisplayName;

/**
 * MessageService — Laravel DI-based service for messaging operations.
 *
 * All queries are tenant-scoped automatically via the HasTenantScope trait.
 */
class MessageService
{
    public function __construct(
        private readonly Message $message,
    ) {}

    /**
     * Read-only validation used before a controller accepts attachment/voice bytes.
     * The definitive check still runs in send() immediately before persistence.
     *
     * @return array<string, mixed>|null Null when the write may proceed.
     */
    public static function preflightWrite(int $senderId, int $recipientId, bool $recordAttempt = false): ?array
    {
        $tenantId = app('tenant.id');

        if ($recipientId <= 0 || $senderId === $recipientId) {
            return [
                'code' => 'VALIDATION_ERROR',
                'message' => $recipientId <= 0
                    ? __('api.message_recipient_required')
                    : __('api.message_cannot_send_to_self'),
            ];
        }

        $senderError = self::senderWriteRestriction($senderId, (int) $tenantId);
        if ($senderError !== null) {
            return $senderError;
        }

        $recipientExists = User::withoutGlobalScopes()
            ->where('id', $recipientId)
            ->where('tenant_id', $tenantId)
            ->exists();
        if (! $recipientExists) {
            return ['code' => 'NOT_FOUND', 'message' => __('api.message_recipient_not_found')];
        }

        $blocked = DB::table('user_blocks')
            ->where('tenant_id', $tenantId)
            ->where(function ($query) use ($senderId, $recipientId): void {
                $query->where(function ($inner) use ($senderId, $recipientId): void {
                    $inner->where('user_id', $senderId)->where('blocked_user_id', $recipientId);
                })->orWhere(function ($inner) use ($senderId, $recipientId): void {
                    $inner->where('user_id', $recipientId)->where('blocked_user_id', $senderId);
                });
            })
            ->exists();
        if ($blocked) {
            return ['code' => 'BLOCKED', 'message' => __('api.message_blocked_user')];
        }

        $gate = self::evaluateSafeguardingContactGate($senderId, $recipientId, $tenantId);
        if ($gate === null) {
            return null;
        }

        if ($recordAttempt && ($gate['status'] ?? 'deny') === 'deny') {
            self::dispatchSafeguardingContactAttemptBlocked(
                $tenantId,
                $senderId,
                $recipientId,
                self::alertReasonCode($gate),
                $gate['required_vetting_types'],
                $gate['required_vetting_labels'],
            );
        }

        return self::buildSafeguardingError($gate);
    }

    /**
     * Sender-side account and broker restrictions shared by every
     * member-to-member message write: direct preflight, and group
     * conversation create/add/send (F-086), so a suspended or
     * "messaging disabled" member cannot route around the restriction by
     * starting or posting in a group.
     *
     * @return array{code: string, message: string}|null Null when the sender may write.
     */
    public static function senderWriteRestriction(int $senderId, int $tenantId): ?array
    {
        $senderAllowed = User::withoutGlobalScopes()
            ->where('id', $senderId)
            ->where('tenant_id', $tenantId)
            ->whereNotIn('status', ['suspended', 'banned', 'deactivated'])
            ->exists();
        if (! $senderAllowed) {
            return ['code' => 'FORBIDDEN', 'message' => __('api.message_sender_not_allowed')];
        }

        $messagingDisabled = DB::table('user_messaging_restrictions')
            ->where('user_id', $senderId)
            ->where('tenant_id', $tenantId)
            ->where('messaging_disabled', true)
            ->exists();
        if ($messagingDisabled) {
            return ['code' => 'MESSAGING_DISABLED', 'message' => __('api.message_messaging_restricted')];
        }

        return null;
    }

    /**
     * Resolve a completed client send before attachment bytes are staged.
     *
     * @return array<string, mixed>|null Null when this key has not completed.
     */
    public static function replaySend(int $senderId, string $idempotencyKey, string $requestHash): ?array
    {
        self::$errors = [];
        if ($idempotencyKey === '') {
            return null;
        }
        if (mb_strlen($idempotencyKey) < 8 || mb_strlen($idempotencyKey) > 191
            || !preg_match('/^[A-Za-z0-9._:-]+$/', $idempotencyKey)
            || !preg_match('/^[a-f0-9]{64}$/', $requestHash)) {
            self::$errors = [[
                'code' => 'VALIDATION_ERROR',
                'message' => __('api.invalid_input'),
                'field' => 'idempotency_key',
            ]];

            return [];
        }

        $receipt = DB::table('message_send_receipts')
            ->where('tenant_id', (int) app('tenant.id'))
            ->where('sender_id', $senderId)
            ->where('idempotency_key_hash', hash('sha256', $idempotencyKey))
            ->first(['request_hash', 'message_id']);
        if ($receipt === null) {
            return null;
        }
        if (!hash_equals((string) $receipt->request_hash, $requestHash)) {
            self::$errors = [[
                'code' => 'IDEMPOTENCY_CONFLICT',
                'message' => __('event_registration.idempotency_conflict'),
                'field' => 'idempotency_key',
            ]];

            return [];
        }

        $message = Message::query()
            ->with(self::messageResponseRelations())
            ->whereKey((int) $receipt->message_id)
            ->where('sender_id', $senderId)
            ->first();
        if ($message === null) {
            throw new \RuntimeException('Stored message send receipt has no canonical message.');
        }
        $response = self::withoutLaterReadSign(self::withoutParticipantSurnames(
            $message->toArray(),
            $senderId,
            MemberProfileVisibility::viewerSeesSurnames($senderId),
        ), $senderId, BlockUserService::blockedSince($senderId, [(int) $message->receiver_id]));
        $response['_idempotent_replay'] = true;

        return $response;
    }

    /**
     * Get user's conversations (inbox) with cursor-based pagination.
     *
     * Groups messages by conversation partner and returns the latest message
     * in each conversation, ordered by most recent.
     *
     * @return array{items: array, cursor: string|null, has_more: bool}
     */
    public static function getConversations(int $userId, array $filters = []): array
    {
        $limit = max(1, min((int) ($filters['limit'] ?? 20), 100));
        $cursor = $filters['cursor'] ?? null;

        // Get the latest message ID per conversation partner
        $tenantId = app('tenant.id');
        $showArchived = (bool) ($filters['archived'] ?? false);

        $sentMessages = DB::table('messages')
            ->selectRaw('id, receiver_id as partner_id')
            ->where('tenant_id', $tenantId)
            ->where('is_federated', 0)
            ->where('sender_id', $userId);

        $receivedMessages = DB::table('messages')
            ->selectRaw('id, sender_id as partner_id')
            ->where('tenant_id', $tenantId)
            ->where('is_federated', 0)
            ->where('receiver_id', $userId);

        if ($showArchived) {
            $sentMessages->whereNotNull('archived_by_sender');
            $receivedMessages->whereNotNull('archived_by_receiver');
        } else {
            $sentMessages->whereNull('archived_by_sender');
            $receivedMessages->whereNull('archived_by_receiver');
        }

        // A message the member removed "for me" is gone from their thread, so it
        // must not come back as the preview here. Filtered before MAX(id), so the
        // newest message they can still see is chosen, a conversation with none
        // left is not listed, and the cursor keeps following what is listed.
        if (self::hasPerUserDeleteColumns()) {
            $sentMessages->where('is_deleted_sender', 0);
            $receivedMessages->where('is_deleted_receiver', 0);
        }

        // Inbox search by the other person's name (29 Oct 2026): React filters the
        // conversations it has loaded; the accessible site has no script, so it asks
        // here. Only names the viewer can already see are matched — surnames are
        // withheld from members (F-084), so matching them would reveal them.
        $search = trim((string) ($filters['q'] ?? ''));
        if ($search !== '') {
            $like = '%' . addcslashes(mb_substr($search, 0, 100), '%_\\') . '%';
            $viewerSeesSurnames = MemberProfileVisibility::viewerSeesSurnames($userId);
            $matchingPartners = DB::table('users')
                ->select('id')
                ->where('tenant_id', $tenantId)
                ->where(function ($q) use ($like, $viewerSeesSurnames) {
                    $q->where('first_name', 'like', $like)
                        ->orWhere('organization_name', 'like', $like);
                    if ($viewerSeesSurnames) {
                        $q->orWhere('last_name', 'like', $like)
                            ->orWhereRaw("CONCAT(first_name, ' ', last_name) LIKE ?", [$like]);
                    }
                });
            $sentMessages->whereIn('receiver_id', $matchingPartners);
            $receivedMessages->whereIn('sender_id', clone $matchingPartners);
        }

        $sentMessages->unionAll($receivedMessages);

        $latestIds = DB::query()
            ->fromSub($sentMessages, 'conversation_messages')
            ->selectRaw('MAX(id) as latest_id, partner_id')
            ->groupBy('partner_id')
            ->orderByDesc('latest_id');

        if ($cursor !== null) {
            $cursorId = base64_decode($cursor, true);
            if ($cursorId !== false) {
                $latestIds->having('latest_id', '<', (int) $cursorId);
            }
        }

        $conversationIds = $latestIds->limit($limit + 1)->pluck('latest_id');

        $hasMore = $conversationIds->count() > $limit;
        if ($hasMore) {
            $conversationIds->pop();
        }

        $messages = Message::query()
            ->with([
                'sender:id,first_name,last_name,avatar_url,organization_name,profile_type,last_active_at',
                'receiver:id,first_name,last_name,avatar_url,organization_name,profile_type,last_active_at',
            ])
            ->whereIn('id', $conversationIds)
            ->orderByDesc('id')
            ->get();

        $reactionCounts = self::publicReactionCountsForMessages($messages, $userId);
        $attachmentTotals = self::attachmentTotalsForMessages($messages);

        // Batch-fetch unread counts per partner (avoids N+1)
        $partnerIds = $messages->map(function (Message $msg) use ($userId) {
            return $msg->sender_id === $userId ? $msg->receiver_id : $msg->sender_id;
        })->unique()->values()->all();

        $unreadCounts = [];
        if (!empty($partnerIds)) {
            $unreadQuery = DB::table('messages')
                ->selectRaw('sender_id, COUNT(*) as cnt')
                ->where('tenant_id', $tenantId)
                ->where('is_federated', 0)
                ->where('receiver_id', $userId)
                ->where('is_read', false);

            self::applyReceiverUnreadVisibilityFilters($unreadQuery);

            $rows = $unreadQuery->whereIn('sender_id', $partnerIds)
                ->groupBy('sender_id')
                ->get();
            foreach ($rows as $row) {
                $unreadCounts[(int) $row->sender_id] = (int) $row->cnt;
            }
        }

        // "Hide my presence" applies here too (F-088): is_online is derived
        // from last_active_at, which the setting does not touch. So does a block
        // (F-751): the conversation stays readable, the online sign goes.
        $hiddenPartnerIds = PresenceService::hiddenUserIds($partnerIds, $userId);
        $viewerIsAdmin = MemberProfileVisibility::viewerSeesSurnames($userId);
        $blockedSince = BlockUserService::blockedSince($userId, $partnerIds);

        $items = $messages->map(function (Message $msg) use ($userId, $unreadCounts, $reactionCounts, $attachmentTotals, $hiddenPartnerIds, $viewerIsAdmin, $blockedSince) {
            // F-193: the latest message can be a deleted-for-everyone voice
            // note; apply the same tombstone as the thread view.
            $data = self::withDeletedMessageTombstone(
                self::withoutParticipantSurnames($msg->toArray(), $userId, $viewerIsAdmin),
                $msg
            );
            // F-088: last_active_at is loaded only to derive is_online below; the
            // raw timestamp would reveal activity despite "hide my presence".
            foreach (['sender', 'receiver'] as $key) {
                if (is_array($data[$key] ?? null)) {
                    unset($data[$key]['last_active_at']);
                }
            }
            $data['reactions'] = $reactionCounts[(int) $msg->id] ?? [];
            $partnerId = $msg->sender_id === $userId ? $msg->receiver_id : $msg->sender_id;
            $partner = $msg->sender_id === $userId ? $msg->receiver : $msg->sender;
            $data['partner_id'] = $partnerId;
            $data['unread_count'] = $unreadCounts[$partnerId] ?? 0;
            $data['other_user'] = $partner ? self::withoutOtherUserSurname([
                'id'         => $partner->id,
                'name'       => $partner->name,
                'first_name' => $partner->first_name,
                'last_name'  => $partner->last_name,
                'avatar_url' => $partner->avatar_url,
                'is_online'  => ! in_array((int) $partner->id, $hiddenPartnerIds, true)
                    && ($partner->last_active_at && $partner->last_active_at->gt(now()->subMinutes(5))),
            ], $partner, $viewerIsAdmin) : null;
            $data['last_message'] = [
                'id'         => $msg->id,
                'body'       => $msg->body,
                'content'    => $msg->body, // Deprecated alias — kept for backward compat
                'sender_id'  => $msg->sender_id,
                'created_at' => $msg->created_at?->toISOString(),
                'is_read'    => $msg->is_read,
            ] + self::lastMessageSummary($msg, $attachmentTotals[(int) $msg->id] ?? null);
            $data['id'] = $partnerId;
            return self::withoutLaterReadSign($data, $userId, $blockedSince);
        })->all();

        return [
            'items'    => array_values($items),
            'cursor'   => $hasMore && $messages->isNotEmpty() ? base64_encode((string) $messages->last()->id) : null,
            'has_more' => $hasMore,
        ];
    }

    /**
     * What an inbox row needs to describe a message that has no words of its own.
     *
     * `type` is what there is to show: `deleted`, then `voice`, then the words
     * (`text`, with or without attachments), then `photo` when every attachment
     * is an image, otherwise `file`.
     *
     * @param array{total: int, images: int}|null $attachments
     * @return array{type: string, attachment_count: int, is_deleted: bool}
     */
    private static function lastMessageSummary(Message $msg, ?array $attachments): array
    {
        $isDeleted = (bool) $msg->is_deleted;
        // A tombstone never says what the deleted message carried.
        $total = $isDeleted ? 0 : ($attachments['total'] ?? 0);

        $type = match (true) {
            $isDeleted => 'deleted',
            (bool) $msg->is_voice || (string) $msg->getRawOriginal('audio_url') !== '' => 'voice',
            $total === 0 || trim((string) $msg->body) !== '' => 'text',
            ($attachments['images'] ?? 0) === $total => 'photo',
            default => 'file',
        };

        return ['type' => $type, 'attachment_count' => $total, 'is_deleted' => $isDeleted];
    }

    /**
     * Attachment totals for a page of messages, in one query.
     *
     * @param Collection<int, Message> $messages
     * @return array<int, array{total: int, images: int}> keyed by message ID
     */
    private static function attachmentTotalsForMessages(Collection $messages): array
    {
        if ($messages->isEmpty()) {
            return [];
        }

        // The image test is MessageAttachment::getTypeAttribute() in SQL.
        $rows = DB::table('message_attachments')
            ->selectRaw(
                "message_id, COUNT(*) as total, SUM(CASE WHEN file_type = 'image'"
                . " OR (file_type <> 'file' AND mime_type LIKE 'image/%') THEN 1 ELSE 0 END) as images"
            )
            ->where('tenant_id', app('tenant.id'))
            ->whereIn('message_id', $messages->pluck('id')->all())
            ->groupBy('message_id')
            ->get();

        $totals = [];
        foreach ($rows as $row) {
            $totals[(int) $row->message_id] = ['total' => (int) $row->total, 'images' => (int) $row->images];
        }

        return $totals;
    }

    /**
     * Get messages in a conversation with a specific user, with cursor-based pagination.
     *
     * @param int $partnerId The other user's ID
     * @param int $userId The authenticated user's ID
     * @param array $filters Pagination filters (limit, cursor, direction), and
     *        `with_my_reactions` to add the reactions $userId made. Opt-in: a
     *        supporter reads a member's thread through this method, as that
     *        member, and must not be told which reactions are theirs.
     * @return array{items: array, cursor: string|null, has_more: bool}|null Null if partner user not found
     */
    public static function getMessages(int $partnerId, int $userId, array $filters = []): ?array
    {
        // Verify the partner user exists within the same tenant
        $partner = User::withoutGlobalScopes()
            ->where('id', $partnerId)
            ->where('tenant_id', app('tenant.id'))
            ->first();
        if ($partner === null) {
            return null;
        }

        $limit = max(1, min((int) ($filters['limit'] ?? 50), 100));
        $cursor = $filters['cursor'] ?? null;
        $direction = $filters['direction'] ?? 'older';

        $query = Message::query()
            ->with([
                'sender:id,first_name,last_name,profile_type,organization_name,avatar_url',
                'receiver:id,first_name,last_name,profile_type,organization_name,avatar_url',
                'attachments:id,message_id,file_url,file_name,alt_text,file_size,mime_type,created_at',
            ])
            ->betweenUsers($userId, $partnerId);

        if (self::hasPerUserDeleteColumns()) {
            $query->whereRaw('NOT (sender_id = ? AND is_deleted_sender = 1)', [$userId])
                  ->whereRaw('NOT (receiver_id = ? AND is_deleted_receiver = 1)', [$userId]);
        }

        if ($cursor !== null) {
            $cursorId = base64_decode($cursor, true);
            if ($cursorId !== false) {
                $updatedSince = $direction === 'newer' ? self::parseUpdatedSince($filters['updated_since'] ?? null) : null;
                if ($direction === 'newer' && $updatedSince !== null) {
                    // Catch-up poll for a client that was not connected to Pusher:
                    // newer rows as before, PLUS rows at or below the cursor that
                    // were edited or deleted for everyone since the client's last
                    // sync. Reactions leave no timestamp on the row (a removal
                    // deletes its message_reactions row), so they stay live-only.
                    // `>=` because the columns have second precision and a change
                    // in the same second as the previous sync must not be lost;
                    // clients apply these rows idempotently.
                    $query->where(function ($scope) use ($cursorId, $updatedSince): void {
                        $scope->where('id', '>', (int) $cursorId)
                            ->orWhere(function ($changed) use ($cursorId, $updatedSince): void {
                                $changed->where('id', '<=', (int) $cursorId)
                                    ->where(function ($when) use ($updatedSince): void {
                                        $when->where('edited_at', '>=', $updatedSince)
                                            ->orWhere('deleted_at', '>=', $updatedSince);
                                    });
                            });
                    });
                } elseif ($direction === 'newer') {
                    $query->where('id', '>', (int) $cursorId);
                } else {
                    $query->where('id', '<', (int) $cursorId);
                }
            }
        }

        if ($direction === 'newer') {
            $query->orderBy('id');
        } else {
            $query->orderByDesc('id');
        }

        $messages = $query->limit($limit + 1)->get();
        $hasMore = $messages->count() > $limit;
        if ($hasMore) {
            $messages->pop();
        }

        // Note: markAsRead is called by the controller, not here, to avoid double-calling.

        $reactionCounts = self::publicReactionCountsForMessages($messages, $userId);
        $myReactions = empty($filters['with_my_reactions'])
            ? null
            : self::reactionsMadeBy($messages->pluck('id')->all(), $userId);
        $viewerIsAdmin = MemberProfileVisibility::viewerSeesSurnames($userId);
        $blockedSince = BlockUserService::blockedSince($userId, [$partnerId]);
        $items = $messages->map(function (Message $msg) use ($reactionCounts, $myReactions, $userId, $viewerIsAdmin, $blockedSince): array {
            $data = self::withDeletedMessageTombstone(
                self::withoutParticipantSurnames($msg->toArray(), $userId, $viewerIsAdmin),
                $msg
            );
            $data['reactions'] = $reactionCounts[(int) $msg->id] ?? [];
            if ($myReactions !== null) {
                $data['my_reactions'] = $msg->is_deleted ? [] : ($myReactions[(int) $msg->id] ?? []);
            }

            return self::withoutLaterReadSign($data, $userId, $blockedSince);
        })->all();

        return [
            'items'    => array_values($items),
            'cursor'   => $hasMore && $messages->isNotEmpty() ? base64_encode((string) $messages->last()->id) : null,
            'has_more' => $hasMore,
        ];
    }

    /**
     * Parse the thread GET's `updated_since` watermark (ISO 8601, as returned
     * in `meta.synced_at`) into the database's own format. Anything that does
     * not parse is ignored rather than refused: the poll then behaves as a
     * plain "newer" poll, which is never wrong, only less complete.
     */
    private static function parseUpdatedSince(mixed $raw): ?string
    {
        if (! is_string($raw) || trim($raw) === '') {
            return null;
        }

        try {
            return \Illuminate\Support\Carbon::parse($raw)
                ->setTimezone((string) config('app.timezone', 'UTC'))
                ->format('Y-m-d H:i:s');
        } catch (\Throwable) {
            return null;
        }
    }

    /**
     * Show a member's own message as unread when the other person read it after
     * a block between the two began (F-754): when somebody opens a conversation
     * is not for a person they have a block with. What was known before the block
     * stays, and so does the stored time.
     *
     * @param array<string, mixed> $data A message, or a conversation row built from one
     * @param array<int, string> $blockedSince From BlockUserService::blockedSince()
     * @return array<string, mixed>
     */
    public static function withoutLaterReadSign(array $data, int $senderId, array $blockedSince): array
    {
        $since = $blockedSince[(int) ($data['receiver_id'] ?? 0)] ?? null;
        if ($since === null || (int) ($data['sender_id'] ?? 0) !== $senderId || empty($data['read_at'])) {
            return $data;
        }
        if (\Illuminate\Support\Carbon::parse($data['read_at'])->lt(\Illuminate\Support\Carbon::parse($since))) {
            return $data;
        }

        $data['is_read'] = false;
        $data['read_at'] = null;
        if (is_array($data['last_message'] ?? null)) {
            $data['last_message']['is_read'] = false;
        }

        return $data;
    }

    /**
     * Project a deleted-for-everyone message to its tombstone.
     *
     * Keeps what is needed to render conversation history, but never returns
     * retained private content or fresh media routes. The underlying rows and
     * files may remain for moderation and GDPR workflows after the delete.
     * Shared by the thread view and the conversation list (F-046, F-193).
     *
     * @param array<string, mixed> $data
     * @return array<string, mixed>
     */
    private static function withDeletedMessageTombstone(array $data, Message $msg): array
    {
        if (! (bool) $msg->is_deleted) {
            return $data;
        }

        $data['transcript'] = null;
        $data['transcript_language'] = null;
        $data['audio_url'] = null;
        $data['audio_duration'] = null;
        if (array_key_exists('attachments', $data)) {
            $data['attachments'] = [];
        }

        return $data;
    }

    /**
     * Build the public reaction-count contract for a page of messages.
     *
     * The normalized message_reactions table is authoritative. The legacy JSON
     * column remains a fallback for reactions created before dual writes were
     * introduced, but its private `_users` map is never returned to clients.
     *
     * @param Collection<int, Message> $messages
     * @return array<int, array<string, int>> Message ID => emoji/count map
     */
    private static function publicReactionCountsForMessages(Collection $messages, int $viewerId): array
    {
        $messageIds = $messages
            ->pluck('id')
            ->map(static fn (mixed $id): int => (int) $id)
            ->filter(static fn (int $id): bool => $id > 0)
            ->values()
            ->all();

        if ($messageIds === []) {
            return [];
        }

        $canonicalRows = Message::getReactionsBatch($messageIds, $viewerId);
        $result = [];

        foreach ($messages as $message) {
            $messageId = (int) $message->id;
            $counts = [];

            foreach ($canonicalRows[$messageId] ?? [] as $row) {
                $emoji = $row['emoji'] ?? null;
                $count = $row['count'] ?? null;
                if (! is_string($emoji)
                    || ! in_array($emoji, EmojiConstants::MESSAGE_REACTIONS, true)
                    || ! is_numeric($count)
                    || (int) $count <= 0) {
                    continue;
                }

                $counts[$emoji] = (int) $count;
            }

            // Group chats never had reactions in the JSON alone, and a leftover
            // there would show an emoji that nobody has.
            if ($counts === [] && (int) $message->receiver_id > 0) {
                $counts = self::decodeLegacyReactionCounts($message->getRawOriginal('reactions'));
            }

            $result[$messageId] = $counts;
        }

        return $result;
    }

    /**
     * The emojis one member put on each of these messages, in one query.
     *
     * Only ever that member's own: nobody is told who else reacted. Read from
     * the table the toggle reads, not from the legacy JSON column, so an emoji
     * listed here is exactly one the next toggle removes.
     *
     * @param array<int, mixed> $messageIds
     * @return array<int, list<string>> Message ID => emojis
     */
    private static function reactionsMadeBy(array $messageIds, int $userId): array
    {
        if ($messageIds === []) {
            return [];
        }

        $rows = DB::table('message_reactions')
            ->where('tenant_id', app('tenant.id'))
            ->where('user_id', $userId)
            ->whereIn('message_id', $messageIds)
            ->whereIn('emoji', EmojiConstants::MESSAGE_REACTIONS)
            ->orderBy('id')
            ->get(['message_id', 'emoji']);

        $mine = [];
        foreach ($rows as $row) {
            $mine[(int) $row->message_id][] = (string) $row->emoji;
        }

        return $mine;
    }

    /** @return array<string, int> */
    private static function decodeLegacyReactionCounts(mixed $rawReactions): array
    {
        if (is_string($rawReactions)) {
            $rawReactions = json_decode($rawReactions, true);
        } elseif (is_object($rawReactions)) {
            $rawReactions = (array) $rawReactions;
        }

        if (! is_array($rawReactions)) {
            return [];
        }

        $counts = [];
        foreach ($rawReactions as $emoji => $count) {
            if (! is_string($emoji)
                || ! in_array($emoji, EmojiConstants::MESSAGE_REACTIONS, true)
                || ! is_numeric($count)
                || (int) $count <= 0) {
                continue;
            }

            $counts[$emoji] = (int) $count;
        }

        return $counts;
    }

    /**
     * Send a message.
     *
     * Accepts either (senderId, receiverId, data) or (senderId, data) where
     * data contains 'recipient_id'. The second form is used by controllers
     * passing getAllInput() directly.
     *
     * @param int $senderId
     * @param int|array $receiverIdOrData
     * @param array|null $data
     * @return array The created message as an array
     */
    public static function send(int $senderId, int|array $receiverIdOrData, ?array $data = null): array
    {
        $payload = is_array($receiverIdOrData) ? $receiverIdOrData : ($data ?? []);
        if (array_key_exists('voice_url', $payload)
            || array_key_exists('audio_url', $payload)
            || !empty($payload['is_voice'])) {
            self::$errors = [[
                'code' => 'VALIDATION_ERROR',
                'message' => __('api.message_voice_file_required'),
            ]];

            return [];
        }

        // Attachment metadata is never accepted from generic message input
        // (F-089): a client-supplied array was persisted as given, letting a
        // member attach any path in the tenant's message store under a forged
        // name and type. Uploaded files arrive through sendWithUploadedAttachments().
        if (is_array($receiverIdOrData)) {
            unset($receiverIdOrData['attachments']);
        } elseif (is_array($data)) {
            unset($data['attachments']);
        }

        return self::sendInternal($senderId, $receiverIdOrData, $data);
    }

    /**
     * Persist a text/attachment message whose files were stored by the
     * server-side multipart upload (MessageAttachmentUploader::upload()).
     *
     * Each staged row is re-resolved against this tenant's private attachment
     * store before it is written, so no other call site can persist a remote,
     * traversal, missing or cross-tenant path.
     *
     * @param array<string, mixed> $data Controller-style payload (recipient_id, body, …).
     * @param list<array{url: string, path: string, name: string, size: int, mime: string, type: string}> $uploadedAttachments
     */
    public static function sendWithUploadedAttachments(int $senderId, array $data, array $uploadedAttachments): array
    {
        $tenantId = (int) app('tenant.id');
        foreach ($uploadedAttachments as $attachment) {
            $path = is_array($attachment) ? (string) ($attachment['path'] ?? '') : '';
            if ($path === ''
                || ($attachment['url'] ?? null) !== $path
                || ! str_starts_with($path, "message-media/{$tenantId}/attachments/")
                || \App\Core\MessageAttachmentUploader::resolveForTenant($path, $tenantId) === null) {
                self::$errors = [[
                    'code' => 'VALIDATION_ERROR',
                    'message' => __('api.message_attachment_upload_error'),
                ]];

                return [];
            }
        }

        unset($data['attachments']);
        if (array_key_exists('voice_url', $data)
            || array_key_exists('audio_url', $data)
            || !empty($data['is_voice'])) {
            self::$errors = [[
                'code' => 'VALIDATION_ERROR',
                'message' => __('api.message_voice_file_required'),
            ]];

            return [];
        }
        if ($uploadedAttachments !== []) {
            $data['attachments'] = array_values($uploadedAttachments);
        }

        return self::sendInternal($senderId, $data);
    }

    /**
     * Persist a voice message from a server-side upload flow.
     *
     * Generic message sends deliberately cannot supply an audio URL. The
     * dedicated multipart controllers upload the bytes first, then call this
     * method with the server-issued pointer. Re-resolving the pointer here
     * prevents another internal call site from persisting a remote, traversal,
     * missing, or cross-tenant path.
     */
    public static function sendVoice(
        int $senderId,
        int $receiverId,
        string $audioUrl,
        int $audioDuration = 0,
        string $idempotencyKey = '',
        string $idempotencyRequestHash = '',
        mixed $listingId = null,
    ): array {
        $tenantId = (int) app('tenant.id');
        if (!AudioUploader::isTenantVoiceFile($audioUrl, $tenantId)) {
            self::$errors = [[
                'code' => 'VALIDATION_ERROR',
                'message' => __('api.message_voice_file_required'),
            ]];

            return [];
        }

        return self::sendInternal($senderId, $receiverId, [
            'body' => '',
            'is_voice' => true,
            'audio_url' => $audioUrl,
            'audio_duration' => $audioDuration,
            'idempotency_key' => $idempotencyKey,
            'idempotency_request_hash' => $idempotencyRequestHash,
            'listing_id' => $listingId,
        ]);
    }

    /**
     * The listing a message is about, or null when it may not be recorded.
     *
     * It must belong to this community and be the sender's or the recipient's
     * own, open or closed. A third member's listing is dropped even when the
     * sender may see it: every page that starts a conversation from a listing
     * writes to its owner, while phones installed before 25 Dec 2026 send a
     * marketplace item's number here, which may equal an unrelated listing's.
     * Saving that would take the request off the coordinators' unmet needs and
     * could copy the message to brokers as being about a high-risk listing.
     *
     * Dropped without an error: a message is never refused over its context.
     */
    private static function listingForMessage(mixed $listingId, int $senderId, int $receiverId, int $tenantId): ?int
    {
        $listingId = filter_var($listingId, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
        if ($listingId === false) {
            return null;
        }

        $belongsToEither = DB::table('listings')
            ->where('id', $listingId)
            ->where('tenant_id', $tenantId)
            ->whereIn('user_id', [$senderId, $receiverId])
            ->exists();

        return $belongsToEither ? $listingId : null;
    }

    /**
     * Authoritative persistence path shared by text/attachment messages and
     * the server-trusted voice upload flow.
     */
    private static function sendInternal(int $senderId, int|array $receiverIdOrData, ?array $data = null): array
    {
        self::$errors = [];
        if (is_array($receiverIdOrData)) {
            // Controller-style call: send($userId, $allInput)
            $data = $receiverIdOrData;
            $receiverId = (int) ($data['recipient_id'] ?? 0);
        } else {
            // Direct call: send($senderId, $receiverId, $data)
            $receiverId = $receiverIdOrData;
            $data = $data ?? [];
        }

        if ($receiverId <= 0) {
            self::$errors = [['code' => 'VALIDATION_ERROR', 'message' => __('api.message_recipient_required')]];
            return [];
        }

        if ($senderId === $receiverId) {
            self::$errors = [['code' => 'VALIDATION_ERROR', 'message' => __('api.message_cannot_send_to_self')]];
            return [];
        }

        $tenantId = app('tenant.id');

        // Fast preflight only. The same tenant-user row is locked and re-read
        // immediately before persistence below, because account erasure may
        // start after this read.
        $sender = User::withoutGlobalScopes()
            ->where('id', $senderId)
            ->where('tenant_id', $tenantId)
            ->first();
        if (!$sender
            || (string) ($sender->status ?? '') !== 'active'
            || $sender->deleted_at !== null) {
            self::$errors = [['code' => 'FORBIDDEN', 'message' => __('api.message_sender_not_allowed')]];
            return [];
        }

        // Check if receiver exists in the same tenant
        $receiver = User::withoutGlobalScopes()
            ->where('id', $receiverId)
            ->where('tenant_id', $tenantId)
            ->first();
        if (!$receiver) {
            self::$errors = [['code' => 'NOT_FOUND', 'message' => __('api.message_recipient_not_found')]];
            return [];
        }

        // Check if messaging is disabled for sender (broker restriction)
        $isDisabled = DB::table('user_messaging_restrictions')
            ->where('user_id', $senderId)
            ->where('tenant_id', $tenantId)
            ->where('messaging_disabled', true)
            ->exists();
        if ($isDisabled) {
            self::$errors = [['code' => 'MESSAGING_DISABLED', 'message' => __('api.message_messaging_restricted')]];
            return [];
        }

        // Check if either user has blocked the other in this tenant.
        $blocked = DB::table('user_blocks')
            ->where('tenant_id', $tenantId)
            ->where(function ($q) use ($senderId, $receiverId) {
                $q->where(function ($inner) use ($senderId, $receiverId) {
                    $inner->where('user_id', $senderId)->where('blocked_user_id', $receiverId);
                })->orWhere(function ($inner) use ($senderId, $receiverId) {
                    $inner->where('user_id', $receiverId)->where('blocked_user_id', $senderId);
                });
            })
            ->exists();
        if ($blocked) {
            self::$errors = [['code' => 'BLOCKED', 'message' => __('api.message_blocked_user')]];
            return [];
        }

        // Recipient-side safeguarding is evaluated after ordinary block checks so
        // a blocked sender cannot learn a recipient's confidential preferences.
        // The same pure policy powers preflight and every actual write.
        $safeguardingGate = self::evaluateSafeguardingContactGate($senderId, $receiverId, $tenantId);
        if ($safeguardingGate !== null) {
            if (($safeguardingGate['status'] ?? 'deny') === 'deny') {
                self::dispatchSafeguardingContactAttemptBlocked(
                    $tenantId,
                    $senderId,
                    $receiverId,
                    self::alertReasonCode($safeguardingGate),
                    $safeguardingGate['required_vetting_types'],
                    $safeguardingGate['required_vetting_labels'],
                );
            }
            self::$errors = [self::buildSafeguardingError($safeguardingGate)];
            return [];
        }

        // Plain text only. Never strip_tags(): it cut "We <3 you" down to "We".
        $content = \App\Helpers\HtmlSanitizer::toPlainText((string) ($data['body'] ?? ($data['content'] ?? '')));
        $voiceUrl = $data['voice_url'] ?? ($data['audio_url'] ?? null);
        $isVoice = !empty($data['is_voice']) || !empty($voiceUrl);

        // File/image attachments: only sendWithUploadedAttachments() can supply
        // these, after the controller stored each file server-side (F-089).
        // A message may carry attachments with no text body (e.g. "here's the photo").
        $attachments = [];
        if (is_array($data['attachments'] ?? null)) {
            foreach ($data['attachments'] as $att) {
                $url = is_array($att) ? trim((string) ($att['url'] ?? '')) : '';
                if ($url === '') {
                    continue;
                }
                $mime = $att['mime'] ?? null;
                $attachments[] = [
                    'url'  => $url,
                    'path' => isset($att['path']) && (string) $att['path'] !== '' ? (string) $att['path'] : $url,
                    'name' => mb_substr((string) ($att['name'] ?? 'attachment'), 0, 255),
                    'size' => isset($att['size']) ? (int) $att['size'] : null,
                    'mime' => $mime,
                    'type' => $att['type'] ?? (is_string($mime) && str_starts_with($mime, 'image/') ? 'image' : 'file'),
                    'alt_text' => isset($att['alt_text']) && is_string($att['alt_text']) && trim($att['alt_text']) !== ''
                        ? mb_substr(trim($att['alt_text']), 0, 255)
                        : null,
                ];
            }
        }
        $hasAttachments = count($attachments) > 0;

        if (empty($content) && !$isVoice && !$hasAttachments) {
            self::$errors = [['code' => 'VALIDATION_ERROR', 'message' => __('api.message_body_required')]];
            return [];
        }

        $attributes = [
            'sender_id'      => $senderId,
            'receiver_id'    => $receiverId,
            'body'           => $content,
            'is_read'        => false,
            'created_at'     => now(),
        ];

        // Voice message fields
        if ($isVoice && $voiceUrl) {
            $attributes['is_voice'] = true;
            $attributes['audio_url'] = $voiceUrl;
            if (!empty($data['audio_duration'])) {
                $attributes['audio_duration'] = (int) $data['audio_duration'];
            }
        }

        // Pass through contextual messaging fields if provided
        if (!empty($data['context_type'])) {
            $attributes['context_type'] = $data['context_type'];
        }
        if (!empty($data['context_id'])) {
            $attributes['context_id'] = (int) $data['context_id'];
        }
        $listingId = self::listingForMessage($data['listing_id'] ?? null, $senderId, $receiverId, (int) $tenantId);
        if ($listingId !== null) {
            $attributes['listing_id'] = $listingId;
        }

        DB::beginTransaction();
        try {
            // Common serialization boundary with GDPR erasure. Always lock the
            // tenant-scoped user row before policy/message rows, then make a
            // current-read decision while holding that lock. A send that began
            // before erasure must wait and fail once the account is inactive.
            $lockedSender = User::withoutGlobalScopes()
                ->where('id', $senderId)
                ->where('tenant_id', $tenantId)
                ->lockForUpdate()
                ->first(['id', 'status', 'deleted_at']);
            if (!$lockedSender
                || (string) ($lockedSender->status ?? '') !== 'active'
                || $lockedSender->deleted_at !== null) {
                DB::rollBack();
                self::$errors = [[
                    'code' => 'FORBIDDEN',
                    'message' => __('api.message_sender_not_allowed'),
                ]];

                return [];
            }

            $idempotencyKey = trim((string) ($data['idempotency_key'] ?? ''));
            $requestHash = trim((string) ($data['idempotency_request_hash'] ?? ''));
            if ($idempotencyKey !== '') {
                $replay = self::replaySend($senderId, $idempotencyKey, $requestHash);
                if ($replay !== null) {
                    DB::commit();
                    return $replay;
                }
            }

            $lockedGate = self::evaluateLockedSafeguardingContactGate($senderId, $receiverId, $tenantId);
            if ($lockedGate !== null) {
                DB::rollBack();
                if (($lockedGate['status'] ?? 'deny') === 'deny') {
                    self::dispatchSafeguardingContactAttemptBlocked(
                        $tenantId,
                        $senderId,
                        $receiverId,
                        self::alertReasonCode($lockedGate),
                        $lockedGate['required_vetting_types'],
                        $lockedGate['required_vetting_labels'],
                    );
                }
                self::$errors = [self::buildSafeguardingError($lockedGate)];

                return [];
            }

            $message = new Message($attributes);

            $message->save();

            // Persist file/image attachment rows (tenant_id auto-filled by HasTenantScope).
            if ($hasAttachments) {
                foreach ($attachments as $att) {
                    // Every attachment belongs to the same accepted send. Let a
                    // failed row roll back the message and its replay receipt.
                    \App\Models\MessageAttachment::create([
                        'message_id' => $message->id,
                        'file_url'   => $att['url'],
                        // file_path is NOT NULL in the message_attachments table
                        // (created by the 2026_02_07 legacy migration) — must be set.
                        'file_path'  => $att['path'] ?? $att['url'],
                        'file_name'  => $att['name'],
                        'alt_text'   => ($att['type'] ?? 'file') === 'image' ? ($att['alt_text'] ?? null) : null,
                        'file_type'  => $att['type'] ?? 'file',
                        'file_size'  => $att['size'],
                        'mime_type'  => $att['mime'],
                        'created_at' => now(),
                    ]);
                }
            }

            $persisted = self::withoutParticipantSurnames(
                $message->fresh(self::messageResponseRelations())->toArray(),
                $senderId,
                MemberProfileVisibility::viewerSeesSurnames($senderId),
            );
            if ($idempotencyKey !== '') {
                DB::table('message_send_receipts')->insert([
                    'tenant_id' => (int) $tenantId,
                    'sender_id' => $senderId,
                    'idempotency_key_hash' => hash('sha256', $idempotencyKey),
                    'request_hash' => $requestHash,
                    'message_id' => (int) $message->id,
                    'created_at' => now(),
                ]);
            }
            MessageDeliveryOutboxService::record((int) $tenantId, (int) $message->id);

            DB::commit();
        } catch (\Throwable $e) {
            if (DB::transactionLevel() > 0) {
                DB::rollBack();
            }
            throw $e;
        }

        // Try immediately for normal realtime latency. The row committed with
        // the message remains pending when the event/queue dispatcher is down,
        // so the scheduled consumer or an idempotent client replay can recover it.
        try {
            app(MessageDeliveryOutboxService::class)->dispatchMessage((int) $tenantId, (int) $message->id);
        } catch (\Throwable $error) {
            Log::warning('Message delivery outbox immediate dispatch unavailable', [
                'tenant_id' => (int) $tenantId,
                'message_id' => (int) $message->id,
                'error' => EventNotificationErrorSanitizer::sanitize($error->getMessage(), 255),
            ]);
        }

        return $persisted;
    }

    /**
     * Relations allowed in a message write/replay response.
     *
     * @return list<string>
     */
    private static function messageResponseRelations(): array
    {
        $participantColumns = implode(',', User::PUBLIC_IDENTITY_COLUMNS);

        return [
            "sender:{$participantColumns}",
            "receiver:{$participantColumns}",
            'attachments',
        ];
    }

    /**
     * F-084 (E-027): the other member in a conversation is shown by first
     * name (an organisation by its trading name) unless the viewer is an
     * administrator, the rule the member profile and directory apply. The
     * viewer's own participant object is unchanged.
     *
     * @param  array<string, mixed> $message a serialised message with sender/receiver
     * @return array<string, mixed>
     */
    private static function withoutParticipantSurnames(array $message, int $viewerId, bool $viewerIsAdmin): array
    {
        if ($viewerIsAdmin) {
            return $message;
        }

        foreach (['sender', 'receiver'] as $key) {
            if (is_array($message[$key] ?? null) && (int) ($message[$key]['id'] ?? 0) !== $viewerId) {
                $message[$key] = MemberProfileVisibility::withoutSurname($message[$key]);
            }
        }

        return $message;
    }

    /**
     * The `other_user` summary under the same rule (F-084).
     *
     * @param  array<string, mixed> $row
     * @return array<string, mixed>
     */
    private static function withoutOtherUserSurname(array $row, User $user, bool $viewerIsAdmin): array
    {
        if ($viewerIsAdmin) {
            return $row;
        }

        $shaped = MemberProfileVisibility::withoutSurname($row + [
            'profile_type' => $user->profile_type,
            'organization_name' => $user->organization_name,
        ]);
        unset($shaped['profile_type'], $shaped['organization_name']);

        return $shaped;
    }

    /**
     * Record an explicit request for coordinator-mediated contact.
     *
     * This is the action behind the "Request coordinator help" button in the
     * safeguarding panel. Unlike opening the conversation — which only renders the
     * preflight notice and never alerts staff — this IS an explicit contact attempt:
     * it alerts brokers/admins via SafeguardingCoordinationRequested and is audit-logged.
     *
     * The safeguarding gate is re-evaluated server-side so a client cannot trigger an
     * alert for a member who is not actually restricted.
     *
     * @return array{success: bool, code: string}|array{} Empty array on failure (inspect getErrors()).
     */
    public static function requestCoordinatorAssistance(int $senderId, int $recipientId): array
    {
        self::$errors = [];
        $tenantId = app('tenant.id');

        if ($recipientId <= 0 || $senderId === $recipientId) {
            self::$errors = [['code' => 'VALIDATION_ERROR', 'message' => __('api.message_recipient_required')]];
            return [];
        }

        $recipient = User::withoutGlobalScopes()
            ->where('id', $recipientId)
            ->where('tenant_id', $tenantId)
            ->first();
        if (!$recipient) {
            self::$errors = [['code' => 'NOT_FOUND', 'message' => __('api.message_recipient_not_found')]];
            return [];
        }

        // Server-authoritative: only a genuinely restricted recipient warrants a staff alert.
        // A blocked pair gets the "not restricted" answer without the policy
        // being consulted, so the reply cannot reveal the recipient's
        // safeguarding settings or confirm the block (F-092).
        $gate = BlockUserService::isBlockedEither($senderId, $recipientId)
            ? null
            : self::evaluateSafeguardingContactGate($senderId, $recipientId, $tenantId);
        if ($gate === null) {
            self::$errors = [[
                'code' => 'SAFEGUARDING_NOT_RESTRICTED',
                'message' => __('safeguarding.errors.coordination_not_required'),
            ]];
            return [];
        }

        // Alert staff. De-duplication of *delivery* (so a member tapping repeatedly does
        // not e-mail staff twice) is handled inside NotifySafeguardingCoordinationRequested
        // via its own claim/handled cache keys, which are only marked "done" AFTER a
        // successful delivery. We therefore dispatch on every request rather than
        // pre-claiming a window here: a failed delivery (queued listener, flaky mailer,
        // tenant with no staff) must NOT leave the member with a false success and a
        // suppressed retry — their next request re-dispatches and the listener re-attempts.
        try {
            event(new SafeguardingCoordinationRequested(
                tenantId: $tenantId,
                senderId: $senderId,
                recipientId: $recipientId,
                reasonCode: self::alertReasonCode($gate),
                requiredVettingTypes: $gate['required_vetting_types'],
                requiredVettingLabels: $gate['required_vetting_labels'],
            ));
        } catch (\Throwable $e) {
            Log::critical('MessageService::requestCoordinatorAssistance failed to dispatch coordination alert', [
                'tenant_id' => $tenantId,
                'sender_id' => $senderId,
                'recipient_id' => $recipientId,
                'reason_code' => $gate['code'],
                'error' => $e->getMessage(),
            ]);
            self::$errors = [[
                'code' => 'COORDINATION_REQUEST_FAILED',
                'message' => __('safeguarding.errors.coordination_request_failed'),
            ]];
            return [];
        }

        self::auditCoordinationRequest($tenantId, $senderId, $recipientId, $gate);

        return ['success' => true, 'code' => $gate['code']];
    }

    /**
     * Mark all messages from a partner as read.
     *
     * Unread message state lives in TWO stores and both have to move together:
     * `messages.is_read`, and the bell rows in `notifications` that
     * NotifyMessageReceived writes with link `/messages/{senderId}`. Only the
     * first was cleared here until 2026-09-02, so the second accumulated for
     * ever — and because `/v2/notifications/counts` reports its `messages`
     * category from those rows, a member who had read every message still met a
     * non-zero count at the next login. That stale count was what the native
     * app's message badge rendered.
     */
    public static function markAsRead(int $partnerId, int $userId): int
    {
        // Select first so the live receipt can carry the highest id read, and so
        // an already-read thread (this runs on every thread GET) costs one indexed
        // lookup and zero broadcasts.
        $ids = Message::query()
            ->where('sender_id', $partnerId)
            ->where('receiver_id', $userId)
            ->where('is_read', false)
            ->where('is_federated', 0)
            ->pluck('id');

        if ($ids->isEmpty()) {
            self::markConversationNotificationsRead($partnerId, $userId);

            return 0;
        }

        $readAt = now();
        $marked = Message::query()
            ->whereIn('id', $ids->all())
            ->where('receiver_id', $userId)
            ->update(['is_read' => true, 'read_at' => $readAt]);

        self::markConversationNotificationsRead($partnerId, $userId);

        try {
            event(new \App\Events\MessageRead(
                tenantId: (int) tenant_id(),
                readerId: $userId,
                senderId: $partnerId,
                upToMessageId: (int) $ids->max(),
                readCount: (int) $marked,
                readAt: $readAt->toISOString(),
                readerUnreadMessages: self::getUnreadCount($userId),
                tellSender: ! BlockUserService::isBlockedEither($userId, $partnerId),
            ));
        } catch (\Throwable $e) {
            // The receipt is a courtesy; the read itself is already committed.
            Log::warning('MessageRead broadcast failed', [
                'reader_id' => $userId,
                'partner_id' => $partnerId,
                'error' => $e->getMessage(),
            ]);
        }

        return $marked;
    }

    /**
     * Clear the bell rows generated by one conversation.
     *
     * Scoped to the recipient's own `user_id` plus the conversation's link, and
     * deliberately NOT to a tenant id: these are the acting member's own rows,
     * `user_id` is already unique platform-wide, and an extra tenant predicate
     * here can only turn a legitimate clear into a silent no-op.
     *
     * `federation_message` is excluded on purpose — the message write above
     * skips federated rows (`is_federated = 0`), so their bell entries are not
     * this method's to clear.
     */
    private static function markConversationNotificationsRead(int $partnerId, int $userId): void
    {
        try {
            DB::table('notifications')
                ->where('user_id', $userId)
                ->where('is_read', 0)
                ->whereIn('type', ['message', 'new_message', 'message_received'])
                ->where('link', '/messages/' . $partnerId)
                ->update(['is_read' => 1, 'read_at' => now()]);
        } catch (\Throwable $e) {
            // The message rows are already read; a failure to tidy the bell must
            // not fail the member's request. Logged rather than swallowed so the
            // badge-returns symptom stays diagnosable instead of looking like a
            // fresh bug.
            Log::error('MessageService::markConversationNotificationsRead failed', [
                'user_id' => $userId,
                'partner_id' => $partnerId,
                'error' => $e->getMessage(),
            ]);
        }
    }

    /**
     * Get total unread message count for a user.
     */
    public static function getUnreadCount(int $userId): int
    {
        $query = Message::query()
            ->where('receiver_id', $userId)
            ->where('is_read', false)
            ->where('is_federated', 0);

        self::applyReceiverUnreadVisibilityFilters($query);

        return $query->count();
    }

    // -----------------------------------------------------------------
    //  Validation errors
    // -----------------------------------------------------------------

    /** @var array */
    private static array $errors = [];

    /**
     * Get validation errors from the last operation.
     */
    public static function getErrors(): array
    {
        return self::$errors;
    }

    /**
     * @param string[] $requiredVettingTypes
     * @param string[] $requiredVettingLabels
     */
    private static function dispatchSafeguardingContactAttemptBlocked(
        int $tenantId,
        int $senderId,
        int $recipientId,
        string $reasonCode,
        array $requiredVettingTypes = [],
        array $requiredVettingLabels = []
    ): void {
        try {
            event(new SafeguardingContactAttemptBlocked(
                tenantId: $tenantId,
                senderId: $senderId,
                recipientId: $recipientId,
                reasonCode: $reasonCode,
                requiredVettingTypes: $requiredVettingTypes,
                requiredVettingLabels: $requiredVettingLabels,
            ));
        } catch (\Throwable $e) {
            Log::critical('MessageService::send failed to dispatch safeguarding contact-attempt alert', [
                'tenant_id' => $tenantId,
                'sender_id' => $senderId,
                'recipient_id' => $recipientId,
                'reason_code' => $reasonCode,
                'error' => $e->getMessage(),
            ]);
        }
    }

    /**
     * Evaluate recipient-side safeguarding contact gating for a sender → recipient pair.
     *
     * Pure read: never dispatches events, sends notifications, or writes audit rows.
     * Shared by send() (block + alert on a real send attempt), getConversation() (render
     * the preflight notice when the page opens — no alert), and requestCoordinatorAssistance()
     * (confirm a restriction exists before alerting staff).
     *
     * @return array{status: string, code: string, required_vetting_types: string[], required_vetting_labels: string[], can_request_coordinator: bool}|null
     *         Null when direct contact is permitted.
     */
    public static function evaluateSafeguardingContactGate(int $senderId, int $recipientId, int $tenantId): ?array
    {
        $decision = app(SafeguardingInteractionPolicy::class)
            ->evaluateLocalContact($senderId, $recipientId, $tenantId, 'direct_message');

        return self::safeguardingDecisionToGate($decision);
    }

    /**
     * Definitive write check. The policy service owns lock ordering and derives
     * every decision input directly from locked tenant-scoped database rows.
     *
     * @return array{status: string, code: string, required_vetting_types: string[], required_vetting_labels: string[], can_request_coordinator: bool}|null
     */
    private static function evaluateLockedSafeguardingContactGate(
        int $senderId,
        int $recipientId,
        int $tenantId,
    ): ?array {
        $decision = app(SafeguardingInteractionPolicy::class)
            ->evaluateLockedLocalContact($senderId, $recipientId, $tenantId, 'direct_message');

        return self::safeguardingDecisionToGate($decision);
    }

    /**
     * @return array{status: string, code: string, required_vetting_types: string[], required_vetting_labels: string[], can_request_coordinator: bool}|null
     */
    private static function safeguardingDecisionToGate(
        \App\Support\SafeguardingInteractionDecision $decision,
    ): ?array {
        if ($decision->isAllowed()) {
            return null;
        }

        return [
            'status' => $decision->status,
            'code' => $decision->code,
            'required_vetting_types' => $decision->requiredAttestationCodes,
            'required_vetting_labels' => $decision->requiredAttestationLabels,
            'can_request_coordinator' => $decision->canRequestCoordinator,
            'restricted_by_sender' => $decision->restrictedBySender,
        ];
    }

    /**
     * The member-facing error for a denied decision. Every caller that turns a
     * decision into an error goes through here, so a member stopped by their
     * own safety choice is never told that the OTHER member is the protected
     * one.
     *
     * @return array<string, mixed>
     */
    public static function safeguardingErrorForDecision(
        \App\Support\SafeguardingInteractionDecision $decision,
    ): array {
        return self::buildSafeguardingError(self::safeguardingDecisionToGate($decision) ?? [
            'status' => $decision->status,
            'code' => $decision->code,
        ]);
    }

    /**
     * Reason code for staff alerts. When the SENDER's own choice stopped the
     * message, the protected member is the sender, not the recipient: staff
     * get a different alert that links to the sender's support needs.
     *
     * @param array<string, mixed> $gate
     */
    private static function alertReasonCode(array $gate): string
    {
        return ! empty($gate['restricted_by_sender'])
            ? 'SAFEGUARDING_CONTACT_VIA_COORDINATOR'
            : (string) ($gate['code'] ?? 'SAFEGUARDING_CONTACT_RESTRICTED');
    }

    /**
     * Build the structured, translated error/notice payload for a safeguarding gate result.
     *
     * Shared by send() (validation error array) and getConversation() (preflight notice) so the
     * panel content is identical whether it appears on load or after a blocked send attempt.
     *
     * @param array{code: string, required_vetting_types: string[], required_vetting_labels: string[]} $gate
     * @return array<string, mixed>
     */
    public static function buildSafeguardingError(array $gate): array
    {
        if (($gate['code'] ?? null) === 'SAFEGUARDING_POLICY_UNAVAILABLE') {
            return [
                'code' => 'SAFEGUARDING_POLICY_UNAVAILABLE',
                'message' => __('safeguarding.errors.policy_unavailable'),
                'title' => __('safeguarding.errors.policy_unavailable_title'),
                'detail' => __('safeguarding.errors.policy_unavailable_detail'),
                'action_label' => __('safeguarding.errors.policy_unavailable_action'),
                'required_vetting_types' => array_values($gate['required_vetting_types'] ?? []),
                'required_vetting_labels' => array_values($gate['required_vetting_labels'] ?? []),
                'retryable' => true,
            ];
        }

        if (($gate['code'] ?? null) === 'VETTING_REQUIRED') {
            $labels = array_values($gate['required_vetting_labels'] ?? []);
            $typesString = implode(', ', $labels);

            return [
                'code' => 'VETTING_REQUIRED',
                'message' => __('safeguarding.errors.vetting_required', ['types' => $typesString]),
                'title' => __('safeguarding.errors.vetting_required_title'),
                'detail' => __('safeguarding.errors.vetting_required_detail', ['types' => $typesString]),
                'action_label' => __('safeguarding.errors.vetting_required_action'),
                'required_vetting_types' => array_values($gate['required_vetting_types'] ?? []),
                'required_vetting_labels' => $labels,
            ];
        }

        // Same code either way, so every client keeps its handling; the words
        // differ. A member who chose coordinator-arranged contact is told to
        // ask a coordinator; anyone else is told contact goes through one —
        // never why.
        if (! empty($gate['restricted_by_sender'])) {
            return [
                'code' => 'SAFEGUARDING_CONTACT_RESTRICTED',
                'message' => __('safeguarding.errors.contact_via_coordinator'),
                'title' => __('safeguarding.errors.contact_via_coordinator_title'),
                'detail' => __('safeguarding.errors.contact_via_coordinator_detail'),
                'action_label' => __('safeguarding.errors.contact_restricted_action'),
            ];
        }

        return [
            'code' => 'SAFEGUARDING_CONTACT_RESTRICTED',
            'message' => __('safeguarding.errors.contact_restricted'),
            'title' => __('safeguarding.errors.contact_restricted_title'),
            'detail' => __('safeguarding.errors.contact_restricted_detail'),
            'action_label' => __('safeguarding.errors.contact_restricted_action'),
        ];
    }

    /**
     * Audit an explicit coordinator-assistance request (consistent with the
     * safeguarding trigger-activation audit trail). Failures never block the request.
     *
     * @param array{code: string, required_vetting_types: string[], required_vetting_labels: string[]} $gate
     */
    private static function auditCoordinationRequest(int $tenantId, int $senderId, int $recipientId, array $gate): void
    {
        try {
            DB::table('activity_log')->insert([
                'tenant_id' => $tenantId,
                'user_id' => $senderId,
                'action' => 'safeguarding_coordination_requested',
                'action_type' => 'safeguarding',
                'entity_type' => 'user',
                'entity_id' => $recipientId,
                'details' => json_encode([
                    'reason_code' => $gate['code'],
                    'required_vetting_types' => array_values($gate['required_vetting_types'] ?? []),
                ]),
                'ip_address' => request()?->ip(),
                'created_at' => now(),
            ]);
        } catch (\Throwable $e) {
            Log::error('Failed to log safeguarding coordination request', ['error' => $e->getMessage()]);
        }
    }

    // -----------------------------------------------------------------
    //  Conversation summary
    // -----------------------------------------------------------------

    /**
     * Get a single conversation summary with another user.
     */
    public static function getConversation(int $otherUserId, int $userId): ?array
    {
        self::$errors = [];

        $tenantId = app('tenant.id');

        // Verify user exists within the same tenant (not cross-tenant)
        $otherUser = User::withoutGlobalScopes()
            ->where('id', $otherUserId)
            ->where('tenant_id', $tenantId)
            ->first();
        if (! $otherUser) {
            self::$errors[] = ['code' => 'NOT_FOUND', 'message' => __('api.user_not_found')];
            return null;
        }

        $unreadQuery = Message::query()
            ->where('sender_id', $otherUserId)
            ->where('receiver_id', $userId)
            ->where('is_read', false)
            ->where('is_federated', 0);

        self::applyReceiverUnreadVisibilityFilters($unreadQuery);
        $unreadCount = $unreadQuery->count();

        $messageCount = Message::query()
            ->betweenUsers($userId, $otherUserId)
            ->where('is_federated', 0)
            ->count();

        // Preflight safeguarding state: surfaced so the conversation page can show the
        // restriction notice and disable the composer the moment it opens — BEFORE the
        // member types. This is a pure read; it never alerts staff. Only an actual send
        // attempt (MessageService::send) or an explicit "Request coordinator help" action
        // (MessageService::requestCoordinatorAssistance) notifies brokers/admins.
        // Blocks are checked first, as in send(), so a member with a block in
        // either direction cannot read the other member's confidential
        // safeguarding settings (F-092). They get the same answer as for an
        // unrestricted member, which also does not confirm the block.
        $safeguarding = null;
        $gate = BlockUserService::isBlockedEither($userId, $otherUserId)
            ? null
            : self::evaluateSafeguardingContactGate($userId, $otherUserId, $tenantId);
        if ($gate !== null) {
            $error = self::buildSafeguardingError($gate);
            $safeguarding = [
                'restricted'              => true,
                'code'                    => $error['code'],
                'title'                   => $error['title'] ?? null,
                'message'                 => $error['message'] ?? null,
                'detail'                  => $error['detail'] ?? null,
                'action_label'            => $error['action_label'] ?? null,
                'required_vetting_types'  => $error['required_vetting_types'] ?? [],
                'required_vetting_labels' => $error['required_vetting_labels'] ?? [],
                'can_request_coordinator' => true,
            ];
        }

        return [
            'id' => $otherUserId,
            'other_user' => self::withoutOtherUserSurname([
                'id'         => $otherUser->id,
                'name'       => $otherUser->name ?? UserDisplayName::resolve($otherUser),
                'first_name' => $otherUser->first_name,
                'last_name'  => $otherUser->last_name,
                'avatar_url' => $otherUser->avatar_url,
                'is_online'  => PresenceService::hiddenUserIds([(int) $otherUser->id], $userId) === []
                    && ($otherUser->last_active_at && $otherUser->last_active_at->gt(now()->subMinutes(5))),
            ], $otherUser, MemberProfileVisibility::viewerSeesSurnames($userId)),
            'unread_count'  => $unreadCount,
            'message_count' => $messageCount,
            'safeguarding'  => $safeguarding,
        ];
    }

    // -----------------------------------------------------------------
    //  Schema introspection cache (avoids INFORMATION_SCHEMA queries per request)
    // -----------------------------------------------------------------

    /** @var bool|null Cached result of schema introspection for archived columns */
    private static ?bool $hasArchivedColumns = null;

    /** @var bool|null Cached result of schema introspection for is_deleted column */
    private static ?bool $hasDeletedColumn = null;

    /** @var bool|null Cached result of schema introspection for reactions column */
    private static ?bool $hasReactionsColumn = null;

    /** @var bool|null Cached result of schema introspection for per-user delete columns */
    private static ?bool $hasPerUserDeleteColumns = null;

    /**
     * Keep unread counts aligned with messages that are visible in the receiver's inbox.
     */
    private static function applyReceiverUnreadVisibilityFilters($query)
    {
        if (self::hasArchivedColumns()) {
            $query->whereNull('archived_by_receiver');
        }

        if (self::hasPerUserDeleteColumns()) {
            $query->where('is_deleted_receiver', false);
        }

        if (self::hasDeletedColumn()) {
            $query->where(function ($inner) {
                $inner->where('is_deleted', false)->orWhereNull('is_deleted');
            });
        }

        return $query;
    }

    /**
     * Check if messages table has archived columns (cached per-request).
     */
    private static function hasArchivedColumns(): bool
    {
        if (self::$hasArchivedColumns === null) {
            self::$hasArchivedColumns = DB::getSchemaBuilder()->hasColumn('messages', 'archived_by_sender');
        }
        return self::$hasArchivedColumns;
    }

    /**
     * Check if messages table has is_deleted column (cached per-request).
     */
    private static function hasDeletedColumn(): bool
    {
        if (self::$hasDeletedColumn === null) {
            self::$hasDeletedColumn = DB::getSchemaBuilder()->hasColumn('messages', 'is_deleted');
        }
        return self::$hasDeletedColumn;
    }

    /**
     * Check if messages table has reactions column (cached per-request).
     */
    private static function hasReactionsColumn(): bool
    {
        if (self::$hasReactionsColumn === null) {
            self::$hasReactionsColumn = DB::getSchemaBuilder()->hasColumn('messages', 'reactions');
        }
        return self::$hasReactionsColumn;
    }

    /**
     * Check if messages table has per-user delete columns (cached per-request).
     */
    private static function hasPerUserDeleteColumns(): bool
    {
        if (self::$hasPerUserDeleteColumns === null) {
            self::$hasPerUserDeleteColumns = DB::getSchemaBuilder()->hasColumn('messages', 'is_deleted_sender');
        }
        return self::$hasPerUserDeleteColumns;
    }

    // -----------------------------------------------------------------
    //  Archive / Unarchive
    // -----------------------------------------------------------------

    /**
     * Archive a conversation with another user.
     *
     * @param string $scope 'self'     — hides from current user's inbox only (restorable).
     *                      'everyone' — hides from both users' inboxes.
     *
     * Uses per-user archival columns so each user can independently archive.
     */
    public static function archiveConversation(int $otherUserId, int $userId, string $scope = 'self'): int
    {
        $tenantId = app('tenant.id');
        $now = now();
        $totalUpdated = 0;

        if (! self::hasArchivedColumns()) {
            // This used to fall back to a hard delete of BOTH members'
            // messages, which also cascades away broker safeguarding copies
            // (F-087). Hiding a conversation must never destroy the other
            // member's messages; without the columns it cannot be done at all.
            throw new \RuntimeException('messages.archived_by_* columns are missing; cannot archive a conversation.');
        }

        if ($scope === 'everyone') {
            // Hide from both users' inboxes in one pass
            $totalUpdated += DB::table('messages')
                ->where('tenant_id', $tenantId)
                ->where('sender_id', $userId)
                ->where('receiver_id', $otherUserId)
                ->update(['archived_by_sender' => $now, 'archived_by_receiver' => $now]);

            $totalUpdated += DB::table('messages')
                ->where('tenant_id', $tenantId)
                ->where('sender_id', $otherUserId)
                ->where('receiver_id', $userId)
                ->update(['archived_by_sender' => $now, 'archived_by_receiver' => $now]);

            return $totalUpdated;
        }

        // scope = 'self': archive from current user's view only
        $totalUpdated += DB::table('messages')
            ->where('tenant_id', $tenantId)
            ->where('sender_id', $userId)
            ->where('receiver_id', $otherUserId)
            ->whereNull('archived_by_sender')
            ->update(['archived_by_sender' => $now]);

        $totalUpdated += DB::table('messages')
            ->where('tenant_id', $tenantId)
            ->where('sender_id', $otherUserId)
            ->where('receiver_id', $userId)
            ->whereNull('archived_by_receiver')
            ->update(['archived_by_receiver' => $now]);

        return $totalUpdated;
    }

    /**
     * Unarchive a conversation with another user.
     */
    public static function unarchiveConversation(int $otherUserId, int $userId): int
    {
        $tenantId = app('tenant.id');

        if (! self::hasArchivedColumns()) {
            return 0;
        }

        $totalUpdated = 0;

        // Unarchive messages where user is the sender
        $totalUpdated += DB::table('messages')
            ->where('tenant_id', $tenantId)
            ->where('sender_id', $userId)
            ->where('receiver_id', $otherUserId)
            ->whereNotNull('archived_by_sender')
            ->update(['archived_by_sender' => null]);

        // Unarchive messages where user is the receiver
        $totalUpdated += DB::table('messages')
            ->where('tenant_id', $tenantId)
            ->where('sender_id', $otherUserId)
            ->where('receiver_id', $userId)
            ->whereNotNull('archived_by_receiver')
            ->update(['archived_by_receiver' => null]);

        return $totalUpdated;
    }

    // -----------------------------------------------------------------
    //  Edit / Delete messages
    // -----------------------------------------------------------------

    /**
     * Edit a message body.
     */
    public static function editMessage(int $messageId, int $userId, string $newBody): ?array
    {
        self::$errors = [];

        /** @var Message|null $message */
        $message = Message::query()->find($messageId);

        if (! $message) {
            self::$errors[] = ['code' => 'NOT_FOUND', 'message' => __('api.message_not_found')];
            return null;
        }

        if ((int) $message->sender_id !== $userId) {
            self::$errors[] = ['code' => 'FORBIDDEN', 'message' => __('api.message_edit_own_only')];
            return null;
        }

        // Enforce 24-hour edit window
        if ($message->created_at && $message->created_at->lt(now()->subHours(24))) {
            self::$errors[] = ['code' => 'EDIT_EXPIRED', 'message' => __('api.message_edit_window_expired')];
            return null;
        }

        $contactError = self::preflightExistingMessageInteraction($message, $userId, 'message_edit');
        if ($contactError !== null) {
            self::$errors[] = $contactError;
            return null;
        }

        // Plain text only, by the same rule as send().
        $newBody = \App\Helpers\HtmlSanitizer::toPlainText($newBody);
        if ($newBody === '') {
            // Nothing but markup: saving it would blank the message without a trace.
            self::$errors[] = ['code' => 'VALIDATION_ERROR', 'message' => __('api.message_body_required')];
            return null;
        }

        $message->body = $newBody;

        if (in_array('is_edited', $message->getFillable(), true)) {
            $message->is_edited = true;
            $message->edited_at = now();
        }

        // F-163: the edit and the broker copy change together, so an edit can
        // never land without the review queue seeing the new text.
        DB::transaction(function () use ($message, $newBody): void {
            $message->save();
            app(BrokerMessageVisibilityService::class)->refreshCopyAfterEdit((int) $message->id, $newBody);
        });

        self::broadcastMutation(static fn () => new \App\Events\MessageUpdated(
            tenantId: (int) app('tenant.id'),
            messageId: (int) $message->id,
            body: $newBody,
            editedAt: $message->edited_at?->toISOString() ?? now()->toISOString(),
            senderId: (int) $message->sender_id,
            receiverId: (int) $message->receiver_id,
        ), $message, 'MessageUpdated');

        return [
            'id'         => $message->id,
            'body'       => $newBody,
            'is_edited'  => true,
            'sender_id'  => (int) $message->sender_id,
            'created_at' => $message->created_at?->toISOString(),
        ];
    }

    /**
     * Delete a message (soft delete).
     *
     * @param string $scope 'everyone' — sender only; blanks body and shows a placeholder to both parties.
     *                      'self'     — hides message from current user's view only; other party unaffected.
     */
    public static function deleteMessage(int $messageId, int $userId, string $scope = 'everyone'): bool
    {
        self::$errors = [];

        /** @var Message|null $message */
        $message = Message::query()->find($messageId);

        if (! $message) {
            self::$errors[] = ['code' => 'NOT_FOUND', 'message' => __('api.message_not_found')];
            return false;
        }

        $isSender   = (int) $message->sender_id   === $userId;
        $isReceiver = (int) $message->receiver_id === $userId;

        if (! $isSender && ! $isReceiver) {
            self::$errors[] = ['code' => 'FORBIDDEN', 'message' => __('api.message_not_participant')];
            return false;
        }

        // F-210: only the author may delete a message for everyone. The receiver
        // may hide it from their own view (`self`), but must never be able to
        // erase what the other person wrote — that would destroy evidence.
        if ($scope !== 'self' && ! $isSender) {
            self::$errors[] = ['code' => 'FORBIDDEN', 'message' => __('api.message_delete_everyone_own_only')];
            return false;
        }

        $tenantId = app('tenant.id');
        $deletedAt = now();

        if ($scope === 'self') {
            // Per-user hide: only affects current user's view, body unchanged
            if ($isSender) {
                DB::table('messages')
                    ->where('id', $messageId)
                    ->where('tenant_id', $tenantId)
                    ->update(['is_deleted_sender' => true]);
            } else {
                DB::table('messages')
                    ->where('id', $messageId)
                    ->where('tenant_id', $tenantId)
                    ->update(['is_deleted_receiver' => true]);
            }
        } elseif (self::hasDeletedColumn()) {
            // scope = 'everyone': blank body for both parties
            DB::table('messages')
                ->where('id', $messageId)
                ->where('tenant_id', $tenantId)
                ->update([
                    'is_deleted'  => true,
                    'body'        => '[Message deleted]',
                    'reactions'   => null,
                    'deleted_at'  => $deletedAt,
                ]);
        } else {
            $message->delete();
        }

        // `self` reaches the actor's own channel only (their other devices);
        // `everyone` reaches both participants. The event decides the channels.
        self::broadcastMutation(static fn () => new \App\Events\MessageDeleted(
            tenantId: (int) $tenantId,
            messageId: $messageId,
            scope: $scope === 'self' ? 'self' : 'everyone',
            actorId: $userId,
            senderId: (int) $message->sender_id,
            receiverId: (int) $message->receiver_id,
            deletedAt: $deletedAt->toISOString(),
        ), $message, 'MessageDeleted');

        return true;
    }

    /**
     * Broadcast a change to an existing one-to-one message, as a courtesy.
     *
     * The change itself is already committed; a failure here must never undo
     * it or surface to the caller. Group messages (`receiver_id` null) are not
     * broadcast — group conversations have no live contract yet.
     *
     * @param \Closure(): object $event
     */
    private static function broadcastMutation(\Closure $event, Message $message, string $name): void
    {
        if ((int) ($message->receiver_id ?? 0) <= 0 || (int) ($message->sender_id ?? 0) <= 0) {
            return;
        }

        try {
            event($event());
        } catch (\Throwable $e) {
            Log::warning("{$name} broadcast failed", [
                'message_id' => (int) $message->id,
                'error' => $e->getMessage(),
            ]);
        }
    }

    // -----------------------------------------------------------------
    //  Reactions
    // -----------------------------------------------------------------

    /**
     * Toggle a reaction emoji on a message.
     *
     * Writes to both the `message_reactions` table (for proper per-user tracking)
     * and the `reactions` JSON column on `messages` (for backward compatibility).
     *
     * @return bool|null True if added, false if removed, null on error
     */
    public static function toggleReaction(int $messageId, int $userId, string $emoji): ?bool
    {
        return self::toggleReactionWithTotals($messageId, $userId, $emoji)['added'] ?? null;
    }

    /**
     * toggleReaction(), plus where it left the message: `counts` are the totals
     * the live event carries, `my_reactions` the emojis this member has on it.
     *
     * @return array{added: bool, counts: array<string, int>, my_reactions: list<string>}|null Null on error
     */
    public static function toggleReactionWithTotals(int $messageId, int $userId, string $emoji): ?array
    {
        self::$errors = [];

        /** @var Message|null $message */
        $message = Message::query()->find($messageId);

        if (! $message) {
            self::$errors[] = ['code' => 'NOT_FOUND', 'message' => __('api.message_not_found')];
            return null;
        }

        // User must be sender or receiver (1-to-1) or a conversation participant (group)
        $isParticipant = false;
        if ((int) $message->sender_id === $userId || (int) $message->receiver_id === $userId) {
            $isParticipant = true;
        } elseif ($message->conversation_id) {
            $isParticipant = DB::table('conversation_participants')
                ->where('conversation_id', $message->conversation_id)
                ->where('user_id', $userId)
                ->whereNull('left_at')
                ->exists();
        }

        if (!$isParticipant) {
            self::$errors[] = ['code' => 'FORBIDDEN', 'message' => __('api.message_cannot_react')];
            return null;
        }

        $tenantId = app('tenant.id');

        // Removing an existing reaction is always allowed: members must be able
        // to withdraw an earlier contact signal. Adding a new reaction is a new
        // interaction and therefore rechecks the current safeguarding policy.
        //
        // Compared here, not in SQL: under the column's utf8mb4_unicode_ci every
        // emoji outside the basic plane is equal, so `emoji = '🙏'` also finds
        // this member's 👍 (only ❤️ is told apart).
        $existingEmoji = DB::table('message_reactions')
            ->where('tenant_id', $tenantId)
            ->where('message_id', $messageId)
            ->where('user_id', $userId)
            ->where('emoji', $emoji)
            ->value('emoji');
        if ($existingEmoji !== $emoji) {
            $contactError = self::preflightExistingMessageInteraction($message, $userId, 'message_reaction');
            if ($contactError !== null) {
                self::$errors[] = $contactError;
                return null;
            }
        }

        $wasAdded = DB::transaction(function () use ($messageId, $userId, $emoji, $tenantId) {
            // Toggle in message_reactions table
            $existing = DB::table('message_reactions')
                ->where('tenant_id', $tenantId)
                ->where('message_id', $messageId)
                ->where('user_id', $userId)
                ->where('emoji', $emoji)
                ->lockForUpdate()
                ->first();

            $wasAdded = false;
            $removedEmoji = null;
            if ($existing) {
                // Either the same emoji, being withdrawn, or one the unique key
                // cannot tell from the new one (see above). Both cannot be
                // stored, so the one just chosen replaces it.
                $removedEmoji = (string) $existing->emoji;
                DB::table('message_reactions')
                    ->where('tenant_id', $tenantId)
                    ->where('id', $existing->id)
                    ->delete();
            }
            if ($removedEmoji !== $emoji) {
                DB::table('message_reactions')->insert([
                    'tenant_id' => $tenantId,
                    'message_id' => $messageId,
                    'user_id' => $userId,
                    'emoji' => $emoji,
                    'created_at' => now(),
                ]);
                $wasAdded = true;
            }

            // Also update the JSON reactions column for backward compatibility
            if (self::hasReactionsColumn()) {
                $reactions = [];
                $rawReactions = DB::table('messages')
                    ->where('tenant_id', $tenantId)
                    ->where('id', $messageId)
                    ->lockForUpdate()
                    ->value('reactions');
                if (! empty($rawReactions)) {
                    $reactions = json_decode($rawReactions, true) ?? [];
                }

                $userReactions = $reactions['_users'] ?? [];

                if ($removedEmoji !== null) {
                    unset($userReactions["{$userId}_{$removedEmoji}"]);
                    if (isset($reactions[$removedEmoji]) && $reactions[$removedEmoji] > 0) {
                        $reactions[$removedEmoji]--;
                        if ($reactions[$removedEmoji] <= 0) {
                            unset($reactions[$removedEmoji]);
                        }
                    }
                }
                if ($wasAdded) {
                    $userReactions["{$userId}_{$emoji}"] = true;
                    $reactions[$emoji] = ($reactions[$emoji] ?? 0) + 1;
                }

                $reactions['_users'] = $userReactions;

                DB::table('messages')
                    ->where('id', $messageId)
                    ->where('tenant_id', $tenantId)
                    ->update(['reactions' => json_encode($reactions)]);
            }

            return $wasAdded;
        });

        // The authoritative counts after the toggle, read back from the
        // normalised table (the same source the thread GET serves), so every
        // client converges on the server's state whatever order events land in.
        // Refreshed first: the legacy JSON fallback reads the row's `reactions`
        // column, and the instance loaded above predates the toggle.
        $message->refresh();
        $counts = self::publicReactionCountsForMessages(new Collection([$message]), $userId)[$messageId] ?? [];
        self::broadcastMutation(static fn () => new \App\Events\MessageReaction(
            tenantId: (int) $tenantId,
            messageId: $messageId,
            emoji: $emoji,
            action: $wasAdded ? 'added' : 'removed',
            actorId: $userId,
            counts: $counts,
            senderId: (int) $message->sender_id,
            receiverId: (int) $message->receiver_id,
        ), $message, 'MessageReaction');

        return [
            'added' => $wasAdded,
            'counts' => $counts,
            'my_reactions' => self::reactionsMadeBy([$messageId], $userId)[$messageId] ?? [],
        ];
    }

    /**
     * Re-evaluate the current policy before an existing message is used to
     * create fresh contact (for example an edit or a new reaction).
     *
     * @return array<string, mixed>|null
     */
    private static function preflightExistingMessageInteraction(
        Message $message,
        int $actorUserId,
        string $channel,
    ): ?array {
        $tenantId = (int) app('tenant.id');
        $receiverId = (int) ($message->receiver_id ?? 0);

        if ($receiverId > 0) {
            $recipientId = (int) $message->sender_id === $actorUserId
                ? $receiverId
                : (int) $message->sender_id;

            return self::preflightWrite($actorUserId, $recipientId, true);
        }

        $conversationId = (int) ($message->conversation_id ?? 0);
        if ($conversationId <= 0) {
            return ['code' => 'FORBIDDEN', 'message' => __('api.message_not_participant')];
        }

        $senderError = self::senderWriteRestriction($actorUserId, $tenantId);
        if ($senderError !== null) {
            return $senderError;
        }

        $recipientIds = DB::table('conversation_participants')
            ->where('tenant_id', $tenantId)
            ->where('conversation_id', $conversationId)
            ->whereNull('left_at')
            ->where('user_id', '!=', $actorUserId)
            ->pluck('user_id')
            ->map(static fn (mixed $id): int => (int) $id)
            ->all();

        $decision = app(SafeguardingInteractionPolicy::class)
            ->evaluateManyLocalContacts($actorUserId, $recipientIds, $tenantId, $channel);
        if ($decision->isAllowed()) {
            return null;
        }

        return self::safeguardingErrorForDecision($decision);
    }

    // -----------------------------------------------------------------
    //  Typing indicator
    // -----------------------------------------------------------------

    /**
     * Set typing indicator for a conversation.
     *
     * Triggers `typing` on the RECIPIENT's user channel — the channel both the
     * web and the mobile app already hold open — synchronously, because the
     * signal is ephemeral and must arrive within the second. No DB persistence.
     * `PusherService::trigger` is a no-op when Pusher is not configured.
     */
    public static function setTypingIndicator(int $recipientId, int $userId, bool $isTyping): bool
    {
        try {
            $tenantId = tenant_id();
            $channelName = "private-tenant.{$tenantId}.user.{$recipientId}";

            PusherService::trigger($channelName, 'typing', [
                'user_id'   => $userId,
                'is_typing' => $isTyping,
                'timestamp' => now()->getTimestamp(),
            ]);
        } catch (\Throwable $e) {
            Log::debug('Typing indicator broadcast failed', ['error' => $e->getMessage()]);
        }

        return true;
    }
}
