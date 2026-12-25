// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { feedStartLabel, needsReadMore, parseServerInstant, webPathForFeedItem } from './feedCard';

jest.mock('@/lib/utils/dateLocale', () => ({ dateLocale: () => 'en-IE' }));

describe('webPathForFeedItem', () => {
  /*
    Every address here is a route in react-frontend/src/routes/AppRoutes.tsx. `/feed/{id}`,
    `/volunteering/{id}` and a blog address built from a number do not exist there, so a
    shared post opened "page not found" for whoever received it.
  */
  it.each([
    [{ type: 'post', id: 7 }, '/feed/posts/7'],
    [{ type: 'listing', id: 7 }, '/listings/7'],
    [{ type: 'event', id: 7 }, '/events/7'],
    [{ type: 'job', id: 7 }, '/jobs/7'],
    [{ type: 'goal', id: 7 }, '/goals/7'],
    [{ type: 'poll', id: 7 }, '/polls/7'],
    [{ type: 'challenge', id: 7 }, '/ideation/7'],
    [{ type: 'volunteer', id: 7 }, '/volunteering/opportunities/7'],
    [{ type: 'blog', id: 7, slug: 'spring-news' }, '/blog/spring-news'],
    [{ type: 'blog', id: 7, slug: null }, '/feed/item/blog/7'],
    [{ type: 'course', id: 7, slug: 'first-aid' }, '/courses/first-aid'],
    [{ type: 'course', id: 7 }, '/courses/7'],
    [{ type: 'podcast_show', id: 7, slug: 'voices' }, '/podcasts/voices'],
    [{ type: 'podcast_episode', id: 7, slug: 'ep-1', show_slug: 'voices' }, '/podcasts/voices/ep-1'],
    [{ type: 'podcast_episode', id: 7, slug: 'ep-1' }, '/podcasts'],
    [{ type: 'review', id: 7 }, '/feed/item/review/7'],
    [{ type: 'discussion', id: 7 }, '/feed/item/discussion/7'],
    [{ type: 'resource', id: 7 }, '/feed/item/resource/7'],
    // An hour log has no page of its own on the website.
    [{ type: 'volunteer_hours', id: 7 }, '/feed'],
    [{ type: 'something_new', id: 7 }, '/feed'],
  ])('%j opens %s', (item, path) => {
    expect(webPathForFeedItem(item)).toBe(path);
  });
});

describe('parseServerInstant', () => {
  it('reads a time without a zone as UTC, which is how the server stores it', () => {
    expect(parseServerInstant('2026-12-28 15:00:00')?.toISOString()).toBe('2026-12-28T15:00:00.000Z');
    expect(parseServerInstant('2026-12-28T15:00:00')?.toISOString()).toBe('2026-12-28T15:00:00.000Z');
  });

  it('keeps a zone the server did send', () => {
    expect(parseServerInstant('2026-12-28T15:00:00.000000Z')?.toISOString()).toBe('2026-12-28T15:00:00.000Z');
    expect(parseServerInstant('2026-12-28T15:00:00+01:00')?.toISOString()).toBe('2026-12-28T14:00:00.000Z');
  });

  it('is null for nothing or nonsense', () => {
    expect(parseServerInstant(null)).toBeNull();
    expect(parseServerInstant('soon')).toBeNull();
  });
});

describe('feedStartLabel', () => {
  const now = new Date(2026, 11, 25, 12, 0);
  const at = (...parts: [number, number, number, number, number]) => new Date(...parts).toISOString();

  it('names the day and the time an event starts', () => {
    const label = feedStartLabel(at(2026, 11, 28, 15, 30), now);
    expect(label).toContain('Mon');
    expect(label).toContain('28');
    expect(label).toContain('Dec');
    expect(label).toContain('15:30');
    expect(label).not.toContain('2026');
  });

  it('adds the year when it is not this one', () => {
    expect(feedStartLabel(at(2027, 1, 3, 10, 0), now)).toContain('2027');
  });

  it('gives no clock time to an event that starts at midnight: that is an all-day event', () => {
    expect(feedStartLabel(at(2026, 11, 28, 0, 0), now)).not.toMatch(/\d:\d\d/);
  });

  it('is null when there is no start', () => {
    expect(feedStartLabel(null, now)).toBeNull();
  });
});

describe('needsReadMore', () => {
  const phone = { width: 411, fontScale: 1, maxLines: 5 };

  it('is not offered when the whole text already fits', () => {
    expect(needsReadMore('x'.repeat(160), false, phone)).toBe(false);
    expect(needsReadMore('Short.', false, phone)).toBe(false);
  });

  it('is offered for text that is cut off by the card', () => {
    expect(needsReadMore('word '.repeat(80), false, phone)).toBe(true);
  });

  it('counts line breaks, not only letters', () => {
    expect(needsReadMore('a\nb\nc\nd\ne\nf', false, phone)).toBe(true);
  });

  it('is offered whenever the server shortened the text', () => {
    expect(needsReadMore('Short.', true, phone)).toBe(true);
  });

  it('allows for a narrow screen and for large text', () => {
    const text = 'x'.repeat(200);
    expect(needsReadMore(text, false, phone)).toBe(false);
    expect(needsReadMore(text, false, { ...phone, width: 320 })).toBe(true);
    expect(needsReadMore(text, false, { ...phone, fontScale: 1.5 })).toBe(true);
  });
});
