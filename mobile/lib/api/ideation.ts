// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Platform } from 'react-native';

import { api } from '@/lib/api/client';
import { API_V2 } from '@/lib/constants';

export type IdeationStatus = 'draft' | 'open' | 'voting' | 'evaluating' | 'closed' | 'archived';
export type IdeationIdeaStatus = 'draft' | 'submitted' | 'shortlisted' | 'winner' | 'withdrawn';
export type IdeationSort = 'votes' | 'newest';

export interface IdeationMember {
  id: number;
  name: string;
  avatar_url?: string | null;
}

export interface IdeationChallenge {
  id: number;
  title: string;
  description: string;
  category?: string | null;
  status: IdeationStatus;
  ideas_count?: number;
  submission_deadline?: string | null;
  voting_deadline?: string | null;
  prize_description?: string | null;
  max_ideas_per_user?: number | null;
  user_idea_count?: number;
  accepting_submissions?: boolean;
  submission_unavailable_reason?: 'authentication' | 'phase' | 'deadline' | 'limit' | null;
  tags?: string[];
  cover_image?: string | null;
  is_favorited?: boolean;
  favorites_count?: number;
  views_count?: number;
  category_id?: number | null;
  /** JSON text in the database; read it with `parseCriteria`. */
  evaluation_criteria?: unknown;
  is_featured?: boolean | number;
  user_id?: number;
  /** The single challenge only: may this member run it? Absent from a server without the answer. */
  can_manage?: boolean;
  creator?: IdeationMember | null;
}

export interface IdeationCategory {
  id: number;
  name: string;
  slug?: string | null;
  icon?: string | null;
  color?: string | null;
}

export type IdeationMediaType = 'link' | 'image' | 'video' | 'document';

export interface IdeationMedia {
  id: number;
  media_type: IdeationMediaType;
  url: string;
  caption?: string | null;
}

export interface IdeationIdea {
  id: number;
  challenge_id: number;
  user_id?: number;
  title: string;
  description: string;
  votes_count?: number;
  comments_count?: number;
  status: IdeationIdeaStatus;
  has_voted?: boolean;
  created_at?: string;
  updated_at?: string | null;
  image_url?: string | null;
  media?: IdeationMedia[];
  /** False for the member's own idea, and once voting is over. */
  can_vote?: boolean;
  /** The single idea only: its author, while the challenge takes ideas. */
  can_edit?: boolean;
  can_manage?: boolean;
  creator?: IdeationMember | null;
  /** The single idea only: the challenge it answers. */
  challenge?: {
    id: number;
    title: string;
    status: IdeationStatus;
    submission_deadline?: string | null;
    voting_deadline?: string | null;
  } | null;
}

export interface IdeationComment {
  id: number;
  idea_id: number;
  user_id: number;
  body: string;
  created_at?: string;
  author?: IdeationMember | null;
}

/** A campaign lists its challenges in short: an older server sends no description with them. */
export type IdeationCampaignChallenge =
  Pick<IdeationChallenge, 'id' | 'title' | 'status'> & Partial<IdeationChallenge>;

export type IdeationCampaignStatus = 'draft' | 'active' | 'completed' | 'archived';

export interface IdeationCampaign {
  id: number;
  title: string;
  description: string | null;
  cover_image?: string | null;
  challenges_count: number;
  status?: IdeationCampaignStatus;
  created_at?: string;
  challenges?: IdeationCampaignChallenge[];
}

export type IdeationOutcomeStatus = 'not_started' | 'in_progress' | 'implemented' | 'abandoned';

export interface IdeationOutcomeEntry {
  challenge_id: number;
  challenge_title: string;
  winning_idea_id: number | null;
  winning_idea_title: string | null;
  status: IdeationOutcomeStatus;
  impact_description: string | null;
  updated_at: string | null;
}

export interface IdeationOutcomeDashboard {
  total: number;
  implemented: number;
  in_progress: number;
  not_started: number;
  abandoned: number;
  outcomes: IdeationOutcomeEntry[];
}

/** What came of one challenge. */
export interface IdeationOutcome {
  challenge_id: number;
  status: IdeationOutcomeStatus;
  winning_idea_id: number | null;
  winning_idea: { id: number; title: string; description?: string | null } | null;
  impact_description: string | null;
}

