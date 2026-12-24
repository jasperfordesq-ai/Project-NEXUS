<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use App\Core\TenantContext;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use OTPHP\TOTP;
use App\Core\TotpEncryption;
use Endroid\QrCode\Builder\Builder;
use Endroid\QrCode\Encoding\Encoding;
use Endroid\QrCode\ErrorCorrectionLevel;
use Endroid\QrCode\Writer\SvgWriter;
use Symfony\Component\HttpFoundation\Cookie as SymfonyCookie;

/**
 * TotpService — Laravel DI-based TOTP two-factor authentication service.
 *
 * Handles TOTP secrets, backup codes, trusted devices, and rate limiting.
 * Self-contained — no legacy delegation.
 */
class TotpService
{
    private const BACKUP_CODE_LENGTH = 8;
    private const MAX_ATTEMPTS = 5;
    private const LOCKOUT_SECONDS = 900; // 15 minutes
    private const ISSUER = 'Project NEXUS';
    /** One cookie per account: `__Host-` makes it Secure, Path=/ and host-only. */
    private const TRUSTED_DEVICE_COOKIE_PREFIX = '__Host-nexus_td_';

    /** The single cookie every account shared until 23 Oct 2026; still read, never written. */
    private const LEGACY_TRUSTED_DEVICE_COOKIE = 'nexus_trusted_device';

    /** Bytes in a new TOTP secret: 160 bits, the length RFC 4226 §4 recommends. */
    private const SECRET_BYTES = 20;

    /**
     * Generate a new TOTP secret: 32 base32 characters.
     *
     * The library default is 64 bytes (103 characters). Nobody can reasonably
     * type that, and some members must type the key: a phone cannot scan its
     * own screen, and a screen reader cannot read a QR code. Secrets issued
     * before November 2026 are longer and keep working unchanged.
     */
    public static function generateSecret(): string
    {
        $totp = TOTP::generate(null, self::SECRET_BYTES);
        return $totp->getSecret();
    }

    /**
     * Get the provisioning URI for authenticator apps.
     */
    public static function getProvisioningUri(string $secret, string $email, ?string $issuer = null): string
    {
        $totp = TOTP::createFromSecret($secret);
        $totp->setLabel($email);
        $totp->setIssuer($issuer ?? self::ISSUER);
        return $totp->getProvisioningUri();
    }

    /**
     * Generate a QR code SVG for the provisioning URI.
     */
    public static function generateQrCode(string $provisioningUri): string
    {
        $builder = new Builder(
            writer: new SvgWriter(),
            data: $provisioningUri,
            encoding: new Encoding('UTF-8'),
            errorCorrectionLevel: ErrorCorrectionLevel::Medium,
            size: 200,
            margin: 10
        );

        $result = $builder->build();
        return $result->getString();
    }

    /**
     * Verify a TOTP code against a secret.
     */
    public static function verifyCode(string $secret, string $code, int $window = 1): bool
    {
        return self::matchingStep($secret, $code, $window) !== null;
    }

    /** Resolve the accepted 30-second step; OTPHP's verify leeway is seconds. */
    private static function matchingStep(string $secret, string $code, int $window = 1): ?int
    {
        if (preg_match('/^[0-9]{6}$/D', $code) !== 1) {
            return null;
        }
        $totp = TOTP::createFromSecret($secret);
        $step = intdiv(now()->getTimestamp(), $totp->getPeriod());
        for ($offset = -$window; $offset <= $window; $offset++) {
            $candidate = $step + $offset;
            if ($candidate >= 0 && hash_equals($totp->at($candidate * $totp->getPeriod()), $code)) {
                return $candidate;
            }
        }
        return null;
    }

    /** Pending enrollment must not survive a password change or logout-all. */
    private static function revocationVersion(int $userId): int
    {
        $row = DB::selectOne('SELECT UNIX_TIMESTAMP(revoked_at) AS version FROM revoked_tokens WHERE jti = ?',
            ['global_revoke_' . $userId]);
        return (int) ($row->version ?? 0);
    }

    /**
     * Check if user is rate limited for 2FA attempts.
     *
     * @return array{limited: bool, retry_after: int|null, message: string|null}
     */
    public static function checkRateLimit(int $userId, ?int $tenantId = null): array
    {
        $tenantId = self::resolveTenantId($tenantId);
        $cutoff = date('Y-m-d H:i:s', time() - self::LOCKOUT_SECONDS);

        $result = DB::selectOne(
            "SELECT COUNT(*) as attempts FROM totp_verification_attempts
             WHERE user_id = ? AND tenant_id = ? AND is_successful = 0 AND attempted_at > ?",
            [$userId, $tenantId, $cutoff]
        );
        $attempts = (int) ($result->attempts ?? 0);

        if ($attempts >= self::MAX_ATTEMPTS) {
            $oldest = DB::selectOne(
                "SELECT MIN(attempted_at) as oldest FROM totp_verification_attempts
                 WHERE user_id = ? AND tenant_id = ? AND is_successful = 0 AND attempted_at > ?",
                [$userId, $tenantId, $cutoff]
            );
            $oldestTime = strtotime($oldest->oldest ?? 'now');
            $retryAfter = $oldestTime + self::LOCKOUT_SECONDS - time();

            return [
                'limited' => true,
                'retry_after' => max(0, $retryAfter),
                'message' => __('svc_notifications.totp.rate_limited', ['minutes' => ceil($retryAfter / 60)]),
            ];
        }

        return ['limited' => false, 'retry_after' => null, 'message' => null];
    }

