// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * What Explore shows: which sections, in which order, and what each row says and opens.
 * The screen only draws it, so a row's words and its destination can be tested on their own.
 */

import type { ComponentProps } from 'react';
import type { Href } from 'expo-router';
import type { TFunction } from 'i18next';

import type { Ionicons } from '@/components/ui/Icon';
import type {
  ExploreBlogPost,
  ExploreData,
  ExploreEvent,
  ExploreGroup,
  ExploreJob,
  ExploreListing,
  ExploreMember,
  ExploreOrganisation,
  ExplorePoll,
  ExplorePost,
  ExploreVolunteeringOpportunity,
  ExploreWantedSkill,
} from '@/lib/api/explore';
import { parseServerInstant } from '@/lib/feed/feedCard';
import { skillHref } from '@/lib/skills/skills';
import { appSeed, coverSeed } from '@/lib/theme/itemColours';
import { dateLocale } from '@/lib/utils/dateLocale';
import { formatDecimal } from '@/lib/utils/decimal';
import { formatEventSchedule, formatEventWhen, localEventTimeZone } from '@/lib/utils/eventDateTime';
import { formatRelativeTime } from '@/lib/utils/formatRelativeTime';
import { labelWithImageDescription } from '@/lib/utils/imageDescription';
import { toPlainText } from '@/lib/utils/plainText';

export type IconName = ComponentProps<typeof Ionicons>['name'];

export type ExploreTab = 'all' | 'forYou' | 'listings' | 'people' | 'events' | 'groups';
export const EXPLORE_TABS: readonly ExploreTab[] = ['all', 'forYou', 'listings', 'people', 'events', 'groups'];

export type SectionKey =
  | 'recommended' | 'events' | 'nearYou' | 'popularListings' | 'people' | 'skills' | 'groups' | 'posts'
  | 'volunteering' | 'organisations' | 'polls' | 'blog' | 'jobs' | 'contributors';

export interface ExploreFact {
  /** None for a line of the item's own description. */
  icon?: IconName;
  text: string;
  /** What a screen reader says instead, where the visible words are shortened. */
  spoken?: string;
  /** Drawn in the main text colour: when an event is. */
  strong?: boolean;
}

export interface ExploreRowModel {
  key: string;
  title: string;
  /** Offer or request, which decides whether a member can help or be helped. */
  label?: string;
  facts: ExploreFact[];
  /** A photo's web address as stored, or null. */
  image?: string | null;
  /** With no photo: the icon and the item's own colour, as on its list page. */
  icon: IconName;
  seed: string | number;
  /** A listing's theme or an event's category decides its colour before the seed does. */
  listing?: Pick<ExploreListing, 'id' | 'category_slug' | 'category_color'>;
  eventCategoryId?: number | null;
  /** An event shows its day instead of a picture. */
  day?: { weekday: string | null; day: string; month: string | null };
  /** A post shows who wrote it. */
  author?: { name: string; avatar: string | null };
  /** The whole row in one sentence, for a screen reader. */
  spoken: string;
  href: Href;
}

export interface ExplorePersonModel {
  key: string;
  name: string;
  avatar: string | null;
  detail: string;
  spoken: string;
  href: Href;
}

interface SectionBase {
  key: SectionKey;
  /** The filters it is shown under, besides All. */
  tabs: readonly ExploreTab[];
  /** Rows shown under All. A chosen filter shows everything the server sent. */
  shortList: number;
  /** The routes it opens: the section is left out when the community has one switched off. */
  routes: readonly string[];
  seeAll: Href;
  /** Where it opens something else than all of these. */
  seeAllLabel?: string;
}

export type ExploreSectionModel = SectionBase & (
  | { rows: ExploreRowModel[]; people?: undefined }
  | { people: ExplorePersonModel[]; rows?: undefined }
);

