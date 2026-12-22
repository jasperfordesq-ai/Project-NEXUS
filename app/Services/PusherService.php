<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use App\Enums\GroupStatus;
use GuzzleHttp\Client as HttpClient;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Pusher\ApiErrorException;
use Pusher\Pusher;

/**
 * PusherService — Pusher realtime channel management and authentication.
 *
 * Wraps the Pusher PHP SDK (pusher/pusher-php-server ^7.2) for channel auth,
 * user/presence channel naming, and configuration access.
 *
 * Reads config from `config/broadcasting.php` (PUSHER_KEY, PUSHER_SECRET,
 * PUSHER_APP_ID, PUSHER_CLUSTER env vars). Gracefully no-ops when unconfigured.
 *
 * Self-contained native Laravel implementation — no legacy delegation.
 */
class PusherService
{
    /** Set while Pusher is not answering, so calls are skipped. Platform-wide: one provider. */
    private const PAUSE_KEY = 'pusher:paused_after_failure';

    /** Cached Pusher SDK instance. */
    private static ?Pusher $instance = null;

    public function __construct()
    {
    }

    /**
     * Get or create the Pusher SDK instance.
     *
     * Returns null if Pusher is not configured (missing key/secret/app_id).
     */
    public static function getInstance(): ?Pusher
    {
        if (self::$instance !== null) {
            return self::$instance;
        }

        $key = config('broadcasting.connections.pusher.key', '');
        $secret = config('broadcasting.connections.pusher.secret', '');
        $appId = config('broadcasting.connections.pusher.app_id', '');

        if (empty($key) || empty($secret) || empty($appId)) {
            return null;
        }

        try {
            self::$instance = new Pusher($key, $secret, $appId, self::sdkOptions(), self::httpClient());

            return self::$instance;
        } catch (\Throwable $e) {
            Log::error('PusherService: Failed to create Pusher instance', [
                'error' => $e->getMessage(),
            ]);
            return null;
        }
    }

    /**
     * The HTTP client every directly built Pusher instance must be given.
     *
     * Use it together with sdkOptions(): the SDK sends its own total time limit
     * (30 seconds unless told otherwise) with every call, overriding the client's,
     * and it has no connect limit at all. Without both, the member's request is
     * held for 30 seconds when Pusher goes silent.
     */
    public static function httpClient(): HttpClient
    {
        return new HttpClient(array_merge(
            ['connect_timeout' => 1, 'timeout' => 2],
            (array) config('broadcasting.connections.pusher.client_options', []),
        ));
    }

    /** SDK options from config, always with a short total time limit. */
    public static function sdkOptions(): array
    {
        return (array) config('broadcasting.connections.pusher.options', [])
            + ['timeout' => (float) config('broadcasting.connections.pusher.client_options.timeout', 2)];
    }

    /**
     * True for a short while after a call that got no answer. Callers skip the
     * send: live updates are best effort, the saved record is not affected.
     */
    public static function isPaused(): bool
    {
        try {
            return (bool) Cache::get(self::PAUSE_KEY, false);
        } catch (\Throwable $e) {
            return false; // no cache: send, the time limits still apply
        }
    }

    /**
     * Start the pause if this failure means Pusher could not be reached.
     *
     * The SDK reports an unreachable or silent server as an ApiErrorException
     * without a status code. An answer such as 413 is about one event only and
     * must not stop the others.
     */
    public static function noteFailure(\Throwable $e): void
    {
        $seconds = (int) config('broadcasting.connections.pusher.pause_after_failure_seconds', 30);
        if ($seconds <= 0 || !$e instanceof ApiErrorException || $e->getCode() !== 0) {
            return;
        }

        try {
            Cache::put(self::PAUSE_KEY, true, $seconds);
        } catch (\Throwable $ignored) {
            // The pause is an optimisation; the time limits still apply.
        }
    }

    /**
     * Get Pusher configuration array (safe for internal use — includes secret).
     */
    public function getConfig(): array
    {
        return [
            'key' => config('broadcasting.connections.pusher.key', ''),
            'secret' => config('broadcasting.connections.pusher.secret', ''),
            'app_id' => config('broadcasting.connections.pusher.app_id', ''),
            'cluster' => config('broadcasting.connections.pusher.options.cluster', 'eu'),
            'encrypted' => true,
            'useTLS' => true,
        ];
    }

