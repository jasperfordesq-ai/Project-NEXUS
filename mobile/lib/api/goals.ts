// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { api } from '@/lib/api/client';
import { API_V2 } from '@/lib/constants';

// ─── Types ───────────────────────────────────────────────────────────────────

export interface Goal {
  id: number;
  title: string;
  description: string | null;
  status: 'active' | 'completed' | 'abandoned';
  target_hours: number | null;
  progress_hours: number;
  target_value?: number | string | null;
  current_value?: number | string | null;
  deadline?: string | null;
  due_date: string | null;
  created_at: string;
  is_public?: boolean;
  is_owner?: boolean;
  is_buddy?: boolean;
  user_id?: number;
  user_name?: string | null;
  buddy_name?: string | null;
  /** The reader has offered to be the buddy and the owner has not answered. */
  buddy_request_pending?: boolean;
  /** Offers waiting for the owner's answer. Sent to the owner only. */
  pending_buddy_requests_count?: number;
  streak_count?: number | null;
  best_streak_count?: number | null;
  progress_percentage?: number | string | null;
  checkin_frequency?: string | null;
  last_checkin_at?: string | null;
}

export interface GoalsResponse {
  data: Goal[];
  meta: {
    has_more: boolean;
    cursor: string | null;
  };
}

export interface GoalHistoryEntry {
  id: number;
  goal_id: number;
  event_type: string;
  type?: string;
  description: string;
  data?: Record<string, unknown>;
  created_at: string;
}

export interface GoalHistoryResponse {
  data: GoalHistoryEntry[];
  meta: {
    has_more: boolean;
    cursor: string | null;
  };
}

export interface GoalMilestone {
  id: number;
  title: string;
  target_percent?: number | string | null;
  target_value?: number | string | null;
  completed_at?: string | null;
}

export interface GoalBuddyNote {
  id: number;
  type: string;
  message: string | null;
  buddy_name?: string | null;
  created_at: string;
}

export interface GoalInsights {
  checkin_count?: number;
  last_checkin_at?: string | null;
  checkin_frequency?: string | null;
  next_checkin_due_at?: string | null;
  is_checkin_due?: boolean;
  streak_count?: number;
  best_streak_count?: number;
  milestones?: GoalMilestone[];
  completed_milestones?: number;
  milestone_count?: number;
  buddy_notes?: GoalBuddyNote[];
}

export type GoalMood = 'great' | 'good' | 'okay' | 'struggling' | 'motivated' | 'grateful';
export type GoalCheckinFrequency = 'none' | GoalReminderFrequency;
export type GoalBuddyAction = 'nudge' | 'encouragement' | 'offer_help';

export interface GoalBuddyRequest {
  id: number;
  created_at: string;
  requester: { id: number; name: string; avatar_url?: string | null };
}

/** What a member can set. `is_public` is always sent: left out, the server makes the goal public. */
export interface GoalInput {
  title: string;
  description?: string;
  target_value?: number;
  deadline?: string | null;
  is_public: boolean;
  checkin_frequency?: GoalCheckinFrequency;
}

export type GoalReminderFrequency = 'daily' | 'weekly' | 'biweekly' | 'monthly';

export interface GoalReminder {
  id?: number;
  goal_id?: number;
  frequency: GoalReminderFrequency;
  enabled: boolean | number;
  next_reminder_at?: string | null;
  last_sent_at?: string | null;
}

export interface GoalTemplate {
  id: number;
  title: string;
  description?: string | null;
  category?: string | null;
  target_value?: number | string | null;
  default_target_value?: number | string | null;
  is_public?: boolean | number;
}

export interface GoalTemplatesResponse {
  data: GoalTemplate[];
  meta: {
    has_more: boolean;
    cursor: string | null;
  };
}

// ─── API Functions ────────────────────────────────────────────────────────────

/**
 * GET /api/v2/goals — the member's own goals. The most the server gives at once, because the
 * list puts active goals first and can only do that for the ones it holds.
 */
export function getGoals(cursor: string | null): Promise<GoalsResponse> {
  return api.get<GoalsResponse>(`${API_V2}/goals`, { per_page: '100', ...(cursor ? { cursor } : {}) });
}

/** Other members' public goals that have no buddy yet. */
export function getDiscoverGoals(cursor: string | null): Promise<GoalsResponse> {
  return api.get<GoalsResponse>(`${API_V2}/goals/discover`, cursor ? { cursor } : {});
}

/** Goals the member is the buddy of. */
export function getBuddyGoals(cursor: string | null): Promise<GoalsResponse> {
  return api.get<GoalsResponse>(`${API_V2}/goals/mentoring`, cursor ? { cursor } : {});
}

