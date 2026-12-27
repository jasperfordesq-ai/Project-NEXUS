<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use App\Events\ConnectionAccepted;
use App\Events\ConnectionRequested;
use App\Core\TenantContext;
use App\Models\Connection;
use App\Models\User;
use App\Support\Members\MemberProfileVisibility;
use App\Support\Names\NameAudience;
use App\Support\UserDisplayName;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * ConnectionService — Laravel DI-based service for user connections.
 *
 * All queries are tenant-scoped automatically via the HasTenantScope trait.
 */
class ConnectionService
{
    public function __construct(
        private readonly Connection $connection,
    ) {}

    /**
     * Get connections for a user with cursor-based pagination.
     *
     * @param array{status?: string, cursor?: string|null, limit?: int} $filters
     * @return array{items: array, cursor: string|null, has_more: bool}
     */
    public static function getAll(int $userId, array $filters = []): array
    {
        $limit = min((int) ($filters['limit'] ?? 20), 100);
        $status = $filters['status'] ?? 'accepted';
        $cursor = $filters['cursor'] ?? null;

        $query = Connection::query()
            ->with([
                'requester:id,name,first_name,last_name,avatar_url,organization_name,profile_type,location,bio,privacy_profile,status,is_approved',
                'receiver:id,name,first_name,last_name,avatar_url,organization_name,profile_type,location,bio,privacy_profile,status,is_approved',
            ])
            ->where('status', $status);

        if ($status === 'pending') {
            // Show requests sent TO this user
            $query->where('receiver_id', $userId);
        } else {
            $query->where(fn (Builder $q) => $q->where('requester_id', $userId)->orWhere('receiver_id', $userId));
        }

        if ($cursor !== null) {
            $cursorId = base64_decode($cursor, true);
            if ($cursorId !== false) {
                $query->where('id', '<', (int) $cursorId);
            }
        }

        $query->orderByDesc('id');

        $items = $query->limit($limit + 1)->get();
        $hasMore = $items->count() > $limit;
        if ($hasMore) {
            $items->pop();
        }

        // Map to include the partner user info (shaped for the viewer — F-083/F-084)
        $viewerIsAdmin = MemberProfileVisibility::viewerIsAdmin($userId);
        $viewerSeesSurnames = MemberProfileVisibility::viewerSeesSurnames($userId);
        $result = $items->map(fn (Connection $conn) => self::formatConnectionRow($conn, $userId, $viewerIsAdmin, $viewerSeesSurnames))
            ->filter(fn ($d) => $d['user'] !== null)->values()->all(); // drop deleted-account partners (frontend contract: user is non-null)

        return [
            'items'    => array_values($result),
            'cursor'   => $hasMore && $items->isNotEmpty() ? base64_encode((string) $items->last()->id) : null,
            'has_more' => $hasMore,
        ];
    }

