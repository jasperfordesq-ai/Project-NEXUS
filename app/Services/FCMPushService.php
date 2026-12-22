<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use App\I18n\LocaleContext;
use App\Jobs\CheckExpoPushReceipts;
use App\Support\Billing\BillingLock;
use App\Support\Push\ClosedAccounts;
use App\Support\Push\PushCopy;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use App\Core\TenantContext;

/**
 * FCMPushService — Firebase Cloud Messaging push notification service.
 *
 * Sends push notifications to Android/iOS devices via FCM HTTP v1 API.
 * Manages device token registration in the `fcm_device_tokens` table.
 *
 * Configuration:
 *   - FCM_SERVER_KEY env var (legacy HTTP API fallback)
 *   - FIREBASE_SERVICE_ACCOUNT_PATH env var or firebase-service-account.json file (HTTP v1 API)
 *   - FIREBASE_PROJECT_ID env var
 *
 * Gracefully no-ops when unconfigured — never throws on missing credentials.
 *
 * Self-contained native Laravel implementation — no legacy delegation.
 */
class FCMPushService
{
    /** FCM HTTP v1 API endpoint template. */
    private const FCM_V1_URL = 'https://fcm.googleapis.com/v1/projects/%s/messages:send';

    /** Legacy FCM HTTP API endpoint. */
    private const FCM_LEGACY_URL = 'https://fcm.googleapis.com/fcm/send';

    /** Expo Push API endpoint for Expo-managed Android/iOS tokens. */
    private const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';

    /** Expo accepts at most 100 messages in one send request. */
    private const EXPO_PUSH_BATCH_SIZE = 100;

    /** Cached OAuth2 access token for HTTP v1 API. */
    private static ?string $accessToken = null;

    /** Cached access token expiry timestamp. */
    private static ?int $tokenExpiry = null;

    public function __construct()
    {
    }

    /**
     * Send a push notification to a single user's registered devices.
     *
     * @return array{sent: int, failed: int, errors: string[]}
     */
    public static function sendToUser(int $userId, string $title, string $body, array $data = [], array $context = []): array
    {
        // A community paused for non-payment sends nothing to its members.
        if (BillingLock::isLockedFailOpen((int) TenantContext::getId(), 'FCMPushService')) {
            return ['sent' => 0, 'failed' => 0, 'errors' => [], 'suppressed' => true];
        }

        // Honour the user's push_enabled preference. Default true so legacy
        // users with no JSON pref still receive notifications until they
        // explicitly opt out. Best-effort — pref-lookup failures don't block.
        $allowPreview = false;
        try {
            $prefs = \App\Models\User::getNotificationPreferences($userId);
            if (!(bool) ($prefs['push_enabled'] ?? true)) {
                return ['sent' => 0, 'failed' => 0, 'errors' => []];
            }
            // Message text is the one private value that can reach a lock screen.
            // It travels only when THIS member switched on push_show_message_preview
            // (default off); a failed lookup keeps it off.
            $allowPreview = (bool) ($prefs['push_show_message_preview'] ?? false);
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::debug('FCMPushService: pref lookup failed: ' . $e->getMessage());
        }
        if (!$allowPreview) {
            unset($context['preview']);
        }
        // Badge counts are deliberately not set here: a message-only count would be
        // wrong on every non-message push, and the app already syncs its badge from
        // /api/v2/notifications/counts.

        $tenantId = TenantContext::getId();
        if (ClosedAccounts::among([$userId], (int) $tenantId) !== []) {
            return ['sent' => 0, 'failed' => 0, 'errors' => []];
        }

        $tokens = DB::table('fcm_device_tokens')
            ->where('user_id', $userId)
            ->where('tenant_id', $tenantId)
            ->pluck('token')
            ->toArray();

        if (empty($tokens)) {
            return ['sent' => 0, 'failed' => 0, 'errors' => []];
        }

        $preferredLocale = self::preferredLocaleForUser($userId, $tenantId);

        return LocaleContext::withLocale(
            $preferredLocale ?? (string) config('app.locale', 'en'),
            fn (): array => self::sendToTokens($tokens, $title, $body, $data, $context),
        );
    }

