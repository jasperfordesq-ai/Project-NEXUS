<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use App\Core\TenantContext;
use App\Jobs\FillCategoryNameTranslations;
use App\Support\Members\MemberDirectoryVisibility;
use App\Support\Members\MemberProfileVisibility;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * SkillTaxonomyService — Laravel DI-based service for skill taxonomy.
 *
 * Manages hierarchical skill categories and user skill assignments.
 */
class SkillTaxonomyService
{
    private static array $errors = [];

    public function getErrors(): array
    {
        return self::$errors;
    }

    // =========================================================================
    // CATEGORY MANAGEMENT
    // =========================================================================

    /**
     * Get skill categories, optionally filtered by parent.
     */
    public function getCategories(?int $parentId = null): array
    {
        $tenantId = TenantContext::getId();

        $query = DB::table('skill_categories')
            ->where('tenant_id', $tenantId)
            ->where('is_active', true)
            ->orderBy('display_order')
            ->orderBy('name');

        if ($parentId !== null) {
            $query->where('parent_id', $parentId);
        }

        return $query->get()->map(fn ($r) => (array) $r)->all();
    }

    /**
     * Get the full taxonomy tree for a tenant, counted for this viewer.
     */
    public function getTree(bool $activeOnly = true, ?int $viewerId = null): array
    {
        $tenantId = TenantContext::getId();

        $query = DB::table('skill_categories')
            ->where('tenant_id', $tenantId)
            ->orderBy('display_order')
            ->orderBy('name');

        if ($activeOnly) {
            $query->where('is_active', true);
        }

        $rows = $query->get()->map(fn ($r) => (array) $r)->all();

        // Auto-seed defaults if no categories exist
        if (empty($rows)) {
            $this->seedDefaults($tenantId);
            $rows = DB::table('skill_categories')
                ->where('tenant_id', $tenantId)
                ->where('is_active', true)
                ->orderBy('display_order')
                ->orderBy('name')
                ->get()
                ->map(fn ($r) => (array) $r)
                ->all();
        }

        return $this->buildTree($this->withCounts($rows, (int) $tenantId, $viewerId));
    }

    /**
     * Get a single category by ID.
     */
    public function getCategoryById(int $id): ?array
    {
        $row = DB::table('skill_categories')
            ->where('id', $id)
            ->where('tenant_id', TenantContext::getId())
            ->first();

        return $row ? (array) $row : null;
    }

    /**
     * Create a new skill category.
     */
    public function createCategory(array $data): ?int
    {
        self::$errors = [];
        $tenantId = TenantContext::getId();

        $name = trim($data['name'] ?? '');
        if (empty($name) || strlen($name) > 100) {
            self::$errors[] = ['code' => 'VALIDATION_ERROR', 'message' => __('api.skill_category_name_required'), 'field' => 'name'];
            return null;
        }

        $slug     = $this->generateSlug($name);
        $parentId = ! empty($data['parent_id']) ? (int) $data['parent_id'] : null;

        // Verify parent exists if provided
        if ($parentId !== null) {
            $parentExists = DB::table('skill_categories')
                ->where('id', $parentId)
                ->where('tenant_id', $tenantId)
                ->exists();

            if (! $parentExists) {
                self::$errors[] = ['code' => 'NOT_FOUND', 'message' => __('api.parent_category_not_found'), 'field' => 'parent_id'];
                return null;
            }
        }

        // Check for duplicate slug at same level
        $slugQuery = DB::table('skill_categories')
            ->where('tenant_id', $tenantId)
            ->where('slug', $slug);

        if ($parentId === null) {
            $slugQuery->whereNull('parent_id');
        } else {
            $slugQuery->where('parent_id', $parentId);
        }

        if ($slugQuery->exists()) {
            $slug .= '-' . time();
        }

        $id = DB::table('skill_categories')->insertGetId([
            'tenant_id'     => $tenantId,
            'name'          => $name,
            'slug'          => $slug,
            'parent_id'     => $parentId,
            'description'   => trim($data['description'] ?? ''),
            'icon'          => $data['icon'] ?? null,
            'display_order' => (int) ($data['display_order'] ?? 0),
            'is_active'     => 1,
        ]);
        // Its name in every platform language, in the background.
        FillCategoryNameTranslations::dispatch((int) $tenantId, 'skill_categories', (int) $id)->afterResponse();

        return $id;
    }