    /**
     * Send a connection request.
     *
     * @throws \RuntimeException
     */
    public static function request(int $requesterId, int $receiverId): Connection
    {
        if ($requesterId === $receiverId) {
            throw new \RuntimeException(__('api.cannot_connect_with_yourself'));
        }

        // Check if either user has blocked the other
        $blocked = DB::table('user_blocks')
            ->where('tenant_id', TenantContext::getId())
            ->where(function ($q) use ($requesterId, $receiverId) {
                $q->where(function ($inner) use ($requesterId, $receiverId) {
                    $inner->where('user_id', $requesterId)->where('blocked_user_id', $receiverId);
                })->orWhere(function ($inner) use ($requesterId, $receiverId) {
                    $inner->where('user_id', $receiverId)->where('blocked_user_id', $requesterId);
                });
            })
            ->exists();
        if ($blocked) {
            throw new \RuntimeException(__('api.cannot_send_request_to_user'));
        }

        // Verify receiver exists in the same tenant
        $receiverTenantId = DB::table('users')->where('id', $receiverId)->value('tenant_id');
        $requesterTenantId = DB::table('users')->where('id', $requesterId)->value('tenant_id');
        if (!$receiverTenantId || !$requesterTenantId || $receiverTenantId !== $requesterTenantId) {
            throw new \RuntimeException('User not found');
        }

        app(SafeguardingInteractionPolicy::class)->assertLocalContactAllowed(
            $requesterId,
            $receiverId,
            (int) $requesterTenantId,
            'connection_request',
        );

        $connection = DB::transaction(function () use ($requesterId, $receiverId, $requesterTenantId) {
            // Lock both user rows (in consistent order to prevent deadlocks) to serialize
            // concurrent connection requests between the same pair of users
            $minId = min($requesterId, $receiverId);
            $maxId = max($requesterId, $receiverId);
            $firstUser = DB::table('users')->where('id', $minId)->lockForUpdate()->first();
            $secondUser = DB::table('users')->where('id', $maxId)->lockForUpdate()->first();
            $requester = $requesterId === $minId ? $firstUser : $secondUser;
            $receiver = $receiverId === $minId ? $firstUser : $secondUser;

            // The numeric ID in a staff registration notice is not an
            // invitation for another member to contact an unapproved person.
            // Check after locking so approval cannot change between the
            // decision and the connection being created.
            if ($requester === null
                || (int) $requester->tenant_id !== (int) $requesterTenantId
                || $requester->status !== 'active'
                || ! $requester->is_approved
                || $receiver === null
                || (int) $receiver->tenant_id !== (int) $requesterTenantId
                || $receiver->status !== 'active'
                || ! $receiver->is_approved) {
                throw new \RuntimeException('User not found');
            }

            // Check for existing connection in either direction
            $existing = Connection::query()
                ->where(function (Builder $q) use ($requesterId, $receiverId) {
                    $q->where(function (Builder $q2) use ($requesterId, $receiverId) {
                        $q2->where('requester_id', $requesterId)->where('receiver_id', $receiverId);
                    })->orWhere(function (Builder $q2) use ($requesterId, $receiverId) {
                        $q2->where('requester_id', $receiverId)->where('receiver_id', $requesterId);
                    });
                })
                ->first();

            if ($existing) {
                throw new \RuntimeException(__('api.connection_already_exists'));
            }

            $connection = new Connection([
                'requester_id' => $requesterId,
                'receiver_id'  => $receiverId,
                'status'       => 'pending',
            ]);

            $connection->save();

            return $connection->fresh(['requester', 'receiver']);
        });

        // Dispatch ConnectionRequested event AFTER the transaction has committed.
        // Wrapped in try/catch so a notification/broadcast failure never breaks
        // the connection creation itself.
        try {
            if ($connection->requester && $connection->receiver) {
                event(new ConnectionRequested(
                    connectionModel: $connection,
                    requester: $connection->requester,
                    target: $connection->receiver,
                    tenantId: (int) $connection->requester->tenant_id,
                ));
            }
        } catch (\Throwable $e) {
            Log::error('Failed to dispatch ConnectionRequested event', [
                'connection_id' => $connection->id,
                'requester_id'  => $requesterId,
                'receiver_id'   => $receiverId,
                'error'         => $e->getMessage(),
            ]);
        }

        return $connection;
    }

    /**
     * Accept a pending connection request.
     *
     * @throws \RuntimeException
     */
    public static function accept(int $connectionId, int $userId): Connection
    {
        $connection = DB::transaction(function () use ($connectionId, $userId) {
            /** @var Connection $connection */
            $connection = Connection::query()->lockForUpdate()->findOrFail($connectionId);

            if ($connection->receiver_id !== $userId) {
                throw new \RuntimeException(__('api.only_receiver_can_accept'));
            }

            if ($connection->status !== 'pending') {
                throw new \RuntimeException(__('api.connection_not_pending'));
            }

            app(SafeguardingInteractionPolicy::class)->assertLocalContactAllowed(
                (int) $connection->requester_id,
                (int) $connection->receiver_id,
                (int) TenantContext::getId(),
                'connection_accept',
            );

            $connection->status = 'accepted';
            $connection->save();

            return $connection->fresh(['requester', 'receiver']);
        });

        // Dispatch ConnectionAccepted AFTER commit so failed broadcasts
        // can't roll back the status transition.
        try {
            $tenantId = (int) ($connection->requester?->tenant_id
                ?? $connection->receiver?->tenant_id
                ?? 0);
            if ($tenantId > 0 && $connection->requester && $connection->receiver) {
                ConnectionAccepted::dispatch($connection, $connection->requester, $connection->receiver, $tenantId);
            }
        } catch (\Throwable $e) {
            Log::error('Failed to dispatch ConnectionAccepted event', [
                'connection_id' => $connection->id,
                'error'         => $e->getMessage(),
            ]);
        }

        return $connection;
    }