    /**
     * Send a push notification to multiple users' registered devices.
     *
     * @return array{sent: int, failed: int, errors: string[]}
     */
    public static function sendToUsers(array $userIds, string $title, string $body, array $data = [], array $context = []): array
    {
        // A community paused for non-payment sends nothing to its members.
        if (BillingLock::isLockedFailOpen((int) TenantContext::getId(), 'FCMPushService')) {
            return ['sent' => 0, 'failed' => 0, 'errors' => [], 'suppressed' => true];
        }

        if (empty($userIds)) {
            return ['sent' => 0, 'failed' => 0, 'errors' => []];
        }
        // A batch cannot honour each recipient's preview preference, so message
        // text never travels on this path.
        unset($context['preview']);

        $tenantId = TenantContext::getId();
        $userIds = array_map('intval', array_values($userIds));
        $userIds = array_values(array_diff($userIds, ClosedAccounts::among($userIds, (int) $tenantId)));
        $tokenGroups = self::tokensGroupedByRecipientLocale($userIds, $tenantId);
        if ($tokenGroups === []) {
            return ['sent' => 0, 'failed' => 0, 'errors' => []];
        }

        $combined = ['sent' => 0, 'failed' => 0, 'errors' => []];
        foreach ($tokenGroups as $locale => $tokens) {
            $result = LocaleContext::withLocale(
                $locale !== '' ? $locale : (string) config('app.locale', 'en'),
                fn (): array => self::sendToTokens($tokens, $title, $body, $data, $context),
            );
            $combined['sent'] += $result['sent'];
            $combined['failed'] += $result['failed'];
            array_push($combined['errors'], ...$result['errors']);
            if (!empty($result['suppressed'])) {
                $combined['suppressed'] = true;
            }
        }

        return $combined;
    }

    /**
     * Check whether FCM is configured (either v1 service account or legacy server key).
     */
    public function isConfigured(): bool
    {
        return self::isConfiguredStatic();
    }