/** The group that carries an idea out. Members are sent only the teams they belong to. */
export interface IdeationTeam {
  idea_id: number;
  idea_title: string;
  group_id: number;
  group_name: string;
  group_member_count?: number;
}

export interface IdeationTemplate {
  id: number;
  title: string;
  description: string | null;
  default_tags?: string[] | null;
  default_category_id?: number | null;
  evaluation_criteria?: unknown;
  prize_description?: string | null;
  max_ideas_per_user?: number | null;
}

export interface IdeationVoteResult {
  voted: boolean;
  votes_count: number;
}

export interface CreateIdeationChallengePayload {
  title: string;
  description: string;
  status?: IdeationStatus;
  category?: string | null;
  category_id?: number | null;
  tags?: string[];
  evaluation_criteria?: string[];
  submission_deadline?: string | null;
  voting_deadline?: string | null;
  prize_description?: string | null;
  max_ideas_per_user?: number | null;
}

export interface CursorPage<T> {
  items: T[];
  cursor: string | null;
  hasMore: boolean;
}

interface CollectionEnvelope<T> {
  data?: T[] | { items?: T[]; cursor?: string | null; has_more?: boolean };
  items?: T[];
  cursor?: string | null;
  has_more?: boolean;
  meta?: {
    cursor?: string | null;
    next_cursor?: string | null;
    has_more?: boolean;
  } | null;
}

type ArrayEnvelope<T> = T[] | { data?: T[] | { items?: T[] }; items?: T[] };

export async function getIdeationChallenges(options: {
  status?: IdeationStatus | 'all';
  search?: string;
  categoryId?: number | null;
  tag?: string | null;
  /** Only the challenges this member saved. */
  saved?: boolean;
  cursor?: string | null;
  perPage?: number;
} = {}): Promise<CursorPage<IdeationChallenge>> {
  const params: Record<string, string> = { per_page: String(options.perPage ?? 20) };
  if (options.status && options.status !== 'all') params.status = options.status;
  if (options.search?.trim()) params.search = options.search.trim();
  if (options.categoryId) params.category_id = String(options.categoryId);
  if (options.tag) params.tags = options.tag;
  if (options.saved) params.favorites = '1';
  if (options.cursor) params.cursor = options.cursor;

  const response = await api.get<CollectionEnvelope<IdeationChallenge>>(`${API_V2}/ideation-challenges`, params);
  return normalizeCollection(response);
}

export async function getIdeationCategories(): Promise<IdeationCategory[]> {
  const response = await api.get<ArrayEnvelope<IdeationCategory>>(`${API_V2}/ideation-categories`);
  return normalizeArray(response);
}

export async function getIdeationChallenge(id: number): Promise<IdeationChallenge> {
  const response = await api.get<{ data?: IdeationChallenge } | IdeationChallenge>(`${API_V2}/ideation-challenges/${id}`);
  if (isObjectWithData(response) && response.data) {
    return response.data;
  }
  return response as IdeationChallenge;
}

export async function createIdeationChallenge(payload: CreateIdeationChallengePayload, idempotencyKey?: string): Promise<IdeationChallenge> {
  const endpoint = `${API_V2}/ideation-challenges`;
  const response = idempotencyKey
    ? await api.post<{ data?: IdeationChallenge } | IdeationChallenge>(endpoint, payload, { headers: { 'Idempotency-Key': idempotencyKey } })
    : await api.post<{ data?: IdeationChallenge } | IdeationChallenge>(endpoint, payload);
  if (isObjectWithData(response) && response.data) {
    return response.data;
  }
  return response as IdeationChallenge;
}

export async function updateIdeationChallenge(id: number, payload: Omit<CreateIdeationChallengePayload, 'status'>): Promise<IdeationChallenge> {
  return unwrapData(await api.put<{ data?: IdeationChallenge } | IdeationChallenge>(`${API_V2}/ideation-challenges/${id}`, payload));
}

export async function getIdeationIdeas(
  challengeId: number,
  sort: IdeationSort = 'votes',
  cursor?: string | null,
  perPage = 20,
): Promise<CursorPage<IdeationIdea>> {
  const params: Record<string, string> = { per_page: String(perPage), sort };
  if (cursor) params.cursor = cursor;
  return normalizeCollection(await api.get<CollectionEnvelope<IdeationIdea>>(`${API_V2}/ideation-challenges/${challengeId}/ideas`, params));
}