    /**
     * Update a category.
     */
    public function updateCategory(int $id, array $data): bool
    {
        self::$errors = [];
        $tenantId = TenantContext::getId();

        $exists = DB::table('skill_categories')
            ->where('id', $id)
            ->where('tenant_id', $tenantId)
            ->exists();

        if (! $exists) {
            self::$errors[] = ['code' => 'NOT_FOUND', 'message' => __('api.category_not_found')];
            return false;
        }

        $updates = [];

        if (isset($data['name'])) {
            $name = trim($data['name']);
            if (empty($name) || strlen($name) > 100) {
                self::$errors[] = ['code' => 'VALIDATION_ERROR', 'message' => __('api.skill_category_name_required'), 'field' => 'name'];
                return false;
            }
            $updates['name'] = $name;
            $updates['slug'] = $this->generateSlug($name);
            // Translations of the old name no longer apply (TaxonomyNameLocalizer).
            if (Schema::hasColumn('skill_categories', 'name_translations')) {
                $updates['name_translations'] = null;
            }
        }

        if (array_key_exists('parent_id', $data)) {
            $parentId = ! empty($data['parent_id']) ? (int) $data['parent_id'] : null;

            // E-062 F-312: the same check createCategory() applies — the parent
            // must exist in this community (the F-256 class on this table).
            if ($parentId !== null) {
                $parentExists = DB::table('skill_categories')
                    ->where('id', $parentId)
                    ->where('tenant_id', $tenantId)
                    ->exists();

                if (! $parentExists) {
                    self::$errors[] = ['code' => 'NOT_FOUND', 'message' => __('api.parent_category_not_found'), 'field' => 'parent_id'];
                    return false;
                }
            }

            $updates['parent_id'] = $parentId;
        }
        if (isset($data['description'])) {
            $updates['description'] = trim($data['description']);
        }
        if (isset($data['icon'])) {
            $updates['icon'] = $data['icon'];
        }
        if (isset($data['display_order'])) {
            $updates['display_order'] = (int) $data['display_order'];
        }
        if (isset($data['is_active'])) {
            $updates['is_active'] = (int) (bool) $data['is_active'];
        }

        if (empty($updates)) {
            return true;
        }

        DB::table('skill_categories')
            ->where('id', $id)
            ->where('tenant_id', $tenantId)
            ->update($updates);

        if (array_key_exists('name', $updates)) {
            // The new name in every platform language, in the background.
            FillCategoryNameTranslations::dispatch((int) $tenantId, 'skill_categories', $id)->afterResponse();
        }

        return true;
    }

    /**
     * Delete a category (soft: deactivate, or hard: remove if no skills assigned).
     */
    public function deleteCategory(int $id, bool $hard = false): bool
    {
        self::$errors = [];
        $tenantId = TenantContext::getId();

        if ($hard) {
            // Check if any skills reference this category
            $count = DB::table('user_skills')
                ->where('category_id', $id)
                ->where('tenant_id', $tenantId)
                ->count();

            if ($count > 0) {
                self::$errors[] = ['code' => 'HAS_DEPENDENCIES', 'message' => __('api.skill_category_has_skills')];
                return false;
            }

            // Move child categories to parent (or null)
            $cat = DB::table('skill_categories')
                ->where('id', $id)
                ->where('tenant_id', $tenantId)
                ->first();

            if ($cat) {
                DB::table('skill_categories')
                    ->where('parent_id', $id)
                    ->where('tenant_id', $tenantId)
                    ->update(['parent_id' => $cat->parent_id]);
            }

            DB::table('skill_categories')
                ->where('id', $id)
                ->where('tenant_id', $tenantId)
                ->delete();
        } else {
            DB::table('skill_categories')
                ->where('id', $id)
                ->where('tenant_id', $tenantId)
                ->update(['is_active' => 0]);
        }

        return true;
    }

    // =========================================================================
    // USER SKILLS
    // =========================================================================

    /**
     * Search skills by name (autocomplete).
     */
    public function search(string $term, int $limit = 20): array
    {
        $tenantId = TenantContext::getId();

        return DB::table('skill_categories')
            ->where('tenant_id', $tenantId)
            ->where('is_active', true)
            ->where('name', 'LIKE', '%' . $term . '%')
            ->orderBy('name')
            ->limit($limit)
            ->get()
            ->map(fn ($r) => (array) $r)
            ->all();
    }

