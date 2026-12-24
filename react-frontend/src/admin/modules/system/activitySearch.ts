// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { foldText } from '@/pages/help/guides/searchText';
import { actionWords, storedBehindWords, type Translate } from './activityDescription';

/** What the server needs to know to search the log. Names are separated by commas. */
export interface ActivitySearch {
  search?: string;
  actions?: string;
  except_actions?: string;
  codes?: string;
}

/**
 * Turns the text typed into the activity log's search box into a question for
 * the server, which searches the whole log and not only the page on screen.
 *
 * The server knows people's names and what is stored. It cannot know that
 * `close_poll` is shown as "Close Poll": those words are made here, in the
 * reader's language. So the text is looked up in the words, and the server is
 * told which of its own names they stand for.
 */
export function activitySearch(typed: string, actionsInLog: string[], t: Translate): ActivitySearch {
  const search = typed.trim();
  const wanted = foldText(search);
  if (!wanted) return {};

  const says = (words: string) => foldText(words).includes(wanted);
  const withText = actionsInLog.filter((action) => says(actionWords(action, t)));
  const without = actionsInLog.filter((action) => !withText.includes(action));
  // Every entry has the text in its Action column, so the answer is the whole log.
  if (withText.length > 0 && without.length === 0) return {};

  return {
    search,
    // One letter is in the words of nearly every action. The shorter list keeps the web address short.
    ...(withText.length > without.length
      ? { except_actions: without.join(',') }
      : { actions: withText.join(',') }),
    codes: storedBehindWords(says, t).join(','),
  };
}
