<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use App\Core\TenantContext;
use Illuminate\Support\Facades\DB;

/**
 * InsuranceCertificateService — Native Eloquent/DB implementation for insurance certificate management.
 *
 * Handles CRUD, verification, rejection for insurance certificates.
 * Used by both AdminInsuranceCertificateController and UserInsuranceController.
 */
class InsuranceCertificateService
{
    /**
     * Statuses that are never "expiring soon", whatever the expiry date. ONE
     * list for the Expiring Soon tab (getAll) and its count (getStats).
     */
    private const NOT_EXPIRING_SOON_STATUSES = ['expired', 'rejected', 'revoked'];

    /**
     * Get all certificates for a specific user (tenant-scoped).
     */
    public function getUserCertificates(int $userId): array
    {
        $tenantId = TenantContext::getId();

        return DB::table('insurance_certificates')
            ->select($this->safeColumns())
            ->where('tenant_id', $tenantId)
            ->where('user_id', $userId)
            ->orderByDesc('created_at')
            ->get()
            ->map(fn ($row) => (array) $row)
            ->toArray();
    }

    /**
     * One member's insurance in a single word: 'verified' when a checked
     * certificate is in date (its expiry date is its last good day, as in
     * getAll()), otherwise 'pending' when one waits to be checked, otherwise
     * 'expired' when one has run out, otherwise 'none'.
     *
     * Worked out each time, never stored: a stored word cannot change by itself
     * on the expiry date. users.insurance_status was such a copy, and nothing
     * has written it since 20 March 2026. Do not read it.
     */
    public function getMemberStatus(int $userId): string
    {
        $today = now()->toDateString();

        $statuses = DB::table('insurance_certificates')
            ->where('tenant_id', TenantContext::getId())
            ->where('user_id', $userId)
            ->get(['status', 'expiry_date'])
            ->map(static fn ($certificate): string => match ($certificate->status) {
                'verified' => $certificate->expiry_date !== null && $certificate->expiry_date < $today ? 'expired' : 'verified',
                'pending', 'submitted' => 'pending',
                'expired' => 'expired',
                default => 'none',
            });

        foreach (['verified', 'pending', 'expired'] as $status) {
            if ($statuses->contains($status)) {
                return $status;
            }
        }

        return 'none';
    }

    /**
     * Get a single certificate by ID (tenant-scoped).
     */
    public function getById(int $id): ?array
    {
        $tenantId = TenantContext::getId();

        $record = DB::table('insurance_certificates')
            ->select($this->safeColumns())
            ->where('id', $id)
            ->where('tenant_id', $tenantId)
            ->first();

        return $record ? (array) $record : null;
    }