    /**
     * Remove/cancel a connection.
     */
    public static function destroy(int $connectionId, int $userId, ?string $expectedStatus = null): bool
    {
        return DB::transaction(function () use ($connectionId, $userId, $expectedStatus): bool {
            /** @var Connection|null $connection */
            $connection = Connection::query()
                ->where('id', $connectionId)
                ->where(fn (Builder $query) => $query
                    ->where('requester_id', $userId)
                    ->orWhere('receiver_id', $userId))
                ->lockForUpdate()
                ->first();

            if (! $connection) {
                return false;
            }

            if ($expectedStatus !== null) {
                $matchesStatus = $connection->status === $expectedStatus;
                $canCancelPending = $expectedStatus !== 'pending'
                    || $connection->requester_id === $userId;
                if (! $matchesStatus || ! $canCancelPending) {
                    throw new \UnexpectedValueException(__('api.connection_request_not_found_or_processed'));
                }
            }

            $connection->delete();

            return true;
        });
    }

    /**
     * Decline a received pending request as one serialized state transition.
     *
     * Returning the deleted row lets the controller notify only for the worker that
     * actually won the transition. A concurrent accept or decline must lock the same
     * row before it can decide what state it observed.
     *
     * @return array<string, mixed>|null
     */
    public static function decline(int $connectionId, int $userId): ?array
    {
        return DB::transaction(function () use ($connectionId, $userId): ?array {
            /** @var Connection|null $connection */
            $connection = Connection::query()
                ->where('id', $connectionId)
                ->lockForUpdate()
                ->first();

            if (! $connection) {
                return null;
            }

            if ($connection->receiver_id !== $userId || $connection->status !== 'pending') {
                throw new \RuntimeException(__('api.connection_not_pending'));
            }

            $existing = $connection->toArray();
            $connection->delete();

            return $existing;
        });
    }

    /**
     * Get a single connection by ID, verifying the user is a participant.
     */
    public static function getById(int $connectionId, int $userId): ?array
    {
        /** @var Connection|null $connection */
        $connection = Connection::query()
            ->with(['requester:id,first_name,last_name,profile_type,organization_name,avatar_url', 'receiver:id,first_name,last_name,profile_type,organization_name,avatar_url'])
            ->where('id', $connectionId)
            ->where(fn (Builder $q) => $q->where('requester_id', $userId)->orWhere('receiver_id', $userId))
            ->first();

        if (! $connection) {
            return null;
        }

        return $connection->toArray();
    }

    /**
     * Get pending connection request counts for a user.
     *
     * @return array{received: int, sent: int, total_friends: int}
     */
    public static function getPendingCounts(int $userId): array
    {
        $partner = self::shownPartner($userId);

        return [
            'received'      => self::listQuery($userId, 'pending_received', $partner)->count(),
            'sent'          => self::listQuery($userId, 'pending_sent', $partner)->count(),
            'total_friends' => self::listQuery($userId, 'accepted', $partner)->count(),
        ];
    }

    /**
     * The connections one of the lists holds. The list and its count are both
     * built here, so a tab that says 3 opens on 3 people.
     *
     * `$partner` limits the OTHER person of each connection. It is part of the
     * query and not a filter on the rows read, because a page whose rows were
     * all dropped afterwards arrived empty with `has_more` still true.
     *
     * @param \Closure(Builder): mixed $partner
     * @return Builder<Connection>
     */
    private static function listQuery(int $userId, string $status, \Closure $partner): Builder
    {
        $asked = fn (Builder $q) => $q->where('requester_id', $userId)->whereHas('receiver', $partner);
        $wasAsked = fn (Builder $q) => $q->where('receiver_id', $userId)->whereHas('requester', $partner);

        return match ($status) {
            'pending_sent' => $asked(Connection::query()->where('status', 'pending')),
            'pending', 'pending_received' => $wasAsked(Connection::query()->where('status', 'pending')),
            default => Connection::query()
                ->where('status', $status)
                ->where(fn (Builder $q) => $q->where($asked)->orWhere($wasAsked)),
        };
    }