    // getMySkills() was deleted on 2026-08-28. It was an unreachable near-copy of
    // getUserSkills() below — no caller anywhere, because the route
    // GET /v2/users/me/skills goes to SkillTaxonomyController::getMySkills(),
    // which calls getUserSkills(). The copy joined
    // `skill_categories` on `us.skill_id`, a column `user_skills` does not have
    // (it keys categories by `category_id`), so anyone who did wire it up would
    // have got a 500 from an SQL error. The db-column gate could not see it:
    // join()/where() are deliberately out of its scope because they can name a
    // joined table's column. getUserSkills() joins on `us.category_id` and is
    // correct — do not reintroduce a second version of this query.

    /**
     * Get skills for a user (full view with endorsement counts).
     */
    public function getUserSkills(int $userId): array
    {
        $tenantId = TenantContext::getId();

        return DB::table('user_skills as us')
            ->leftJoin('skill_categories as sc', fn ($join) => $join->on('us.category_id', '=', 'sc.id')->on('sc.tenant_id', '=', 'us.tenant_id'))
            ->where('us.user_id', $userId)
            ->where('us.tenant_id', $tenantId)
            ->select(
                'us.id', 'us.user_id', 'us.tenant_id', 'us.category_id', 'us.skill_name',
                'us.proficiency as proficiency_level',
                'us.is_offering', 'us.is_requesting', 'us.created_at',
                'sc.name as category_name', 'sc.slug as category_slug',
                DB::raw('(SELECT COUNT(*) FROM skill_endorsements se JOIN users e ON e.id = se.endorser_id AND e.tenant_id = se.tenant_id AND e.status = \'active\' WHERE se.endorsed_id = us.user_id AND se.skill_name = us.skill_name AND se.tenant_id = us.tenant_id) as endorsement_count')
            )
            ->orderBy('us.skill_name')
            ->get()
            // The category name in the reader's language (names are translated ahead of time).
            ->map(fn ($r) => ['category_name' => \App\Services\Translation\TaxonomyNameLocalizer::nameFor('skill_categories', $r->category_id, $r->category_name)] + (array) $r)
            ->all();
    }

    /**
     * Add a skill to a user (full version with validation).
     */
    public function addUserSkill(int $userId, array $data): ?int
    {
        self::$errors = [];
        $tenantId = TenantContext::getId();

        $skillName = trim($data['skill_name'] ?? '');
        if ($skillName === '' || mb_strlen($skillName) > 100) {
            self::$errors[] = ['code' => 'VALIDATION_ERROR', 'message' => __('api.skill_name_required_max'), 'field' => 'skill_name'];
            return null;
        }

        $categoryId  = ! empty($data['category_id']) ? (int) $data['category_id'] : null;
        if (! $this->categoryIsOurs($categoryId, $tenantId)) {
            return null;
        }
        $proficiency = $data['proficiency_level'] ?? $data['proficiency'] ?? 'intermediate';
        $validProficiencies = ['beginner', 'intermediate', 'advanced', 'expert'];
        if (! in_array($proficiency, $validProficiencies)) {
            $proficiency = 'intermediate';
        }

        // Check for duplicate
        $existing = DB::table('user_skills')
            ->where('user_id', $userId)
            ->where('tenant_id', $tenantId)
            ->where('skill_name', $skillName)
            ->exists();

        if ($existing) {
            self::$errors[] = ['code' => 'DUPLICATE', 'message' => __('api.skill_already_added'), 'field' => 'skill_name'];
            return null;
        }

        $id = DB::table('user_skills')->insertGetId([
            'user_id'        => $userId,
            'tenant_id'      => $tenantId,
            'category_id'    => $categoryId,
            'skill_name'     => $skillName,
            'proficiency'    => $proficiency,
            'is_offering'    => (int) (bool) ($data['is_offering'] ?? true),
            'is_requesting'  => (int) (bool) ($data['is_requesting'] ?? false),
        ]);
        MemberSkillList::refreshCopy($userId, (int) $tenantId);

        return $id;
    }

    /** Records an error and answers false when the category is not one of this community's (F-682). */
    private function categoryIsOurs(?int $categoryId, int $tenantId): bool
    {
        if ($categoryId === null
            || DB::table('skill_categories')->where('id', $categoryId)->where('tenant_id', $tenantId)->exists()) {
            return true;
        }

        self::$errors[] = ['code' => 'VALIDATION_INVALID_VALUE', 'message' => __('api.category_not_found'), 'field' => 'category_id'];

        return false;
    }

