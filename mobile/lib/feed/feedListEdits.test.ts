// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { act, renderHook } from '@testing-library/react-native';
import { useState } from 'react';

import type { FeedItem } from '@/lib/api/feed';
import type { Poll } from '@/lib/api/polls';
import { announcePollChange } from '@/lib/polls/pollChanges';
import { announceFeedChange, announceFeedLike, announceFeedRemoval, useFeedListEdits } from './feedListEdits';

const row = (type: string, id: number, author = 1) => ({ type, id, user_id: author, is_liked: false }) as unknown as FeedItem;

function setup(initial: FeedItem[]) {
  return renderHook(() => {
    const [items, setItems] = useState(initial);
    useFeedListEdits(setItems);
    return items;
  });
}

describe('feed list edits', () => {
  it('writes a change into the loaded row, so scrolling away and back keeps it', () => {
    const { result } = setup([row('post', 1), row('listing', 1)]);
    const untouched = result.current[1];

    act(() => announceFeedChange({ type: 'post', id: 1 }, { is_liked: true, likes_count: 1 }));

    expect(result.current[0]).toMatchObject({ type: 'post', id: 1, is_liked: true, likes_count: 1 });
    // Same number, different kind: another card entirely.
    expect(result.current[1]).toBe(untouched);
  });

  it('reaches every open list: a like on a post’s own page shows in the feed behind it', () => {
    const home = setup([row('post', 1)]);
    const hashtag = setup([row('post', 2), row('post', 1)]);
    act(() => announceFeedChange({ type: 'post', id: 1 }, { is_liked: true }));
    expect(home.result.current[0]!.is_liked).toBe(true);
    expect(hashtag.result.current[1]!.is_liked).toBe(true);
  });

  describe('a like given on an item’s own page', () => {
    const listing = (reactions?: FeedItem['reactions']) => ({ ...row('listing', 1), reactions }) as FeedItem;

    it('fills the heart of a card that nobody had reacted to', () => {
      const { result } = setup([listing()]);
      act(() => announceFeedLike({ type: 'listing', id: 1 }, true, 1));
      expect(result.current[0]).toMatchObject({
        is_liked: true, likes_count: 1, reactions: { counts: { like: 1 }, total: 1, user_reaction: 'like' },
      });
    });

    it('takes away the member’s reaction, whichever it was, and keeps the others', () => {
      const { result } = setup([listing({ counts: { love: 2, like: 1 }, total: 3, user_reaction: 'love' })]);
      act(() => announceFeedLike({ type: 'listing', id: 1 }, false, 2));
      expect(result.current[0]).toMatchObject({
        is_liked: false, likes_count: 2, reactions: { counts: { love: 1, like: 1 }, total: 2, user_reaction: null },
      });
    });

    it('takes the server’s own summary when it sent one', () => {
      const summary = { counts: { like: 1 }, total: 1, user_reaction: null, top_reactors: [{ id: 2, name: 'Bob' }] };
      const { result } = setup([listing({ counts: { like: 2 }, total: 2, user_reaction: 'like', top_reactors: [{ id: 9, name: 'Me' }, { id: 2, name: 'Bob' }] })]);
      act(() => announceFeedLike({ type: 'listing', id: 1 }, false, 1, summary));
      expect(result.current[0]!.reactions).toBe(summary);
    });

    it('names nobody when it had to work the summary out itself', () => {
      const { result } = setup([listing({ counts: { like: 2 }, total: 2, user_reaction: 'like', top_reactors: [{ id: 9, name: 'Me' }, { id: 2, name: 'Bob' }] })]);
      act(() => announceFeedLike({ type: 'listing', id: 1 }, false, 1));
      expect(result.current[0]!.reactions!.top_reactors).toBeUndefined();
    });

    it('does not count the same like twice', () => {
      const { result } = setup([listing({ counts: { like: 4 }, total: 4, user_reaction: 'like' })]);
      act(() => announceFeedLike({ type: 'listing', id: 1 }, true, 4));
      expect(result.current[0]!.reactions).toMatchObject({ counts: { like: 4 }, total: 4, user_reaction: 'like' });
    });
  });

  it('shows a vote, an edit or a close made on a poll’s own page, and drops a deleted poll', () => {
    const { result } = setup([row('poll', 5), row('post', 5)]);
    const poll = { id: 5, question: 'Tea or coffee?', options: [], has_voted: true } as unknown as Poll;
    act(() => announcePollChange({ type: 'updated', poll }));
    expect(result.current[0]).toMatchObject({ title: 'Tea or coffee?', poll_data: { has_voted: true } });

    act(() => announcePollChange({ type: 'deleted', id: 5 }));
    expect(result.current.map((item) => item.type)).toEqual(['post']);
  });

  it('does not leave the old question under a reworded poll', () => {
    const old = { ...row('poll', 5), title: 'Tea?', content: 'Tea?' } as FeedItem;
    const described = { ...row('poll', 5), title: 'Tea?', content: 'For the cafe.' } as FeedItem;
    const reword = { type: 'updated', poll: { id: 5, question: 'Coffee?', options: [] } as unknown as Poll } as const;
    const first = setup([old]);
    const second = setup([described]);
    act(() => announcePollChange(reword));
    expect(first.result.current[0]).toMatchObject({ title: 'Coffee?', content: null });
    expect(second.result.current[0]).toMatchObject({ title: 'Coffee?', content: 'For the cafe.' });
  });

  it('leaves a list without that row exactly as it was', () => {
    const { result } = setup([row('post', 1)]);
    const before = result.current;
    act(() => announceFeedChange({ type: 'post', id: 9 }, { is_liked: true }));
    act(() => announceFeedRemoval({ type: 'post', id: 9 }));
    expect(result.current).toBe(before);
  });

  it('takes a hidden row out of the list', () => {
    const { result } = setup([row('post', 1), row('listing', 1)]);
    act(() => announceFeedRemoval({ type: 'post', id: 1 }));
    expect(result.current.map((item) => item.type)).toEqual(['listing']);
  });

  it('takes out everything a muted member wrote', () => {
    const { result } = setup([row('post', 1, 5), row('listing', 2, 6), row('event', 3, 5)]);
    act(() => announceFeedRemoval({ type: 'post', id: 1 }, 5));
    expect(result.current.map((item) => item.id)).toEqual([2]);
  });

  it('stops listening when the list closes', () => {
    const mutate = jest.fn();
    const { unmount } = renderHook(() => useFeedListEdits(mutate));
    unmount();
    announceFeedChange({ type: 'post', id: 1 }, { is_liked: true });
    expect(mutate).not.toHaveBeenCalled();
  });
});