    /**
     * Get all certificates with filters and pagination (admin).
     *
     * For staff only: each row names its member and whoever checked it, surname
     * included. Both must be accounts of this community, or the name is null.
     *
     * @return array{data: array, pagination: array{total: int, page: int, per_page: int}}
     */
    public function getAll(array $filters = []): array
    {
        $tenantId = TenantContext::getId();
        $page = max(1, (int) ($filters['page'] ?? 1));
        $perPage = max(1, min(100, (int) ($filters['per_page'] ?? 25)));

        $query = DB::table('insurance_certificates')
            ->leftJoin('users as member', function ($join) use ($tenantId): void {
                $join->on('member.id', '=', 'insurance_certificates.user_id')
                    ->where('member.tenant_id', '=', $tenantId);
            })
            ->leftJoin('users as verifier', function ($join) use ($tenantId): void {
                $join->on('verifier.id', '=', 'insurance_certificates.verified_by')
                    ->where('verifier.tenant_id', '=', $tenantId);
            })
            ->where('insurance_certificates.tenant_id', $tenantId);

        if (!empty($filters['status'])) {
            // 'pending_review' is a UI-level alias for the union of
            // pending + submitted — both are pre-verification states a
            // broker still needs to action. Same semantic as the Vetting
            // module; without this, a "Pending Review" stat-card click
            // would only show literal-pending records and hide submitted
            // certificates the broker still owns.
            if ($filters['status'] === 'pending_review') {
                $query->whereIn('insurance_certificates.status', ['pending', 'submitted']);
            } else {
                $query->where('insurance_certificates.status', $filters['status']);
            }
        }

        if (!empty($filters['insurance_type'])) {
            $query->where('insurance_certificates.insurance_type', $filters['insurance_type']);
        }

        // One member's certificates, for "Manage" on their page in the admin area.
        if (!empty($filters['user_id'])) {
            $query->where('insurance_certificates.user_id', (int) $filters['user_id']);
        }

        if (!empty($filters['search'])) {
            $search = '%' . $filters['search'] . '%';
            $query->where(function ($q) use ($search) {
                $q->where('insurance_certificates.provider_name', 'LIKE', $search)
                  ->orWhere('insurance_certificates.insurance_type', 'LIKE', $search)
                  ->orWhereRaw("CONCAT_WS(' ', member.first_name, member.last_name) LIKE ?", [$search])
                  ->orWhere('member.organization_name', 'LIKE', $search)
                  ->orWhere('member.email', 'LIKE', $search);
            });
        }

        if (!empty($filters['expiring_soon'])) {
            // The community's own "Insurance expiry warning (days)", the same
            // number the page uses for its days-left label. A fixed 30 until
            // 1 Dec 2026, whatever the community had set.
            // Same statuses as the count in getStats(): a rejected or revoked
            // certificate is not one a broker needs to chase for renewal.
            // Until 2 Dec 2026 the list left out only 'expired', so it could
            // show more rows than the number on the tab's card.
            $warningDays = BrokerControlConfigService::insuranceExpiryWarningDays($tenantId);
            $query->where('insurance_certificates.expiry_date', '<=', now()->addDays($warningDays)->toDateString())
                  ->where('insurance_certificates.expiry_date', '>=', now()->toDateString())
                  ->whereNotIn('insurance_certificates.status', self::NOT_EXPIRING_SOON_STATUSES);
        }

        if (!empty($filters['expired'])) {
            $query->where(function ($q) {
                $q->where('insurance_certificates.expiry_date', '<', now()->toDateString())
                  ->orWhere('insurance_certificates.status', 'expired');
            });
        }

        $total = $query->count();

        $data = $query->select([
                ...$this->safeColumns('insurance_certificates.'),
                'member.first_name', 'member.last_name', 'member.profile_type', 'member.organization_name',
                'member.email', 'member.avatar_url',
                'verifier.first_name as verifier_first_name', 'verifier.last_name as verifier_last_name',
                'verifier.profile_type as verifier_profile_type', 'verifier.organization_name as verifier_organization_name',
            ])
            ->orderByDesc('insurance_certificates.created_at')
            ->offset(($page - 1) * $perPage)
            ->limit($perPage)
            ->get()
            ->map(fn ($row) => (array) $row)
            ->toArray();

        return [
            'data' => $data,
            'pagination' => [
                'total' => $total,
                'page' => $page,
                'per_page' => $perPage,
            ],
        ];
    }

    /**
     * Get aggregate stats for insurance certificates (admin dashboard).
     */
    public function getStats(): array
    {
        $tenantId = TenantContext::getId();

        // Same window as the Expiring Soon list (see getAll()).
        $warningDays = BrokerControlConfigService::insuranceExpiryWarningDays($tenantId);

        $notSoon = "'" . implode("','", self::NOT_EXPIRING_SOON_STATUSES) . "'";

        $counts = DB::table('insurance_certificates')
            ->where('tenant_id', $tenantId)
            ->selectRaw("
                COUNT(*) as total,
                SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending,
                SUM(CASE WHEN status = 'submitted' THEN 1 ELSE 0 END) as submitted,
                SUM(CASE WHEN status = 'verified' THEN 1 ELSE 0 END) as verified,
                SUM(CASE WHEN status = 'expired' THEN 1 ELSE 0 END) as expired,
                SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END) as rejected,
                SUM(CASE WHEN status = 'revoked' THEN 1 ELSE 0 END) as revoked,
                SUM(CASE WHEN expiry_date IS NOT NULL AND expiry_date <= DATE_ADD(CURDATE(), INTERVAL ? DAY) AND expiry_date >= CURDATE() AND status NOT IN ({$notSoon}) THEN 1 ELSE 0 END) as expiring_soon
            ", [$warningDays])
            ->first();

        return [
            'total' => (int) ($counts->total ?? 0),
            'pending' => (int) ($counts->pending ?? 0),
            'submitted' => (int) ($counts->submitted ?? 0),
            // pending_review = pending + submitted — pre-verification states
            // the broker still owns for insurance certificates.
            'pending_review' => (int) ($counts->pending ?? 0) + (int) ($counts->submitted ?? 0),
            'verified' => (int) ($counts->verified ?? 0),
            'expired' => (int) ($counts->expired ?? 0),
            'rejected' => (int) ($counts->rejected ?? 0),
            'revoked' => (int) ($counts->revoked ?? 0),
            'expiring_soon' => (int) ($counts->expiring_soon ?? 0),
        ];
    }

