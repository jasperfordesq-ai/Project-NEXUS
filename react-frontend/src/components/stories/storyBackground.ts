// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Background of a text or poll story. The creator stores a Tailwind gradient
 * name; this turns it into a CSS gradient the viewer and the feed's story cards
 * both paint, so a card's preview matches the story it opens.
 */

const GRADIENT_MAP: Record<string, string> = {
  'from-accent to-blue-500': 'linear-gradient(135deg, #9333ea, #3b82f6)',
  'from-orange-500 to-pink-500': 'linear-gradient(135deg, #f97316, #ec4899)',
  'from-green-500 to-teal-500': 'linear-gradient(135deg, #22c55e, #14b8a6)',
  'from-blue-600 to-accent-gradient-end': 'linear-gradient(135deg, #2563eb, #6366f1)',
  'from-red-500 to-yellow-500': 'linear-gradient(135deg, #ef4444, #eab308)',
  'from-gray-700 to-gray-900': 'linear-gradient(135deg, #374151, #111827)',
  'from-pink-500 to-rose-400': 'linear-gradient(135deg, #ec4899, #fb7185)',
  'from-cyan-500 to-blue-500': 'linear-gradient(135deg, #06b6d4, #3b82f6)',
};

const DEFAULT_GRADIENT = 'linear-gradient(135deg, #374151, #111827)';

export function resolveStoryGradient(gradient: string | null | undefined): string {
  if (!gradient) return DEFAULT_GRADIENT;
  // Only the known names: never paste a stored value into CSS, where it could
  // load an outside address in every viewer's browser.
  return GRADIENT_MAP[gradient] ?? DEFAULT_GRADIENT;
}