    /**
     * Check if user has 2FA enabled.
     */
    public static function isEnabled(int $userId, ?int $tenantId = null): bool
    {
        $tenantId = self::resolveTenantId($tenantId);

        $result = DB::selectOne(
            "SELECT is_enabled FROM user_totp_settings
             WHERE user_id = ? AND tenant_id = ?",
            [$userId, $tenantId]
        );

        return (bool) ($result->is_enabled ?? false);
    }

    /**
     * Check if current device is trusted for this user.
     *
     * Browsers present an HttpOnly cookie. Stateless clients may present the
     * explicit header; every credential remains user- and tenant-bound.
     */
    public static function isTrustedDevice(int $userId, ?string $deviceHash = null, ?int $tenantId = null): bool
    {
        return self::trustedDeviceAssurance($userId, $tenantId) !== null;
    }

    /**
     * The second-factor claims a remembered device earns, or null when the
     * device does not count for this account now.
     *
     * `mfa_verified_at` is when the code was actually entered on this device,
     * so a remembered sign-in never looks fresh to a step-up check (E-085).
     * A device remembered under different authority (role or admin flag since
     * changed) is revoked here rather than honoured.
     *
     * @return array{mfa_method: string, mfa_verified_at: int}|null
     */
    public static function trustedDeviceAssurance(int $userId, ?int $tenantId = null): ?array
    {
        $tenantId = self::resolveTenantId($tenantId);
        $authority = self::authorityRow($userId, $tenantId);
        if ($authority === null) {
            return null;
        }
        $policy = app(TwoFactorPolicy::class);
        $days = $policy->rememberDeviceDays(
            $authority,
            app(AuthenticationConfigurationService::class)->getAll($tenantId)
        );
        if ($days === null) {
            return null;
        }

        // Browsers use this account's own HttpOnly cookie, or the single cookie
        // every account shared before 23 Oct 2026. Stateless native clients
        // cannot rely on a shared cookie jar, so only they may use the header.
        $tokens = [
            request()->cookie(self::trustedDeviceCookieName($tenantId, $userId)),
            request()->cookie(self::LEGACY_TRUSTED_DEVICE_COOKIE),
        ];
        if (request()->hasHeader('X-Nexus-Mobile') || request()->hasHeader('X-Stateless-Auth')) {
            $tokens[] = request()->header('X-Trusted-Device');
        }
        $hashes = array_values(array_unique(array_map(
            fn (string $token): string => hash('sha256', $token),
            array_filter($tokens, fn ($token): bool => is_string($token) && $token !== '' && strlen($token) <= 256)
        )));
        if ($hashes === []) {
            return null;
        }

        // The current day limit applies to devices remembered under a longer
        // one, so shortening the setting takes effect at once.
        $placeholders = implode(',', array_fill(0, count($hashes), '?'));
        $device = DB::selectOne(
            "SELECT id, role_fingerprint, UNIX_TIMESTAMP(trusted_at) AS trusted_ts
             FROM user_trusted_devices
             WHERE user_id = ? AND tenant_id = ? AND device_token_hash IN ($placeholders)
             AND is_revoked = 0 AND expires_at > NOW()
             AND trusted_at > NOW() - INTERVAL ? DAY
             ORDER BY trusted_at DESC
             LIMIT 1",
            [$userId, $tenantId, ...$hashes, $days]
        );
        if (!$device) {
            return null;
        }

        // Rows remembered before fingerprints existed carry none; they are
        // honoured only for accounts with no staff authority.
        $stored = $device->role_fingerprint ?? null;
        $sameAuthority = $stored === null
            ? !$policy->requiredByRole($authority)
            : hash_equals((string) $stored, $policy->roleFingerprint($authority));
        if (!$sameAuthority) {
            DB::update(
                "UPDATE user_trusted_devices
                 SET is_revoked = 1, revoked_at = NOW(), revoked_reason = 'role_changed'
                 WHERE id = ? AND user_id = ? AND tenant_id = ?",
                [$device->id, $userId, $tenantId]
            );
            return null;
        }

        $trustedAt = (int) $device->trusted_ts;
        if ($trustedAt <= 0) {
            return null;
        }

        DB::update(
            "UPDATE user_trusted_devices SET last_used_at = NOW() WHERE id = ?",
            [$device->id]
        );

        return ['mfa_method' => 'trusted_device', 'mfa_verified_at' => min($trustedAt, time())];
    }