export function getGoal(id: number): Promise<{ data: Goal }> {
  return api.get<{ data: Goal }>(`${API_V2}/goals/${id}`);
}

/**
 * POST /api/v2/goals
 * Creates a new goal for the current user.
 */
export function createGoal(data: GoalInput, idempotencyKey?: string): Promise<{ data: Goal }> {
  if (!idempotencyKey) return api.post<{ data: Goal }>(`${API_V2}/goals`, data);
  return api.post<{ data: Goal }>(`${API_V2}/goals`, {
    ...data, idempotency_key: idempotencyKey,
  }, { headers: { 'Idempotency-Key': idempotencyKey } });
}

export function getGoalTemplates(category?: string | null): Promise<GoalTemplatesResponse> {
  const params: Record<string, string> = { per_page: '50' };
  if (category) params['category'] = category;
  return api.get<GoalTemplatesResponse>(`${API_V2}/goals/templates`, params);
}

export function getGoalTemplateCategories(): Promise<{ data: string[] }> {
  return api.get<{ data: string[] }>(`${API_V2}/goals/templates/categories`);
}

/** The template's own values unless the member changed them. */
export function createGoalFromTemplate(templateId: number, data: GoalInput, idempotencyKey: string): Promise<{ data: Goal }> {
  return api.post<{ data: Goal }>(`${API_V2}/goals/from-template/${templateId}`, {
    ...data, idempotency_key: idempotencyKey,
  }, { headers: { 'Idempotency-Key': idempotencyKey } });
}

export function updateGoal(id: number, data: Partial<GoalInput>): Promise<{ data: Goal }> {
  return api.put<{ data: Goal }>(`${API_V2}/goals/${id}`, data);
}

/** Give a goal up, or take it up again. Finishing one goes through `completeGoal`. */
export function updateGoalStatus(id: number, status: 'active' | 'abandoned'): Promise<{ data: Goal }> {
  return api.put<{ data: Goal }>(`${API_V2}/goals/${id}`, { status });
}

export function deleteGoal(id: number): Promise<void> {
  return api.delete<void>(`${API_V2}/goals/${id}`);
}

export function completeGoal(id: number): Promise<{ data: Goal & { idempotent_replay?: boolean } }> {
  return api.post<{ data: Goal & { idempotent_replay?: boolean } }>(`${API_V2}/goals/${id}/complete`);
}

/** `progress_percent` is where the goal now stands, not what was added. */
export function createGoalCheckin(
  id: number,
  data: { progress_percent?: number; mood?: GoalMood; note?: string },
): Promise<{ data: { id: number } }> {
  return api.post<{ data: { id: number } }>(`${API_V2}/goals/${id}/checkins`, data);
}

export function offerGoalBuddy(id: number): Promise<{ data: unknown }> {
  return api.post<{ data: unknown }>(`${API_V2}/goals/${id}/buddy`);
}

export function getGoalBuddyRequests(id: number): Promise<{ data: GoalBuddyRequest[] }> {
  return api.get<{ data: GoalBuddyRequest[] }>(`${API_V2}/goals/${id}/buddy-requests`);
}

export function answerGoalBuddyRequest(id: number, requestId: number, answer: 'accept' | 'decline'): Promise<{ data: unknown }> {
  return api.post<{ data: unknown }>(`${API_V2}/goals/${id}/buddy-requests/${requestId}/${answer}`);
}

export function sendGoalBuddySupport(id: number, type: GoalBuddyAction): Promise<{ data: unknown }> {
  return api.post<{ data: unknown }>(`${API_V2}/goals/${id}/buddy/nudge`, { type });
}

export function getGoalHistory(id: number, cursor: string | null = null): Promise<GoalHistoryResponse> {
  return api.get<GoalHistoryResponse>(`${API_V2}/goals/${id}/history`, { per_page: '10', ...(cursor ? { cursor } : {}) });
}

export function getGoalInsights(id: number): Promise<{ data: GoalInsights }> {
  return api.get<{ data: GoalInsights }>(`${API_V2}/goals/${id}/insights`);
}

export function getGoalReminder(id: number): Promise<{ data: GoalReminder | null }> {
  return api.get<{ data: GoalReminder | null }>(`${API_V2}/goals/${id}/reminder`);
}

export function setGoalReminder(id: number, reminder: Pick<GoalReminder, 'frequency' | 'enabled'>): Promise<{ data: GoalReminder }> {
  return api.put<{ data: GoalReminder }>(`${API_V2}/goals/${id}/reminder`, reminder);
}

export function deleteGoalReminder(id: number): Promise<void> {
  return api.delete<void>(`${API_V2}/goals/${id}/reminder`);
}