/** Route names are those of `lib/navigation/routeRequirements.ts`, so a gate here cannot drift from the screen's own. */
const SECTIONS: readonly SectionBase[] = [
  { key: 'recommended', tabs: ['forYou', 'listings'], shortList: 3, routes: ['matches', 'exchange-detail'], seeAll: '/(modals)/matches' as Href },
  { key: 'events', tabs: ['events'], shortList: 3, routes: ['events', 'event-detail'], seeAll: { pathname: '/(tabs)/events', params: { when: 'upcoming' } } as unknown as Href },
  { key: 'nearYou', tabs: ['forYou', 'listings'], shortList: 2, routes: ['exchanges', 'exchange-detail'], seeAll: { pathname: '/(tabs)/exchanges', params: { near: '1' } } as unknown as Href },
  { key: 'popularListings', tabs: ['listings'], shortList: 2, routes: ['exchanges', 'exchange-detail'], seeAll: { pathname: '/(tabs)/exchanges', params: { all: '1' } } as unknown as Href },
  { key: 'people', tabs: ['people', 'forYou'], shortList: 12, routes: ['members', 'member-profile'], seeAll: '/(modals)/members' as Href },
  { key: 'skills', tabs: ['people', 'forYou'], shortList: 3, routes: ['skills'], seeAll: { pathname: '/(modals)/skills', params: { tab: 'find' } } as unknown as Href, seeAllLabel: 'endorsements:tabs.find' },
  { key: 'groups', tabs: ['groups'], shortList: 2, routes: ['groups', 'group-detail'], seeAll: '/(modals)/groups' as Href },
  { key: 'posts', tabs: ['forYou'], shortList: 2, routes: ['home', 'feed-item-detail'], seeAll: '/(tabs)/home' as Href },
  { key: 'volunteering', tabs: [], shortList: 2, routes: ['volunteering', 'volunteering-detail'], seeAll: '/(modals)/volunteering' as Href },
  { key: 'organisations', tabs: [], shortList: 2, routes: ['organisations', 'organisation-detail'], seeAll: '/(modals)/organisations' as Href },
  { key: 'polls', tabs: [], shortList: 2, routes: ['polls', 'poll-detail'], seeAll: '/(modals)/polls' as Href },
  { key: 'blog', tabs: [], shortList: 2, routes: ['blog', 'blog-post'], seeAll: '/(modals)/blog' as Href },
  { key: 'jobs', tabs: [], shortList: 2, routes: ['jobs', 'job-detail'], seeAll: '/(modals)/jobs' as Href },
  { key: 'contributors', tabs: ['people'], shortList: 12, routes: ['leaderboard', 'member-profile'], seeAll: '/(modals)/leaderboard' as Href },
];

/**
 * One line of plain text. An older server cuts long text short, which can leave half a tag at the
 * end. Only what starts as a tag does: "I <3 this" and "children < 5" are words.
 */
function oneLine(value: string | null | undefined): string {
  return toPlainText((value ?? '').replace(/<(?:\/?[a-z]|!)[^>]*$/i, '')).replace(/\s+/g, ' ').trim();
}

function uniqueById<T extends { id: number }>(items: readonly T[]): T[] {
  const seen = new Set<number>();
  return items.filter((item) => !seen.has(item.id) && Boolean(seen.add(item.id)));
}

/** The items not shown higher up. All of them, if that would leave nothing: a small community keeps its section. */
function withoutRepeats<T extends { id: number }>(items: readonly T[], shown: ReadonlySet<number>): T[] {
  const fresh = items.filter((item) => !shown.has(item.id));
  return fresh.length > 0 ? fresh : [...items];
}

function detail(screen: string, id: number | string, extra: Record<string, string> = {}): Href {
  return { pathname: `/(modals)/${screen}`, params: { id: String(id), ...extra } } as unknown as Href;
}

function fact(icon: IconName | undefined, text: string | null | undefined, more: Pick<ExploreFact, 'spoken' | 'strong'> = {}): ExploreFact[] {
  const said = oneLine(text);
  return said ? [{ ...(icon ? { icon } : {}), text: said, ...more }] : [];
}

function joined(...parts: (string | null | undefined | false)[]): string {
  return parts.map((part) => (part ? oneLine(part) : '')).filter(Boolean).join(' · ');
}

