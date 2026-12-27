// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import i18next, { type TFunction } from 'i18next';

import type { ExploreData, ExploreEvent, ExploreListing, ExploreMember, ExplorePost } from '@/lib/api/explore';
import { localEventTimeZone } from '@/lib/utils/eventDateTime';
import { buildExploreSections, tabsFor, type ExploreRowModel } from './exploreSections';

jest.mock('@/lib/utils/eventDateTime', () => ({ ...jest.requireActual('@/lib/utils/eventDateTime'), localEventTimeZone: jest.fn(() => 'UTC') }));

const NAMESPACES = ['explore', 'events', 'exchanges', 'groups', 'home', 'jobs', 'blog', 'members', 'organisations'];
const i18n = i18next.createInstance();
let t: TFunction;

beforeAll(async () => {
  t = await i18n.init({
    lng: 'en',
    ns: NAMESPACES,
    defaultNS: 'explore',
    resources: { en: Object.fromEntries(NAMESPACES.map((ns) => [ns, require(`../../locales/en/${ns}.json`)])) },
    interpolation: { escapeValue: false },
  });
});

// Wording depends on whether an event is this year, so the year stands still here.
beforeEach(() => { jest.useFakeTimers({ now: new Date('2026-05-20T12:00:00Z') }); });
afterEach(() => { jest.useRealTimers(); });

const EMPTY: ExploreData = {
  trending_posts: [], popular_listings: [], recommended_listings: [], near_you_listings: [], active_groups: [],
  upcoming_events: [], top_contributors: [], new_members: [], suggested_connections: [], trending_blog_posts: [],
  volunteering_opportunities: [], active_organisations: [], active_polls: [], latest_jobs: [], categories: [],
  community_stats: { total_members: 0, exchanges_this_month: 0, hours_exchanged: 0, active_listings: 0 },
};

const listing = (id: number, more: Partial<ExploreListing> = {}) => ({
  id, title: `Listing ${id}`, type: 'offer', image_url: null, location: null, author_name: 'Alice', category_name: 'Garden',
  category_slug: 'garden', category_color: 'green', ...more,
}) as ExploreListing;
const member = (id: number, name: string, more: Partial<ExploreMember> = {}) => ({ id, name, avatar: null, ...more }) as ExploreMember;
const event = (more: Partial<ExploreEvent> = {}) => ({
  id: 4, title: 'Repair morning', image_url: null, start_at: '2026-06-01 22:30:00', end_at: '2026-06-02 00:00:00', timezone: 'America/New_York',
  location: 'Hall', is_online: false, rsvp_count: 2, ...more,
}) as ExploreEvent;

const build = (data: Partial<ExploreData>, more: { viewerId?: number; off?: string[] } = {}) => buildExploreSections(
  { ...EMPTY, ...data },
  { t, viewerId: more.viewerId, isAllowed: (route) => !(more.off ?? []).includes(route) },
);
const rowsOf = (data: Partial<ExploreData>, key: string): ExploreRowModel[] => build(data).find((section) => section.key === key)?.rows ?? [];
const factsOf = (row: ExploreRowModel | undefined) => row?.facts.map((fact) => fact.text);

describe('what Explore shows', () => {
  it('shows only the sections that have something in them', () => {
    expect(build({})).toEqual([]);
    expect(build({ upcoming_events: [event()], popular_listings: [listing(1)] }).map((section) => section.key)).toEqual(['events', 'popularListings']);
  });

  it.each([
    ['matches', { recommended_listings: [listing(1)] }],
    ['events', { upcoming_events: [event()] }],
    // A name that cannot be opened is worse than no name.
    ['member-profile', { suggested_connections: [member(1, 'Ann')], top_contributors: [member(2, 'Ben')] }],
    ['feed-item-detail', { trending_posts: [{ id: 1, excerpt: 'Hello', author_name: 'Ann', comments_count: 0 } as ExplorePost] }],
    ['leaderboard', { top_contributors: [member(2, 'Ben')] }],
  ])('leaves a section out when the community has %s switched off', (route, data) => {
    expect(build(data).length).toBeGreaterThan(0);
    expect(build(data, { off: [route] })).toEqual([]);
  });

  it('offers a filter only for what is there', () => {
    expect(tabsFor(build({ upcoming_events: [event()] }))).toEqual(['all', 'events']);
    expect(tabsFor(build({ latest_jobs: [{ id: 1, title: 'Cook' } as never] }))).toEqual(['all']);
    expect(tabsFor(build({ recommended_listings: [listing(1)], suggested_connections: [member(1, 'Ann')] }))).toEqual(['all', 'forYou', 'listings', 'people']);
  });

  it('does not show a listing again lower down, unless that would empty the section', () => {
    const data = { recommended_listings: [listing(1), listing(2)], popular_listings: [listing(1), listing(3)] };
    expect(rowsOf(data, 'popularListings').map((row) => row.title)).toEqual(['Listing 3']);
    expect(rowsOf({ ...data, popular_listings: [listing(2)] }, 'popularListings').map((row) => row.title)).toEqual(['Listing 2']);
  });

  it('suggests each member once, and never the member who is looking', () => {
    const people = build(
      { suggested_connections: [member(1, 'Ann'), member(2, 'Ben')], new_members: [member(2, 'Ben'), member(9, 'Me')] },
      { viewerId: 9 },
    )[0]?.people;
    expect(people?.map((person) => person.name)).toEqual(['Ann', 'Ben']);
  });

  it('sends "See all" to the page that has all of them', () => {
    const seeAll = Object.fromEntries(build({
      recommended_listings: [listing(1)], near_you_listings: [listing(2)], popular_listings: [listing(3)], upcoming_events: [event()], top_contributors: [member(1, 'Ann')],
    }).map((section) => [section.key, section.seeAll]));
    expect(seeAll).toEqual({
      recommended: '/(modals)/matches',
      popularListings: { pathname: '/(tabs)/exchanges', params: { all: '1' } },
      nearYou: { pathname: '/(tabs)/exchanges', params: { near: '1' } },
      events: { pathname: '/(tabs)/events', params: { when: 'upcoming' } },
      contributors: '/(modals)/leaderboard',
    });
  });
});