    /**
     * Remove a skill from a user's profile (simple version).
     */
    public function removeSkill(int $userId, int $userSkillId): bool
    {
        $tenantId = TenantContext::getId();
        $removed = DB::table('user_skills')
            ->where('id', $userSkillId)
            ->where('user_id', $userId)
            ->where('tenant_id', $tenantId)
            ->delete() > 0;
        if ($removed) {
            MemberSkillList::refreshCopy($userId, (int) $tenantId);
        }

        return $removed;
    }

    /**
     * Update a user skill.
     */
    public function updateUserSkill(int $userId, int $skillId, array $data): bool
    {
        self::$errors = [];
        $tenantId = TenantContext::getId();

        $exists = DB::table('user_skills')
            ->where('id', $skillId)
            ->where('user_id', $userId)
            ->where('tenant_id', $tenantId)
            ->exists();

        if (! $exists) {
            self::$errors[] = ['code' => 'NOT_FOUND', 'message' => __('api.skill_not_found')];
            return false;
        }

        $updates = [];

        // Sent as null, it takes the skill out of its category.
        if (array_key_exists('category_id', $data)) {
            $updates['category_id'] = ! empty($data['category_id']) ? (int) $data['category_id'] : null;
            if (! $this->categoryIsOurs($updates['category_id'], $tenantId)) {
                return false;
            }
        }
        $profVal = $data['proficiency_level'] ?? $data['proficiency'] ?? null;
        if ($profVal !== null) {
            $valid = ['beginner', 'intermediate', 'advanced', 'expert'];
            if (in_array($profVal, $valid)) {
                $updates['proficiency'] = $profVal;
            }
        }
        if (isset($data['is_offering'])) {
            $updates['is_offering'] = (int) (bool) $data['is_offering'];
        }
        if (isset($data['is_requesting'])) {
            $updates['is_requesting'] = (int) (bool) $data['is_requesting'];
        }

        if (empty($updates)) {
            return true;
        }

        DB::table('user_skills')
            ->where('id', $skillId)
            ->where('user_id', $userId)
            ->where('tenant_id', $tenantId)
            ->update($updates);
        if (isset($updates['is_offering'])) {
            MemberSkillList::refreshCopy($userId, (int) $tenantId);
        }

        return true;
    }

    /**
     * Remove a user skill (full version).
     */
    public function removeUserSkill(int $userId, int $skillId): bool
    {
        // Already gone is what the member asked for, so it is not a failure.
        $this->removeSkill($userId, $skillId);

        return true;
    }

    /**
     * Search/autocomplete skills across the tenant (by user skill names).
     *
     * One row per skill, with the members this viewer would find under it and
     * the category most of them file it under.
     */
    public function searchSkills(string $query, int $limit = 20, ?int $viewerId = null): array
    {
        $tenantId = (int) TenantContext::getId();

        $names = $this->findableSkills($tenantId, $viewerId)
            ->where('us.skill_name', 'LIKE', '%' . addcslashes($query, '%_\\') . '%')
            ->groupBy('us.skill_name')
            ->orderByDesc(DB::raw('COUNT(DISTINCT u.id)'))
            ->orderBy('us.skill_name')
            ->limit($limit)
            ->select('us.skill_name', DB::raw('COUNT(DISTINCT u.id) as user_count'))
            ->get();
        if ($names->isEmpty()) {
            return [];
        }

        $usual = $this->findableSkills($tenantId, $viewerId)
            ->join('skill_categories as sc', fn ($join) => $join->on('sc.id', '=', 'us.category_id')->on('sc.tenant_id', '=', 'us.tenant_id'))
            ->where('sc.is_active', 1)
            ->whereIn('us.skill_name', $names->pluck('skill_name')->all())
            ->groupBy('us.skill_name', 'us.category_id')
            ->orderBy(DB::raw('COUNT(*)'))
            ->select('us.skill_name', 'us.category_id')
            ->get()
            // Rarest first, so the most used category is the one that stays.
            ->mapWithKeys(fn ($r) => [mb_strtolower($r->skill_name) => (int) $r->category_id]);

        return $names->map(fn ($r) => [
            'skill_name' => $r->skill_name,
            'category_id' => $usual[mb_strtolower($r->skill_name)] ?? null,
            'user_count' => (int) $r->user_count,
        ])->all();
    }

