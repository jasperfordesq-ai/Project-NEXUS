// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Admin Panel TypeScript Types
 * Types for admin API requests and responses
 */

// ─────────────────────────────────────────────────────────────────────────────
// Groups - Advanced Management (Phase 3)
// ─────────────────────────────────────────────────────────────────────────────

export interface GroupType {
  id: number;
  name: string;
  description?: string;
  icon?: string;
  color?: string;
  member_count: number;
  created_at: string;
}

export interface GroupMember {
  user_id: number;
  user_name: string;
  user_avatar?: string;
  role: 'owner' | 'admin' | 'member';
  joined_at: string;
}

export interface GroupRecommendation {
  user_id: number;
  user_name: string;
  group_id: number;
  group_name: string;
  score: number;
  joined: boolean;
  created_at: string;
}

export interface FeaturedGroup {
  group_id: number;
  name: string;
  member_count: number;
  engagement_score?: number;
  geographic_diversity?: number;
  ranking_score?: number;
  is_featured: boolean;
  manual_rank?: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Residency Verification (AG43 — caring_community)
// ─────────────────────────────────────────────────────────────────────────────

export interface ResidencyVerification {
  id: number;
  tenant_id: number;
  user_id: number;
  declared_municipality: string;
  declared_postcode: string;
  declared_address: string | null;
  evidence_note: string | null;
  status: 'pending' | 'approved' | 'rejected';
  attested_by: number | null;
  attested_at: string | null;
  rejection_reason: string | null;
  created_at: string | null;
  updated_at: string | null;
  member?: { id: number; name: string; email: string | null };
}

// ─────────────────────────────────────────────────────────────────────────────
// Dashboard
// ─────────────────────────────────────────────────────────────────────────────

export interface AdminDashboardStats {
  /** Members, excluding deleted and anonymised accounts. */
  total_users: number | null;
  total_users_start_of_month?: number | null;
  members_delta_pct?: number | null;
  /** Members seen (sign-in or heartbeat) in the last `active_users_window_days`. */
  active_users: number | null;
  active_users_window_days?: number;
  /** The old "active" figure: approved accounts. */
  approved_users?: number | null;
  pending_users: number | null;
  total_listings: number | null;
  active_listings: number | null;
  /** Always null: listings keep no status history, so no month-on-month figure exists. */
  active_listings_delta_pct?: number | null;
  pending_listings?: number | null;
  /** Volunteering organisations awaiting an approve/decline decision. */
  pending_organisations?: number | null;
  /** All-time exchanges between members (system credit, donations, reversals excluded). */
  total_transactions: number | null;
  total_hours_exchanged: number | null;
  exchanges_this_month?: number | null;
  exchanges_last_month?: number | null;
  exchanges_delta_pct?: number | null;
  exchange_hours_this_month?: number | null;
  exchange_hours_last_month?: number | null;
  exchange_hours_delta_pct?: number | null;
  new_users_this_month: number | null;
  new_users_last_month?: number | null;
  new_users_delta_pct?: number | null;
  new_listings_this_month: number | null;
  new_listings_last_month?: number | null;
  /** True when at least one figure could not be computed; see `_failed_metrics`. */
  _partial?: boolean;
  _failed_metrics?: string[];
}

export interface MonthlyTrend {
  /** 'YYYY-MM' — the frontend formats it for the reader's locale. */
  month: string;
  users: number | null;
  listings: number | null;
  transactions: number | null;
  hours: number | null;
}

export interface ActivityLogEntry {
  id: number;
  user_id: number;
  user_name: string;
  user_email?: string;
  user_avatar?: string | null;
  action: string;
  description: string | null;
  description_code?: string | null;
  description_params?: Record<string, string | number>;
  ip_address?: string;
  created_at: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// User Management
// ─────────────────────────────────────────────────────────────────────────────

/** Where a member who has never signed in stands with their invitation (InvitationStates.php). */
export interface MemberInvitation {
  state: 'invited' | 'waiting' | 'has_password' | 'ran_out' | 'none';
  /** ISO 8601: when the button in their email stops working. */
  works_until: string | null;
}

export interface AdminUser {
  id: number;
  name: string;
  first_name: string;
  last_name: string;
  email: string;
  username?: string;
  avatar?: string | null;
  avatar_url?: string | null;
  role: 'member' | 'admin' | 'moderator' | 'tenant_admin' | 'super_admin';
  status: 'active' | 'inactive' | 'suspended' | 'pending' | 'banned' | 'deleted';
  email_verified_at?: string | null;
  tenant_id?: number;
  balance: number;
  total_earned?: number;
  total_spent?: number;
  has_2fa_enabled: boolean;
  is_super_admin: boolean;
  is_god?: boolean;
  is_tenant_super_admin?: boolean;
  is_admin?: boolean;
  listing_count?: number;
  profile_type?: string;
  level?: number;
  badges_count?: number;
  created_at: string;
  last_active_at?: string | null;
  last_login_at?: string | null;
  /** Null once they have signed in, or while they could not. */
  invitation?: MemberInvitation | null;
  onboarding_completed?: boolean;
}

export interface AdminUserDetail extends AdminUser {
  bio?: string;
  tagline?: string;
  location?: string;
  phone?: string;
  profile_type?: 'individual' | 'organisation';
  organization_name?: string;
  badges: AdminBadge[];
  permissions?: string[];
  roles?: string[];
  insurance_status?: 'none' | 'pending' | 'verified' | 'expired';
}

export interface AdminBadge {
  id: number;
  name: string;
  slug: string;
  description: string;
  icon?: string;
  awarded_at: string;
}

export interface UserListParams {
  page?: number;
  limit?: number;
  status?: 'all' | 'active' | 'pending' | 'suspended' | 'banned' | 'never_logged_in' | 'onboarding_incomplete' | 'no_location' | 'deleted';
  role?: string;
  search?: string;
  sort?: string;
  order?: 'asc' | 'desc';
  tenant_id?: number | string;
}

export interface CreateUserPayload {
  first_name: string;
  last_name: string;
  email: string;
  role: string;
  status?: string;
  phone?: string;
  password?: string;
  send_welcome_email?: boolean;
}

export interface UpdateUserPayload {
  first_name?: string;
  last_name?: string;
  email?: string;
  phone?: string;
  role?: string;
  status?: string;
  bio?: string;
  tagline?: string;
  location?: string;
  profile_type?: 'individual' | 'organisation';
  organization_name?: string;
  /** Mark the member's email confirmed. Only `true` is meaningful. */
  email_verified?: true;
}

export interface UserConsent {
  consent_type: string;
  name: string;
  description: string | null;
  category: string | null;
  is_required: boolean;
  consent_given: boolean;
  consent_version: string | null;
  given_at: string | null;
  withdrawn_at: string | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Config & Features
// ─────────────────────────────────────────────────────────────────────────────

export interface TenantConfig {
  tenant_id: number;
  features: Record<string, boolean>;
  modules: Record<string, boolean>;
  security_impact?: {
    biometric_login?: {
      credential_count: number;
      registered_users: number;
      passkey_only_users: number;
    };
  };
}

export interface CacheStats {
  redis_connected: boolean;
  redis_memory_used: string;
  redis_keys_count: number;
  cache_hit_rate: number;
}

export interface BackgroundJob {
  id: string;
  translation_key: string;
  /** @deprecated Display copy is translated client-side from translation_key. */
  name?: string;
  status: 'idle' | 'running' | 'failed';
  last_run_at: string | null;
  next_run_at: string | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Listings Administration
// ─────────────────────────────────────────────────────────────────────────────

export interface AdminListing {
  id: number;
  title: string;
  description?: string;
  type: string;
  status: 'active' | 'pending' | 'inactive' | 'archived';
  user_id: number;
  user_name: string;
  user_email?: string;
  user_avatar?: string | null;
  category_id?: number | null;
  category_name?: string | null;
  hours_estimated?: number | null;
  is_featured?: boolean;
  price?: number | null;
  tenant_id?: number;
  tenant_name?: string | null;
  created_at: string;
  updated_at?: string | null;
}

export interface FeaturedListing {
  id: number;
  listing_id: number;
  title: string;
  type: string;
  user_id: number;
  user_name: string;
  featured_at: string;
  featured_by?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Categories & Attributes
// ─────────────────────────────────────────────────────────────────────────────

export interface AdminCategory {
  id: number;
  name: string;
  slug: string;
  color: string;
  /** The theme's picture (lib/themeIcons key), or null for "choose automatically". */
  icon?: string | null;
  type: 'listing' | 'event' | 'blog' | 'vol_opportunity';
  listing_count: number;
  created_at: string;
  /** The name in other languages, language code => name (JSON text from the API). */
  name_translations?: string | Record<string, string> | null;
}

export interface AdminAttribute {
  id: number;
  name: string;
  slug: string;
  type: string;
  options?: string[] | null;
  category_id: number | null;
  category_name: string | null;
  is_active: boolean;
  target_type: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Gamification
// ─────────────────────────────────────────────────────────────────────────────

export interface GamificationStats {
  total_badges_awarded: number;
  active_users: number;
  total_xp_awarded: number;
  active_campaigns: number;
  badge_distribution: Array<{
    badge_key?: string;
    badge_name: string;
    name_code?: string | null;
    count: number;
  }>;
}

export interface Campaign {
  id: number;
  name: string;
  description: string;
  status: 'draft' | 'active' | 'paused' | 'completed';
  badge_id?: number;
  badge_key?: string;
  badge_name: string;
  target_audience: string;
  start_date: string | null;
  end_date: string | null;
  total_awards?: number;
  created_at: string;
}

export interface BadgeDefinition {
  id: number | null;
  key: string;
  name: string;
  name_code?: string | null;
  description: string;
  description_code?: string | null;
  icon: string;
  type: 'built_in' | 'custom';
  awarded_count: number;
}

export interface BadgeConfigEntry {
  key: string;
  name: string;
  name_code?: string | null;
  description: string;
  description_code?: string | null;
  icon: string;
  type: string;
  threshold: number;
  msg: string;
  badge_tier: 'core' | 'template' | 'custom';
  badge_class: 'quantity' | 'quality' | 'special' | 'verification';
  threshold_type: string;
  evaluation_method: string;
  config_json: Record<string, unknown> | null;
  rarity: string;
  xp_value: number;
  is_enabled: boolean;
  has_override: boolean;
}

export interface BadgeConfigUpdate {
  is_enabled: boolean;
  custom_threshold: number;
  custom_name: string;
  custom_description: string;
  custom_icon: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Matching & Broker
// ─────────────────────────────────────────────────────────────────────────────

export interface MatchApproval {
  id: number;
  user_1_id: number;
  user_1_name: string;
  user_1_email?: string;
  user_1_avatar?: string | null;
  user_2_id: number;
  user_2_name: string;
  user_2_email?: string;
  user_2_avatar?: string | null;
  listing_id?: number | null;
  listing_title?: string | null;
  listing_type?: string | null;
  listing_description?: string | null;
  match_score: number;
  match_type?: string;
  match_reasons?: string[];
  distance_km?: number | null;
  status: 'pending' | 'approved' | 'rejected';
  notes?: string | null;
  created_at: string;
  reviewed_at?: string | null;
  reviewer_id?: number | null;
  reviewer_name?: string | null;
}

export interface MatchApprovalDetail extends MatchApproval {
  user_1_bio?: string | null;
  user_1_location?: string | null;
  user_2_bio?: string | null;
  user_2_location?: string | null;
  listing_status?: string | null;
  category_name?: string | null;
}

/** A request nobody has taken up (broker "Unmet needs" page) */
export interface UnmetNeed {
  id: number;
  title: string;
  description: string;
  category_name: string | null;
  created_at: string;
  days_waiting: number;
  /** Members who currently have this request among their matches */
  matched_members: number;
  requester_id: number;
  requester_name: string;
}

export interface UnmetNeedsPage {
  items: UnmetNeed[];
  summary: { total: number; no_match: number; no_response: number };
  waiting_days: number;
  /** Whether a coordinator here can ask the community's AI for a summary */
  ai_available: boolean;
}

export interface UnmetNeedsAiSummary {
  summary: string;
  themes: Array<{ need: string; requests: number; suggestion: string }>;
}

export interface MatchApprovalStats {
  pending_count: number;
  approved_count: number;
  rejected_count: number;
  avg_approval_time: number;
  approval_rate: number;
  /** Mean hours from submission to decision — on the wire from MatchApprovalWorkflowService::getStatistics. */
  avg_review_hours?: number;
}

export interface MatchingGatesConfig {
  geo_hard_gate: boolean;
  missing_coords_mode: 'remote_only' | 'tenant_wide';
  dormancy_days: number;
  owner_dismissal_threshold: number;
}

export interface MatchingPillarWeights {
  relevance: number;
  feasibility: number;
  trust: number;
}

export interface MatchingAdjustments {
  mutual_bonus: number;
  freshness_max: number;
  semantic_boost: number;
  knn_boost: number;
}

export interface MatchingAiConfig {
  semantic_signal: boolean;
  llm_explanations: boolean;
  explanation_top_n: number;
  /** The AI reads each listing for matching */
  listing_enrichment: boolean;
  /** ... and profile skills, volunteering opportunities and events */
  wider_reading: boolean;
  /** The AI looks for matches the engine missed */
  discovery: boolean;
  /** The AI looks at a strong match before the member is emailed */
  alert_check: boolean;
  /** Read-only — whether the tenant's AI keys/limits allow the AI layer */
  available: boolean;
  /** Read-only — the provider and model the community chose in AI settings */
  provider?: string;
  model?: string;
  /** Read-only — the embedding figures need an OpenAI key of the community's own */
  semantic_available?: boolean;
}

/** Read-only counts of what the AI has done for a community's matching */
export interface MatchingAiStatus {
  listings_active: number;
  listings_read: number;
  listings_searched: number;
  texts_read: number;
  poor_fits: number;
  paused: boolean;
}

export interface SmartMatchingConfig {
  category_weight: number;
  skill_weight: number;
  proximity_weight: number;
  freshness_weight: number;
  reciprocity_weight: number;
  quality_weight: number;
  /**
   * Five distances, nearest first. The score each band earns is fixed inside
   * the scorer and is not part of the settings (the server stopped sending
   * `score` in November 2026; it was never saved).
   */
  proximity_bands: Array<{ distance_km: number; score?: number }>;
  /** Master switch: off = no matches, nothing cached, no match alerts. */
  enabled?: boolean;
  max_distance_km?: number;
  min_match_score?: number;
  hot_match_threshold?: number;
  gates?: MatchingGatesConfig;
  engine_version?: 1 | 2;
  pillars?: MatchingPillarWeights;
  adjustments?: MatchingAdjustments;
  ai?: MatchingAiConfig;
  /** Read-only — never sent back */
  ai_status?: MatchingAiStatus;
}

export interface MatchingOverviewStats {
  total_matches_today?: number;
  total_matches_week?: number;
  total_matches_month: number;
  hot_matches_count: number;
  mutual_matches_count?: number;
  avg_match_score: number;
  avg_distance_km: number;
  cache_entries: number;
  active_users_matching: number;
}

export interface MatchingGateImpactStats {
  degraded_users_count: number;
  active_users_count: number;
  listings_without_coords: number;
  remote_listings_count: number;
  active_listings_count: number;
  dismiss_reasons: Record<string, number>;
  algorithm_version_mix: Record<string, number>;
}

export interface MatchingPillarAverages {
  sample_size: number;
  pillars: {
    relevance?: number;
    feasibility?: number;
    trust?: number;
  };
}

/** One fact sheet from GET /v2/admin/matching/diagnose/user/{id}. */
export interface MatchingUserDiagnosis {
  member: {
    id: number;
    name: string;
    status: string;
    is_approved: boolean;
    has_coordinates: boolean;
    last_active_at: string | null;
    days_since_active: number | null;
    last_login_at: string | null;
  };
  listings: {
    active_count: number;
    awaiting_or_refused_review_count: number;
    by_type: Record<string, number>;
    by_category: Array<{ type: string; category_name: string | null; count: number }>;
  };
  preferences: {
    has_saved_preferences: boolean;
    matching_paused: boolean;
    min_match_score: number | null;
    max_distance_km: number | null;
    notification_frequency: string | null;
  };
  cache: { cached_matches: number; best_score: number | null };
  dismissals: { total: number; last_90_days: number };
  held_for_approval_count: number;
  community: MatchingDiagnosisSettings;
  effective: { min_match_score: number; max_distance_km: number };
  /** null = the server could not check. */
  needs_coordinator_approval: boolean | null;
  findings: string[];
}

/** One fact sheet from GET /v2/admin/matching/diagnose/listing/{id}. */
export interface MatchingListingDiagnosis {
  listing: {
    id: number;
    title: string;
    status: string;
    moderation_status: string | null;
    type: string;
    category_name: string | null;
    service_type: string;
    has_coordinates: boolean;
    created_at: string | null;
  };
  owner: {
    id: number;
    name: string;
    status: string;
    has_coordinates: boolean;
    last_active_at: string | null;
    days_since_active: number | null;
  };
  cache: { members_cached: number; best_score: number | null };
  dismissals: { total: number };
  community: MatchingDiagnosisSettings;
  findings: string[];
}

export interface MatchingDiagnosisSettings {
  matching_enabled: boolean;
  min_match_score: number;
  max_distance_km: number;
  geo_hard_gate: boolean;
  missing_coords_mode: 'remote_only' | 'tenant_wide';
  dormancy_days: number;
}

export interface MatchingStatsResponse {
  overview: MatchingOverviewStats;
  score_distribution: Record<string, number>;
  distance_distribution: Record<string, number>;
  pending_approvals: number;
  approved_count: number;
  rejected_count: number;
  approval_rate: number;
  gate_impact?: MatchingGateImpactStats;
  pillar_averages?: MatchingPillarAverages;
}

// ─────────────────────────────────────────────────────────────────────────────
// Timebanking
// ─────────────────────────────────────────────────────────────────────────────

export interface TimebankingStats {
  total_transactions: number;
  total_volume: number;
  avg_transaction: number;
  active_alerts: number;
  top_earners: Array<{ user_id: number; user_name: string; amount: number }>;
  top_spenders: Array<{ user_id: number; user_name: string; amount: number }>;
}

export interface FraudAlert {
  id: number;
  user_id: number;
  user_name: string;
  alert_type: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  status: 'new' | 'reviewing' | 'resolved' | 'dismissed';
  description: string;
  created_at: string;
}

export interface OrgWallet {
  id: number;
  org_id: number;
  org_name: string;
  balance: number;
  total_in: number;
  total_out: number;
  member_count: number;
  created_at: string;
}

export interface CommunityFundBalance {
  id: number;
  balance: number;
  total_deposited: number;
  total_withdrawn: number;
  total_donated: number;
  description: string;
}

export interface CommunityFundTransaction {
  id: number;
  type: 'deposit' | 'withdrawal' | 'donation' | 'starting_balance_grant' | 'group_exchange';
  amount: number;
  balance_after: number;
  description: string;
  user_id: number | null;
  user_name: string;
  user_avatar: string;
  admin_id: number | null;
  admin_name: string;
  created_at: string;
}

export interface UserFinancialReport {
  id: number;
  name: string;
  first_name: string;
  last_name: string;
  email: string;
  avatar_url: string | null;
  balance: number;
  total_earned: number;
  total_spent: number;
  transaction_count: number;
}

export interface WalletGrant {
  id: number;
  user_id: number;
  user_name: string;
  user_email: string;
  amount: number;
  reason: string;
  granted_by: string;
  created_at: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Newsletters
// ─────────────────────────────────────────────────────────────────────────────

/** One row of the admin newsletter list (`GET /v2/admin/newsletters`). */
export interface Newsletter {
  id: number;
  name: string | null;
  subject: string;
  preview_text: string | null;
  status: 'draft' | 'scheduled' | 'sending' | 'sent' | 'failed';
  scheduled_at: string | null;
  sent_at: string | null;
  created_at: string;
  target_audience: string | null;
  total_recipients: number;
  total_sent: number;
  total_failed: number;
  total_opens: number;
  unique_opens: number;
  total_clicks: number;
  unique_clicks: number;
  /** Percentage of sent emails that were opened; null until something has gone out. */
  open_rate: number | null;
  /** Percentage of sent emails with a click; null until something has gone out. */
  click_rate: number | null;
  is_recurring: boolean;
  ab_test_enabled: boolean;
}

/** How many newsletters sit behind each tab of the list, sent as `meta.status_counts`. */
export type NewsletterStatusCounts = Record<'all' | Newsletter['status'], number>;

export interface NewsletterBounce {
  id: number;
  newsletter_id: number;
  email: string;
  bounce_type: 'hard' | 'soft' | 'complaint';
  bounce_reason: string;
  bounced_at: string;
  campaign_name?: string;
  newsletter_subject?: string;
}

export interface SuppressionListEntry {
  email: string;
  reason: string;
  suppressed_at: string;
  bounce_count: number;
}

export interface ResendInfo {
  newsletter_id: number;
  total_sent: number;
  total_opened: number;
  total_clicked: number;
  non_openers_count: number;
  non_clickers_count: number;
}

export interface ResendOptions {
  target: 'non_openers' | 'non_clickers' | 'segment';
  segment_id?: number;
  subject_override?: string;
}

export interface SendTimeData {
  heatmap: Array<{
    day_of_week: number;
    hour: number;
    engagement_score: number;
    opens: number;
    clicks: number;
  }>;
  recommendations: Array<{
    day_of_week: number;
    hour: number;
    score: number;
    description: string;
  }>;
  insights: string;
}

export interface NewsletterDiagnostics {
  queue_status: {
    total: number;
    pending: number;
    sending: number;
    sent: number;
    failed: number;
  };
  bounce_rate: number;
  sender_score: number;
  sender_score_breakdown: {
    bounce_penalty: number;
    complaint_penalty: number;
    failure_penalty: number;
    suppression_penalty: number;
    volume_bonus: number;
  };
  configuration: {
    smtp_configured: boolean;
    api_configured: boolean;
    tracking_enabled: boolean;
  };
  health_status: 'healthy' | 'warning' | 'critical';
}

export interface BounceTrendEntry {
  week_label: string;
  week_start: string;
  bounce_type: string;
  count: number;
}

export interface BounceReasonSummary {
  reason: string;
  bounce_type: string;
  count: number;
}

export interface BounceTrendsData {
  trends: BounceTrendEntry[];
  summary: BounceReasonSummary[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Enterprise
// ─────────────────────────────────────────────────────────────────────────────

export interface Role {
  id: number;
  name: string;
  slug: string;
  description: string;
  permissions: string[];
  users_count: number;
  created_at: string;
}

export interface GdprRequest {
  id: number;
  user_id: number;
  user_name: string;
  user_email?: string;
  type: 'access' | 'erasure' | 'portability' | 'rectification' | 'restriction' | 'objection';
  status: 'pending' | 'processing' | 'completed' | 'rejected';
  notes?: string;
  created_at: string;
  completed_at?: string;
}

export type LegalDocumentType =
  | 'terms'
  | 'privacy'
  | 'cookies'
  | 'accessibility'
  | 'community_guidelines'
  | 'acceptable_use';

export type LegalAcceptanceMode = 'registration' | 'login' | 'first_use' | 'none';

/**
 * A legal document record. Content is NOT stored here — it lives in
 * {@link LegalDocumentVersion}. `version_number` / `effective_date` reflect the
 * current published version (null when nothing is published yet); `version_count`
 * is the total number of versions (draft + published).
 * Boolean-like flags arrive from the API as 0/1 integers — coerce with Boolean().
 */
export interface LegalDocument {
  id: number;
  tenant_id?: number;
  title: string;
  type: string;
  slug?: string;
  current_version_id: number | null;
  requires_acceptance: boolean | 0 | 1;
  acceptance_required_for: LegalAcceptanceMode;
  notify_on_update: boolean | 0 | 1;
  is_active: boolean | 0 | 1;
  version_number?: string | null;
  effective_date?: string | null;
  version_count?: number;
  created_at: string;
  updated_at?: string;
}

export interface LegalDocumentVersion {
  id: number;
  document_id: number;
  version_number: string;
  version_label?: string | null;
  content: string;
  content_plain: string;
  summary_of_changes?: string | null;
  effective_date?: string | null;
  published_at?: string | null;
  is_draft: boolean;
  is_current: boolean;
  email_delivery?: Record<string, number>;
  notification_sent?: boolean;
  notification_sent_at?: string | null;
  created_by: number;
  created_by_name?: string;
  published_by?: number | null;
  published_by_name?: string | null;
  created_at: string;
}

export interface VersionComparison {
  version1: LegalDocumentVersion;
  version2: LegalDocumentVersion;
  diff_html: string;
  changes_count: number;
}

/**
 * Read-only view of the platform legal-acceptance enforcement mode.
 *
 * 🔴 Optional on purpose: a backend older than 2026-08-11 does not send it, and
 * the card renders nothing rather than claiming a mode it does not know.
 */
export interface LegalEnforcement {
  mode: 'off' | 'report' | 'write' | 'all' | string;
  enforced_acceptance_modes?: string[];
  /** Always false — there is deliberately no endpoint to change the mode. */
  editable_here?: boolean;
}

export interface ComplianceStats {
  total_users: number;
  overall_compliance_rate: number;
  users_pending_acceptance: number;
  enforcement?: LegalEnforcement;
  documents: Array<{
    id: number;
    document_type: string;
    title: string;
    current_version_id: number | null;
    version_number: string;
    effective_date: string | null;
    users_accepted: number;
    users_not_accepted: number;
    acceptance_rate: number;
  }>;
}

export interface UserAcceptance {
  user_id: number;
  user_name: string;
  user_email: string;
  version_id: number;
  version_number: string;
  accepted_at: string;
  acceptance_method: string;
  ip_address: string | null;
}

export interface SystemHealth {
  php_version: string;
  memory_usage: string;
  memory_limit: string;
  db_connected: boolean;
  redis_connected: boolean;
  redis_memory: string;
  db_size: string;
  uptime: string;
  server_time: string;
  os: string;
  sys_memory?: {
    total: string;
    available: string;
    used: string;
    used_pct: number;
  };
}

export interface HealthCheckResult {
  status: 'healthy' | 'degraded' | 'unhealthy';
  checks: Array<{
    code: string;
    params?: Record<string, string | number | null>;
    /** @deprecated Legacy history rows may still contain a server-authored name. */
    name?: string;
    status: 'ok' | 'fail';
    free?: string;
    total?: string;
  }>;
}

export type SeoAuditStatus = 'pass' | 'warning' | 'fail';

export type SeoAuditCheckCode =
  | 'tenant_metadata'
  | 'seo_settings'
  | 'blog_meta'
  | 'page_meta'
  | 'kb_meta'
  | 'redirect_health'
  | 'duplicate_titles'
  | 'sitemap_coverage'
  | 'canonical_urls'
  | 'open_graph'
  | 'content_quality'
  | 'unknown';

export type SeoAuditIssueCode =
  | 'missing_homepage_meta_title'
  | 'homepage_meta_title_too_long'
  | 'missing_meta_description'
  | 'meta_description_too_long'
  | 'meta_description_too_short'
  | 'search_engines_blocked'
  | 'canonical_urls_not_enabled'
  | 'open_graph_not_enabled'
  | 'twitter_cards_not_enabled'
  | 'title_suffix_missing'
  | 'blog_post_meta_missing'
  | 'additional_results_truncated'
  | 'cms_page_meta_title_missing'
  | 'cms_page_meta_description_missing'
  | 'kb_article_titles_missing'
  | 'redirect_chain'
  | 'redirect_loop'
  | 'self_redirect'
  | 'duplicate_meta_title'
  | 'sitemap_empty'
  | 'sitemap_low_coverage'
  | 'sitemap_static_pages_missing'
  | 'sitemap_not_published'
  | 'canonical_generation_disabled'
  | 'custom_canonical_urls_high'
  | 'open_graph_sharing_disabled'
  | 'twitter_cards_disabled'
  | 'open_graph_default_image_missing'
  | 'thin_blog_content'
  | 'untitled_published_pages'
  | 'legacy_result_requires_rerun'
  | 'unknown';

export type SeoAuditParams = Record<string, string | number | boolean | null>;

export interface SeoAuditIssue {
  code: SeoAuditIssueCode;
  params: SeoAuditParams;
}

export interface SeoAuditCheck {
  code: SeoAuditCheckCode;
  params: SeoAuditParams;
  status: SeoAuditStatus;
  issues: SeoAuditIssue[];
  issue_count: number;
  points: number;
  max_points: number;
}

export interface SeoAuditResult {
  checks: SeoAuditCheck[];
  score: number;
  max_score: number;
  grade: 'A' | 'B' | 'C' | 'D' | 'F' | 'N/A';
  run_at: string;
  stored_at?: string;
}

export interface GdprDashboardStats {
  total_requests: number;
  pending_requests: number;
  total_consents: number;
  total_breaches: number;
}

export interface GdprConsent {
  id: number;
  user_id: number;
  user_name: string;
  consent_type: string;
  consent_type_name?: string | null;
  consented: boolean;
  consented_at?: string;
  created_at: string;
}

export interface GdprBreach {
  id: number;
  title: string;
  description: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  status: 'detected' | 'investigating' | 'contained' | 'resolved' | 'closed';
  reported_at: string;
}

export interface GdprAuditEntry {
  id: number;
  admin_id: number;
  // 🔴 Nullable in the database, and the API passes both straight through.
  // user_name comes from a LEFT JOIN that misses whenever the acting admin is
  // gone; entity_type is null by design on an account deletion. Never call a
  // string method on either without a guard -- see gdprAuditTranslations.ts.
  user_name: string | null;
  action: string;
  entity_type: string | null;
  entity_id: number;
  old_value: string | null;
  new_value: string | null;
  ip_address: string | null;
  description: string;
  created_at: string;
}

export interface EnterpriseDashboardStats {
  user_count: number;
  role_count: number;
  pending_gdpr_requests: number;
  health_status: 'healthy' | 'degraded' | 'unhealthy';
  db_connected: boolean;
  redis_connected: boolean;
  memory_percent: number;
  disk_percent: number;
  // Same nullable columns as GdprAuditEntry above, same reason.
  recent_gdpr_activity: Array<{
    id: number;
    action: string;
    entity_type: string | null;
    created_at: string;
    user_name: string | null;
  }>;
}

export interface ErrorLogEntry {
  id: number;
  user_id?: number;
  user_name?: string;
  action: string;
  description: string;
  ip_address?: string;
  created_at: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Enterprise — Extended Types
// ─────────────────────────────────────────────────────────────────────────────

export interface GdprRequestDetail extends GdprRequest {
  request_type: string;
  priority: string;
  verified_at: string | null;
  acknowledged_at: string | null;
  processed_at: string | null;
  processed_by: number | null;
  assigned_to: number | null;
  assigned_to_name: string | null;
  export_file_path: string | null;
  export_expires_at: string | null;
  rejection_reason: string | null;
  metadata: Record<string, unknown> | null;
  timeline: GdprTimelineEntry[];
  sla_deadline: string;
  sla_days_remaining: number;
  sla_overdue: boolean;
}

export interface GdprTimelineEntry {
  id: number;
  action: string;
  entity_type: string;
  entity_id: number;
  old_value: string | null;
  new_value: string | null;
  admin_id: number;
  user_name: string;
  ip_address: string | null;
  created_at: string;
}

export interface ConsentType {
  id: number;
  slug: string;
  name: string;
  description: string | null;
  category: string | null;
  is_required: boolean;
  legal_basis: string | null;
  retention_days: number | null;
  display_order: number;
  is_active: boolean;
  current_version: string | null;
  granted_count: number;
  denied_count: number;
  created_at: string;
  updated_at: string | null;
}

export interface ConsentTypeUser {
  user_id: number;
  user_name: string;
  user_email: string;
  consent_given: boolean;
  given_at: string | null;
  ip_address: string | null;
  version: string | null;
}

export interface GdprBreachDetail extends GdprBreach {
  breach_type: string;
  data_categories_affected: string[] | null;
  number_of_records_affected: number | null;
  number_of_users_affected: number | null;
  detected_at: string | null;
  occurred_at: string | null;
  contained_at: string | null;
  resolved_at: string | null;
  reported_to_authority: boolean;
  dpa_notified_at: string | null;
  authority_reference: string | null;
  users_notified: boolean;
  remediation_actions: string | null;
  root_cause: string | null;
  lessons_learned: string | null;
  prevention_measures: string | null;
  escalated_at: string | null;
  created_by: number | null;
  created_by_name: string | null;
}

export interface GdprStatistics {
  requests_by_status: Record<string, number>;
  requests_by_type: Record<string, number>;
  total_requests: number;
  pending_count: number;
  overdue_count: number;
  avg_processing_days: number | null;
  active_breaches: number;
  consent_coverage_percent: number;
  compliance_score: number;
}

export interface GdprTrendData {
  months: string[];
  requests: number[];
  breaches: number[];
  comparison: {
    this_month_requests: number;
    last_month_requests: number;
    this_month_completed: number;
    last_month_completed: number;
  };
}

export interface LogFile {
  name: string;
  size: string;
  size_bytes: number;
  modified_at: string;
  line_count: number;
}

export interface LogFileContent {
  filename: string;
  content: Array<{ line: number; text: string; level?: string }>;
  total_lines: number;
  filtered_count: number;
}

export interface SystemRequirements {
  php: { version: string; meets_minimum: boolean };
  extensions: Array<{ name: string; loaded: boolean; required: boolean }>;
  writable_directories: Array<{ path: string; writable: boolean }>;
  services: Array<{ name: string; status: 'ok' | 'fail' }>;
  ini_settings: Record<string, string>;
}

export interface HealthCheckHistoryEntry {
  id: number;
  status: 'healthy' | 'degraded' | 'unhealthy';
  checks: HealthCheckResult['checks'];
  latency_ms: number | null;
  created_at: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// System
// ─────────────────────────────────────────────────────────────────────────────

export interface CronJob {
  id: number;
  slug: string;
  translation_key: string;
  /** @deprecated Display copy is translated client-side from translation_key. */
  name?: string;
  command: string;
  schedule: string;
  status: 'active' | 'disabled';
  category: string;
  /** @deprecated Display copy is translated client-side from translation_key. */
  description?: string;
  last_run_at: string | null;
  /** cron_logs.status; a run still in progress is reported as null. */
  last_status: 'success' | 'error' | null;
  next_run_at: string | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Blog
// ─────────────────────────────────────────────────────────────────────────────

export interface AdminBlogPost {
  id: number;
  title: string;
  slug: string;
  content?: string;
  excerpt?: string;
  status: 'draft' | 'published';
  featured_image?: string | null;
  author_id: number;
  author_name?: string;
  category_id?: number | null;
  category_name?: string;
  meta_title?: string | null;
  meta_description?: string | null;
  noindex?: boolean;
  created_at: string;
  updated_at?: string;
}

export interface CreateBlogPostPayload {
  title: string;
  slug?: string;
  content?: string;
  excerpt?: string;
  status?: 'draft' | 'published';
  featured_image?: string | null;
  category_id?: number;
  meta_title?: string;
  meta_description?: string;
  noindex?: boolean;
}

export type UpdateBlogPostPayload = Partial<CreateBlogPostPayload>;

// ─────────────────────────────────────────────────────────────────────────────
// Broker Controls
// ─────────────────────────────────────────────────────────────────────────────

/** The dashboard queues that carry an oldest-item age and a fortnight trend. */
export type BrokerTrendQueue =
  | 'pending_exchanges'
  | 'pending_group_exchanges'
  | 'unreviewed_messages'
  | 'safeguarding_alerts'
  | 'open_reports'
  | 'pending_members'
  | 'vetting_review_requests';

export interface BrokerQueueTrend {
  /** Items that arrived each day for the last 14 days, oldest first, today last. */
  points: number[];
  /** Percent change of those 14 days against the 14 before; null when the earlier fortnight had none. */
  delta: number | null;
}

/** What the viewer themselves decided in the last 7 days. */
export interface BrokerMyWeek {
  exchanges_decided: number;
  messages_reviewed: number;
  matches_decided: number;
  vetting_handled: number;
  total: number;
}

/** Parameters `GET /v2/admin/broker/dashboard` accepts since October 2026. */
export interface BrokerDashboardParams {
  /** Rows in `recent_activity` (1–100, default 20). */
  activity_limit?: number;
  /** `activity`: return `recent_activity` alone, skipping every count. */
  only?: 'activity';
}

/** Parity: AdminBrokerController::dashboard(). */
export interface BrokerDashboardStats {
  // Each metric is `null` when the controller's per-query try/catch
  // failed to compute it. Frontend renders null as a dash and surfaces
  // the partial-load banner — silently coercing to 0 would hide real
  // safeguarding alerts during a DB hiccup.
  pending_exchanges: number | null;
  /** Group exchanges waiting for a coordinator's approval. Absent on an older server. */
  pending_group_exchanges?: number | null;
  unreviewed_messages: number | null;
  high_risk_listings: number | null;
  monitored_users: number | null;
  vetting_review_requests: number | null;
  safeguarding_alerts: number | null;
  onboarding_safeguarding_flags: number | null;
  /** New members not yet approved — the Members page's Pending list. */
  pending_members?: number | null;
  /** Open member reports this caller may handle — the Reports page's Pending list. */
  open_reports?: number | null;
  /** Whether the community has chosen its safeguarding jurisdiction; null = unknown (all-tenants view or lookup failed). */
  safeguarding_jurisdiction_configured?: boolean | null;
  /** ISO-8601 arrival time of each queue's oldest waiting item; null when the queue is empty or the figure failed. */
  oldest_waiting?: Partial<Record<BrokerTrendQueue, string | null>>;
  /** Per queue; a queue whose trend failed is simply absent (and named in `_failed_metrics` as `trends.<queue>`). */
  trends?: Partial<Record<BrokerTrendQueue, BrokerQueueTrend>>;
  /** The viewer's own decisions in the last 7 days; null when the figure failed. */
  my_week?: BrokerMyWeek | null;
  recent_activity: BrokerActivityEntry[];
  /** True when one or more metrics failed to load. */
  _partial?: boolean;
  /** Names of metrics that returned null. */
  _failed_metrics?: string[];
}

export interface BrokerActivityEntry {
  id: number;
  /**
   * 'activity' for activity_log rows, 'audit' for org_audit_log rows.
   * Used by the frontend to build a stable composite React key —
   * id values collide across the two tables.
   */
  source: 'activity' | 'audit';
  user_id: number | null;
  first_name: string | null;
  last_name: string | null;
  action_type: string;
  details: string | null;
  created_at: string;
  /** The member an audit row is about (org_audit_log only). */
  target_user_id?: number | null;
}

export interface ExchangeRequest {
  id: number;
  /** Broker who decided, and when (from exchange_history). Added Oct 2026. */
  broker_name?: string | null;
  broker_decided_at?: string | null;
  requester_id: number;
  requester_name: string;
  provider_id: number;
  provider_name: string;
  listing_id?: number;
  listing_title?: string;
  /** 'offer' or 'request'. On a request listing, provider_id is the member asking for help. */
  listing_type?: string | null;
  status: string;
  broker_id?: number;
  broker_notes?: string;
  broker_conditions?: string;
  broker_approved_at?: string;
  final_hours?: number;
  /** Hours agreed when the exchange was requested. */
  proposed_hours?: number | string | null;
  /** Hours each member confirmed; they differ on a disputed exchange. */
  requester_confirmed_hours?: number | string | null;
  provider_confirmed_hours?: number | string | null;
  /** Ledger row the completed exchange moved; null when nothing moved. */
  transaction_id?: number | null;
  /** Set once a broker has reversed the completed exchange. */
  reversal_transaction_id?: number | null;
  created_at: string;
}

/** The three lists of group exchanges a coordinator can open. */
export type BrokerGroupExchangeView = 'waiting' | 'approved' | 'refused';

/** One row of the broker's group exchange list. */
export interface BrokerGroupExchange {
  id: number;
  title: string;
  organizer_id: number;
  organizer_name: string;
  status: string;
  split_type: string;
  total_hours: number;
  people_count: number;
  created_at: string;
  /** When it started waiting for a decision. */
  approval_requested_at: string | null;
  decision: 'approved' | 'refused' | null;
  decided_at: string | null;
  decided_by: string | null;
}

export interface BrokerGroupExchangePerson {
  user_id: number;
  name: string;
  avatar_url: string | null;
  /** 'provider' gives time (earns), 'receiver' receives time (pays). */
  role: 'provider' | 'receiver';
  confirmed: boolean;
  /** This person asked for a coordinator to look over their exchanges. Staff only. */
  asked_for_checks: boolean;
}

export interface BrokerGroupExchangeDetail extends Omit<BrokerGroupExchange, 'people_count'> {
  description: string | null;
  organizer_avatar: string | null;
  organizer_asked_for_checks: boolean;
  /** Hours left over that go to the community time fund (workshops). */
  community_fund_hours: number;
  /** One person can be on both sides: match on `user_id` and `role`. */
  calculated_split: { user_id: number; role: 'provider' | 'receiver'; hours: number }[];
  people: BrokerGroupExchangePerson[];
  /** The staff note on an approval, or the reason given to the organiser on a refusal. */
  notes: string | null;
  /** Says which version was read; the server refuses an approval of an older one. */
  approval_token: string;
}

export interface RiskTag {
  id: number;
  listing_id: number;
  /** Listing owner's user id, so the owner can open the member window. */
  owner_id?: number | null;
  listing_title?: string;
  owner_name?: string;
  risk_level: 'low' | 'medium' | 'high' | 'critical';
  risk_category: string;
  risk_notes?: string;
  member_visible_notes?: string;
  requires_approval: boolean;
  insurance_required: boolean;
  dbs_required: boolean;
  tagged_by_name?: string;
  created_at: string;
}

export interface BrokerMessage {
  id: number;
  sender_id: number;
  sender_name: string;
  receiver_id: number;
  receiver_name: string;
  related_listing_id?: number;
  listing_title?: string;
  message_body?: string;
  copy_reason?: string;
  conversation_key?: string;
  original_message_id?: number;
  sent_at?: string;
  archived_at?: string;
  archive_id?: number;
  reviewed_by?: number;
  reviewed_at?: string;
  flagged: boolean;
  flag_reason?: string;
  flag_severity?: string;
  created_at: string;
}

export interface ConversationMessage {
  id: number;
  sender_id: number;
  sender_name: string;
  receiver_id: number;
  body: string;
  subject?: string;
  listing_id?: number;
  created_at: string;
  /** MySQL tinyint: arrives as 0/1, so never render it with `&&` directly. */
  is_edited?: boolean | number;
  is_deleted?: boolean | number;
  /** Voice message: the body is empty; length in seconds, transcript if any. */
  is_voice?: boolean | number;
  audio_duration?: number | null;
  transcript?: string | null;
}

export interface BrokerMessageDetail {
  copy: BrokerMessage & {
    message_body: string;
    conversation_key: string;
    copy_reason: string;
    original_message_id: number;
    sent_at: string;
  };
  thread: ConversationMessage[];
  archive: {
    id: number;
    decision: 'approved' | 'flagged';
    decision_notes?: string;
    decided_by_name: string;
    decided_at: string;
  } | null;
}

export interface BrokerArchive {
  id: number;
  sender_id?: number | null;
  receiver_id?: number | null;
  decided_by?: number | null;
  sender_name: string;
  receiver_name: string;
  listing_title?: string;
  copy_reason: string;
  decision: 'approved' | 'flagged';
  decision_notes?: string;
  decided_by_name: string;
  decided_at: string;
  flag_reason?: string;
  flag_severity?: string;
  created_at: string;
}

export interface BrokerArchiveDetail extends BrokerArchive {
  tenant_id: number;
  broker_copy_id: number;
  sender_id: number;
  receiver_id: number;
  related_listing_id?: number;
  target_message_body: string;
  target_message_sent_at: string;
  conversation_snapshot: ConversationMessage[];
  decided_by: number;
}

export interface MonitoredUser {
  id: number;
  user_id: number;
  user_name: string;
  under_monitoring: boolean;
  monitoring_reason?: string;
  monitoring_started_at?: string;
  monitoring_expires_at?: string;
  messaging_disabled?: boolean;
  restricted_by?: number;
}

export interface BrokerConfig {
  // Messaging
  /**
   * Still returned and accepted by the server, but no staff screen offers it
   * (owner decision, 26 Oct 2026) and the server treats messaging as always on.
   */
  broker_messaging_enabled: boolean;
  broker_copy_all_messages: boolean;
  new_member_monitoring_days: number;
  /** Stored for compatibility only; never enforced and not offered (26 Oct 2026). */
  require_exchange_for_listings: boolean;
  // Exchange Workflow
  broker_approval_required: boolean;
  auto_approve_low_risk: boolean;
  max_hours_without_approval: number;
  max_hour_variance_percent: number;
  // Message Copy
  copy_first_contact: boolean;
  copy_new_member_messages: boolean;
  copy_high_risk_listing_messages: boolean;
  random_sample_percentage: number;
  retention_days: number;
  // Compliance & Safeguarding
  insurance_enabled: boolean;
  insurance_expiry_warning_days: number;
}

export interface ExchangeHistoryEntry {
  id: number;
  exchange_id: number;
  actor_id?: number;
  actor_name?: string;
  action: string;
  notes?: string;
  created_at: string;
}

export interface ExchangeDetail {
  exchange: ExchangeRequest & {
    requester_email?: string;
    requester_avatar?: string;
    provider_email?: string;
    provider_avatar?: string;
    hours_offered?: number;
  };
  history: ExchangeHistoryEntry[];
  risk_tag?: RiskTag | null;
  /** Hours a disputed exchange may be settled at; null unless disputed. */
  dispute_window?: { min_hours: number; max_hours: number } | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Groups
// ─────────────────────────────────────────────────────────────────────────────

export type GroupStatus = 'pending_review' | 'active' | 'dormant' | 'archived' | 'rejected';
export type GroupVisibility = 'public' | 'private' | 'hidden';

export interface AdminGroup {
  id: number;
  name: string;
  description?: string;
  image_url?: string | null;
  cover_image_url?: string | null;
  visibility: GroupVisibility;
  status: GroupStatus;
  creator_name?: string;
  member_count: number;
  location?: string;
  latitude?: number | null;
  longitude?: number | null;
  type_id?: number | null;
  type?: { id: number; name: string; icon?: string; color?: string } | null;
  is_featured?: boolean;
  federated_visibility?: 'none' | 'listed' | 'joinable';
  primary_color?: string | null;
  accent_color?: string | null;
  tenant_name?: string;
  stats?: { posts_count: number; events_count: number; activity_score: number };
  created_at: string;
}

export interface GroupApproval {
  id: number;
  group_id: number;
  group_name: string;
  user_id: number;
  user_name: string;
  status: string;
  created_at: string;
}

export interface GroupAnalyticsData {
  total_groups: number;
  total_members: number;
  avg_members_per_group: number;
  active_groups: number;
  pending_approvals: number;
  most_active_groups: Array<{ id: number; name: string; member_count: number }>;
}

export interface GroupModerationItem {
  id: number;
  name: string;
  status: string;
  report_count: number;
  created_at: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Pagination
// ─────────────────────────────────────────────────────────────────────────────

export interface PaginatedResponse<T> {
  data: T[];
  meta: {
    current_page: number;
    /** @deprecated Use current_page — kept for backwards compatibility */
    page?: number;
    total_pages: number;
    per_page: number;
    total: number;
    has_more: boolean;
    base_url?: string;
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Super Admin — Tenants
// ─────────────────────────────────────────────────────────────────────────────

export interface SuperAdminDashboardStats {
  total_tenants: number;
  active_tenants: number;
  total_users: number;
  total_listings: number;
  hub_tenants: number;
  inactive_tenants: number;
}

export interface SuperAdminTenant {
  id: number;
  name: string;
  slug: string;
  domain: string;
  /** Optional dedicated custom domain for the accessible (GOV.UK) frontend. */
  accessible_domain?: string;
  tagline?: string;
  description?: string;
  parent_id: number | null;
  parent_name?: string;
  depth: number;
  is_active: boolean;
  allows_subtenants: boolean;
  max_depth: number;
  user_count?: number;
  listing_count?: number;
  contact_email?: string;
  contact_phone?: string;
  address?: string;
  meta_title?: string;
  meta_description?: string;
  og_image_url?: string;
  robots_directive?: string;
  seo_organization_type?: string;
  location_name?: string;
  country_code?: string;
  service_area?: string;
  latitude?: string;
  longitude?: string;
  social_facebook?: string;
  social_twitter?: string;
  social_instagram?: string;
  social_linkedin?: string;
  social_youtube?: string;
  features?: Record<string, boolean>;
  configuration?: Record<string, unknown>;
  created_at: string;
  updated_at?: string;
}

export interface SuperAdminTenantDetail extends SuperAdminTenant {
  children: SuperAdminTenant[];
  admins: SuperAdminUser[];
  breadcrumb: Array<{ id: number; name: string }>;
}

/**
 * Dry-run report from GET /v2/admin/super/tenants/{id}/purge-preview — the row
 * counts and external resources a permanent purge would remove. Powers the
 * god-only purge confirmation dialog.
 */
export interface TenantPurgePreview {
  success: boolean;
  dry_run: boolean;
  tenant: { id: number; name: string; slug: string };
  tables: Record<string, number>;
  totals: { tables_touched: number; rows: number };
  members_to_delete: number;
  superadmins_reassigned: number;
  external: Record<string, unknown>;
  warnings: string[];
  manual_followups: string[];
}

export interface CreateTenantPayload {
  parent_id?: number;
  name: string;
  slug: string;
  domain?: string;
  accessible_domain?: string;
  tagline?: string;
  description?: string;
  allows_subtenants?: boolean;
  max_depth?: number;
  is_active?: boolean;
  features?: Record<string, boolean>;
  configuration?: Record<string, unknown>;
  contact_email?: string;
  contact_phone?: string;
  address?: string;
  meta_title?: string;
  meta_description?: string;
  og_image_url?: string;
  robots_directive?: string;
  seo_organization_type?: string;
  location_name?: string;
  country_code?: string;
  service_area?: string;
  latitude?: string;
  longitude?: string;
  social_facebook?: string;
  social_twitter?: string;
  social_instagram?: string;
  social_linkedin?: string;
  social_youtube?: string;
}

export interface UpdateTenantPayload {
  name?: string;
  slug?: string;
  domain?: string;
  accessible_domain?: string;
  tagline?: string;
  description?: string;
  is_active?: boolean;
  allows_subtenants?: boolean;
  max_depth?: number;
  contact_email?: string;
  contact_phone?: string;
  address?: string;
  meta_title?: string;
  meta_description?: string;
  og_image_url?: string;
  robots_directive?: string;
  seo_organization_type?: string;
  location_name?: string;
  country_code?: string;
  service_area?: string;
  latitude?: string;
  longitude?: string;
  social_facebook?: string;
  social_twitter?: string;
  social_instagram?: string;
  social_linkedin?: string;
  social_youtube?: string;
  features?: Record<string, boolean>;
  configuration?: Record<string, unknown>;
}

export interface TenantHierarchyNode {
  id: number;
  name: string;
  slug: string;
  parent_id: number | null;
  depth: number;
  is_active: boolean;
  allows_subtenants: boolean;
  user_count: number;
  children: TenantHierarchyNode[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Super Admin — Cross-Tenant Users
// ─────────────────────────────────────────────────────────────────────────────

export interface SuperAdminUser {
  id: number;
  first_name: string;
  last_name: string;
  name: string;
  email: string;
  role: string;
  status: string;
  tenant_id: number;
  tenant_name?: string;
  is_super_admin: boolean;
  is_tenant_super_admin: boolean;
  created_at: string;
  last_login_at?: string | null;
}

export interface SuperAdminUserDetail extends SuperAdminUser {
  location?: string;
  phone?: string;
  avatar?: string | null;
  balance?: number;
}

export interface CreateSuperUserPayload {
  tenant_id: number;
  first_name: string;
  last_name: string;
  email: string;
  password: string;
  role?: string;
  location?: string;
  phone?: string;
  is_tenant_super_admin?: boolean;
}

/** A tab of the super-admin Users page. Deleted accounts appear only under 'deleted'. */
export type SuperUserView = 'active' | 'pending' | 'suspended' | 'banned' | 'deleted' | 'all';

export interface SuperUserListParams {
  page?: number;
  limit?: number;
  search?: string;
  tenant_id?: number;
  role?: string;
  super_admins?: boolean;
  /** Omitted = everyone not deleted. The page sends 'active' by default. */
  view?: SuperUserView;
  sort?: string;
  order?: 'asc' | 'desc';
}

// ─────────────────────────────────────────────────────────────────────────────
// Super Admin — Bulk Operations
// ─────────────────────────────────────────────────────────────────────────────

export interface BulkMoveUsersPayload {
  user_ids: number[];
  target_tenant_id: number;
  grant_super_admin?: boolean;
}

export interface BulkUpdateTenantsPayload {
  tenant_ids: number[];
  action: 'activate' | 'deactivate' | 'enable_hub' | 'disable_hub';
}

export interface BulkOperationResult {
  success: boolean;
  moved_count?: number;
  updated_count: number;
  total_requested: number;
  /** `message`: the server's localized reason, when it sends one (e.g. the member limit). */
  errors: Array<string | { code: string; params?: Record<string, string | number>; message?: string }>;
}

// ─────────────────────────────────────────────────────────────────────────────
// Super Admin — Audit
// ─────────────────────────────────────────────────────────────────────────────

export interface SuperAuditEntry {
  id: number;
  action_type: string;
  target_type: string;
  target_id: number | null;
  target_label: string | null;
  target_label_code?: string | null;
  target_label_params?: Record<string, string | number>;
  actor_id: number;
  actor_name?: string;
  old_value?: Record<string, unknown> | null;
  new_value?: Record<string, unknown> | null;
  description: string | null;
  description_code?: string | null;
  description_params?: Record<string, string | number>;
  created_at: string;
}

export interface SuperAuditParams {
  action_type?: string;
  target_type?: string;
  search?: string;
  date_from?: string;
  date_to?: string;
  limit?: number;
  offset?: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Super Admin — Federation Controls
// ─────────────────────────────────────────────────────────────────────────────

export interface FederationSystemControls {
  federation_enabled: boolean;
  whitelist_mode_enabled: boolean;
  max_federation_level: number;
  cross_tenant_profiles_enabled: boolean;
  cross_tenant_messaging_enabled: boolean;
  cross_tenant_transactions_enabled: boolean;
  cross_tenant_listings_enabled: boolean;
  cross_tenant_events_enabled: boolean;
  cross_tenant_groups_enabled: boolean;
  emergency_lockdown_active: boolean;
  emergency_lockdown_reason?: string;
  updated_at?: string;
  // External partner federation kill switch — traffic to/from OTHER
  // installations. Independent of the cross_tenant_* flags above, which gate
  // federation between tenants inside this install.
  external_federation_enabled: boolean;
  external_protocol_nexus_enabled: boolean;
  external_protocol_komunitin_enabled: boolean;
  external_protocol_credit_commons_enabled: boolean;
  external_protocol_legacy_v1_enabled: boolean;
  external_protocol_webhooks_enabled: boolean;
  external_protocol_hour_transfer_enabled: boolean;
  external_protocol_aggregates_enabled: boolean;
  external_federation_disabled_reason?: string | null;
  external_federation_updated_at?: string | null;
  // AG60 Partner API kill switch — a sibling of the federation switch, kept
  // separate because it is a different external system (third-party bearer
  // tokens over members, listings and the wallet).
  partner_api_enabled: boolean;
  partner_api_disabled_reason?: string | null;
  partner_api_updated_at?: string | null;
}

/** Effective external federation posture, from the external-status endpoint. */
export interface FederationExternalStatus {
  platform_enabled: boolean;
  master_enabled: boolean;
  effective: boolean;
  emergency_lockdown_active: boolean;
  reason: string | null;
  protocols: Record<string, boolean>;
  blocked_last_24h: Record<string, number>;
  partner_api: { enabled: boolean; reason: string | null; emergency_lockdown_active: boolean };
}

export interface FederationWhitelistEntry {
  tenant_id: number;
  tenant_name: string;
  tenant_domain?: string;
  added_by: number;
  added_at: string;
  notes?: string;
}

export interface FederationPartnership {
  id: number;
  tenant_1_id: number;
  tenant_1_name: string;
  tenant_2_id: number;
  tenant_2_name: string;
  status: 'pending' | 'active' | 'suspended' | 'terminated';
  created_at: string;
}

export interface FederationStatusOverview {
  system_controls: FederationSystemControls;
  partnership_stats: { total: number; active: number; pending: number; suspended: number };
  whitelisted_count: number;
  recent_audit: SuperAuditEntry[];
}

export interface TenantFederationFeatures {
  tenant_id: number;
  tenant_name: string;
  tenant_domain: string | null;
  is_whitelisted: boolean;
  active_partnerships_count: number;
  federation_enabled: boolean;
  directory_visible: boolean;
  profiles_enabled: boolean;
  messaging_enabled: boolean;
  transactions_enabled: boolean;
  listings_enabled: boolean;
  events_enabled: boolean;
  groups_enabled: boolean;
  features?: Record<string, boolean>;
  partnerships?: TenantFederationPartnership[];
}

/**
 * One row of `partnerships` in GET /v2/admin/super/federation/tenant/{id}/features
 * (`FederationPartnershipService::getTenantPartnerships()`): the
 * `federation_partnerships` columns plus the other side's id, name and domain,
 * seen from the requested community.
 */
export interface TenantFederationPartnership {
  id: number;
  tenant_id: number;
  partner_tenant_id: number;
  status: 'pending' | 'active' | 'suspended' | 'terminated' | 'rejected';
  partner_id: number;
  partner_name: string | null;
  partner_domain: string | null;
  created_at?: string | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Navigation
// ─────────────────────────────────────────────────────────────────────────────

export interface AdminNavItem {
  label: string;
  href: string;
  icon: string;
  badge?: string | number;
  children?: AdminNavItem[];
}

export interface AdminNavSection {
  key: string;
  label: string;
  icon: string;
  items?: AdminNavItem[];
  href?: string;
  condition?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Vetting Records (TOL2 compliance)
// ─────────────────────────────────────────────────────────────────────────────

export interface VettingRecord {
  user_id: number;
  first_name: string;
  last_name: string;
  email: string;
  avatar_url?: string | null;
  attestation_id: number | null;
  decision: 'confirmed' | 'revoked' | 'not_confirmed';
  certification_codes: string[];
  is_expired: boolean;
  confirmed_by: number | null;
  confirmed_at: string | null;
  revoked_by: number | null;
  revoked_at: string | null;
  revocation_reason_code: string | null;
  review_due_at: string | null;
  authority_expires_at: string | null;
  policy_version: string | null;
  review_request_id: number | null;
  review_status: 'pending' | 'resolved' | null;
  requested_at: string | null;
  policy: SafeguardingVettingPolicy;
}

export interface VettingStats {
  total_members: number;
  confirmed: number;
  revoked: number;
  expired: number;
  not_confirmed: number;
  review_pending?: number;
  review_requested?: number;
  policy: SafeguardingVettingPolicy;
}

export interface SafeguardingVettingPolicy {
  configured: boolean;
  contact_policy_available: boolean;
  jurisdiction: string;
  scheme_code: string | null;
  attestation_code: string | null;
  purpose_code: string;
  scope_type: string;
  scope_identifier: string;
  policy_version: string | null;
  label: string;
  attestation_label: string | null;
  preset: string | null;
  certification_options: VettingCertificationOption[];
}

export interface VettingCertificationOption {
  code: string;
  jurisdiction: string;
  label: string;
  authority_expiry_required: boolean;
}

export interface SafeguardingJurisdictionOption {
  code: string;
  label: string;
  attestation_code: string | null;
  attestation_label: string | null;
  available_for_contact_policy: boolean;
  contact_policy_available: boolean;
  certification_options: VettingCertificationOption[];
}

export interface VettingPolicyResponse {
  policy: SafeguardingVettingPolicy;
  jurisdictions: SafeguardingJurisdictionOption[];
  revocation_reason_codes: string[];
  review_resolution_codes: Array<'no_change' | 'duplicate_request' | 'member_contacted'>;
}

export interface VettingAttestation {
  id: number;
  user_id: number;
  scheme_code: string;
  attestation_code: string;
  certification_codes: string[];
  purpose_code: string;
  scope_type: string;
  scope_identifier: string;
  scope_summary: string | null;
  private_notes: string | null;
  review_due_at: string | null;
  authority_expires_at: string | null;
  is_expired: boolean;
  decision: 'confirmed' | 'revoked';
  confirmed_at: string | null;
  revoked_at: string | null;
  revocation_reason_code: string | null;
  policy_version: string;
  confirmer_first_name?: string | null;
  confirmer_last_name?: string | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Insurance Certificates (compliance)
// ─────────────────────────────────────────────────────────────────────────────

export interface InsuranceCertificate {
  id: number;
  user_id: number;
  first_name: string;
  last_name: string;
  email: string;
  avatar_url?: string;
  insurance_type: 'public_liability' | 'professional_indemnity' | 'employers_liability' | 'product_liability' | 'personal_accident' | 'other';
  status: 'pending' | 'submitted' | 'verified' | 'expired' | 'rejected' | 'revoked';
  provider_name: string | null;
  start_date: string | null;
  expiry_date: string | null;
  verified_by: number | null;
  verifier_first_name: string | null;
  verifier_last_name: string | null;
  verified_at: string | null;
  created_at: string;
  updated_at: string | null;
}

export interface InsuranceStats {
  total: number;
  /** Records with literal status='pending'. */
  pending: number;
  /** Records with literal status='submitted' (sent for verification). */
  submitted?: number;
  /**
   * pending + submitted — pre-verification states the broker still owns.
   * This is what the "Pending Review" stat card and the dashboard's
   * insurance count (if added) should mean. Legacy `pending` field is
   * kept for backwards compatibility with pre-update API responses.
   */
  pending_review?: number;
  verified: number;
  expired: number;
  expiring_soon: number;
  rejected?: number;
  revoked?: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Admin Settings Response
// ─────────────────────────────────────────────────────────────────────────────

/** The latest change of "Who can join" (JoiningRuleChangeLog.php). */
export interface JoiningRuleChange {
  old_mode: string;
  new_mode: string;
  changed_by: string;
  /** ISO 8601. */
  changed_at: string;
}

export interface AdminSettingsResponse {
  tenant_id: number;
  registration_mode_last_change?: JoiningRuleChange | null;
  tenant: {
    name: string;
    description: string;
    contact_email: string;
    contact_phone: string;
  };
  settings: {
    registration_mode: string | null;
    email_verification: string | null;
    admin_approval: string | null;
    maintenance_mode: string | null;
    footer_text: string | null;
    /** Heading of the community's own pages column in the More menu ('' = default). */
    header_column_title?: string | null;
    partner_logo_url: string | null;
    partner_logo_label: string | null;
    partner_logo_link_url: string | null;
    powered_by_label: string | null;
    powered_by_image_light: string | null;
    powered_by_image_dark: string | null;
    powered_by_url: string | null;
    /** '' (Powered by) | 'provided_by' | 'custom' (label shown as typed). */
    powered_by_wording?: string | null;
    /** The badge this community hands down to every community under it. */
    network_powered_by_wording?: string | null;
    network_powered_by_label?: string | null;
    network_powered_by_image_light?: string | null;
    network_powered_by_image_dark?: string | null;
    network_powered_by_url?: string | null;
    default_currency: string | null;
    /** ISO 3166-1 alpha-2. Drives date/number formatting; absent = inherit. */
    region?: string | null;
    map_provider: string | null;
    geocoding_provider: string | null;
    /** Masked on read ("AIza••••••••YJ4"). Empty string on write clears the override. */
    google_maps_api_key: string | null;
    google_maps_api_key_set?: boolean;
    google_maps_map_id: string | null;
    /** Masked on read. */
    maptiler_api_key: string | null;
    maptiler_api_key_set?: boolean;
    /** Masked on read. OS Data Hub key for the Ordnance Survey Maps API. */
    os_maps_api_key?: string | null;
    os_maps_api_key_set?: boolean;
    /** '0' = disabled; 5–480 minutes when enabled. */
    inactivity_timeout_minutes?: string | null;
    /** Accessible (GOV.UK alpha) header background colour — #rrggbb or null for the default black. */
    header_bg_color?: string | null;
    /** Accessible header accent line colour — #rrggbb or null (defaults to the background, or GOV.UK blue when no background is set). */
    header_accent_color?: string | null;
    /** The community colour (member website accent) — #rrggbb or null for the standard colour. */
    community_color?: string | null;
    /** How strongly the colour is worn (warmth phase 5): 'soft' (default) or 'vivid'. */
    colour_strength?: string | null;
    /** How the website starts for someone who has not chosen (Make it yours): 'light' (default), 'dark' or 'system'. */
    default_theme?: string | null;
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Cron Job Monitoring
// ─────────────────────────────────────────────────────────────────────────────

export interface CronLog {
  id: number;
  job_id: string;
  job_name: string;
  status: 'success' | 'failed';
  output: string;
  duration_seconds: number;
  executed_at: string;
  executed_by: string; // 'cron' or 'manual-{user_id}'
}

export interface CronJobSettings {
  job_id: string;
  is_enabled: boolean;
  custom_schedule?: string;
  notify_on_failure: boolean;
  notify_emails?: string;
  max_retries: number;
  timeout_seconds: number;
}

export interface GlobalCronSettings {
  default_notify_email?: string;
  log_retention_days: number;
  max_concurrent_jobs: number;
}

export interface CronHealthMetrics {
  health_score: number;
  recent_failures: Array<{
    job_name: string;
    failed_at: string;
    reason: string;
  }>;
  jobs_failed_24h: number;
  jobs_overdue: Array<{
    job_id: string;
    job_name: string;
    last_run: string;
    expected_interval: string;
  }>;
  avg_success_rate_7d: number;
  alert_status: 'critical' | 'warning' | 'healthy';
}

// ─────────────────────────────────────────────────────────────────────────────
// Match Approvals
// ─────────────────────────────────────────────────────────────────────────────

export interface MatchApproval {
  id: number;
  user_a_id: number;
  user_b_id: number;
  user_a_name: string;
  user_b_name: string;
  user_a_avatar?: string | null;
  user_b_avatar?: string | null;
  match_score: number;
  reasoning: string[];
  status: 'pending' | 'approved' | 'rejected';
  created_at: string;
  skills_overlap?: string[];
  interests_overlap?: string[];
  location_proximity?: number;
}

export interface MatchStats {
  total: number;
  pending: number;
  approved: number;
  rejected: number;
  avg_score: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Content Moderation
// ─────────────────────────────────────────────────────────────────────────────

export interface AdminFeedPost {
  id: number;
  user_id: number;
  tenant_id: number;
  tenant_name: string;
  user_name: string;
  user_avatar?: string | null;
  /** Polls and goals often have a title and no body. */
  title?: string | null;
  /** Stored rich text (HTML) for posts written in the web composer. */
  content: string;
  type: string;
  image_url?: string | null;
  is_hidden: boolean;
  is_flagged?: boolean;
  likes_count?: number;
  comments_count: number;
  visibility?: string;
  created_at: string;
}

export interface AdminComment {
  id: number;
  user_id: number;
  tenant_id: number;
  tenant_name: string;
  user_name: string;
  user_avatar?: string | null;
  content_type: 'listing' | 'event' | 'post' | 'blog';
  content_id: number;
  content_title?: string;
  content: string;
  is_hidden: boolean;
  is_flagged: boolean;
  reports_count: number;
  created_at: string;
}

export interface AdminReview {
  id: number;
  reviewer_id: number;
  tenant_id: number;
  tenant_name: string;
  reviewer_name: string;
  reviewer_avatar?: string | null;
  receiver_id: number;
  receiver_name: string;
  receiver_avatar?: string | null;
  rating: number;
  content: string;
  is_hidden: boolean;
  is_flagged: boolean;
  reports_count: number;
  created_at: string;
}

export type AdminReportTargetType =
  | 'listing'
  | 'user'
  | 'message'
  | 'post'
  | 'comment'
  | 'story'
  | 'event'
  | 'poll'
  | 'goal'
  | 'review'
  | 'resource'
  | 'volunteer'
  | 'challenge'
  | 'job'
  | 'blog'
  | 'discussion'
  | 'challenge_idea'
  | 'challenge_idea_comment';

export interface AdminReport {
  id: number;
  reporter_id: number;
  tenant_id: number;
  tenant_name: string;
  reporter_name: string;
  reporter_avatar?: string | null;
  /** The type of thing that was reported (reports.target_type). */
  content_type: AdminReportTargetType;
  /** The id of the reported item within content_type (reports.target_id). */
  target_id: number;
  /** Human-readable name/title of the target (member name, listing/event title). */
  target_label?: string | null;
  /** Short content excerpt for post/comment/review targets. */
  target_preview?: string | null;
  /** Avatar of the target member, or the content author for content targets. */
  target_avatar?: string | null;
  /** Author of the reported content (or the reported member for user targets). */
  target_author_id?: number | null;
  target_author_name?: string | null;
  /** False when the reported row no longer exists (deleted content). */
  target_exists?: boolean;
  /** True when target_preview is the copy saved with the report, not what is there now. */
  target_words_kept?: boolean;
  /** Where staff can open the reported content; null when there is no page. */
  target_url?: string | null;
  /** True when the caller may delete the reported idea or comment from the report. */
  can_remove_content?: boolean;
  reason: string;
  /**
   * Member concern category (safeguarding_concern, harassment, inappropriate,
   * scam_or_fraud, spam, other) — null for older report types.
   */
  category?: string | null;
  status: 'open' | 'pending' | 'resolved' | 'dismissed';
  created_at: string;
  updated_at?: string;
  resolved_at?: string | null;
  resolved_by?: string | null;
}

export type AdminSupportReportStatus = 'open' | 'triaged' | 'resolved' | 'closed';
export type AdminSupportReportImpact = 'blocked' | 'major' | 'minor' | 'cosmetic';
export type AdminSupportRequestType = 'broken' | 'how_to' | 'account' | 'suggestion';

export interface AdminSupportReportUser {
  id: number;
  name: string;
  email?: string | null;
  avatar_url?: string | null;
  role?: string | null;
}

export interface AdminSupportReportScreenshot {
  id: number;
  mime: string;
  size_bytes: number;
  width: number;
  height: number;
  original_name?: string | null;
  /** Already copied to the Jira ticket. */
  in_jira: boolean;
}

export interface AdminSupportReport {
  id: number;
  tenant_id: number;
  tenant_name?: string | null;
  user_id: number | null;
  assigned_user_id: number | null;
  reference: string;
  source: string;
  summary: string;
  description: string;
  impact: AdminSupportReportImpact;
  status: AdminSupportReportStatus;
  module?: string | null;
  route?: string | null;
  page_url?: string | null;
  sentry_event_id?: string | null;
  sentry_issue_url?: string | null;
  diagnostics?: Record<string, unknown> | null;
  /** Screenshots the member attached (detail view only). */
  screenshots?: AdminSupportReportScreenshot[];
  user_agent?: string | null;
  triage_notes?: string | null;
  triaged_at?: string | null;
  resolved_at?: string | null;
  closed_at?: string | null;
  /** Kind of "Help & support" request; older rows are 'broken'. */
  request_type?: AdminSupportRequestType | null;
  /** Set once the report has been copied to the Jira help desk. */
  jira_issue_key?: string | null;
  jira_issue_url?: string | null;
  jira_synced_at?: string | null;
  jira_last_error?: string | null;
  /** Last status read back from Jira (Jira → platform only). */
  jira_status?: string | null;
  jira_status_checked_at?: string | null;
  created_at: string;
  updated_at?: string | null;
  reporter?: AdminSupportReportUser | null;
  assignee?: AdminSupportReportUser | null;
}

export interface AdminSupportReportStats {
  total: number;
  open: number;
  triaged: number;
  resolved: number;
  closed: number;
  blocked: number;
  major: number;
  unassigned: number;
}

export interface AdminSupportReportUpdatePayload {
  status?: AdminSupportReportStatus;
  assigned_user_id?: number | null;
  triage_notes?: string | null;
  sentry_event_id?: string | null;
  sentry_issue_url?: string | null;
}

export interface ModerationStats {
  feed_posts_total: number;
  feed_posts_hidden: number;
  feed_posts_flagged: number;
  comments_total: number;
  comments_hidden: number;
  comments_flagged: number;
  reviews_total: number;
  reviews_hidden: number;
  reviews_flagged: number;
  reports_pending: number;
  reports_resolved: number;
  reports_dismissed: number;
  // Direct keys from /v2/admin/reports/stats
  pending?: number;
  resolved?: number;
  dismissed?: number;
  total?: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Super Admin - Tenant Management
// ─────────────────────────────────────────────────────────────────────────────

export interface SuperTenant {
  id: number;
  name: string;
  slug: string;
  domain: string | null;
  tagline: string | null;
  description: string | null;
  parent_id: number | null;
  parent_name?: string | null;
  is_active: boolean;
  allows_subtenants: boolean;
  max_depth: number;
  depth: number;
  path: string;
  user_count: number;
  child_count: number;
  can_manage: boolean;
  relationship: 'self' | 'ancestor' | 'descendant' | 'other';
  meta_title?: string | null;
  meta_description?: string | null;
  meta_keywords?: string | null;
  contact_email?: string | null;
  contact_phone?: string | null;
  address?: string | null;
  city?: string | null;
  country?: string | null;
  facebook_url?: string | null;
  twitter_url?: string | null;
  linkedin_url?: string | null;
  instagram_url?: string | null;
  created_at: string;
  updated_at: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Super Admin - User Management
// ─────────────────────────────────────────────────────────────────────────────

export interface SuperUser {
  id: number;
  first_name: string;
  last_name: string;
  email: string;
  tenant_id: number;
  tenant_name: string;
  role: string;
  status: 'active' | 'inactive' | 'suspended';
  is_super_admin: boolean;
  is_tenant_super_admin: boolean;
  avatar?: string | null;
  location?: string | null;
  phone?: string | null;
  last_login_at?: string | null;
  created_at: string;
  updated_at: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Super Admin - Audit Logs
// ─────────────────────────────────────────────────────────────────────────────

export interface FederationAuditEntry {
  id: number;
  level: 'critical' | 'warning' | 'info' | 'debug';
  action_type: string;
  category: 'system' | 'tenant' | 'partnership' | 'profile' | 'messaging' | 'transaction';
  actor_id: number | null;
  actor_name: string | null;
  actor_email: string | null;
  tenant_from_id: number | null;
  tenant_to_id: number | null;
  ip_address: string | null;
  user_agent: string | null;
  data: Record<string, unknown> | null;
  created_at: string;
}

export interface AuditStats {
  actions_30d: number;
  tenant_changes_30d: number;
  user_changes_30d: number;
  active_admins_30d: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Super Admin - Federation
// ─────────────────────────────────────────────────────────────────────────────

export interface FederationStats {
  system_enabled: boolean;
  whitelist_mode: boolean;
  whitelisted_count: number;
  active_partnerships: number;
  pending_requests: number;
  federation_enabled_count: number;
  profiles_enabled: boolean;
  messaging_enabled: boolean;
  transactions_enabled: boolean;
  listings_enabled: boolean;
  events_enabled: boolean;
  groups_enabled: boolean;
  emergency_lockdown_active: boolean;
  emergency_lockdown_reason?: string | null;
}

export interface WhitelistedTenant {
  tenant_id: number;
  tenant_name: string;
  tenant_domain: string | null;
  approved_by: string;
  approved_at: string;
  notes?: string | null;
}

export interface Partnership {
  id: number;
  tenant_a_id: number;
  tenant_a_name: string;
  tenant_b_id: number;
  tenant_b_name: string;
  level: number;
  level_name: string;
  status: 'active' | 'pending' | 'suspended' | 'terminated';
  features_enabled: {
    profiles: boolean;
    messaging: boolean;
    transactions: boolean;
    listings: boolean;
    events: boolean;
    groups: boolean;
  };
  created_at: string;
  suspended_at?: string | null;
  suspended_reason?: string | null;
  terminated_at?: string | null;
  terminated_reason?: string | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// CRM (Member Notes, Coordinator Tasks, Tags)
// ─────────────────────────────────────────────────────────────────────────────

/** One of the caller's open tasks as the CRM overview lists it (no description). */
export interface CrmNextTask {
  id: number;
  title: string;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  status: 'pending' | 'in_progress';
  /** Calendar date (YYYY-MM-DD) without a time, or null when undated. */
  due_date: string | null;
  user_id: number | null;
  user_name: string | null;
}

/** A note as the CRM overview lists it: an excerpt, never the whole text. */
export interface CrmRecentNote {
  id: number;
  user_id: number;
  user_name: string | null;
  user_avatar: string | null;
  author_name: string | null;
  category: 'general' | 'outreach' | 'support' | 'onboarding' | 'concern' | 'follow_up';
  is_pinned: boolean;
  created_at: string;
  excerpt: string;
}

export interface CrmDashboardStats {
  total_members: number;
  active_members: number;
  new_this_month: number;
  pending_approvals: number;
  open_tasks: number;
  overdue_tasks: number;
  /** Open tasks whose due date is today (community-wide). */
  tasks_due_today: number;
  /** The caller's own open tasks. */
  my_tasks: { open: number; overdue: number; due_today: number };
  /** Up to five of the caller's open tasks, overdue first, undated last. */
  next_tasks: CrmNextTask[];
  total_notes: number;
  notes_last_30_days: number;
  /** The newest notes the caller may read (concern notes they may not see are left out). */
  recent_notes: CrmRecentNote[];
  tags_in_use: number;
  tagged_members: number;
  never_logged_in: number;
  retention_rate: number;
}

export interface CrmFunnelWaitingMember {
  id: number;
  name: string;
  avatar_url: string | null;
  joined_at: string | null;
}

export interface CrmFunnelStage {
  code: string;
  /** @deprecated Display copy is translated client-side from code. */
  name?: string;
  /** Members who reached this step or went further — never rises down the list. */
  count: number;
  color: string;
  /** Members whose furthest step is this one (always 0 on the final step). */
  waiting?: number;
  /** The newest of those members, capped server-side. */
  waiting_members?: CrmFunnelWaitingMember[];
}

export interface CrmFunnelData {
  /** Members counted by the funnel: banned, suspended and deleted accounts excluded. */
  total_members?: number;
  /** The cohort window that was applied: 0 is everyone, otherwise days since joining (30, 90, 365). */
  joined_days?: number;
  stages: CrmFunnelStage[];
  /** The last six calendar months, current month last, empty months included as 0. */
  monthly_registrations: Array<{ month: string; count: number }>;
  /** Always community-wide, whatever `joined_days` was asked for. */
  new_last_30_days?: number;
}

export interface MemberNote {
  id: number;
  tenant_id: number;
  user_id: number;
  author_id: number;
  content: string;
  category: 'general' | 'outreach' | 'support' | 'onboarding' | 'concern' | 'follow_up';
  is_pinned: number;
  created_at: string;
  updated_at: string;
  user_name: string;
  user_avatar: string | null;
  author_name: string;
}

export interface CoordinatorTask {
  id: number;
  tenant_id: number;
  assigned_to: number;
  user_id: number | null;
  title: string;
  description: string | null;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  status: 'pending' | 'in_progress' | 'completed' | 'cancelled';
  due_date: string | null;
  completed_at: string | null;
  created_by: number;
  created_at: string;
  updated_at: string;
  assigned_to_name: string;
  created_by_name: string;
  user_name: string | null;
  user_avatar: string | null;
}

export interface MemberTag {
  id: number;
  tenant_id: number;
  user_id: number;
  tag: string;
  created_by: number;
  created_at: string;
  user_name?: string | null;
  user_avatar?: string | null;
  /** Name of the admin who added the tag; only on the ?tag= listing. */
  created_by_name?: string | null;
}

export interface TagSummary {
  tag: string;
  member_count: number;
  /** When the tag was most recently given to anyone. */
  last_added_at?: string | null;
}

export interface CrmAdmin {
  id: number;
  name: string;
  email: string;
  avatar_url: string | null;
  role: string;
}

export interface TimelineEntry {
  id: number;
  user_id: number;
  user_name: string;
  user_avatar: string | null;
  activity_type: string;
  description_code: string;
  description_params: Record<string, string | number | null>;
  /** @deprecated Display copy is translated client-side from description_code. */
  description?: string;
  metadata: Record<string, unknown> | null;
  created_at: string;
}

// ── Volunteer qualifications register ────────────────────────────────────────

export type AdminQualificationStatus = 'recorded' | 'confirmed' | 'expired' | 'withdrawn';
export type QualificationConfirmationMethod = 'saw_original' | 'online_register' | 'issuer_confirmed';
export type QualificationWithdrawalReason = 'volunteer_request' | 'no_longer_held' | 'entered_in_error' | 'replaced';

/** One row of GET /v2/admin/volunteering/qualifications. */
export interface AdminVolunteerQualification {
  id: number;
  user_id: number;
  qualification_type: string;
  /** `qualifications.types.<code>` in the volunteering namespace. */
  type_label_key?: string;
  title: string | null;
  issuer: string | null;
  reference_number: string | null;
  obtained_at: string | null;
  expires_at: string | null;
  status: AdminQualificationStatus;
  is_expiring: boolean;
  days_until_expiry: number | null;
  confirmed_by: { id: number; name: string } | null;
  confirmed_at: string | null;
  confirmation_method: QualificationConfirmationMethod | null;
  /** Null when community staff confirmed it rather than an organisation. */
  confirmed_for_organization: { id: number; name: string } | null;
  withdrawn_at: string | null;
  withdrawal_reason: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  volunteer: { id: number; name: string; avatar_url: string | null };
}

export interface AdminVolunteerQualificationsParams {
  /** `attention` = expiring + awaiting confirmation. Omit for every status. */
  status?: 'attention' | 'confirmed' | 'expired' | 'withdrawn';
  q?: string;
  expiring?: 1;
  type?: string;
  page?: number;
  per_page?: number;
}

export interface AdminVolunteerQualificationsResponse {
  items: AdminVolunteerQualification[];
  total: number;
  counts: { expiring: number; recorded: number; confirmed: number; expired: number };
}

/** One row of GET /v2/admin/volunteering/certificates (gap D8). */
export interface AdminVolunteerCertificate {
  id: number;
  verification_code: string;
  total_hours: number;
  date_range: { start: string; end: string };
  organizations: { name: string; hours: number; shifts?: number }[];
  generated_at: string;
  downloaded_at: string | null;
  /** Set when an admin withdrew the certificate; it then fails the public check. */
  revoked_at: string | null;
  revoke_reason: string | null;
  verification_url: string;
  volunteer: { id: number; name: string; email: string | null; avatar_url: string | null };
}

export interface AdminVolunteerCertificatesParams {
  status?: 'active' | 'revoked';
  q?: string;
  page?: number;
  per_page?: number;
}

export interface AdminVolunteerCertificatesResponse {
  items: AdminVolunteerCertificate[];
  total: number;
  counts: { active: number; revoked: number };
}

/** One row of GET /v2/admin/volunteering/group-reservations: a group leader's reserved places on a shift. */
export interface AdminVolunteerGroupReservation {
  id: number;
  status: 'active' | 'cancelled' | 'completed';
  reserved_slots: number;
  /** Members named so far; each one is a real sign-up for the shift. */
  filled_slots: number;
  notes: string | null;
  created_at: string;
  shift: { id: number; start_time: string; end_time: string };
  opportunity: { id: number; title: string };
  organization: { id: number; name: string } | null;
  group: { id: number; name: string } | null;
  leader: { id: number; name: string; avatar_url: string | null } | null;
  members: { id: number; name: string; avatar_url: string | null }[];
}

export interface AdminVolunteerGroupReservationsParams {
  status?: 'active' | 'cancelled';
  q?: string;
  page?: number;
  per_page?: number;
}

export interface AdminVolunteerGroupReservationsResponse {
  items: AdminVolunteerGroupReservation[];
  total: number;
  counts: { active: number; cancelled: number };
}