    /**
     * Which other people a connection list shows: active, approved accounts, and
     * for staff any account. {@see formatConnectionRow()} stays as the last check
     * on each row.
     *
     * `$search` matches a name, or a place where the row shows it: a request
     * from a "connections only" member does not, so it must not be guessed by
     * searching for one. `$connected` says the list holds accepted connections.
     *
     * @return \Closure(Builder): mixed
     */
    private static function shownPartner(int $userId, string $search = '', bool $connected = false): \Closure
    {
        $anyAccount = MemberProfileVisibility::viewerReviewsRegistrations($userId);
        // Matching on a surname is not showing it: rows are still named by the E-122 rule.
        $bySurname = NameAudience::mayFindBySurname();
        $seesEveryPlace = $search !== '' && ($connected || MemberProfileVisibility::viewerIsAdmin($userId));
        $like = '%' . addcslashes($search, '\\%_') . '%';

        return static function (Builder $person) use ($anyAccount, $bySurname, $seesEveryPlace, $search, $like): void {
            if (! $anyAccount) {
                $person->where('users.status', 'active')->where('users.is_approved', 1);
            }
            if ($search === '') {
                return;
            }
            $person->where(static function (Builder $name) use ($bySurname, $seesEveryPlace, $like): void {
                // An organisation is found by its own name only: its first and
                // last name are those of a contact person nobody is shown. One
                // that gave no name is listed by its first name, so found by it.
                $name->where(static fn (Builder $org) => $org
                    ->where('users.profile_type', UserDisplayName::ORGANISATION)
                    ->where('users.organization_name', 'LIKE', $like))
                    ->orWhere(static fn (Builder $member) => $member
                        ->whereRaw(
                            "NOT (COALESCE(users.profile_type, '') = ? AND TRIM(COALESCE(users.organization_name, '')) <> '')",
                            [UserDisplayName::ORGANISATION]
                        )
                        ->where(static function (Builder $words) use ($bySurname, $like): void {
                            $words->where('users.first_name', 'LIKE', $like);
                            if ($bySurname) {
                                $words->orWhereRaw("CONCAT_WS(' ', users.first_name, users.last_name) LIKE ?", [$like]);
                            }
                        }))
                    ->orWhere(static function (Builder $place) use ($seesEveryPlace, $like): void {
                        $place->where('users.location', 'LIKE', $like);
                        if (! $seesEveryPlace) {
                            $place->whereRaw("COALESCE(users.privacy_profile, 'public') <> 'connections'");
                        }
                    });
            });
        };
    }

    /**
     * Get connection status between two users.
     *
     * @return array{status: string, connection_id: int|null, direction: string|null}
     */
    public static function getStatus(int $userId, int $otherUserId): array
    {
        /** @var Connection|null $connection */
        $connection = Connection::query()
            ->where(function (Builder $q) use ($userId, $otherUserId) {
                $q->where(function (Builder $q2) use ($userId, $otherUserId) {
                    $q2->where('requester_id', $userId)->where('receiver_id', $otherUserId);
                })->orWhere(function (Builder $q2) use ($userId, $otherUserId) {
                    $q2->where('requester_id', $otherUserId)->where('receiver_id', $userId);
                });
            })
            ->first();

        if (! $connection) {
            return ['status' => 'none', 'connection_id' => null, 'direction' => null];
        }

        $direction = null;
        $status = $connection->status;

        if ($status === 'pending') {
            $direction = ($connection->requester_id === $userId) ? 'sent' : 'received';
            $status = "pending_{$direction}";
        } elseif ($status === 'accepted') {
            $status = 'connected';
        }

        return [
            'status'        => $status,
            'connection_id' => $connection->id,
            'direction'     => $direction,
        ];
    }