function dayLabel(value: string | null | undefined): string | null {
  return parseServerInstant(value)?.toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short' }) ?? null;
}

function row(key: string, model: Omit<ExploreRowModel, 'key' | 'spoken'> & { imageDescription?: string | null }): ExploreRowModel {
  const { imageDescription, ...rest } = model;
  const title = model.image ? labelWithImageDescription(model.title, imageDescription) : model.title;
  return { ...rest, key, spoken: [title, model.label, ...model.facts.map((item) => item.spoken ?? item.text)].filter(Boolean).join('. ') };
}

function distanceLabel(km: number | null | undefined, t: TFunction): string | null {
  if (typeof km !== 'number') return null;
  return km < 1 ? t('members:nearby.underOneKm') : t('members:nearby.kmAway', { distance: formatDecimal(Math.round(km)) });
}

function listingRow(section: SectionKey, listing: ExploreListing, t: TFunction): ExploreRowModel {
  const isOffer = listing.type !== 'request';
  return row(`${section}-${listing.id}`, {
    title: oneLine(listing.title),
    label: isOffer ? t('exchanges:offering') : t('exchanges:requesting'),
    facts: [
      ...fact('person-outline', joined(listing.author_name, listing.category_name)),
      ...(listing.match_reason
        ? fact('sparkles-outline', listing.match_reason)
        : fact('location-outline', joined(distanceLabel(listing.distance_km, t), listing.location))),
    ],
    image: listing.image_url,
    imageDescription: listing.image_alt,
    icon: isOffer ? 'gift-outline' : 'hand-left-outline',
    seed: appSeed.listing(listing.id),
    listing: { id: listing.id, category_slug: listing.category_slug, category_color: listing.category_color },
    href: detail('exchange-detail', listing.id),
  });
}

function eventRow(event: ExploreEvent, t: TFunction): ExploreRowModel {
  const start = parseServerInstant(event.start_at);
  const allDay = event.all_day === true;
  const schedule = {
    start_at: start?.toISOString() ?? null,
    end_at: parseServerInstant(event.end_at)?.toISOString() ?? null,
    timezone: event.timezone || localEventTimeZone(),
    all_day: allDay,
  };
  const tile = start ? formatEventSchedule(schedule) : null;
  const when = start ? formatEventWhen(schedule) : null;
  const place = oneLine(event.location);
  const where = event.is_online ? (place ? joined(place, t('events:alsoOnline')) : t('events:online')) : place;
  return row(`events-${event.id}`, {
    title: oneLine(event.title),
    facts: [
      // The day is on the tile, which a screen reader is not told about, so it is told here. The
      // short form names the date itself in another year or over several days: never both.
      ...fact('time-outline', when?.short ?? (when && allDay ? t('events:allDay') : null), {
        strong: true,
        spoken: [when?.dates, when?.times ?? (allDay ? t('events:allDay') : null)].filter(Boolean).join('. '),
      }),
      ...fact(event.is_online && !place ? 'videocam-outline' : 'location-outline', where),
      ...(event.rsvp_count > 0 ? fact('people-outline', t('events:goingCount', { count: event.rsvp_count })) : []),
    ],
    icon: 'calendar-outline',
    seed: coverSeed.event(event.id, event.category_id ?? undefined),
    eventCategoryId: event.category_id,
    ...(tile?.dayLabel ? { day: { weekday: tile.weekdayLabel, day: tile.dayLabel, month: tile.monthLabel } } : {}),
    href: detail('event-detail', event.id),
  });
}

function groupRow(group: ExploreGroup, t: TFunction): ExploreRowModel {
  return row(`groups-${group.id}`, {
    title: oneLine(group.name),
    facts: [
      ...(group.member_count > 0 ? fact('people-outline', t('groups:members', { count: group.member_count })) : []),
      ...fact(undefined, group.description),
    ],
    image: group.image_url,
    imageDescription: group.image_alt,
    icon: 'people-outline',
    seed: appSeed.group(group.id),
    href: detail('group-detail', group.id),
  });
}