    /**
     * Get the Pusher public (app) key for frontend clients.
     */
    public function getPublicKey(): string
    {
        return config('broadcasting.connections.pusher.key', '');
    }

    /**
     * Get the Pusher cluster identifier.
     */
    public function getCluster(): string
    {
        return config('broadcasting.connections.pusher.options.cluster', 'eu');
    }

    /**
     * Check whether Pusher is configured with valid credentials.
     */
    public function isConfigured(): bool
    {
        return !empty(config('broadcasting.connections.pusher.key'))
            && !empty(config('broadcasting.connections.pusher.secret'))
            && !empty(config('broadcasting.connections.pusher.app_id'));
    }

    /**
     * Get the private channel name for a specific user.
     *
     * Convention: private-tenant.{tenantId}.user.{userId}
     * Must match the React frontend PusherContext subscription format.
     *
     * Static because callers (GamificationRealtimeService, etc.) use it in
     * static context. Instance-style ($service->getUserChannel()) still works
     * via late-static-binding.
     */
    public static function getUserChannel(int $userId): string
    {
        $tenantId = \App\Core\TenantContext::getId();
        return "private-tenant.{$tenantId}.user.{$userId}";
    }

    /**
     * Broadcast an event to a Pusher channel. No-op if Pusher is not
     * configured. Safe to call from any request / job context — any SDK
     * failure is logged and swallowed so the caller's flow isn't broken
     * by a transient broadcast fault.
     *
     * Added to close the gap where GamificationRealtimeService (and other
     * realtime services) called PusherService::trigger() expecting a
     * static helper that didn't exist — every gamification event was
     * throwing "Call to undefined method" at runtime.
     */
    public static function trigger(string $channel, string $event, array $data): bool
    {
        $pusher = self::getInstance();
        if (!$pusher || self::isPaused()) {
            return false;
        }
        try {
            $pusher->trigger($channel, $event, $data);
            return true;
        } catch (\Throwable $e) {
            self::noteFailure($e);
            Log::warning('PusherService::trigger failed', [
                'channel' => $channel,
                'event' => $event,
                'error' => $e->getMessage(),
            ]);
            return false;
        }
    }

    /**
     * Get the presence channel name for the current tenant.
     *
     * Convention: presence-tenant.{tenantId}
     */
    public function getPresenceChannel(): string
    {
        $tenantId = \App\Core\TenantContext::getId();
        return "presence-tenant.{$tenantId}";
    }

    /**
     * Authenticate a private channel subscription.
     *
     * Validates the user is allowed to subscribe to the channel, then returns
     * the Pusher auth JSON string.
     *
     * Private channel naming convention:
     *   - private-user.{userId} — only the owning user
     *   - private-tenant.{tenantId}.* — any user in that tenant
     *
     * @return string|null Pusher auth JSON string, or null if forbidden.
     */
    public function authPrivateChannel(string $channelName, string $socketId, int $userId): ?string
    {
        $pusher = self::getInstance();
        if ($pusher === null) {
            return null;
        }

        // Validate channel access
        if (!$this->canAccessPrivateChannel($channelName, $userId)) {
            return null;
        }

        try {
            // authorizeChannel() returns a JSON string directly
            return $pusher->authorizeChannel($channelName, $socketId);
        } catch (\Throwable $e) {
            Log::error('PusherService::authPrivateChannel failed', [
                'channel' => $channelName,
                'error' => $e->getMessage(),
            ]);
            return null;
        }
    }