    /** Days this account may remember a device for now, or null if it may not. */
    public static function rememberDeviceDays(int $userId, ?int $tenantId = null): ?int
    {
        $tenantId = self::resolveTenantId($tenantId);
        $authority = self::authorityRow($userId, $tenantId);
        return $authority === null ? null : app(TwoFactorPolicy::class)->rememberDeviceDays(
            $authority,
            app(AuthenticationConfigurationService::class)->getAll($tenantId)
        );
    }

    /**
     * Trust the current device for this user.
     *
     * Returns the plain token to the controller, which puts it in an HttpOnly
     * browser cookie or the native client's secure-storage response.
     */
    public static function trustDevice(int $userId, ?string $deviceHash = null, ?int $tenantId = null): ?string
    {
        $tenantId = self::resolveTenantId($tenantId);
        $authority = self::authorityRow($userId, $tenantId);
        if ($authority === null) {
            return null;
        }
        $policy = app(TwoFactorPolicy::class);
        $days = $policy->rememberDeviceDays(
            $authority,
            app(AuthenticationConfigurationService::class)->getAll($tenantId)
        );
        if ($days === null) {
            return null;
        }

        $token = bin2hex(random_bytes(32));
        $tokenHash = hash('sha256', $token);

        $ip = request()->ip();
        $userAgent = request()->userAgent();
        $deviceName = self::parseDeviceName($userAgent);

        try {
            // Expiry is computed by the same clock that checks it (the
            // database's NOW()). PHP's clock differed by the timezone offset.
            DB::insert(
                "INSERT INTO user_trusted_devices
                 (user_id, tenant_id, device_token_hash, device_name, ip_address, user_agent, trusted_at, expires_at, role_fingerprint)
                 VALUES (?, ?, ?, ?, ?, ?, NOW(), NOW() + INTERVAL ? DAY, ?)",
                [$userId, $tenantId, $tokenHash, $deviceName, $ip, $userAgent, $days, $policy->roleFingerprint($authority)]
            );

            return $token;
        } catch (\Exception $e) {
            Log::error("Failed to trust device for user $userId: " . $e->getMessage());
            return null;
        }
    }

    /** The columns that decide staff authority, read fresh for this tenant. */
    private static function authorityRow(int $userId, int $tenantId): ?object
    {
        return DB::table('users')
            ->where('id', $userId)
            ->where('tenant_id', $tenantId)
            ->first(['id', 'tenant_id', 'role', 'is_admin', 'is_super_admin', 'is_tenant_super_admin', 'is_god']);
    }

    /**
     * Verify 2FA during login.
     *
     * @return array{success: bool, error?: string}
     */
    public static function verifyLogin(int $userId, string $code, ?int $tenantId = null): array
    {
        $tenantId = self::resolveTenantId($tenantId);

        $rateLimit = self::checkRateLimit($userId, $tenantId);
        if ($rateLimit['limited']) {
            return ['success' => false, 'error' => $rateLimit['message']];
        }

        $settings = DB::selectOne(
            "SELECT totp_secret_encrypted FROM user_totp_settings
             WHERE user_id = ? AND tenant_id = ? AND is_enabled = 1",
            [$userId, $tenantId]
        );

        if (!$settings) {
            return ['success' => false, 'error' => '2FA not enabled for this account.'];
        }

        try {
            $secret = TotpEncryption::decrypt($settings->totp_secret_encrypted);
        } catch (\Exception $e) {
            Log::error("TOTP decrypt error for user $userId: " . $e->getMessage());
            return ['success' => false, 'error' => 'Authentication error. Please contact support.'];
        }

        $step = self::matchingStep($secret, $code);
        if ($step === null) {
            self::recordAttempt($userId, false, 'totp', 'invalid_code', $tenantId);
            return ['success' => false, 'error' => 'Invalid code. Please try again.'];
        }

        $consumed = DB::update(
            "UPDATE user_totp_settings SET
                last_verified_at = NOW(),
                last_used_step = ?,
                verified_device_count = verified_device_count + 1
             WHERE user_id = ? AND tenant_id = ? AND is_enabled = 1
               AND totp_secret_encrypted = ?
               AND (last_used_step IS NULL OR last_used_step < ?)",
            [$step, $userId, $tenantId, $settings->totp_secret_encrypted, $step]
        );

        if ($consumed !== 1) {
            self::recordAttempt($userId, false, 'totp', 'replayed_code', $tenantId);
            return ['success' => false, 'error' => __('api.validation_failed')];
        }

        self::recordAttempt($userId, true, 'totp', null, $tenantId);

        return ['success' => true];
    }