    /**
     * Send a connection request.
     *
     * Accepts either (int $requesterId, int $receiverId) returning bool,
     * or (int $requesterId, array $data) returning array (legacy).
     *
     * @param int       $requesterId Requesting user
     * @param int|array $receiverIdOrData Receiver user ID (int) or data array with 'user_id'
     * @return bool|array
     */
    public static function sendRequest(int $requesterId, int|array $receiverIdOrData): bool|array
    {
        // New signature: sendRequest(int, int) -> bool
        if (is_int($receiverIdOrData)) {
            if ($requesterId === $receiverIdOrData) {
                return false;
            }
            try {
                self::request($requesterId, $receiverIdOrData);
                return true;
            } catch (\RuntimeException $e) {
                Log::warning('[ConnectionService] sendRequest failed: ' . $e->getMessage());
                return false;
            }
        }

        // Legacy signature: sendRequest(int, array) -> array
        $data = $receiverIdOrData;
        $receiverId = (int) ($data['user_id'] ?? 0);

        if (! $receiverId) {
            throw new \RuntimeException(__('api.user_id_required'));
        }

        $connection = self::request($requesterId, $receiverId);

        $status = self::getStatus($requesterId, $receiverId);

        return [
            'status'        => $status['status'],
            'connection_id' => $status['connection_id'],
            'message'       => $status['status'] === 'connected'
                ? 'Connection accepted (they had already sent you a request)'
                : 'Connection request sent',
        ];
    }

    /**
     * Delete a connection (alias for destroy, used by controller).
     */
    public static function delete(int $connectionId, int $userId, ?string $expectedStatus = null): bool
    {
        return self::destroy($connectionId, $userId, $expectedStatus);
    }

    /**
     * Get connections for a user with filtering.
     *
     * Supports status filters: 'accepted', 'pending_sent', 'pending_received',
     * and 'search' for part of the other person's name or place.
     *
     * @return array{items: array, cursor: string|null, has_more: bool}
     */
    public static function getConnections(int $userId, array $filters = []): array
    {
        $limit = min((int) ($filters['limit'] ?? 20), 100);
        $status = $filters['status'] ?? 'accepted';
        $cursor = $filters['cursor'] ?? null;
        $search = mb_substr(trim((string) ($filters['search'] ?? '')), 0, 100);

        $query = self::listQuery($userId, (string) $status, self::shownPartner($userId, $search, $status === 'accepted'))
            ->with([
                'requester:id,name,first_name,last_name,avatar_url,organization_name,profile_type,location,bio,privacy_profile,status,is_approved',
                'receiver:id,name,first_name,last_name,avatar_url,organization_name,profile_type,location,bio,privacy_profile,status,is_approved',
            ]);

        // Requests by when they were made; connections by when they were accepted, so that
        // somebody who said yes today to a request from spring is at the top.
        $connected = $status === 'accepted';
        if ($cursor !== null) {
            $after = base64_decode((string) $cursor, true);
            if ($after !== false && $connected && preg_match('/^([0-9: -]{19})\|(\d+)$/', $after, $parts) === 1) {
                $query->whereRaw('(' . self::CONNECTED_AT . ' < ? OR (' . self::CONNECTED_AT . ' = ? AND connections.id < ?))', [$parts[1], $parts[1], (int) $parts[2]]);
            } elseif ($after !== false) {
                $query->where('id', '<', (int) $after);
            }
        }
        if ($connected) {
            $query->orderByRaw(self::CONNECTED_AT . ' DESC');
        }
        $query->orderByDesc('id');

        $items = $query->limit($limit + 1)->get();
        $hasMore = $items->count() > $limit;
        if ($hasMore) {
            $items->pop();
        }
        $last = $items->last();

        $viewerIsAdmin = MemberProfileVisibility::viewerIsAdmin($userId);
        $viewerSeesSurnames = MemberProfileVisibility::viewerSeesSurnames($userId);
        $result = $items->map(fn (Connection $conn) => self::formatConnectionRow($conn, $userId, $viewerIsAdmin, $viewerSeesSurnames))
            ->filter(fn ($d) => $d['user'] !== null)->values()->all(); // drop deleted-account partners (frontend contract: user is non-null)

        return [
            'items'    => array_values($result),
            'cursor'   => $hasMore && $last !== null
                ? base64_encode($connected ? self::connectedAt($last) . '|' . $last->id : (string) $last->id)
                : null,
            'has_more' => $hasMore,
        ];
    }