    /**
     * Create a new insurance certificate record.
     */
    public function create(array $data): int
    {
        $tenantId = TenantContext::getId();

        $id = DB::table('insurance_certificates')->insertGetId([
            'tenant_id' => $tenantId,
            'user_id' => (int) $data['user_id'],
            'insurance_type' => $data['insurance_type'] ?? 'public_liability',
            'provider_name' => $data['provider_name'] ?? null,
            'start_date' => $data['start_date'] ?? null,
            'expiry_date' => $data['expiry_date'] ?? null,
            'certificate_file_path' => null,
            'policy_number' => null,
            'coverage_amount' => null,
            'status' => $data['status'] ?? 'pending',
            'notes' => null,
            'created_at' => now(),
        ]);

        return (int) $id;
    }

    /**
     * Update an existing insurance certificate.
     */
    public function update(int $id, array $data): bool
    {
        $tenantId = TenantContext::getId();

        $allowedFields = [
            'insurance_type', 'provider_name', 'start_date', 'expiry_date',
        ];

        $updates = collect($data)->only($allowedFields)->all();
        $updates['updated_at'] = now();

        $affected = DB::table('insurance_certificates')
            ->where('id', $id)
            ->where('tenant_id', $tenantId)
            ->update($updates);

        return $affected > 0;
    }

    /**
     * Verify an insurance certificate (admin action).
     */
    public function verify(int $id, int $adminId): bool
    {
        $tenantId = TenantContext::getId();
        $now = now();

        $affected = DB::table('insurance_certificates')
            ->where('id', $id)
            ->where('tenant_id', $tenantId)
            ->update([
                'status' => 'verified',
                'verified_by' => $adminId,
                'verified_at' => $now,
                'updated_at' => $now,
            ]);

        return $affected > 0;
    }

    /**
     * Reject an insurance certificate (admin action).
     */
    public function reject(int $id, int $adminId, string $reason): bool
    {
        $tenantId = TenantContext::getId();
        $now = now();

        $affected = DB::table('insurance_certificates')
            ->where('id', $id)
            ->where('tenant_id', $tenantId)
            ->update([
                'status' => 'rejected',
                'verified_by' => $adminId,
                'verified_at' => $now,
                'notes' => $reason,
                'updated_at' => $now,
            ]);

        return $affected > 0;
    }

    /**
     * Delete an insurance certificate.
     */
    public function delete(int $id): bool
    {
        $tenantId = TenantContext::getId();

        $record = DB::table('insurance_certificates')
            ->where('id', $id)
            ->where('tenant_id', $tenantId)
            ->first();

        if (!$record) {
            return false;
        }

        DB::table('insurance_certificates')
            ->where('id', $id)
            ->where('tenant_id', $tenantId)
            ->delete();

        return true;
    }

    /** @return list<string> */
    private function safeColumns(string $prefix = ''): array
    {
        return array_map(
            static fn (string $column): string => $prefix . $column,
            [
                'id', 'tenant_id', 'user_id', 'insurance_type', 'provider_name',
                'start_date', 'expiry_date', 'status', 'verified_by',
                'verified_at', 'created_at', 'updated_at',
            ],
        );
    }
}