    /**
     * Verify a backup code during login.
     *
     * @return array{success: bool, error?: string, codes_remaining?: int}
     */
    public static function verifyBackupCode(int $userId, string $code, ?int $tenantId = null): array
    {
        $tenantId = self::resolveTenantId($tenantId);

        $rateLimit = self::checkRateLimit($userId, $tenantId);
        if ($rateLimit['limited']) {
            return ['success' => false, 'error' => $rateLimit['message']];
        }

        $normalizedCode = strtoupper(str_replace(['-', ' '], '', $code));

        $codes = DB::select(
            "SELECT id, code_hash FROM user_backup_codes
             WHERE user_id = ? AND tenant_id = ? AND is_used = 0",
            [$userId, $tenantId]
        );

        $matchedCodeId = null;
        foreach ($codes as $backupCode) {
            if (password_verify($normalizedCode, $backupCode->code_hash)) {
                $matchedCodeId = $backupCode->id;
                break;
            }
        }

        if (!$matchedCodeId) {
            self::recordAttempt($userId, false, 'backup_code', 'invalid_backup_code', $tenantId);
            return ['success' => false, 'error' => 'Invalid backup code.'];
        }

        $ip = request()->ip();
        $userAgent = request()->userAgent();

        $consumed = DB::update(
            "UPDATE user_backup_codes SET
                is_used = 1,
                used_at = NOW(),
                used_ip = ?,
                used_user_agent = ?
             WHERE id = ?
               AND user_id = ?
               AND tenant_id = ?
               AND is_used = 0",
            [$ip, $userAgent, $matchedCodeId, $userId, $tenantId]
        );

        // Another verifier may have matched the same unused snapshot. The
        // conditional update is the single-use boundary: only its winner may
        // authenticate with this code.
        if ($consumed !== 1) {
            self::recordAttempt($userId, false, 'backup_code', 'backup_code_already_used', $tenantId);
            return ['success' => false, 'error' => 'Invalid backup code.'];
        }

        $remaining = DB::selectOne(
            "SELECT COUNT(*) as remaining FROM user_backup_codes
             WHERE user_id = ? AND tenant_id = ? AND is_used = 0",
            [$userId, $tenantId]
        );

        self::recordAttempt($userId, true, 'backup_code', null, $tenantId);

        return ['success' => true, 'codes_remaining' => (int) ($remaining->remaining ?? 0)];
    }

    /**
     * Check if user needs to set up 2FA (tenant requirement).
     */
    public static function isSetupRequired(int $userId): bool
    {
        $user = DB::selectOne(
            "SELECT totp_setup_required FROM users WHERE id = ? AND tenant_id = ?",
            [$userId, TenantContext::getId()]
        );

        return (bool) ($user->totp_setup_required ?? true);
    }

    /**
     * Get the count of remaining unused backup codes.
     */
    public static function getBackupCodeCount(int $userId): int
    {
        $tenantId = TenantContext::getId();

        $result = DB::selectOne(
            "SELECT COUNT(*) as count FROM user_backup_codes
             WHERE user_id = ? AND tenant_id = ? AND is_used = 0",
            [$userId, $tenantId]
        );

        return (int) ($result->count ?? 0);
    }

    /**
     * Get count of active trusted devices for a user.
     */
    public static function getTrustedDeviceCount(int $userId): int
    {
        $tenantId = TenantContext::getId();

        $result = DB::selectOne(
            "SELECT COUNT(*) as count FROM user_trusted_devices
             WHERE user_id = ? AND tenant_id = ? AND is_revoked = 0 AND expires_at > NOW()",
            [$userId, $tenantId]
        );

        return (int) ($result->count ?? 0);
    }

