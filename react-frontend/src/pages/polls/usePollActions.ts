// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Everything a member can do to one poll. Each action changes only that poll on
 * screen: the list is never reloaded, so nobody loses their place in it.
 */

import { useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useTenant, useToast } from '@/contexts';
import { api, type ApiResponse } from '@/lib/api';
import { logError } from '@/lib/logger';
import { isNotFoundResponse } from '@/lib/not-found';
import { isPoll, type Poll } from './types';

/** `RESOURCE_CONFLICT` is what an older server sends for both of the 409 refusals. */
const ALREADY_VOTED_CODES = new Set(['ALREADY_VOTED', 'RESOURCE_CONFLICT']);

export interface PollActions {
  /** Resolves true when the member's vote is recorded. */
  vote: (poll: Poll, optionId: number) => Promise<boolean>;
  /** `order` is option ids, most preferred first. */
  rank: (poll: Poll, order: number[]) => Promise<boolean>;
  close: (poll: Poll) => Promise<boolean>;
  remove: (poll: Poll) => Promise<boolean>;
  exportCsv: (poll: Poll) => Promise<void>;
  copyLink: (poll: Poll) => Promise<void>;
  refresh: (pollId: number) => Promise<void>;
}

interface Options {
  onChange: (poll: Poll) => void;
  onRemove: (pollId: number) => void;
}

export function usePollActions(options: Options): PollActions {
  const { t } = useTranslation('polls');
  const toast = useToast();
  const { tenantPath } = useTenant();

  // Read through a ref so the returned object, and every memoised card that
  // receives it, stays the same between renders.
  const latest = useRef({ t, toast, tenantPath, ...options });
  latest.current = { t, toast, tenantPath, ...options };

  return useMemo<PollActions>(() => {
    const refresh = async (pollId: number) => {
      try {
        const response = await api.get<Poll>(`/v2/polls/${pollId}`, { cacheTtlMs: 0 });
        if (response.success && isPoll(response.data)) latest.current.onChange(response.data);
        else if (isNotFoundResponse(response)) latest.current.onRemove(pollId);
      } catch (err) {
        logError('Failed to refresh poll', err);
      }
    };

    /** Put the server's poll on screen; ask for it when the answer did not carry one. */
    const apply = async (pollId: number, body: unknown) => {
      if (isPoll(body)) latest.current.onChange(body);
      else await refresh(pollId);
    };

    const refuse = (response: ApiResponse<unknown>, fallback: string) => {
      latest.current.toast.error(response.error || fallback);
    };

    /** Shared by both ballot types: same answers, same refusals. */
    const castBallot = async (
      poll: Poll,
      send: () => Promise<ApiResponse<Record<string, unknown>>>,
      pollFrom: (body: Record<string, unknown> | undefined) => unknown,
    ): Promise<boolean> => {
      const tr = latest.current.t;
      try {
        const response = await send();
        if (response.success) {
          await apply(poll.id, pollFrom(response.data));
          // A repeat of the same ballot is answered 200, not 409.
          if (response.data?.idempotent_replay) latest.current.toast.info(tr('toast.already_voted'));
          else latest.current.toast.success(tr('toast.voted'));
          return true;
        }
        if (ALREADY_VOTED_CODES.has(response.code ?? '')) {
          latest.current.toast.info(response.error || tr('toast.already_voted'));
        } else {
          refuse(response, tr('toast.vote_failed'));
        }
        // The refusal usually means this poll has moved on: show how it stands now.
        await refresh(poll.id);
        return false;
      } catch (err) {
        logError('Failed to vote', err);
        latest.current.toast.error(tr('toast.vote_failed'));
        return false;
      }
    };

    return {
      refresh,

      vote: (poll, optionId) => castBallot(
        poll,
        () => api.post(`/v2/polls/${poll.id}/vote`, { option_id: optionId }),
        (body) => body,
      ),

      rank: (poll, order) => castBallot(
        poll,
        () => api.post(`/v2/polls/${poll.id}/rank`, {
          rankings: order.map((optionId, index) => ({ option_id: optionId, rank: index + 1 })),
        }),
        (body) => body?.poll,
      ),

      close: async (poll) => {
        const tr = latest.current.t;
        try {
          const response = await api.post(`/v2/polls/${poll.id}/close`, {});
          if (!response.success) {
            refuse(response, tr('toast.close_failed'));
            return false;
          }
          await apply(poll.id, response.data);
          latest.current.toast.success(tr('toast.closed'));
          return true;
        } catch (err) {
          logError('Failed to close poll', err);
          latest.current.toast.error(tr('toast.close_failed'));
          return false;
        }
      },

      remove: async (poll) => {
        const tr = latest.current.t;
        try {
          const response = await api.delete(`/v2/polls/${poll.id}`);
          if (!response.success) {
            refuse(response, tr('toast.delete_failed'));
            return false;
          }
          latest.current.toast.success(tr('toast.deleted'));
          latest.current.onRemove(poll.id);
          return true;
        } catch (err) {
          logError('Failed to delete poll', err);
          latest.current.toast.error(tr('toast.delete_failed'));
          return false;
        }
      },

      exportCsv: async (poll) => {
        const tr = latest.current.t;
        try {
          // api.download renews an expired sign-in and retries.
          await api.download(`/v2/polls/${poll.id}/export`, { filename: `poll-${poll.id}-results.csv` });
          latest.current.toast.success(tr('toast.csv_exported'));
        } catch (err) {
          logError('Failed to export poll', err);
          latest.current.toast.error(tr('toast.export_failed'));
        }
      },

      copyLink: async (poll) => {
        const tr = latest.current.t;
        try {
          await navigator.clipboard.writeText(
            `${window.location.origin}${latest.current.tenantPath(`/polls/${poll.id}`)}`,
          );
          latest.current.toast.success(tr('toast.link_copied'));
        } catch (err) {
          logError('Failed to copy poll link', err);
          latest.current.toast.error(tr('toast.link_copy_failed'));
        }
      },
    };
  }, []);
}