    /**
     * Register a device token for push notifications.
     *
     * The `token` column is unique platform-wide (one row per app install). A
     * device that is handed to a new person legitimately re-registers the same
     * token, so re-pointing it to another user within the SAME tenant is allowed.
     * A token already bound to a DIFFERENT tenant is never silently reassigned —
     * that would let a leaked token be captured across communities and redirect
     * (or deny) the original owner's notifications (F-197). Cross-tenant
     * re-registration is refused rather than repointed.
     */
    public function registerDevice(int $userId, string $token, string $platform = 'android'): bool
    {
        try {
            $tenantId = TenantContext::getId();

            // Two attempts: the phone app can send two registrations at the same
            // moment. If the other request inserts between our read and our
            // insert, the unique key refuses ours; read again once and apply the
            // same rules to the row it created (Sentry NEXUS-PHP-77).
            for ($attempt = 1; ; $attempt++) {
                $existing = DB::table('fcm_device_tokens')
                    ->where('token', $token)
                    ->first(['id', 'user_id', 'tenant_id']);

                if ($existing !== null) {
                    if ((int) $existing->tenant_id !== (int) $tenantId) {
                        Log::warning('FCMPushService::registerDevice cross-tenant reassignment refused', [
                            'requesting_tenant' => (int) $tenantId,
                            'existing_tenant' => (int) $existing->tenant_id,
                        ]);
                        return false;
                    }

                    DB::table('fcm_device_tokens')
                        ->where('id', (int) $existing->id)
                        ->update([
                            'user_id' => $userId,
                            'tenant_id' => $tenantId,
                            'platform' => $platform,
                            'updated_at' => now(),
                        ]);

                    return true;
                }

                try {
                    DB::table('fcm_device_tokens')->insert([
                        'user_id' => $userId,
                        'tenant_id' => $tenantId,
                        'token' => $token,
                        'platform' => $platform,
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);
                } catch (UniqueConstraintViolationException $race) {
                    if ($attempt >= 2) {
                        throw $race;
                    }
                    continue;
                }

                return true;
            }
        } catch (\Throwable $e) {
            // Anything else (or a second duplicate in a row) is reported; the
            // unique key keeps the row single and no owner is silently overwritten.
            Log::error('FCMPushService::registerDevice failed', [
                'user_id' => $userId,
                'error' => $e->getMessage(),
            ]);
            return false;
        }
    }

    /**
     * Unregister (delete) a device token.
     *
     * Always scoped to the current tenant to prevent cross-tenant token deletion.
     * When userId is provided, also verifies the token belongs to that user
     * (prevents one user from removing another user's push registration).
     */
    public function unregisterDevice(string $token, ?int $userId = null): bool
    {
        try {
            $tenantId = TenantContext::getId();

            $query = DB::table('fcm_device_tokens')
                ->where('token', $token)
                ->where('tenant_id', $tenantId); // CRITICAL: scope to current tenant

            if ($userId !== null) {
                $query->where('user_id', $userId);
            }

            $deleted = $query->delete();

            return $deleted > 0;
        } catch (\Throwable $e) {
            Log::error('FCMPushService::unregisterDevice failed', [
                'error' => $e->getMessage(),
            ]);
            return false;
        }
    }

    /**
     * Ensure the fcm_device_tokens table exists.
     *
     * Called defensively before registration. Uses Schema check for safety.
     */
    public function ensureTableExists(): void
    {
        // The table is part of the core schema — this is a no-op safety check.
        // If the table somehow doesn't exist, the INSERT will fail with a clear error.
        // We don't create tables at runtime — that's what migrations are for.
    }

    // =========================================================================
    // Internal helpers
    // =========================================================================

    private static function preferredLocaleForUser(int $userId, int $tenantId): ?string
    {
        try {
            $locale = DB::table('users')
                ->where('id', $userId)
                ->where('tenant_id', $tenantId)
                ->value('preferred_language');

            return is_string($locale) && trim($locale) !== '' ? trim($locale) : null;
        } catch (\Throwable $e) {
            Log::debug('FCMPushService: preferred-locale lookup failed: ' . $e->getMessage());
            return null;
        }
    }

    /**
     * @param list<int> $userIds
     * @return array<string,list<string>>
     */
    private static function tokensGroupedByRecipientLocale(array $userIds, int $tenantId): array
    {
        $rows = DB::table('fcm_device_tokens as device_tokens')
            ->join('users', function ($join): void {
                $join->on('users.id', '=', 'device_tokens.user_id')
                    ->on('users.tenant_id', '=', 'device_tokens.tenant_id');
            })
            ->where('device_tokens.tenant_id', $tenantId)
            ->whereIn('device_tokens.user_id', $userIds)
            ->get(['device_tokens.token', 'users.preferred_language', 'users.notification_preferences']);

        $groups = [];
        foreach ($rows as $row) {
            if (!self::recipientPushEnabled($row->notification_preferences ?? null)) {
                continue;
            }
            $token = is_string($row->token ?? null) ? trim($row->token) : '';
            if ($token === '') {
                continue;
            }
            $locale = is_string($row->preferred_language ?? null)
                ? trim($row->preferred_language)
                : '';
            $groups[$locale][] = $token;
        }

        return $groups;
    }

    private static function recipientPushEnabled(mixed $rawPreferences): bool
    {
        $preferences = is_array($rawPreferences)
            ? $rawPreferences
            : json_decode((string) $rawPreferences, true);

        return !is_array($preferences) || (bool) ($preferences['push_enabled'] ?? true);
    }

    /**
     * Static configuration check.
     */
    private static function isConfiguredStatic(): bool
    {
        // Check for HTTP v1 API (service account file)
        $saPath = config('services.fcm.service_account_path', base_path('firebase-service-account.json'));
        if (file_exists($saPath)) {
            return true;
        }

        // Check for legacy server key
        if (!empty(config('services.fcm.server_key'))) {
            return true;
        }

        return false;
    }

    /**
     * Send push notifications to a list of device tokens.
     *
     * Tries HTTP v1 API first, falls back to legacy HTTP API.
     *
     * @return array{sent: int, failed: int, errors: string[]}
     */
    private static function sendToTokens(array $tokens, string $title, string $body, array $data, array $context = []): array
    {
        if (self::shouldSuppressNativePush($data)) {
            // `suppressed` lets a caller tell "kept off phones by policy" from
            // "no device registered" — EmergencyAlertService records it.
            return ['sent' => 0, 'failed' => 0, 'errors' => [], 'suppressed' => true];
        }
        $highPriority = self::shouldUseHighPriority($data);
        $ttlSeconds = $highPriority ? 900 : 86400;
        [$title, $body, $data] = self::lockScreenSafePresentation($title, $body, $data, $context);
        $type = is_string($data['type'] ?? null) ? $data['type'] : '';
        $channelId = PushCopy::channelFor($type, $highPriority);
        // Prompt delivery (and an Android heads-up) for messages and reminders too,
        // not only emergencies; the iOS interruption level stays emergency-only.
        $promptDelivery = $highPriority || PushCopy::isTimeSensitive($type);
        // Repeated pushes from one conversation replace each other instead of
        // stacking. Already validated by PushCopy::sanitiseContext().
        $threadId = is_string($data['thread_id'] ?? null) ? $data['thread_id'] : null;

        $sent = 0;
        $failed = 0;
        $errors = [];
        $expoTokens = [];
        $nativeTokens = [];

        foreach ($tokens as $token) {
            if (self::isExpoPushToken((string) $token)) {
                $expoTokens[] = (string) $token;
            } else {
                $nativeTokens[] = (string) $token;
            }
        }

        if (!empty($expoTokens)) {
            $expoResult = self::sendToExpoTokens($expoTokens, $title, $body, $data, $highPriority);
            $sent += $expoResult['sent'];
            $failed += $expoResult['failed'];
            $errors = array_merge($errors, $expoResult['errors']);
        }

        if (empty($nativeTokens)) {
            return ['sent' => $sent, 'failed' => $failed, 'errors' => $errors];
        }

        $tokens = $nativeTokens;

        if (!self::isConfiguredStatic()) {
            return [
                'sent' => $sent,
                'failed' => $failed + count($tokens),
                'errors' => array_merge($errors, ['FCM not configured']),
            ];
        }

        // Try HTTP v1 API first
        $projectId = self::getProjectId();
        $accessToken = $projectId ? self::getAccessToken() : null;

        if ($projectId && $accessToken) {
            $url = sprintf(self::FCM_V1_URL, $projectId);

            foreach ($tokens as $token) {
                try {
                    $message = [
                        'message' => [
                            'token' => $token,
                            'notification' => [
                                'title' => $title,
                                'body' => $body,
                            ],
                        ],
                    ];

                    if (!empty($data)) {
                        // FCM data values must be strings
                        $message['message']['data'] = array_map('strval', $data);
                    }
                    $message['message']['android'] = [
                        'ttl' => $ttlSeconds . 's',
                        'notification' => [
                            'channel_id' => $channelId,
                        ],
                    ];
                    $message['message']['apns'] = [
                        'headers' => self::apnsHeadersForDelivery($highPriority, $ttlSeconds),
                    ];
                    if ($threadId !== null) {
                        $message['message']['android']['notification']['tag'] = $threadId;
                        $message['message']['apns']['headers']['apns-collapse-id'] = $threadId;
                        $message['message']['apns']['payload'] = ['aps' => ['thread-id' => $threadId]];
                    }
                    if ($promptDelivery) {
                        $message['message']['android']['priority'] = 'HIGH';
                    }

                    $response = Http::withToken($accessToken)
                        ->timeout(10)
                        ->post($url, $message);

                    if ($response->successful()) {
                        $sent++;
                    } else {
                        $failed++;
                        $responseBody = $response->json();
                        $errorMsg = $responseBody['error']['message'] ?? $response->body();
                        $errorStatus = $responseBody['error']['status'] ?? '';
                        $errors[] = "Token {$token}: {$errorMsg}";

                        // Remove only tokens that FCM says are permanently dead.
                        // Authentication/project errors apply to our credentials,
                        // not the member's device, and must never erase valid tokens.
                        // FCM v1 dead-token signal used here:
                        //   - 404/UNREGISTERED — token permanently invalid
                        //     (app uninstalled or token refreshed). A generic
                        //     INVALID_ARGUMENT or 401 is not token-specific.
                        $httpStatus = $response->status();
                        $isDeadToken = $httpStatus === 404
                            || str_contains($errorMsg, 'UNREGISTERED')
                            || str_contains($errorStatus, 'UNREGISTERED');

                        if ($isDeadToken) {
                            DB::table('fcm_device_tokens')->where('token', $token)->delete();
                        }
                    }
                } catch (\Throwable $e) {
                    $failed++;
                    $errors[] = "Token {$token}: {$e->getMessage()}";
                }
            }

            return ['sent' => $sent, 'failed' => $failed, 'errors' => $errors];
        }

        // Fallback: legacy FCM HTTP API with server key
        $serverKey = config('services.fcm.server_key');
        if (empty($serverKey)) {
            return ['sent' => 0, 'failed' => count($tokens), 'errors' => ['No valid FCM credentials']];
        }

        foreach ($tokens as $token) {
            try {
                $payload = [
                    'to' => $token,
                    'notification' => [
                        'title' => $title,
                        'body' => $body,
                        'android_channel_id' => $channelId,
                    ],
                    'time_to_live' => $ttlSeconds,
                ];

                if ($threadId !== null) {
                    $payload['notification']['tag'] = $threadId;
                    $payload['collapse_key'] = $threadId;
                }
                if (!empty($data)) {
                    $payload['data'] = $data;
                }
                if ($promptDelivery) {
                    $payload['priority'] = 'high';
                }

                $response = Http::withHeaders([
                    'Authorization' => "key={$serverKey}",
                ])->timeout(10)->post(self::FCM_LEGACY_URL, $payload);

                if ($response->successful()) {
                    $result = $response->json();
                    if (($result['success'] ?? 0) > 0) {
                        $sent++;
                    } else {
                        $failed++;
                        $errorMsg = $result['results'][0]['error'] ?? 'Unknown error';
                        $errors[] = "Token {$token}: {$errorMsg}";

                        // Remove invalid tokens (legacy error strings from FCM HTTP API).
                        if (in_array($errorMsg, ['NotRegistered', 'InvalidRegistration'], true)) {
                            DB::table('fcm_device_tokens')->where('token', $token)->delete();
                        }
                    }
                } else {
                    $failed++;
                    $status = $response->status();
                    $errors[] = "Token {$token}: HTTP {$status}";

                    // A 401 or MismatchSenderId is a server credential/project
                    // problem, not proof that the member's device token is dead.
                    $body = $response->body();
                    if (
                        $status === 404
                        || ($status === 400 && (
                            str_contains($body, 'InvalidRegistration')
                            || str_contains($body, 'NotRegistered')
                        ))
                    ) {
                        DB::table('fcm_device_tokens')->where('token', $token)->delete();
                    }
                }
            } catch (\Throwable $e) {
                $failed++;
                $errors[] = "Token {$token}: {$e->getMessage()}";
            }
        }

        return ['sent' => $sent, 'failed' => $failed, 'errors' => $errors];
    }

    /**
     * Keep confidential application data out of native lock-screen payloads.
     *
     * The authenticated in-app notification retains its full localized content.
     * Native push is only a wake-up/tap surface, so ordinary notifications never
     * include the full bell body or arbitrary producer data. A dispatcher-curated
     * category title may be shown, and a validated non-sensitive internal route is
     * retained as data so a tap can open the relevant authenticated screen. Unsafe,
     * browser-only and credential-bearing routes fall back to the notification centre.
     * Paid promotional campaigns are the one explicit exception: their copy is the
     * notification's purpose and recipients have separately opted in.
     *
     * Apple App Review Guideline 4.5.4:
     * https://developer.apple.com/app-store/review/guidelines/#apple-sites-and-services
     *
     * Since the tailored-copy change the body is no longer always generic:
     *  1. a catalogued type with producer context renders PushCopy's title and
     *     body in the recipient's locale ("New message from Alice");
     *  2. an uncatalogued dispatcher push (`display_body_safe => '1'`, set only by
     *     NotificationDispatcher::fanOutPush) shows the clamped bell sentence the
     *     recipient already sees in the inbox;
     *  3. anything else keeps the generic sentence. Safeguarding, GDPR, emergency
     *     and support-action types always take this branch and ignore context.
     *
     * @param array<string,mixed> $data
     * @param array<string,mixed> $context Producer facts, see PushCopy::CONTEXT_LIMITS.
     * @return array{0:string,1:string,2:array<string,mixed>}
     */
    private static function lockScreenSafePresentation(string $title, string $body, array $data, array $context = []): array
    {
        if (($data['campaign_type'] ?? null) === 'paid_push') {
            $campaignId = is_scalar($data['campaign_id'] ?? null)
                ? (string) $data['campaign_id']
                : '';
            $ctaUrl = self::safePaidCampaignCta($data['cta_url'] ?? null);

            return [$title, $body, [
                'schema_version' => '1',
                'campaign_type' => 'paid_push',
                'campaign_id' => preg_match('/^[1-9][0-9]{0,18}$/', $campaignId) === 1 ? $campaignId : '',
                'cta_url' => $ctaUrl,
            ]];
        }

        $type = is_string($data['type'] ?? null) ? (string) $data['type'] : '';
        $categoryOnly = self::requiresCategoryOnlyTitle($type);
        if ($categoryOnly) {
            $context = [];
        }

        $copy = $categoryOnly ? null : PushCopy::render($type, $context);
        if ($copy !== null) {
            return [$copy['title'], $copy['body'], self::safeNavigationData($data, $context)];
        }

        $mayDisplayCuratedTitle = ($data['display_title_safe'] ?? null) === '1' && !$categoryOnly;
        // Never trust the caller-rendered title for ordinary pushes. A queued or
        // after-response producer may have rendered it in the actor's locale;
        // this method runs inside the recipient LocaleContext and can render the
        // same curated catalogue key correctly for this device token group.
        $safeTitle = $mayDisplayCuratedTitle
            ? NotificationDispatcher::recipientPushTitle($type)
            : self::privacySafeTitleForData($data);

        // The bell-sentence fallback is for types with no catalogue entry. A
        // catalogued type that could not render (a commenter with an empty display
        // name, say) must not fall through to the bell text, which for comments,
        // replies and mentions carries the member's words. Money and identity
        // outcomes keep the generic body regardless (Apple 4.5.4 names them).
        $safeBody = '';
        if (
            !$categoryOnly
            && ($data['display_body_safe'] ?? null) === '1'
            && !PushCopy::isCurated($type)
            && !self::requiresGenericBody($type)
        ) {
            $safeBody = PushCopy::plainBody($body);
        }
        if ($safeBody === '') {
            $safeBody = (string) __('notifications.push_private_body');
        }

        return [
            $safeTitle,
            $safeBody,
            self::safeNavigationData($data, $context),
        ];
    }

    /** @param array<string,mixed> $data */
    private static function privacySafeTitleForData(array $data): string
    {
        $type = $data['type'] ?? $data['alert_type'] ?? null;
        if (!is_string($type) || preg_match('/^[a-z0-9_:-]{1,80}$/i', $type) !== 1) {
            return __('notifications.push_default');
        }

        return NotificationDispatcher::privacySafePushTitle($type);
    }

    /**
     * Types whose bell sentence states an amount, a payment outcome, an identity
     * check result or a staff-facing complaint summary. They keep the generic
     * lock-screen body even though their title is allowed.
     */
    private static function requiresGenericBody(string $type): bool
    {
        $normalized = strtolower($type);
        foreach (['payout', 'billing', 'premium', 'verification', 'support_report', 'donation', 'adjustment', 'refund', 'invoice'] as $marker) {
            if (str_contains($normalized, $marker)) {
                return true;
            }
        }

        return false;
    }

    private static function requiresCategoryOnlyTitle(string $type): bool
    {
        $normalized = strtolower($type);
        foreach (['gdpr', 'safeguarding', 'emergency', 'support_action'] as $sensitiveMarker) {
            if (str_contains($normalized, $sensitiveMarker)) {
                return true;
            }
        }

        return false;
    }

    /**
     * Reduce producer data to the versioned fields the native tap handler consumes.
     *
     * @param array<string,mixed> $data
     * @param array<string,mixed> $context
     * @return array<string,string>
     */
    private static function safeNavigationData(array $data, array $context = []): array
    {
        $result = [
            'schema_version' => '1',
            'link' => self::safeInternalLink($data['link'] ?? $data['url'] ?? $data['cta_url'] ?? null),
        ];

        $type = $data['type'] ?? null;
        if (is_string($type) && preg_match('/^[a-z0-9_:-]{1,80}$/i', $type) === 1) {
            $result['type'] = $type;
        }

        // `<kind>:<id>` lets the app group a conversation's alerts and clear them
        // once the thread is opened. Only the validated form is forwarded.
        $threadId = PushCopy::sanitiseContext($context)['thread_id'] ?? null;
        if ($threadId !== null) {
            $result['thread_id'] = $threadId;
        }

        return $result;
    }

    private static function safeInternalLink(mixed $candidate): string
    {
        if (!is_string($candidate)) {
            return '/notifications';
        }

        $link = trim($candidate);
        if ($link === '' || strlen($link) > 2048 || str_starts_with($link, '//')) {
            return '/notifications';
        }

        $parts = parse_url($link);
        if ($parts === false) {
            return '/notifications';
        }

        $scheme = strtolower((string) ($parts['scheme'] ?? ''));
        $host = strtolower((string) ($parts['host'] ?? ''));
        if (isset($parts['user']) || isset($parts['pass']) || isset($parts['port'])) {
            return '/notifications';
        }
        $fragment = (string) ($parts['fragment'] ?? '');
        if ($fragment !== '' && preg_match('/token|secret|password|signature|authorization|api[_-]?key/i', $fragment) === 1) {
            return '/notifications';
        }
        if ($scheme !== '') {
            // Both app addresses while the app moves to .net (10 Nov 2026).
            $trustedWeb = $scheme === 'https'
                && in_array($host, ['app.project-nexus.ie', 'app.project-nexus.net'], true);
            if (!$trustedWeb && $scheme !== 'nexus') {
                return '/notifications';
            }
        } elseif (!str_starts_with($link, '/')) {
            return '/notifications';
        }

        $path = '/' . ltrim(rawurldecode((string) ($parts['path'] ?? '')), '/');
        foreach (['/admin', '/admin-legacy', '/broker', '/super-admin', '/platform-team', '/support-actions/confirm', '/password/reset', '/marketplace/reports'] as $blockedPrefix) {
            if ($path === $blockedPrefix || str_starts_with($path, $blockedPrefix . '/')) {
                return '/notifications';
            }
            if (preg_match('#^/[^/]+'.preg_quote($blockedPrefix, '#').'(?:/|$)#', $path) === 1) {
                return '/notifications';
            }
        }

        parse_str((string) ($parts['query'] ?? ''), $query);
        foreach (array_keys($query) as $key) {
            if (preg_match('/token|secret|password|signature|authorization|api[_-]?key/i', (string) $key) === 1) {
                return '/notifications';
            }
        }

        // Retain the small, explicit set of fragments the native router consumes.
        // Unknown fragments are removed rather than becoming an untrusted command.
        if ($fragment === '') {
            return $link;
        }
        if (preg_match('/^(?:applications|comments|comment-\d+|discussion-\d+)$/', $fragment) === 1) {
            return $link;
        }

        return (string) preg_replace('/#.*$/', '', $link);
    }

    private static function safePaidCampaignCta(mixed $candidate): string
    {
        if (!is_string($candidate) || trim($candidate) === '') {
            return '/notifications';
        }
        $url = trim($candidate);
        $parts = parse_url($url);
        if (!is_array($parts)) {
            return '/notifications';
        }
        $host = strtolower(trim((string) ($parts['host'] ?? ''), '[]'));
        if (strtolower((string) ($parts['scheme'] ?? '')) !== 'https'
            || $host === ''
            || isset($parts['user'])
            || isset($parts['pass'])
            || isset($parts['port'])
            || isset($parts['fragment'])
            || $host === 'localhost'
            || str_ends_with($host, '.localhost')
            || str_ends_with($host, '.local')
            || str_ends_with($host, '.internal')
            || filter_var($host, FILTER_VALIDATE_IP) !== false
            || !str_contains($host, '.')
        ) {
            return '/notifications';
        }
        parse_str((string) ($parts['query'] ?? ''), $query);
        foreach (array_keys($query) as $key) {
            if (preg_match('/token|secret|password|signature|authorization|api[_-]?key/i', (string) $key) === 1) {
                return '/notifications';
            }
        }

        return $url;
    }

    /**
     * Bound the lifetime of direct APNs messages as well as Android/Expo ones.
     * Without an explicit expiration Apple may retain an ordinary notification
     * long after the underlying activity is useful.
     *
     * @return array<string, string>
     */
    private static function apnsHeadersForDelivery(bool $highPriority, int $ttlSeconds): array
    {
        $headers = ['apns-expiration' => (string) (time() + $ttlSeconds)];
        if ($highPriority) {
            $headers['apns-priority'] = '10';
        }

        return $headers;
    }

    /** @param array<string,mixed> $data */
    private static function shouldSuppressNativePush(array $data): bool
    {
        if (($data['campaign_type'] ?? null) === 'paid_push') {
            return false;
        }
        $type = strtolower(is_string($data['type'] ?? null) ? $data['type'] : '');
        if (str_starts_with($type, 'caring_')) {
            return true;
        }
        // Native has no story viewer yet. Opening the general feed does not expose
        // the referenced story, so keep these in the in-app inbox until an exact
        // native destination exists instead of sending a misleading device alert.
        if (str_contains($type, 'story')) {
            return true;
        }

        $candidate = $data['link'] ?? $data['url'] ?? $data['cta_url'] ?? null;
        if (!is_string($candidate) || trim($candidate) === '') {
            return false;
        }
        $parts = parse_url(trim($candidate));
        if (!is_array($parts)) {
            return false;
        }
        $segments = array_values(array_filter(explode('/', rawurldecode((string) ($parts['path'] ?? '')))));
        $blocked = ['admin', 'admin-legacy', 'broker', 'super-admin', 'platform-team', 'auth'];
        foreach ($segments as $index => $segment) {
            if ($index > 1) {
                break;
            }
            if (in_array(strtolower($segment), $blocked, true)) {
                return true;
            }
        }
        $path = '/' . implode('/', $segments);

        return $path === '/verify-identity/callback'
            || str_starts_with($path, '/join/')
            || str_starts_with($path, '/support-actions/confirm/');
    }

    /** @param array<string,mixed> $data */
    private static function shouldUseHighPriority(array $data): bool
    {
        if (($data['campaign_type'] ?? null) === 'paid_push') {
            return false;
        }

        $type = strtolower(is_string($data['type'] ?? null) ? $data['type'] : '');

        return str_contains($type, 'emergency');
    }

    /**
     * Get the Firebase project ID from service account or env.
     */
    private static function getProjectId(): ?string
    {
        $projectId = config('services.fcm.project_id');
        if (!empty($projectId)) {
            return $projectId;
        }

        $saPath = config('services.fcm.service_account_path', base_path('firebase-service-account.json'));
        if (file_exists($saPath)) {
            $sa = json_decode(file_get_contents($saPath), true);
            return $sa['project_id'] ?? null;
        }

        return null;
    }

    /**
     * Get an OAuth2 access token for the FCM HTTP v1 API.
     *
     * Uses the Firebase service account JSON to generate a JWT, then exchanges
     * it for a short-lived access token. Caches the token in-memory until expiry.
     */
    private static function getAccessToken(): ?string
    {
        // Return cached token if still valid (with 60s safety margin)
        if (self::$accessToken && self::$tokenExpiry && time() < (self::$tokenExpiry - 60)) {
            return self::$accessToken;
        }

        try {
            $saPath = config('services.fcm.service_account_path', base_path('firebase-service-account.json'));
            if (!file_exists($saPath)) {
                return null;
            }

            $sa = json_decode(file_get_contents($saPath), true);
            if (empty($sa['client_email']) || empty($sa['private_key'])) {
                return null;
            }

            $now = time();
            $header = self::base64UrlEncode(json_encode(['alg' => 'RS256', 'typ' => 'JWT']));
            $claims = self::base64UrlEncode(json_encode([
                'iss' => $sa['client_email'],
                'scope' => 'https://www.googleapis.com/auth/firebase.messaging',
                'aud' => 'https://oauth2.googleapis.com/token',
                'iat' => $now,
                'exp' => $now + 3600,
            ]));

            $signatureInput = "{$header}.{$claims}";
            $privateKey = openssl_pkey_get_private($sa['private_key']);
            if (!$privateKey) {
                Log::error('FCMPushService: Invalid private key in service account');
                return null;
            }

            openssl_sign($signatureInput, $signature, $privateKey, OPENSSL_ALGO_SHA256);
            $jwt = $signatureInput . '.' . self::base64UrlEncode($signature);

            $response = Http::asForm()->connectTimeout(2)->timeout(5)->post('https://oauth2.googleapis.com/token', [
                'grant_type' => 'urn:ietf:params:oauth:grant-type:jwt-bearer',
                'assertion' => $jwt,
            ]);

            if ($response->successful()) {
                $tokenData = $response->json();
                self::$accessToken = $tokenData['access_token'] ?? null;
                self::$tokenExpiry = $now + ($tokenData['expires_in'] ?? 3600);
                return self::$accessToken;
            }

            Log::error('FCMPushService: Token exchange failed', ['status' => $response->status()]);
            return null;
        } catch (\Throwable $e) {
            Log::error('FCMPushService::getAccessToken failed', ['error' => $e->getMessage()]);
            return null;
        }
    }

    /**
     * Base64url-encode (no padding) for JWT.
     */
    private static function base64UrlEncode(string $data): string
    {
        return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
    }

    private static function isExpoPushToken(string $token): bool
    {
        return str_starts_with($token, 'ExponentPushToken[')
            || str_starts_with($token, 'ExpoPushToken[');
    }

    /**
     * Send Expo-managed push tokens through Expo Push Service.
     *
     * @return array{sent: int, failed: int, errors: string[]}
     */
    private static function sendToExpoTokens(
        array $tokens,
        string $title,
        string $body,
        array $data,
        bool $highPriority = false,
    ): array
    {
        $type = is_string($data['type'] ?? null) ? $data['type'] : '';
        // Expo's message object has no collapse/thread field; `data.thread_id` is
        // what the app uses to group and clear a conversation's alerts itself.
        $messages = array_map(static function (string $token) use ($title, $body, $data, $highPriority, $type): array {
            $message = [
                'to' => $token,
                'title' => $title,
                'body' => $body,
                'sound' => 'default',
                'channelId' => PushCopy::channelFor($type, $highPriority),
                'ttl' => $highPriority ? 900 : 86400,
                'data' => array_map('strval', $data),
            ];
            if ($highPriority || PushCopy::isTimeSensitive($type)) {
                $message['priority'] = 'high';
            }
            if ($highPriority) {
                // Needs the iOS time-sensitive entitlement; reserved for emergencies.
                $message['interruptionLevel'] = 'time-sensitive';
            }

            return $message;
        }, $tokens);

        $sent = 0;
        $failed = 0;
        $errors = [];

        foreach (array_chunk($messages, self::EXPO_PUSH_BATCH_SIZE) as $offset => $messageBatch) {
            $tokenBatch = array_slice($tokens, $offset * self::EXPO_PUSH_BATCH_SIZE, count($messageBatch));
            try {
                $request = Http::acceptJson()->asJson()->timeout(10);
                $accessToken = trim((string) config('services.expo.access_token', ''));
                if ($accessToken !== '') {
                    $request = $request->withToken($accessToken);
                }
                $response = $request
                    ->retry(
                        times: [250, 1000, 4000],
                        when: static function (\Throwable $exception): bool {
                            $response = $exception instanceof \Illuminate\Http\Client\RequestException
                                ? $exception->response
                                : null;

                            return $response === null || $response->status() === 429 || $response->serverError();
                        },
                        throw: false,
                    )
                    ->post(self::EXPO_PUSH_URL, count($messageBatch) === 1 ? $messageBatch[0] : $messageBatch);

                if (!$response->successful()) {
                    $failed += count($tokenBatch);
                    $errors[] = 'Expo push HTTP ' . $response->status();
                    continue;
                }

                $payload = $response->json();
                $tickets = $payload['data'] ?? [];
                if (isset($tickets['status'])) {
                    $tickets = [$tickets];
                }
                $ticketTokens = [];

                foreach ($tokenBatch as $index => $token) {
                    $ticket = $tickets[$index] ?? null;
                    if (($ticket['status'] ?? null) === 'ok') {
                        $sent++;
                        if (is_string($ticket['id'] ?? null) && $ticket['id'] !== '') {
                            $ticketTokens[$ticket['id']] = $token;
                        }
                        continue;
                    }

                    $failed++;
                    $message = $ticket['message'] ?? 'Unknown Expo push error';
                    $detailsError = $ticket['details']['error'] ?? null;
                    $errors[] = "Token {$token}: {$message}";

                    if ($detailsError === 'DeviceNotRegistered') {
                        DB::table('fcm_device_tokens')->where('token', $token)->delete();
                    }
                }

                if (! empty($ticketTokens)) {
                    CheckExpoPushReceipts::dispatch($ticketTokens)->delay(now()->addMinutes(15));
                }
            } catch (\Throwable $e) {
                $failed += count($tokenBatch);
                $errors[] = 'Expo push failed: ' . $e->getMessage();
            }
        }

        return ['sent' => $sent, 'failed' => $failed, 'errors' => $errors];
    }
}