    /**
     * Initialize 2FA setup for a user (generates secret, stores as pending).
     *
     * @return array{secret: string, provisioning_uri: string, qr_code: string}
     */
    public static function initializeSetup(int $userId, ?int $tenantId = null): array
    {
        $tenantId = self::resolveTenantId($tenantId);
        return DB::transaction(function () use ($userId, $tenantId): array {
            $user = DB::table('users')->where('id', $userId)->where('tenant_id', $tenantId)
                ->lockForUpdate()->first(['email']);

            if (!$user) {
                throw new \RuntimeException('User not found');
            }

            $settings = DB::table('user_totp_settings')->where('user_id', $userId)
                ->where('tenant_id', $tenantId)->first();
            if ($settings && $settings->is_enabled) {
                throw new \RuntimeException('Two-factor authentication is already enabled.');
            }
            // Refreshing or retrying the accessible setup page must keep the secret
            // already scanned into the authenticator. The user lock also prevents
            // setup racing with confirmation or credential recovery.
            $revocationVersion = self::revocationVersion($userId);
            $secret = $settings && $settings->is_pending_setup
                && (int) $settings->setup_revocation_version === $revocationVersion
                ? TotpEncryption::decrypt($settings->totp_secret_encrypted)
                : self::generateSecret();
            $encryptedSecret = TotpEncryption::encrypt($secret);

            // user_totp_settings is unique on user_id ALONE. A row left on a
            // community the account has since moved away from must be re-homed
            // here, or completeSetup() (keyed user + tenant) never finds it and
            // the account can never finish setting up its second factor.
            DB::insert(
                "INSERT INTO user_totp_settings
                 (user_id, tenant_id, totp_secret_encrypted, is_enabled, is_pending_setup, setup_revocation_version)
                 VALUES (?, ?, ?, 0, 1, ?)
                 ON DUPLICATE KEY UPDATE
                    tenant_id = VALUES(tenant_id),
                    totp_secret_encrypted = VALUES(totp_secret_encrypted),
                    is_enabled = 0,
                    is_pending_setup = 1,
                    setup_revocation_version = VALUES(setup_revocation_version),
                    updated_at = NOW()",
                [$userId, $tenantId, $encryptedSecret, $revocationVersion]
            );

            // Keep users.totp_enabled in sync — without this, abandoning a re-setup
            // leaves the user locked out (login requires 2FA, verify rejects it).
            DB::update(
                "UPDATE users SET totp_enabled = 0 WHERE id = ? AND tenant_id = ?",
                [$userId, $tenantId]
            );

            $provisioningUri = self::getProvisioningUri($secret, $user->email);
            $qrCode = self::generateQrCode($provisioningUri);

            return [
                'secret' => $secret,
                'provisioning_uri' => $provisioningUri,
                'qr_code' => $qrCode,
            ];
        });
    }

    /**
     * Complete 2FA setup after user verifies the code.
     *
     * @return array{success: bool, error?: string, backup_codes?: array}
     */
    public static function completeSetup(int $userId, string $code, ?int $tenantId = null): array
    {
        $tenantId = self::resolveTenantId($tenantId);

        return DB::transaction(function () use ($userId, $code, $tenantId): array {
            $user = DB::table('users')->where('id', $userId)->where('tenant_id', $tenantId)
                ->lockForUpdate()->first(['id']);
            if (!$user) {
                return ['success' => false, 'error' => __('api.user_not_found')];
            }

            $rateLimit = self::checkRateLimit($userId, $tenantId);
            if ($rateLimit['limited']) {
                return ['success' => false, 'error' => $rateLimit['message']];
            }

            $settings = DB::selectOne(
                "SELECT totp_secret_encrypted, setup_revocation_version FROM user_totp_settings
                 WHERE user_id = ? AND tenant_id = ? AND is_pending_setup = 1",
                [$userId, $tenantId]
            );

            if (!$settings) {
                return ['success' => false, 'error' => '2FA setup not initialized. Please start over.'];
            }
            if ((int) $settings->setup_revocation_version !== self::revocationVersion($userId)) {
                return ['success' => false, 'error' => __('api.session_expired')];
            }

            try {
                $secret = TotpEncryption::decrypt($settings->totp_secret_encrypted);
            } catch (\Exception $e) {
                Log::error("TOTP decrypt error for user $userId: " . $e->getMessage());
                return ['success' => false, 'error' => 'Encryption error. Please start setup again.'];
            }

            $step = self::matchingStep($secret, $code);
            if ($step === null) {
                self::recordAttempt($userId, false, 'totp', 'invalid_code_during_setup', $tenantId);
                return ['success' => false, 'error' => 'Invalid code. Please check the code and try again.'];
            }

            DB::beginTransaction();
            try {
                DB::update(
                    "UPDATE user_totp_settings SET
                        is_enabled = 1,
                        is_pending_setup = 0,
                        enabled_at = NOW(),
                        last_verified_at = NOW(),
                        last_used_step = ?,
                        verified_device_count = verified_device_count + 1
                     WHERE user_id = ? AND tenant_id = ?",
                    [$step, $userId, $tenantId]
                );

                DB::update(
                    "UPDATE users SET totp_enabled = 1, totp_setup_required = 0 WHERE id = ? AND tenant_id = ?",
                    [$userId, $tenantId]
                );

                $backupCodes = self::generateBackupCodes($userId, $tenantId);

                self::recordAttempt($userId, true, 'totp', null, $tenantId);

                DB::commit();

                return ['success' => true, 'backup_codes' => $backupCodes];
            } catch (\Exception $e) {
                DB::rollBack();
                Log::error("TOTP setup error for user $userId: " . $e->getMessage());
                return ['success' => false, 'error' => 'Failed to enable 2FA. Please try again.'];
            }
        });
    }