export async function submitIdeationIdea(
  challengeId: number,
  payload: { title: string; description: string; is_draft?: true },
  idempotencyKey?: string,
): Promise<{ id: number }> {
  const body = idempotencyKey ? { ...payload, idempotency_key: idempotencyKey } : payload;
  const endpoint = `${API_V2}/ideation-challenges/${challengeId}/ideas`;
  const response = idempotencyKey
    ? await api.post<{ data?: { id: number } } | { id: number }>(endpoint, body, { headers: { 'Idempotency-Key': idempotencyKey } })
    : await api.post<{ data?: { id: number } } | { id: number }>(endpoint, body);
  if (isObjectWithData(response) && response.data) {
    return response.data;
  }
  return response as { id: number };
}

export async function voteIdeationIdea(
  ideaId: number,
  desiredVoted?: boolean,
  idempotencyKey?: string,
): Promise<IdeationVoteResult> {
  const body = desiredVoted === undefined && !idempotencyKey
    ? undefined
    : { ...(desiredVoted === undefined ? {} : { voted: desiredVoted }), ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}) };
  const endpoint = `${API_V2}/ideation-ideas/${ideaId}/vote`;
  const response = idempotencyKey
    ? await api.post<{ data?: IdeationVoteResult } | IdeationVoteResult>(endpoint, body, { headers: { 'Idempotency-Key': idempotencyKey } })
    : await api.post<{ data?: IdeationVoteResult } | IdeationVoteResult>(endpoint, body);
  if (isObjectWithData(response) && response.data) {
    return response.data;
  }
  return response as IdeationVoteResult;
}

export async function getIdeationIdea(ideaId: number): Promise<IdeationIdea> {
  return unwrapData(await api.get<{ data?: IdeationIdea } | IdeationIdea>(`${API_V2}/ideation-ideas/${ideaId}`));
}

export async function updateIdeationIdea(ideaId: number, payload: { title: string; description: string }): Promise<IdeationIdea> {
  return unwrapData(await api.put<{ data?: IdeationIdea } | IdeationIdea>(`${API_V2}/ideation-ideas/${ideaId}`, payload));
}

/** The member's own unfinished ideas for this challenge. */
export async function getIdeationDrafts(challengeId: number): Promise<IdeationIdea[]> {
  return normalizeArray(await api.get<ArrayEnvelope<IdeationIdea>>(`${API_V2}/ideation-challenges/${challengeId}/ideas/drafts`));
}

export function saveIdeationDraft(ideaId: number, payload: { title: string; description: string; publish?: true }): Promise<unknown> {
  return api.put(`${API_V2}/ideation-ideas/${ideaId}/draft`, payload);
}

/** Shortlist or choose an idea, or take that back. Organisers only. */
export function setIdeationIdeaStatus(ideaId: number, status: Exclude<IdeationIdeaStatus, 'draft'>): Promise<unknown> {
  return api.put(`${API_V2}/ideation-ideas/${ideaId}/status`, { status });
}

export function uploadIdeationIdeaImage(ideaId: number, uri: string): Promise<unknown> {
  return uploadImage(`${API_V2}/ideation-ideas/${ideaId}/image`, uri);
}

export function removeIdeationIdeaImage(ideaId: number): Promise<unknown> {
  return api.delete(`${API_V2}/ideation-ideas/${ideaId}/image`);
}

export function uploadIdeationChallengeImage(challengeId: number, uri: string): Promise<unknown> {
  return uploadImage(`${API_V2}/ideation-challenges/${challengeId}/image`, uri);
}

export function addIdeationLink(ideaId: number, url: string, caption: string | null): Promise<unknown> {
  return api.post(`${API_V2}/ideation-ideas/${ideaId}/media`, { media_type: 'link', url, caption });
}

export function deleteIdeationMedia(mediaId: number): Promise<unknown> {
  return api.delete(`${API_V2}/ideation-media/${mediaId}`);
}

/** Make a group out of an idea. 🔴 `id` in the answer is the link's own number, never the group's. */
export async function createIdeationTeam(
  ideaId: number,
  payload: { name: string; description: string; visibility: 'public' | 'private' },
): Promise<{ group_id: number }> {
  return unwrapData(await api.post<{ data?: { group_id: number } } | { group_id: number }>(`${API_V2}/ideation-ideas/${ideaId}/convert-to-group`, payload));
}

