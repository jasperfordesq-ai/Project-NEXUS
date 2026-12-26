// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';

/** True for everything drawn inside a sheet. Set it inside the sheet's portal, never around it. */
export const InsideSheetContext = createContext(false);

/** Long after any catching up is done, soon enough that a refused letter does not linger. */
const SETTLE_MS = 500;

/**
 * 🔴 The text a field shows while the member types in a sheet.
 *
 * A sheet is drawn through a portal, one step behind the screen that owns the form. After each
 * letter React Native therefore saw the OLD `value` once more, set the field back to it, and set
 * it forward again a moment later. On Android the cursor slipped back a place each time: "xyz"
 * typed in the middle of a word became "zyx" (measured in Goals and in the comments, 2026-12-26).
 *
 * So inside a sheet the field keeps its own copy. The form still owns the text: anything it sets
 * that is not just an echo of the typing (cleared, opened for editing, put in capitals) is taken
 * over, and so is its refusal of a letter, once the typing pauses. Outside a sheet nothing changes.
 */
export function useSheetText<Value extends string | undefined>(
  value: Value,
  onChangeText: ((text: string) => void) | undefined,
): { value: Value; onChangeText: ((text: string) => void) | undefined } {
  const keepsCopy = useContext(InsideSheetContext) && value !== undefined;
  const [text, setText] = useState<Value>(value);
  /** Typed texts the form has not handed back yet, oldest first. */
  const awaited = useRef<string[]>([]);
  const latest = useRef(value);
  const settling = useRef<ReturnType<typeof setTimeout> | null>(null);

  useLayoutEffect(() => {
    latest.current = value;
    const echo = value === undefined ? -1 : awaited.current.indexOf(value);
    if (echo >= 0) {
      awaited.current.splice(0, echo + 1);
      return;
    }
    awaited.current = [];
    setText(value);
  }, [value]);

  useEffect(() => () => {
    if (settling.current) clearTimeout(settling.current);
  }, []);

  const change = useCallback((next: string) => {
    setText(next as Value);
    awaited.current.push(next);
    if (settling.current) clearTimeout(settling.current);
    settling.current = setTimeout(() => {
      settling.current = null;
      awaited.current = [];
      setText(latest.current);
    }, SETTLE_MS);
    onChangeText?.(next);
  }, [onChangeText]);

  return keepsCopy ? { value: text, onChangeText: change } : { value, onChangeText };
}