    /**
     * Disable 2FA for a user (requires password confirmation).
     *
     * @return array{success: bool, error?: string}
     */
    public static function disable(int $userId, string $password = '', string $code = ''): array
    {
        $tenantId = (int) TenantContext::getId();

        try {
            $disableOutcome = DB::transaction(function () use ($userId, $tenantId, $password, $code): string {
                // Match every other credential mutation's lock order: acquire
                // the tenant user row first, then authoritatively re-check the
                // password before touching factor or session state.
                $user = DB::table('users')
                    ->where('id', $userId)
                    ->where('tenant_id', $tenantId)
                    ->lockForUpdate()
                    ->first();
                if ($user === null || !is_string($user->password_hash)) {
                    return 'invalid_password';
                }
                if (!password_verify($password, $user->password_hash)) {
                    return 'invalid_password';
                }

                if (app(TwoFactorPolicy::class)->required($user)) {
                    return 'mfa_required';
                }

                // Owner decision, 12 September 2026 (security register E-004 §7):
                // removing the factor needs possession of the factor as well as
                // the password. The same single-use step check as login, so a code
                // already spent on any other proof is refused here too. Checked
                // after the password so a wrong password does not spend the step.
                if (!self::verifyLogin($userId, $code, $tenantId)['success']) {
                    return 'invalid_code';
                }

                DB::delete("DELETE FROM user_totp_settings WHERE user_id = ? AND tenant_id = ?", [$userId, $tenantId]);
                DB::delete("DELETE FROM user_backup_codes WHERE user_id = ? AND tenant_id = ?", [$userId, $tenantId]);
                DB::update(
                    "UPDATE user_trusted_devices
                     SET is_revoked = 1, revoked_at = NOW(), revoked_reason = 'two_factor_disabled'
                     WHERE user_id = ? AND tenant_id = ? AND is_revoked = 0",
                    [$userId, $tenantId]
                );
                DB::update(
                    "UPDATE users SET totp_enabled = 0, totp_setup_required = 1
                     WHERE id = ? AND tenant_id = ?",
                    [$userId, $tenantId]
                );

                // Removing an authentication factor is a session boundary.
                // A failed durable revocation aborts and rolls the factor
                // removal back rather than reporting an unsafe success.
                if (app(TokenService::class)->revokeAllTokensForUser(
                    $userId,
                    'two_factor_disabled'
                ) < 1) {
                    throw new \RuntimeException('Unable to revoke sessions after disabling two-factor authentication.');
                }

                return 'disabled';
            }, 3);
        } catch (\Throwable $e) {
            Log::error("TOTP disable error for user $userId: " . $e->getMessage());
            return ['success' => false, 'error' => 'Failed to disable 2FA.'];
        }

        if ($disableOutcome === 'mfa_required') {
            return ['success' => false, 'error' => __('mfa.disable_forbidden')];
        }
        if ($disableOutcome === 'invalid_code') {
            return ['success' => false, 'error' => __('mfa.disable_code_invalid'), 'field' => 'code'];
        }
        if ($disableOutcome !== 'disabled') {
            return ['success' => false, 'error' => 'Invalid password.', 'field' => 'password'];
        }

        return ['success' => true];
    }

    /**
     * This account's remembered-device cookie name.
     *
     * Each account gets its own, so trusting a second account in the same
     * browser (another community on the same address) cannot overwrite the
     * first. Derived from no secret, so rotating APP_KEY never renames it.
     */
    public static function trustedDeviceCookieName(int $tenantId, int $userId): string
    {
        return self::TRUSTED_DEVICE_COOKIE_PREFIX
            . substr(hash('sha256', "nexus-trusted-device|{$tenantId}|{$userId}"), 0, 24);
    }

    /**
     * The cookie that remembers this device, built explicitly rather than via
     * the cookie() helper: that helper fills in config('session.domain') and
     * session SameSite, and a Domain the browser is not on is silently refused.
     */
    public static function trustedDeviceCookie(int $tenantId, int $userId, string $token, int $days): SymfonyCookie
    {
        return SymfonyCookie::create(self::trustedDeviceCookieName($tenantId, $userId), $token)
            ->withExpires(time() + $days * 86400)
            ->withPath('/')
            ->withSecure(true)
            ->withHttpOnly(true)
            ->withSameSite(SymfonyCookie::SAMESITE_LAX);
    }

    /** @return list<SymfonyCookie> Expired cookies clearing this account's and the legacy cookie. */
    public static function forgetTrustedDeviceCookies(int $tenantId, int $userId): array
    {
        return [
            self::trustedDeviceCookie($tenantId, $userId, '', -1)->withExpires(1),
            SymfonyCookie::create(self::LEGACY_TRUSTED_DEVICE_COOKIE, '')
                ->withExpires(1)->withPath('/')->withSecure(true)->withHttpOnly(true)
                ->withSameSite(SymfonyCookie::SAMESITE_LAX),
        ];
    }