describe('what a row says', () => {
  it('says whether a listing is an offer or a request, by whom, and why it is suggested', () => {
    const [row] = rowsOf({ recommended_listings: [listing(1, { type: 'request', match_reason: 'You offer gardening', location: 'Mill Lane' })] }, 'recommended');
    expect(row?.label).toBe('Requesting');
    expect(factsOf(row)).toEqual(['Alice · Garden', 'You offer gardening']);
    expect(row?.spoken).toBe('Listing 1. Requesting. Alice · Garden. You offer gardening');
  });

  it('says how far away a nearby listing is', () => {
    const rows = rowsOf({ near_you_listings: [listing(1, { distance_km: 3.4, location: 'Mill Lane' }), listing(2, { distance_km: 0.3 })] }, 'nearYou');
    expect(rows.map((row) => factsOf(row)?.[1])).toEqual(['3 km away · Mill Lane', 'Less than 1 km away']);
  });

  it("reads a photo's own description, once", () => {
    const [withPhoto, without] = rowsOf({ popular_listings: [
      listing(1, { image_url: '/a.jpg', image_alt: 'Two spades by a wall' }), listing(2, { image_alt: 'Left over from a photo since removed' }),
    ] }, 'popularListings');
    expect(withPhoto?.spoken).toBe('Listing 1. Two spades by a wall. Offering. Alice · Garden');
    expect(without?.spoken).toBe('Listing 2. Offering. Alice · Garden');
  });

  it("reads an older server's times as UTC and shows them in the phone's zone, which is all it can know", () => {
    jest.mocked(localEventTimeZone).mockReturnValueOnce('Asia/Tokyo');
    const [row] = rowsOf({ upcoming_events: [event({ timezone: undefined })] }, 'events');
    expect(row?.day?.day).toBe('2');
    expect(row?.facts[0]?.text).toMatch(/07:30.*09:00/);
  });

  it("shows an event at the event's own time", () => {
    const [row] = rowsOf({ upcoming_events: [event({ start_at: '2026-06-01T22:30:00+00:00', end_at: '2026-06-02T00:00:00+00:00' })] }, 'events');
    expect(row?.day).toEqual({ weekday: 'Mon', day: '1', month: 'Jun' });
    expect(row?.facts[0]).toEqual(expect.objectContaining({ strong: true, text: expect.stringMatching(/18:30.*20:00/) }));
    expect(factsOf(row)?.slice(1)).toEqual(['Hall', '2 going']);
    // The date is on the tile, so it is said as well.
    expect(row?.spoken).toMatch(/^Repair morning\. .*1 June.*18:30.*Hall\. 2 going$/);
  });

  it.each([
    ['next year', { start_at: '2027-01-05T18:30:00Z', end_at: '2027-01-05T20:00:00Z', timezone: 'UTC' }, /5 January 2027/g, /18:30/g],
    ['over several days', { start_at: '2026-06-01T18:30:00Z', end_at: '2026-06-03T20:00:00Z', timezone: 'UTC' }, /1 June/g, /18:30/g],
    ['all day next year', { start_at: '2027-01-05T00:00:00Z', end_at: '2027-01-06T00:00:00Z', timezone: 'UTC', all_day: true }, /5 January 2027/g, /All day/g],
  ])('says the date and the time of an event once: %s', (_label, more, date, time) => {
    const spoken = rowsOf({ upcoming_events: [event(more)] }, 'events')[0]?.spoken ?? '';
    expect(spoken.match(date)).toHaveLength(1);
    expect(spoken.match(time)).toHaveLength(1);
    expect(spoken).not.toMatch(/\b5 Jan\b/);
  });

  it('shows no time for an all-day event, and says when one is online', () => {
    const [row] = rowsOf({ upcoming_events: [event({
      start_at: '2026-06-01T00:00:00Z', end_at: '2026-06-02T00:00:00Z', timezone: 'UTC', all_day: true, is_online: true, location: null, rsvp_count: 0,
    })] }, 'events');
    expect(factsOf(row)).toEqual(['All day', 'Online']);
  });

  it('shows plain text, also when the server cut a tag in half', () => {
    const [row, wordless] = rowsOf({ trending_posts: [
      { id: 1, excerpt: '<p>Tea &amp; cake</p>\n<p>on Friday <a href="htt', author_name: 'Ann', author_avatar: null, comments_count: 1 } as ExplorePost,
      { id: 2, excerpt: '', author_name: 'Ben', author_avatar: null, comments_count: 0, image_url: '/b.jpg' } as ExplorePost,
    ] }, 'posts');
    expect(row?.title).toBe('Tea & cake on Friday');
    expect(factsOf(row)).toEqual(['Ann', '1 comment']);
    expect(wordless?.title).toBe('Photo post by Ben');
  });

  it('keeps words with a "<" in them', () => {
    const rows = rowsOf({ popular_listings: [listing(1, { title: 'Swimming for children < 5 years' }), listing(2, { title: 'I <3 baking' })] }, 'popularListings');
    expect(rows.map((row) => row.title)).toEqual(['Swimming for children < 5 years', 'I <3 baking']);
  });

  it("shows a post's age and reactions in short, and says the age in full", () => {
    const [row] = rowsOf({ trending_posts: [
      { id: 1, excerpt: 'Hello', author_name: 'Ann', author_avatar: null, created_at: '2026-05-20 10:00:00', likes_count: 31, comments_count: 0 } as ExplorePost,
    ] }, 'posts');
    expect(factsOf(row)).toEqual([expect.stringMatching(/^Ann · /), '31 reactions']);
    expect(row?.facts[0]?.spoken).not.toBe(row?.facts[0]?.text);
    expect(row?.spoken).toContain(row?.facts[0]?.spoken);
  });

  it('leaves out a figure of nothing and an empty name', () => {
    const data: Partial<ExploreData> = {
      latest_jobs: [{ id: 1, title: 'Cook', org_name: '', location: 'Mill Lane', deadline: null } as never],
      active_polls: [{ id: 2, question: 'Which day?', author_name: 'Ann', vote_count: 0, closes_at: null } as never],
      active_groups: [{ id: 3, name: 'Gardeners', description: '', image_url: null, member_count: 1 } as never],
    };
    expect(factsOf(rowsOf(data, 'jobs')[0])).toEqual(['Mill Lane']);
    expect(factsOf(rowsOf(data, 'polls')[0])).toEqual(['Ann']);
    expect(factsOf(rowsOf(data, 'groups')[0])).toEqual(['1 member']);
  });

  it.each([
    ['popularListings', { popular_listings: [listing(7)] }, 'exchange-detail', { id: '7' }],
    ['events', { upcoming_events: [event()] }, 'event-detail', { id: '4' }],
    ['posts', { trending_posts: [{ id: 7, excerpt: 'Hi', author_name: 'Ann', comments_count: 0 } as ExplorePost] }, 'feed-item-detail', { id: '7', type: 'post' }],
    ['polls', { active_polls: [{ id: 7, question: 'Q' } as never] }, 'poll-detail', { id: '7' }],
    ['blog', { trending_blog_posts: [{ id: 7, slug: 'our-shop', title: 'Shop' } as never] }, 'blog-post', { id: 'our-shop' }],
    ['jobs', { latest_jobs: [{ id: 7, title: 'Cook' } as never] }, 'job-detail', { id: '7' }],
    ['groups', { active_groups: [{ id: 7, name: 'G' } as never] }, 'group-detail', { id: '7' }],
    ['skills', { in_demand_skills: [{ skill_name: 'Lifts', request_count: 2, offer_count: 0 }] }, 'skills', { skill: 'Lifts' }],
    ['volunteering', { volunteering_opportunities: [{ id: 7, title: 'V' } as never] }, 'volunteering-detail', { id: '7' }],
    ['organisations', { active_organisations: [{ id: 7, name: 'O' } as never] }, 'organisation-detail', { id: '7' }],
  ])('opens the item itself from %s', (key, data, screen, params) => {
    expect(rowsOf(data, key)[0]?.href).toEqual({ pathname: `/(modals)/${screen}`, params });
  });
});