    /**
     * Get skills breakdown for a category (with user counts).
     *
     * The numbers are the members getMembersWithSkill() lists for the skill.
     * They counted everyone, so a skill promised "4 members" and opened on
     * nobody when those members were suspended, hidden or blocked.
     */
    public function getCategorySkills(int $categoryId, ?int $viewerId = null): array
    {
        $tenantId = (int) TenantContext::getId();

        $names = $this->findableSkills($tenantId, $viewerId)
            ->where('us.category_id', $categoryId)
            ->distinct()
            ->pluck('us.skill_name')
            ->all();
        if ($names === []) {
            return [];
        }

        // Counted by name in every category, as the member list is.
        return $this->findableSkills($tenantId, $viewerId)
            ->whereIn('us.skill_name', $names)
            ->groupBy('us.skill_name')
            ->orderByDesc(DB::raw('COUNT(DISTINCT u.id)'))
            ->orderBy('us.skill_name')
            ->select(
                'us.skill_name',
                DB::raw('COUNT(DISTINCT u.id) as user_count'),
                DB::raw('CAST(SUM(us.is_offering) AS SIGNED) as offering_count'),
                DB::raw('CAST(SUM(us.is_requesting) AS SIGNED) as requesting_count')
            )
            ->get()
            ->map(fn ($r) => (array) $r)
            ->all();
    }

    /**
     * The skills of the members this viewer could find: `us` is the skill, `u`
     * the member. Every list and every count of "who can do X" starts here, so
     * a number and the list behind it cannot disagree.
     */
    private function findableSkills(int $tenantId, ?int $viewerId): Builder
    {
        $query = $this->listedSkills($tenantId);
        MemberProfileVisibility::applyToQuery($query, $tenantId, $viewerId, 'u', MemberProfileVisibility::viewerIsAdmin($viewerId));
        BlockUserService::applyBilateralExclusion($query, $tenantId, (int) $viewerId, 'u.id');

        return $query;
    }

    /** The skills of members the directory lists, before anything that depends on who is looking. */
    private function listedSkills(int $tenantId): Builder
    {
        $query = DB::table('user_skills as us')
            ->join('users as u', function ($join) {
                $join->on('u.id', '=', 'us.user_id')
                     ->whereColumn('u.tenant_id', 'us.tenant_id');
            })
            ->where('us.tenant_id', $tenantId)
            ->where('u.status', 'active');

        MemberDirectoryVisibility::applyToQuery($query, $tenantId, 'u');

        return $query;
    }

    /**
     * The skills members most want help with, for a list the whole community
     * shares: only members any signed-in member could find are counted.
     *
     * @return list<array{skill_name: string, request_count: int, offer_count: int}>
     */
    public function mostWanted(int $tenantId, int $limit): array
    {
        return $this->listedSkills($tenantId)
            ->where('u.is_approved', 1)
            ->where(static fn ($open) => $open->whereNull('u.privacy_profile')->orWhereIn('u.privacy_profile', ['public', 'members']))
            ->groupBy('us.skill_name')
            ->selectRaw('us.skill_name, SUM(us.is_requesting = 1) AS request_count, SUM(us.is_offering = 1) AS offer_count')
            ->havingRaw('request_count > 0')
            ->orderByDesc('request_count')
            ->orderBy('us.skill_name')
            ->limit($limit)
            ->get()
            ->map(static fn ($row): array => [
                'skill_name' => (string) $row->skill_name,
                'request_count' => (int) $row->request_count,
                'offer_count' => (int) $row->offer_count,
            ])
            ->values()
            ->all();
    }

    /**
     * Get members who have a specific skill.
     *
     * F-080: this is a DISCOVERY surface ("who can do X"), so it lists only
     * the members the directory would list (their own "show me in member
     * search" switch and the community's listing requirements), never a
     * member with a block either way with the viewer, never a
     * connections-only profile the viewer could not open, and shows
     * non-admin viewers a first name only.
     */
    public function getMembersWithSkill(string $skillName, int $limit = 30, ?int $viewerId = null): array
    {
        $tenantId = (int) TenantContext::getId();

        $query = $this->findableSkills($tenantId, $viewerId)
            ->where('us.skill_name', $skillName);
        // E-122: surnames are for staff of the community (brokers too).
        $viewerSeesSurnames = MemberProfileVisibility::viewerSeesSurnames($viewerId);

        return $query
            ->orderByRaw("FIELD(us.proficiency, 'expert', 'advanced', 'intermediate', 'beginner')")
            ->orderBy('u.first_name')
            ->limit($limit)
            ->select(
                'u.id', 'u.first_name', 'u.last_name', 'u.profile_type', 'u.organization_name', 'u.avatar_url as avatar',
                'us.proficiency as proficiency_level',
                'us.is_offering', 'us.is_requesting'
            )
            ->get()
            ->map(static function ($r) use ($viewerSeesSurnames): array {
                $row = (array) $r;
                if (! $viewerSeesSurnames) {
                    unset($row['last_name']);
                }

                return $row;
            })
            ->all();
    }