    /**
     * Generate backup codes for a user.
     *
     * @return array  List of plain-text backup codes
     */
    public static function generateBackupCodes(int $userId, ?int $tenantId = null): array
    {
        $tenantId = self::resolveTenantId($tenantId);
        $config = app(AuthenticationConfigurationService::class)->getAll($tenantId);
        $backupCodeCount = (int) ($config['two_factor.backup_code_count'] ?? 10);

        DB::delete("DELETE FROM user_backup_codes WHERE user_id = ? AND tenant_id = ? AND is_used = 0", [$userId, $tenantId]);

        $codes = [];
        for ($i = 0; $i < $backupCodeCount; $i++) {
            $code = self::generateRandomCode();
            $normalizedCode = str_replace('-', '', $code);
            // Cost 10, not PHP's default of 12: a wrong code is tried against every unused one.
            $hash = password_hash($normalizedCode, PASSWORD_BCRYPT, ['cost' => 10]);

            DB::insert(
                "INSERT INTO user_backup_codes (user_id, tenant_id, code_hash) VALUES (?, ?, ?)",
                [$userId, $tenantId, $hash]
            );

            $codes[] = $code;
        }

        return $codes;
    }

    /** Notify after committed security maintenance, in the recipient's locale. */
    public static function notifySecurityChange(int $userId, int $tenantId): void
    {
        try {
            $user = DB::table('users')->where('id', $userId)->where('tenant_id', $tenantId)
                ->first(['id', 'email', 'preferred_language']);
            if (!$user) return;
            TenantContext::runForTenant($tenantId, function () use ($user, $userId, $tenantId): void {
                \App\I18n\LocaleContext::withLocale($user, function () use ($user, $userId, $tenantId): void {
                    $subject = __('emails.mfa_changed.subject');
                    $body = __('emails.mfa_changed.body');
                    \App\Models\Notification::createNotification($userId, $body, '/settings?tab=security', 'security', true);
                    $html = \App\Core\EmailTemplateBuilder::make()->theme('warning')->title($subject)->paragraph($body)->render();
                    if (!EmailDispatchService::sendRaw($user->email, $subject, $html, null, null, null, 'security_alert', ['tenant_id' => $tenantId])) {
                        Log::warning('[2FA] Security-change email was not delivered', ['user_id' => $userId, 'tenant_id' => $tenantId]);
                    }
                });
            });
        } catch (\Throwable $e) {
            Log::warning('[2FA] Security-change notification failed', ['user_id' => $userId, 'tenant_id' => $tenantId, 'exception' => get_class($e)]);
        }
    }

    /**
     * Get all trusted devices for a user.
     */
    public static function getTrustedDevices(int $userId): array
    {
        $tenantId = TenantContext::getId();

        $devices = DB::select(
            "SELECT id, device_name, ip_address, trusted_at, last_used_at, expires_at
             FROM user_trusted_devices
             WHERE user_id = ? AND tenant_id = ? AND is_revoked = 0 AND expires_at > NOW()
             ORDER BY last_used_at DESC",
            [$userId, $tenantId]
        );

        return array_map(fn ($d) => (array) $d, $devices);
    }

    /**
     * Revoke a specific trusted device.
     */
    public static function revokeDevice(int $userId, int $deviceId, string $reason = 'user_action'): bool
    {
        $tenantId = TenantContext::getId();

        $affected = DB::update(
            "UPDATE user_trusted_devices
             SET is_revoked = 1, revoked_at = NOW(), revoked_reason = ?
             WHERE id = ? AND user_id = ? AND tenant_id = ?",
            [$reason, $deviceId, $userId, $tenantId]
        );

        return $affected > 0;
    }

    /**
     * Revoke all trusted devices for a user.
     *
     * @return int  Number of devices revoked
     */
    public static function revokeAllDevices(int $userId, string $reason = 'user_action'): int
    {
        $tenantId = TenantContext::getId();

        $affected = DB::update(
            "UPDATE user_trusted_devices
             SET is_revoked = 1, revoked_at = NOW(), revoked_reason = ?
             WHERE user_id = ? AND tenant_id = ? AND is_revoked = 0",
            [$reason, $userId, $tenantId]
        );

        // The caller's response clears the browser cookies
        // (forgetTrustedDeviceCookies); revocation itself is the row above.
        return $affected;
    }