    /**
     * Authenticate a presence channel subscription.
     *
     * Returns the Pusher auth JSON string with user data attached.
     *
     * @return string|null Pusher auth JSON string, or null if forbidden.
     */
    public function authPresenceChannel(string $channelName, string $socketId, int $userId, array $userInfo = []): ?string
    {
        $pusher = self::getInstance();
        if ($pusher === null) {
            return null;
        }

        // Tenant gate: presence channel names are `presence-tenant.{T}.*`.
        // Without this check a user in tenant A could subscribe to the
        // presence channel of tenant B and enumerate its active members.
        if (preg_match('/^presence-tenant\.(\d+)\b/', $channelName, $m)) {
            $channelTenantId = (int) $m[1];
            $currentTenantId = \App\Core\TenantContext::getId();
            if ($channelTenantId !== $currentTenantId) {
                return null;
            }
        }

        try {
            // authorizePresenceChannel() takes user_info directly and returns JSON string
            return $pusher->authorizePresenceChannel(
                $channelName,
                $socketId,
                (string) $userId,
                $userInfo ?: ['id' => $userId]
            );
        } catch (\Throwable $e) {
            Log::error('PusherService::authPresenceChannel failed', [
                'channel' => $channelName,
                'error' => $e->getMessage(),
            ]);
            return null;
        }
    }

    // =========================================================================
    // Internal helpers
    // =========================================================================

    /**
     * Check if a user can access a private channel.
     *
     * Access rules:
     *   - private-user.{N} — only user N
     *   - private-tenant.{T}.user.{N} — only user N in tenant T
     *   - private-tenant.{T}.chat.{A}-{B} — only users A or B in tenant T
     *   - private-tenant.{T}.feed — any user in tenant T
     *   - private-tenant.{T}.presence — any user in tenant T
     *   - private-tenant.{T}.conversation.* — any user in tenant T (further checked by Broadcast::channel())
     *   - private-tenant.{T}.group.* — any user in tenant T (further checked by Broadcast::channel())
     */
    private function canAccessPrivateChannel(string $channelName, int $userId): bool
    {
        // User channel: private-user.{userId}
        if (preg_match('/^private-user\.(\d+)$/', $channelName, $matches)) {
            return (int) $matches[1] === $userId;
        }

        // Tenant-scoped channels: verify tenant membership first
        if (preg_match('/^private-tenant\.(\d+)\.(.+)$/', $channelName, $matches)) {
            $channelTenantId = (int) $matches[1];
            $currentTenantId = \App\Core\TenantContext::getId();
            if ($channelTenantId !== $currentTenantId) {
                return false;
            }

            $suffix = $matches[2];

            // User-specific channel: user.{N} — only that user
            if (preg_match('/^user\.(\d+)$/', $suffix, $userMatch)) {
                return (int) $userMatch[1] === $userId;
            }

            // Chat channel: chat.{A}-{B} — only participants A or B
            // This prevents eavesdropping on private conversations
            if (preg_match('/^chat\.(\d+)-(\d+)$/', $suffix, $chatMatch)) {
                $userA = (int) $chatMatch[1];
                $userB = (int) $chatMatch[2];
                return $userId === $userA || $userId === $userB;
            }

            // Tenant-wide channels (feed, presence): any authenticated tenant member
            if (in_array($suffix, ['feed', 'presence'], true)) {
                return true;
            }

            if (preg_match('/^conversation\.(\d+)$/', $suffix, $conversationMatch)) {
                return $this->isConversationParticipant((int) $conversationMatch[1], $userId, $channelTenantId);
            }

            if (preg_match('/^group\.(\d+)(?:\.|$)/', $suffix, $groupMatch)) {
                return $this->isActiveGroupMember((int) $groupMatch[1], $userId, $channelTenantId);
            }

            return false;
        }

        // Unknown channel pattern — deny by default
        return false;
    }

    private function isConversationParticipant(int $conversationId, int $userId, int $tenantId): bool
    {
        return DB::table('conversation_participants')
            ->where('tenant_id', $tenantId)
            ->where('conversation_id', $conversationId)
            ->where('user_id', $userId)
            ->exists();
    }

    private function isActiveGroupMember(int $groupId, int $userId, int $tenantId): bool
    {
        return DB::table('group_members as gm')
            ->join('groups as g', 'g.id', '=', 'gm.group_id')
            ->where('g.tenant_id', $tenantId)
            ->where('g.status', GroupStatus::Active->value)
            ->where('gm.tenant_id', $tenantId)
            ->where('gm.group_id', $groupId)
            ->where('gm.user_id', $userId)
            ->where('gm.status', 'active')
            ->exists();
    }
}