    // =========================================================================
    // HELPERS
    // =========================================================================

    /**
     * How much each category holds. `skills_count` is the length of the list
     * getCategorySkills() gives for it, so the directory's number and the list
     * it opens agree; `members_count` is the members it would find in it.
     *
     * @param list<array<string, mixed>> $rows
     * @return list<array<string, mixed>>
     */
    private function withCounts(array $rows, int $tenantId, ?int $viewerId): array
    {
        $counts = $this->findableSkills($tenantId, $viewerId)
            ->whereNotNull('us.category_id')
            ->groupBy('us.category_id')
            ->selectRaw('us.category_id, COUNT(DISTINCT us.skill_name) AS skills_count, COUNT(DISTINCT u.id) AS members_count')
            ->get()
            ->keyBy('category_id');

        return array_map(static fn (array $row): array => $row + [
            'skills_count' => (int) ($counts->get($row['id'])->skills_count ?? 0),
            'members_count' => (int) ($counts->get($row['id'])->members_count ?? 0),
        ], $rows);
    }

    private function buildTree(array $rows, ?int $parentId = null): array
    {
        $tree = [];
        foreach ($rows as $row) {
            $rowParent = ! empty($row['parent_id']) ? (int) $row['parent_id'] : null;
            if ($rowParent === $parentId) {
                $row['children'] = $this->buildTree($rows, (int) $row['id']);
                $tree[] = $row;
            }
        }
        return $tree;
    }

    private function generateSlug(string $name): string
    {
        // Transliterate first so "Cercanía" becomes "cercania", not "cercana".
        $slug = strtolower(Str::ascii(trim($name)));
        $slug = preg_replace('/[^a-z0-9\s-]/', '', $slug);
        $slug = preg_replace('/[\s-]+/', '-', $slug);
        return substr($slug, 0, 120);
    }

    private function seedDefaults(int $tenantId): void
    {
        $defaults = [
            ['Technology', 'technology', 'Tech & IT skills', 0],
            ['Home & Garden', 'home-garden', 'Home maintenance, gardening', 1],
            ['Education & Tutoring', 'education-tutoring', 'Teaching and mentoring', 2],
            ['Health & Wellbeing', 'health-wellbeing', 'Health, fitness, wellness', 3],
            ['Arts & Creative', 'arts-creative', 'Art, music, crafts', 4],
            ['Professional Services', 'professional-services', 'Admin, legal, finance', 5],
            ['Transport & Errands', 'transport-errands', 'Driving, shopping, deliveries', 6],
            ['Community & Social', 'community-social', 'Befriending, community work', 7],
        ];

        foreach ($defaults as [$name, $slug, $desc, $order]) {
            $exists = DB::table('skill_categories')
                ->where('tenant_id', $tenantId)
                ->where('slug', $slug)
                ->exists();

            if (! $exists) {
                DB::table('skill_categories')->insert([
                    'tenant_id'     => $tenantId,
                    'name'          => $name,
                    'slug'          => $slug,
                    'parent_id'     => null,
                    'description'   => $desc,
                    'display_order' => $order,
                    'is_active'     => 1,
                ]);
            }
        }
    }

    // =========================================================================
    // PROFICIENCY-WEIGHTED SKILLS (for SmartMatchingEngine)
    // =========================================================================

    /**
     * Return a map of skill_name => weight for a user, based on proficiency level.
     *
     * @return array<string, float>  ['skill_name_lowercase' => weight]
     */
    public static function getProficiencyWeightedSkills(int $userId, int $tenantId): array
    {
        static $cache = [];
        $key = "{$tenantId}:{$userId}";
        if (isset($cache[$key])) {
            return $cache[$key];
        }

        $weights = ['beginner' => 0.6, 'intermediate' => 1.0, 'advanced' => 1.3, 'expert' => 1.6];

        try {
            $rows = DB::table('user_skills')
                ->where('user_id', $userId)
                ->where('tenant_id', $tenantId)
                ->select(['skill_name', 'proficiency'])
                ->get();
        } catch (\Throwable $e) {
            return $cache[$key] = [];
        }

        $result = [];
        foreach ($rows as $row) {
            $name = strtolower(trim($row->skill_name));
            $result[$name] = $weights[$row->proficiency ?? ''] ?? 1.0;
        }

        return $cache[$key] = $result;
    }
}