    /**
     * Admin: Reset 2FA for a user (with audit logging).
     *
     * @return array{success: bool, error?: string}
     */
    public static function adminReset(int $userId, int $adminId, string $reason): array
    {
        $tenantId = TenantContext::getId();

        if (empty(trim($reason))) {
            return ['success' => false, 'error' => 'A reason is required for 2FA reset.'];
        }

        DB::beginTransaction();
        try {
            $user = DB::table('users')->where('id', $userId)->where('tenant_id', $tenantId)->lockForUpdate()->first();
            if (!$user) {
                DB::rollBack();
                return ['success' => false, 'error' => 'User not found.'];
            }
            $ip = request()->ip();
            $userAgent = request()->userAgent();

            DB::insert(
                "INSERT INTO totp_admin_overrides
                 (user_id, admin_id, tenant_id, action_type, reason, ip_address, user_agent)
                 VALUES (?, ?, ?, 'reset', ?, ?, ?)",
                [$userId, $adminId, $tenantId, $reason, $ip, $userAgent]
            );

            DB::delete("DELETE FROM user_totp_settings WHERE user_id = ? AND tenant_id = ?", [$userId, $tenantId]);
            DB::delete("DELETE FROM user_backup_codes WHERE user_id = ? AND tenant_id = ?", [$userId, $tenantId]);
            DB::update("UPDATE users SET totp_enabled = 0, totp_setup_required = 1 WHERE id = ? AND tenant_id = ?", [$userId, $tenantId]);
            self::revokeAllDevices($userId, 'admin_2fa_reset');
            if (app(TokenService::class)->revokeAllTokensForUser($userId, 'admin_2fa_reset') < 1) {
                throw new \RuntimeException('Session revocation failed.');
            }
            DB::afterCommit(fn () => self::notifySecurityChange($userId, $tenantId));

            DB::commit();
            return ['success' => true];
        } catch (\Exception $e) {
            DB::rollBack();
            Log::error("Admin TOTP reset error for user $userId by admin $adminId: " . $e->getMessage());
            return ['success' => false, 'error' => 'Failed to reset 2FA.'];
        }
    }

    /**
     * Record a 2FA verification attempt.
     */
    public static function recordAttempt(
        int $userId,
        bool $successful,
        string $type = 'totp',
        ?string $failureReason = null,
        ?int $tenantId = null
    ): void
    {
        $tenantId = self::resolveTenantId($tenantId);
        $ip = request()->ip();
        $userAgent = request()->userAgent();

        DB::insert(
            "INSERT INTO totp_verification_attempts
             (user_id, tenant_id, ip_address, user_agent, attempt_type, is_successful, failure_reason)
             VALUES (?, ?, ?, ?, ?, ?, ?)",
            [$userId, $tenantId, $ip, $userAgent, $type, $successful ? 1 : 0, $failureReason]
        );

        if ($successful) {
            DB::delete(
                "DELETE FROM totp_verification_attempts
                 WHERE user_id = ? AND tenant_id = ? AND is_successful = 0",
                [$userId, $tenantId]
            );
        }
    }

    // ─── Private helpers ────────────────────────────────────────────

    /**
     * Resolve an explicit tenant binding, falling back to the active request
     * tenant for authenticated settings flows.
     */
    private static function resolveTenantId(?int $tenantId): int
    {
        $resolved = $tenantId ?? (int) TenantContext::getId();
        if (!$resolved || $resolved < 1) {
            throw new \RuntimeException('A tenant context is required for two-factor authentication.');
        }

        return (int) $resolved;
    }

    /**
     * Generate a random backup code (format: XXXX-XXXX).
     */
    private static function generateRandomCode(): string
    {
        $chars = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
        $code = '';

        for ($i = 0; $i < self::BACKUP_CODE_LENGTH; $i++) {
            $code .= $chars[random_int(0, strlen($chars) - 1)];
        }

        return substr($code, 0, 4) . '-' . substr($code, 4);
    }

    /**
     * Parse user agent string to get a human-readable device name.
     */
    private static function parseDeviceName(?string $userAgent): string
    {
        if (!$userAgent) {
            return 'Unknown device';
        }

        $browser = 'Unknown browser';
        $os = 'Unknown OS';

        if (str_contains($userAgent, 'Firefox')) {
            $browser = 'Firefox';
        } elseif (str_contains($userAgent, 'Edg')) {
            $browser = 'Edge';
        } elseif (str_contains($userAgent, 'Chrome')) {
            $browser = 'Chrome';
        } elseif (str_contains($userAgent, 'Safari')) {
            $browser = 'Safari';
        } elseif (str_contains($userAgent, 'MSIE') || str_contains($userAgent, 'Trident')) {
            $browser = 'Internet Explorer';
        }

        if (str_contains($userAgent, 'iPhone') || str_contains($userAgent, 'iPad')) {
            $os = 'iOS';
        } elseif (str_contains($userAgent, 'Android')) {
            $os = 'Android';
        } elseif (str_contains($userAgent, 'Windows')) {
            $os = 'Windows';
        } elseif (str_contains($userAgent, 'Mac')) {
            $os = 'macOS';
        } elseif (str_contains($userAgent, 'Linux')) {
            $os = 'Linux';
        }

        return "$browser on $os";
    }
}