export async function getIdeationTeams(challengeId: number): Promise<IdeationTeam[]> {
  return normalizeArray(await api.get<ArrayEnvelope<IdeationTeam>>(`${API_V2}/ideation-challenges/${challengeId}/team-links`));
}

/** Save the challenge for later, or stop. The server turns it over and says which it is now. */
export async function toggleIdeationSaved(challengeId: number): Promise<{ favorited: boolean; favorites_count?: number }> {
  return unwrapData(await api.post<{ data?: { favorited: boolean } } | { favorited: boolean }>(`${API_V2}/ideation-challenges/${challengeId}/favorite`));
}

export function setIdeationChallengeStatus(challengeId: number, status: IdeationStatus): Promise<unknown> {
  return api.put(`${API_V2}/ideation-challenges/${challengeId}/status`, { status });
}

export async function duplicateIdeationChallenge(challengeId: number): Promise<{ id: number }> {
  return unwrapData(await api.post<{ data?: { id: number } } | { id: number }>(`${API_V2}/ideation-challenges/${challengeId}/duplicate`));
}

export function deleteIdeationChallenge(challengeId: number): Promise<unknown> {
  return api.delete(`${API_V2}/ideation-challenges/${challengeId}`);
}

export function linkIdeationCampaign(campaignId: number, challengeId: number): Promise<unknown> {
  return api.post(`${API_V2}/ideation-campaigns/${campaignId}/challenges`, { challenge_id: challengeId });
}

/** Null until an organiser has recorded what came of the challenge. */
export async function getIdeationOutcome(challengeId: number): Promise<IdeationOutcome | null> {
  const outcome = unwrapData(await api.get<{ data?: IdeationOutcome | null } | IdeationOutcome>(`${API_V2}/ideation-challenges/${challengeId}/outcome`));
  return outcome && 'challenge_id' in outcome ? outcome : null;
}

export function saveIdeationOutcome(
  challengeId: number,
  payload: { winning_idea_id: number | null; status: IdeationOutcomeStatus; impact_description: string | null },
): Promise<unknown> {
  return api.put(`${API_V2}/ideation-challenges/${challengeId}/outcome`, payload);
}

export async function getIdeationTags(): Promise<{ tag: string; count: number }[]> {
  return normalizeArray(await api.get<ArrayEnvelope<{ tag: string; count: number }>>(`${API_V2}/ideation-tags/popular`));
}

export async function getIdeationTemplates(): Promise<IdeationTemplate[]> {
  return normalizeArray(await api.get<ArrayEnvelope<IdeationTemplate>>(`${API_V2}/ideation-templates`));
}

export async function getIdeationComments(ideaId: number, cursor?: string | null): Promise<CursorPage<IdeationComment>> {
  const params: Record<string, string> = { per_page: '20' };
  if (cursor) params.cursor = cursor;
  return normalizeCollection(await api.get<CollectionEnvelope<IdeationComment>>(`${API_V2}/ideation-ideas/${ideaId}/comments`, params));
}

export async function addIdeationComment(ideaId: number, body: string, idempotencyKey?: string): Promise<IdeationComment> {
  const endpoint = `${API_V2}/ideation-ideas/${ideaId}/comments`;
  const payload = { body, ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}) };
  return unwrapData(idempotencyKey
    ? await api.post<{ data?: IdeationComment } | IdeationComment>(endpoint, payload, { headers: { 'Idempotency-Key': idempotencyKey } })
    : await api.post<{ data?: IdeationComment } | IdeationComment>(endpoint, payload));
}

/**
 * DELETE /api/v2/ideation-ideas/{id} — withdraw an idea.
 *
 * 🔴 Neither this nor the comment delete below had a caller in the app. A member could
 * post an idea to their whole community and then had no way to take it back — a typo in
 * public, a duplicate, or something they thought better of, all permanent from the
 * phone. `IdeationChallengeService::deleteIdea` allows the author or an admin and has
 * done all along. Audit 2026-09-07 F-19, fixed 2026-09-08.
 *
 * Answers 403 for anyone else and 404 for an idea in another community, so the caller
 * must treat a refusal as final rather than as something to retry.
 */
export function deleteIdeationIdea(ideaId: number): Promise<unknown> {
  return api.delete<unknown>(`${API_V2}/ideation-ideas/${ideaId}`);
}

