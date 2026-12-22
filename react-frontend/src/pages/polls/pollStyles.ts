// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/** Main action: the community colour's button shade, on which white text is always readable. */
export const PRIMARY_ACTION = 'bg-gradient-to-r from-accent-strong to-accent-strong-end text-white';

export const FIELD_CLASS_NAMES = {
  input: 'bg-transparent text-[var(--text-primary)]',
  inputWrapper: 'bg-[var(--surface-elevated)] border border-[var(--border-hover)] hover:border-[var(--color-primary)]/40',
} as const;
