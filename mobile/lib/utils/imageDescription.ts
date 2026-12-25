// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Photo descriptions members write for screen readers (listings.image_alt,
 * events.image_alt via primary_image.description, groups.image_alt / cover_image_alt).
 *
 * The rule every screen follows: read the description when one was written; otherwise keep
 * what the screen did before. Never fall back to a file name.
 */
export function imageDescription(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * Label for a card that a screen reader reads as one element (a pressable card hides the
 * photo inside it). The visible title comes first, then the photo's description — so the
 * description is heard without the title being read twice when there is none.
 */
export function labelWithImageDescription(label: string, description: unknown): string {
  const written = imageDescription(description);
  if (!written) return label;
  return label ? `${label}. ${written}` : written;
}

export interface GroupPictures {
  /** What the server sends. `cover_image` is the older name, kept for older answers. */
  cover_image_url?: string | null;
  cover_image?: string | null;
  image_url?: string | null;
  image_alt?: string | null;
  cover_image_alt?: string | null;
}

/**
 * A wide group photo is the cover when there is one and the group's picture otherwise, and
 * each has its own description.
 */
export function groupPictureDescription(group: GroupPictures): string | null {
  return imageDescription(group.cover_image_url || group.cover_image ? group.cover_image_alt : group.image_alt);
}

/** A small square group picture: the group's own picture first, then its cover, with the matching description. */
export function groupThumbnail(group: GroupPictures): { uri: string | null; description: string | null } {
  if (group.image_url) return { uri: group.image_url, description: imageDescription(group.image_alt) };
  const cover = group.cover_image_url || group.cover_image || null;
  return { uri: cover, description: cover ? imageDescription(group.cover_image_alt) : null };
}