/** DELETE /api/v2/ideation-comments/{id} — remove your own comment on an idea. */
export function deleteIdeationComment(commentId: number): Promise<unknown> {
  return api.delete<unknown>(`${API_V2}/ideation-comments/${commentId}`);
}

/** The server counts them as `challenge_count`; until 27 Dec 2026 every campaign here said "0 challenges". */
type CampaignRow = Omit<IdeationCampaign, 'challenges_count'> & { challenge_count?: number; challenges_count?: number };

function readCampaign(row: CampaignRow): IdeationCampaign {
  return { ...row, challenges_count: row.challenges_count ?? row.challenge_count ?? row.challenges?.length ?? 0 };
}

export async function getIdeationCampaigns(cursor?: string | null): Promise<CursorPage<IdeationCampaign>> {
  const params: Record<string, string> = { per_page: '20' };
  if (cursor) params.cursor = cursor;
  const page = normalizeCollection(await api.get<CollectionEnvelope<CampaignRow>>(`${API_V2}/ideation-campaigns`, params));
  return { ...page, items: page.items.map(readCampaign) };
}

export async function getIdeationCampaign(id: number): Promise<IdeationCampaign> {
  return readCampaign(unwrapData(await api.get<{ data?: CampaignRow } | CampaignRow>(`${API_V2}/ideation-campaigns/${id}`)));
}

/**
 * The results page. The totals arrive under `stats`, and a row names its winner `idea_title`:
 * read by any other name, the page showed four empty boxes and no winners (27 Dec 2026).
 */
interface OutcomeDashboardReply {
  stats?: Partial<Omit<IdeationOutcomeDashboard, 'outcomes'>>;
  outcomes?: (Omit<IdeationOutcomeEntry, 'winning_idea_title'> & { idea_title?: string | null })[];
}

export async function getIdeationOutcomes(): Promise<IdeationOutcomeDashboard> {
  const { stats = {}, outcomes = [] } = unwrapData(
    await api.get<{ data?: OutcomeDashboardReply } | OutcomeDashboardReply>(`${API_V2}/ideation-outcomes/dashboard`),
  );
  return {
    total: stats.total ?? outcomes.length,
    implemented: stats.implemented ?? 0,
    in_progress: stats.in_progress ?? 0,
    not_started: stats.not_started ?? 0,
    abandoned: stats.abandoned ?? 0,
    outcomes: outcomes.map(({ idea_title, ...entry }) => ({ ...entry, winning_idea_title: idea_title ?? null })),
  };
}

const IMAGE_TYPES: Record<string, string> = { png: 'image/png', webp: 'image/webp', gif: 'image/gif' };

async function uploadImage(endpoint: string, uri: string): Promise<unknown> {
  const extension = /\.([a-z0-9]+)(\?|$)/i.exec(uri)?.[1]?.toLowerCase() ?? '';
  const type = IMAGE_TYPES[extension] ?? 'image/jpeg';
  const name = `photo.${IMAGE_TYPES[extension] ? extension : 'jpg'}`;
  const form = new FormData();
  if (Platform.OS === 'web') form.append('image', await (await fetch(uri)).blob(), name);
  else form.append('image', { uri, name, type } as unknown as Blob);
  return api.upload(endpoint, form);
}

function normalizeCollection<T>(response: CollectionEnvelope<T>): CursorPage<T> {
  const payload = response.data;
  const dataObject = !Array.isArray(payload) && payload ? payload : response;
  return {
    items: Array.isArray(payload) ? payload : dataObject.items ?? [],
    cursor: dataObject.cursor ?? response.meta?.next_cursor ?? response.meta?.cursor ?? null,
    hasMore: dataObject.has_more ?? response.meta?.has_more ?? false,
  };
}

function normalizeArray<T>(response: ArrayEnvelope<T>): T[] {
  if (Array.isArray(response)) return response;
  const payload = response.data ?? response.items ?? [];
  return Array.isArray(payload) ? payload : payload.items ?? [];
}

function isObjectWithData<T>(response: { data?: T } | T): response is { data?: T } {
  return typeof response === 'object' && response !== null && 'data' in response;
}

function unwrapData<T>(response: { data?: T } | T): T {
  if (isObjectWithData(response) && response.data !== undefined) return response.data;
  return response as T;
}