function postRow(post: ExplorePost, t: TFunction): ExploreRowModel {
  const written = parseServerInstant(post.created_at)?.toISOString();
  const name = oneLine(post.author_name);
  return row(`posts-${post.id}`, {
    title: oneLine(post.excerpt) || t('explore:photoPost', { name }),
    facts: [
      ...fact('person-outline', joined(name, written && formatRelativeTime(written, true)), {
        spoken: joined(name, written && formatRelativeTime(written)),
      }),
      ...fact('chatbubble-outline', joined(
        post.likes_count > 0 && t('home:stats.reactions', { count: post.likes_count }),
        post.comments_count > 0 && t('home:stats.comments', { count: post.comments_count }),
      )),
    ],
    image: post.image_url,
    icon: 'chatbubble-ellipses-outline',
    seed: `post-${post.id}`,
    author: { name, avatar: post.author_avatar },
    href: detail('feed-item-detail', post.id, { type: 'post' }),
  });
}

function volunteeringRow(opportunity: ExploreVolunteeringOpportunity): ExploreRowModel {
  return row(`volunteering-${opportunity.id}`, {
    title: oneLine(opportunity.title),
    facts: [
      ...fact('business-outline', opportunity.org_name),
      ...fact('location-outline', opportunity.location),
    ],
    image: opportunity.org_logo,
    icon: 'heart-outline',
    seed: coverSeed.opportunity(opportunity.id),
    href: detail('volunteering-detail', opportunity.id),
  });
}

function organisationRow(organisation: ExploreOrganisation, t: TFunction): ExploreRowModel {
  return row(`organisations-${organisation.id}`, {
    title: oneLine(organisation.name),
    facts: [
      ...(organisation.opportunity_count > 0
        ? fact('heart-outline', t('organisations:opportunities', { count: organisation.opportunity_count })) : []),
      ...fact(undefined, organisation.description),
    ],
    image: organisation.logo_url,
    icon: 'business-outline',
    seed: coverSeed.organisation(organisation.id),
    href: detail('organisation-detail', organisation.id),
  });
}

function wantedSkillRow(skill: ExploreWantedSkill, t: TFunction): ExploreRowModel {
  return row(`skills-${skill.skill_name}`, {
    title: oneLine(skill.skill_name),
    facts: fact('people-outline', t('skillWanted', { count: skill.request_count })),
    icon: 'sparkles-outline',
    seed: skill.skill_name,
    href: skillHref(skill.skill_name),
  });
}

function pollRow(poll: ExplorePoll, t: TFunction): ExploreRowModel {
  const closes = dayLabel(poll.closes_at);
  return row(`polls-${poll.id}`, {
    title: oneLine(poll.question),
    facts: [
      ...fact('person-outline', poll.author_name),
      ...fact('stats-chart-outline', joined(
        poll.vote_count > 0 && t('home:poll.totalVotes', { count: poll.vote_count }),
        closes && t('home:poll.closesOn', { date: closes }),
      )),
    ],
    icon: 'stats-chart-outline',
    seed: `poll-${poll.id}`,
    href: detail('poll-detail', poll.id),
  });
}

function blogRow(post: ExploreBlogPost, t: TFunction): ExploreRowModel {
  return row(`blog-${post.id}`, {
    title: oneLine(post.title),
    facts: [
      ...fact(undefined, post.excerpt),
      ...fact('time-outline', joined(
        dayLabel(post.published_at),
        post.reading_time > 0 && t('blog:readingTime', { minutes: post.reading_time }),
      )),
    ],
    image: post.image_url,
    icon: 'newspaper-outline',
    seed: `blog-${post.id}`,
    href: detail('blog-post', post.slug || post.id),
  });
}

