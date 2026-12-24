// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * One place that turns an activity-log row into a sentence.
 *
 * Newer rows carry a stable `description_code` plus parameters and are
 * localised here, in the reader's language; the server sends `description`
 * as null for them. Older rows keep the server-rendered prose. The admin
 * dashboard used to read `description` alone, so every structured row showed
 * a name followed by nothing.
 */

import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { ActivityLogEntry } from '../../api/types';
import { JOINING_RULES, joiningRuleNameKey } from './joiningRules';

export const activityDetailKeys: Record<string, string> = {
  blog_post_created: 'system.activity_details.blog_post_created',
  blog_post_updated: 'system.activity_details.blog_post_updated',
  blog_post_deleted: 'system.activity_details.blog_post_deleted',
  blog_post_status_changed: 'system.activity_details.blog_post_status_changed',
  blog_posts_bulk_deleted: 'system.activity_details.blog_posts_bulk_deleted',
  blog_posts_bulk_published: 'system.activity_details.blog_posts_bulk_published',
  registration_mode_changed: 'system.activity_details.registration_mode_changed',
};

export type Translate = (key: string, options?: Record<string, unknown>) => string;

/** What an action is called on screen: `close_poll` is "Close Poll". */
export function actionWords(action: string, t: Translate): string {
  // "." and ":" separate the parts of a wording key, so billing.plan_assigned is looked up as billing_plan_assigned.
  return t(`system.action.${action.replace(/[.:]/g, '_')}`, { defaultValue: t('system.action.unknown') });
}

export function describeActivity(entry: ActivityLogEntry, t: Translate): string {
  if (entry.description_code) {
    const translationKey = activityDetailKeys[entry.description_code];
    const params: Record<string, string | number> = { ...(entry.description_params ?? {}) };
    for (const statusField of ['old_status', 'new_status'] as const) {
      const status = params[statusField];
      if (typeof status === 'string') {
        params[statusField] = t(`system.activity_status.${status}`, {
          defaultValue: t('system.activity_status.unknown'),
        });
      }
    }
    for (const ruleField of ['old_mode', 'new_mode'] as const) {
      if (ruleField in params) params[ruleField] = t(joiningRuleNameKey(params[ruleField]));
    }
    return translationKey
      ? t(translationKey, params)
      : t('system.activity_details.unknown', { code: entry.description_code });
  }

  // Historical rows stored free-form prose. Keep displaying that legacy
  // value, but all newly structured rows are rendered from stable codes.
  return entry.description || '—';
}

/**
 * The codes and values that the words of a newer description stand for, for the
 * words that pass `says`: `invite_only` for "Invite only".
 */
export function storedBehindWords(says: (words: string) => boolean, t: Translate): string[] {
  const codes = Object.entries(activityDetailKeys)
    // Every entry fills in the gaps ({{title}}) in its sentence itself. The words around them are always the same.
    .filter(([, key]) => t(key, { skipInterpolation: true }).split(/\{\{.+?\}\}/).some((words) => says(words)))
    .map(([code]) => code);
  const statuses = ['draft', 'published'].filter((status) => says(t(`system.activity_status.${status}`)));
  const rules = JOINING_RULES.filter((rule) => says(t(joiningRuleNameKey(rule))));

  return [...codes, ...statuses, ...rules];
}

/** Hook form for components: `const describe = useActivityDescription();` */
export function useActivityDescription(): (entry: ActivityLogEntry) => string {
  const { t } = useTranslation('admin_system');
  return useCallback((entry: ActivityLogEntry) => describeActivity(entry, t as Translate), [t]);
}