    /** The day two members connected: a row changes once, when the request is accepted. Older rows have no date for it. */
    private const CONNECTED_AT = "COALESCE(connections.updated_at, connections.created_at, '1970-01-01 00:00:00')";

    /** {@see self::CONNECTED_AT} of a row already read, as the database writes it. */
    private static function connectedAt(Connection $connection): string
    {
        return (string) ($connection->getRawOriginal('updated_at')
            ?? $connection->getRawOriginal('created_at')
            ?? '1970-01-01 00:00:00');
    }

    /**
     * One connection row as the viewing member may see it.
     *
     * F-083 (E-027): the raw models were serialised, so a member who merely
     * SENT a request got the recipient's surname, bio, location and
     * last-active time whatever the recipient's privacy setting. Now:
     *   - the other member's bio and location follow their privacy_profile
     *     (an accepted connection satisfies "connections only"; a pending
     *     request does not);
     *   - surnames are for administrators only (F-084 — the rule the profile
     *     and directory already apply);
     *   - last-active time is not returned (no client reads it here).
     * The nested requester/receiver objects are dropped; clients read the
     * `user` / `partner` alias, and the ids stay on the row.
     *
     * @return array<string, mixed>
     */
    private static function formatConnectionRow(Connection $conn, int $viewerId, bool $viewerIsAdmin, bool $viewerSeesSurnames): array
    {
        $data = $conn->toArray();
        unset($data['requester'], $data['receiver']);

        /** @var User|null $partner */
        $partner = (int) $conn->requester_id === $viewerId ? $conn->receiver : $conn->requester;
        $shaped = null;

        if ($partner !== null && ($partner->status !== 'active' || ! $partner->is_approved)
            && ! MemberProfileVisibility::viewerReviewsRegistrations($viewerId)) {
            // The rule shownPartner() counts by. What a private profile hides is decided below.
            $partner = null;
        }

        if ($partner !== null) {
            $shaped = $partner->toArray();
            unset($shaped['last_active_at'], $shaped['privacy_profile'], $shaped['status'], $shaped['is_approved']);

            // Same rule as MemberProfileVisibility::canView() for a signed-in
            // viewer, read from the loaded row: "public" and "members" are
            // open; "connections" needs this connection to be accepted.
            $privacy = (string) ($partner->privacy_profile ?? 'public');
            $mayViewProfile = $viewerIsAdmin
                || $privacy !== 'connections'
                || $conn->status === 'accepted';
            if (! $mayViewProfile) {
                $shaped['bio'] = null;
                $shaped['tagline'] = null; // the accessor falls back to a bio excerpt
                $shaped['location'] = null;
            }

            // E-122: the surname is for staff of the community (brokers too);
            // the private-profile rule above stays with administrators.
            if (! $viewerSeesSurnames) {
                $shaped = MemberProfileVisibility::withoutSurname($shaped);
            }
        }

        $data['partner'] = $shaped;
        $data['user'] = $shaped;               // Alias: frontend expects 'user'
        $data['connection_id'] = $conn->id;    // Alias: frontend expects 'connection_id'

        return $data;
    }

    /**
     * Accept a pending connection request (returns bool).
     */
    public static function acceptRequest(int $connectionId, int $userId): bool
    {
        try {
            self::accept($connectionId, $userId);
            return true;
        } catch (\Throwable $e) {
            Log::warning('[ConnectionService] acceptRequest failed', ['connection_id' => $connectionId, 'error' => $e->getMessage()]);
            return false;
        }
    }

    /**
     * Reject a pending connection request (deletes it).
     */
    public static function rejectRequest(int $connectionId, int $userId): bool
    {
        /** @var Connection|null $connection */
        $connection = Connection::query()
            ->where('id', $connectionId)
            ->where('receiver_id', $userId)
            ->where('status', 'pending')
            ->first();

        if (! $connection) {
            return false;
        }

        $connection->delete();
        return true;
    }

    /**
     * Remove an existing connection (alias for destroy).
     */
    public static function removeConnection(int $connectionId, int $userId): bool
    {
        return self::destroy($connectionId, $userId);
    }
}
