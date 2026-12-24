// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useRef, useState } from 'react';
import { validateInviteCode } from '@/lib/api/auth';

/** No real code is shorter, and the server refuses to check one that is. */
const SHORTEST_CODE = 4;

/**
 * `unknown` is not `refused`: the connection dropped, or the server has had too many checks
 * in a minute. The code itself may be fine, so never call it wrong.
 */
type Answer = 'works' | 'refused' | 'unknown';

/** A typed code the way the server reads it. */
export function tidyInviteCode(typed: string): string {
  return typed.trim().toUpperCase();
}

/**
 * Whether the invite code in the box lets someone join this community.
 *
 * Each code is asked about once, until it is edited. The server allows ten checks a minute
 * from one address, and a coordinator may be signing up a roomful of people on one Wi-Fi.
 */
export function useInviteCodeCheck() {
  const [state, setState] = useState<Answer | 'unchecked' | 'checking'>('unchecked');
  /** The code that `state` is about. */
  const askedAbout = useRef<string | null>(null);

  /** Ask about a code. Answers null when there is nothing new to say. */
  const check = useCallback(async (typed: string): Promise<Answer | null> => {
    const code = tidyInviteCode(typed);
    if (code.length < SHORTEST_CODE || code === askedAbout.current) return null;
    askedAbout.current = code;
    setState('checking');
    let answer: Answer;
    try {
      answer = (await validateInviteCode(code)).data.valid ? 'works' : 'refused';
    } catch {
      answer = 'unknown';
    }
    if (askedAbout.current !== code) return null; // edited since
    if (answer === 'unknown') askedAbout.current = null; // so it can be asked about again
    setState(answer);
    return answer;
  }, []);

  /** The code was edited: what we knew was about another one. */
  const forget = useCallback(() => {
    askedAbout.current = null;
    setState('unchecked');
  }, []);

  /** The server turned the sign-up away over its code, whatever the check said before. */
  const refuse = useCallback(() => setState('refused'), []);

  return { state, check, forget, refuse };
}