function jobRow(job: ExploreJob, t: TFunction): ExploreRowModel {
  const deadline = dayLabel(job.deadline);
  return row(`jobs-${job.id}`, {
    title: oneLine(job.title),
    facts: [
      ...fact('location-outline', joined(job.org_name, job.location)),
      ...fact('time-outline', deadline && t('jobs:card.deadline', { date: deadline })),
    ],
    icon: 'briefcase-outline',
    seed: `job-${job.id}`,
    href: detail('job-detail', job.id),
  });
}

function person(section: SectionKey, member: ExploreMember, t: TFunction): ExplorePersonModel {
  const name = oneLine(member.name);
  const level = typeof member.level === 'number' ? t('explore:level', { level: member.level }) : '';
  const about = section === 'contributors'
    ? level || oneLine(member.tagline)
    : oneLine(member.tagline) || oneLine(member.reason) || level;
  return {
    key: `${section}-${member.id}`,
    name,
    avatar: member.avatar,
    detail: about,
    spoken: [name, about].filter(Boolean).join('. '),
    href: detail('member-profile', member.id),
  };
}

export interface ExploreContext {
  t: TFunction;
  /** The signed-in member, who is not suggested to themselves. */
  viewerId?: number | null;
  /** Whether the community has this screen switched on. */
  isAllowed: (routeName: string) => boolean;
}

/** Every section this member can use that has something in it, in the order it is shown. */
export function buildExploreSections(data: ExploreData, { t, viewerId, isAllowed }: ExploreContext): ExploreSectionModel[] {
  const recommended = uniqueById(data.recommended_listings ?? []);
  const nearYou = uniqueById(data.near_you_listings ?? []);
  const popular = uniqueById(data.popular_listings ?? []);

  const higherUp = new Set(recommended.map((item) => item.id));
  // All three open the same pages, so when one is switched off so are the others.
  const near = withoutRepeats(nearYou, higherUp);
  near.forEach((item) => higherUp.add(item.id));

  const people = uniqueById([...(data.suggested_connections ?? []), ...(data.new_members ?? [])])
    .filter((member) => member.id !== viewerId);

  const content: Record<SectionKey, { rows: ExploreRowModel[] } | { people: ExplorePersonModel[] }> = {
    recommended: { rows: recommended.map((item) => listingRow('recommended', item, t)) },
    events: { rows: uniqueById(data.upcoming_events ?? []).map((item) => eventRow(item, t)) },
    nearYou: { rows: near.map((item) => listingRow('nearYou', item, t)) },
    popularListings: { rows: withoutRepeats(popular, higherUp).map((item) => listingRow('popularListings', item, t)) },
    people: { people: people.map((item) => person('people', item, t)) },
    skills: { rows: (data.in_demand_skills ?? []).map((item) => wantedSkillRow(item, t)) },
    groups: { rows: uniqueById(data.active_groups ?? []).map((item) => groupRow(item, t)) },
    posts: { rows: uniqueById(data.trending_posts ?? []).map((item) => postRow(item, t)) },
    volunteering: { rows: uniqueById(data.volunteering_opportunities ?? []).map((item) => volunteeringRow(item)) },
    organisations: { rows: uniqueById(data.active_organisations ?? []).map((item) => organisationRow(item, t)) },
    polls: { rows: uniqueById(data.active_polls ?? []).map((item) => pollRow(item, t)) },
    blog: { rows: uniqueById(data.trending_blog_posts ?? []).map((item) => blogRow(item, t)) },
    jobs: { rows: uniqueById(data.latest_jobs ?? []).map((item) => jobRow(item, t)) },
    contributors: { people: uniqueById(data.top_contributors ?? []).map((item) => person('contributors', item, t)) },
  };

  return SECTIONS
    .filter((section) => section.routes.every(isAllowed))
    .map((section) => ({ ...section, ...content[section.key] }) as ExploreSectionModel)
    .filter((section) => (section.rows ?? section.people ?? []).length > 0);
}

/** The filters worth offering: All, and each kind there is something of. */
export function tabsFor(sections: readonly ExploreSectionModel[]): ExploreTab[] {
  return EXPLORE_TABS.filter((tab) => tab === 'all' || sections.some((section) => section.tabs.includes(tab)));
}
