// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { CreateExchangePayload, Exchange, ExchangeType } from '@/lib/api/exchanges';
import type { TenantConfig } from '@/lib/api/tenant';
import { formatDecimal, parseDecimalInput } from '@/lib/utils/decimal';
import { buildListingDescription, parseListingDescription, type Translate } from './serviceDetails';

/** What the server accepts at most (`ListingService::validateData`), and the website's hours. */
export const LISTING_LIMITS = { title: 255, description: 10000, accessibility: 200, imageAlt: 255, minHours: 0.5, maxHours: 100 } as const;
/** The server keeps the first ten and drops the rest without saying so. */
export const MAX_LISTING_SKILLS = 10;

export type ListingServiceType = NonNullable<CreateExchangePayload['service_type']>;
export const LISTING_SERVICE_TYPES: readonly ListingServiceType[] = ['hybrid', 'physical_only', 'remote_only', 'location_dependent'];

export interface ListingFormValues {
  type: ExchangeType;
  title: string;
  description: string;
  categoryId: number | null;
  hours: string;
  serviceType: ListingServiceType;
  /** From the member's profile, here and on the website: shown, never typed. */
  place: string;
  skills: string;
  experience: string;
  equipment: string;
  accessibility: string;
  /** Detail lines this app does not know, kept so that an edit does not erase them. */
  otherDetails: string[];
}

export type ListingField = 'title' | 'description' | 'category' | 'hours' | 'place' | 'skills';
export type ListingFieldErrors = Partial<Record<ListingField, string>>;
/** In the order they stand on the page, so the first wrong one can be brought into view. */
export const LISTING_FIELD_ORDER: readonly ListingField[] = ['title', 'description', 'category', 'skills', 'hours', 'place'];

/** The server's name for each input, for putting its refusal beside the right one. */
export const LISTING_SERVER_FIELDS: Record<string, ListingField> = {
  title: 'title', description: 'description', category_id: 'category', hours_estimate: 'hours', location: 'place',
};

export interface ListingRules {
  types: ExchangeType[];
  minTitle: number;
  minDescription: number;
  needsCategory: boolean;
  needsHours: boolean;
  needsPlace: boolean;
  hasSkills: boolean;
  hasServiceType: boolean;
  /** New listings wait for an administrator before other members see them. */
  isReviewed: boolean;
}

/**
 * What this community asks of a listing. The server refuses anything outside these settings,
 * so a form that ignored them offered choices that could only fail.
 */
export function listingRules(tenant: Pick<TenantConfig, 'listing_config'> | null | undefined): ListingRules {
  const config = tenant?.listing_config ?? {};
  const isOn = (key: string, fallback: boolean) => {
    const value = config[`listing.${key}`];
    return typeof value === 'boolean' ? value : fallback;
  };
  const atLeast = (key: string, fallback: number, max: number) => {
    const value = Number(config[`listing.${key}`] ?? fallback);
    return Number.isFinite(value) ? Math.min(max, Math.max(1, Math.trunc(value))) : fallback;
  };
  const types = (['offer', 'request'] as const).filter((type) => isOn(type === 'offer' ? 'allow_offers' : 'allow_requests', true));
  return {
    types: types.length > 0 ? types : ['offer', 'request'],
    minTitle: atLeast('min_title_length', 5, LISTING_LIMITS.title),
    minDescription: atLeast('min_description_length', 20, LISTING_LIMITS.description),
    needsCategory: isOn('require_category', true),
    needsHours: isOn('require_hours_estimate', false),
    needsPlace: isOn('require_location', false),
    hasSkills: isOn('enable_skill_tags', true),
    hasServiceType: isOn('enable_service_type', true),
    isReviewed: isOn('moderation_enabled', false),
  };
}

export function emptyListing(type: ExchangeType, place: string): ListingFormValues {
  return {
    type, title: '', description: '', categoryId: null, hours: '1', serviceType: 'hybrid', place,
    skills: '', experience: '', equipment: '', accessibility: '', otherDetails: [],
  };
}

export function listingFormFrom(listing: Exchange, t: Translate): ListingFormValues {
  const { description, unknownDetailLines, ...details } = parseListingDescription(listing.description ?? '', t);
  // Text from the server ("1.50"), written the way this member writes numbers. A listing with no
  // hours stays without: filling in "1" here saved one hour nobody had typed.
  const hours = Number(listing.hours_estimate ?? listing.estimated_hours ?? 0);
  return {
    type: listing.type ?? 'offer',
    title: listing.title ?? '',
    description,
    categoryId: listing.category_id ?? null,
    hours: hours > 0 ? formatDecimal(hours, 2) : '',
    serviceType: listing.service_type ?? 'hybrid',
    place: listing.location ?? '',
    skills: (listing.skill_tags ?? []).join(', '),
    ...details,
    otherDetails: unknownDetailLines,
  };
}

export function skillsOf(text: string): string[] {
  const seen = new Set<string>();
  return text.split(',').map((skill) => skill.trim()).filter((skill) => {
    const key = skill.toLocaleLowerCase();
    if (!skill || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function listingErrors(
  values: ListingFormValues,
  rules: ListingRules,
  t: (key: string, options?: Record<string, unknown>) => string,
  /** The values a saved listing opened with: what it already has is never refused here. */
  saved: ListingFormValues | null,
  hasCategories: boolean,
): ListingFieldErrors {
  const errors: ListingFieldErrors = {};
  const title = values.title.trim();
  const description = values.description.trim();

  if (!title) errors.title = t('validation.titleRequired');
  else if (title.length < rules.minTitle) errors.title = t('validation.titleMinLength', { min: rules.minTitle });

  if (!description) errors.description = t('validation.descriptionRequired');
  else if (description.length < rules.minDescription) errors.description = t('validation.descriptionMinLength', { min: rules.minDescription });
  else if (listingDescription(values, t).length > LISTING_LIMITS.description) errors.description = t('validation.descriptionTooLong');

  if (!values.categoryId && rules.needsCategory) {
    // Say which problem it is: nothing chosen, or nothing to choose from.
    errors.category = hasCategories ? t('validation.categoryRequired') : t('validation.categoriesUnavailable');
  }

  if (rules.hasSkills && skillsOf(values.skills).length > MAX_LISTING_SKILLS) {
    errors.skills = t('validation.tooManySkills', { max: MAX_LISTING_SKILLS });
  }

  const typed = values.hours.trim();
  const hours = parseDecimalInput(typed);
  if (!typed) {
    if (rules.needsHours) errors.hours = t('validation.hoursRequired');
  } else if (hours === null) errors.hours = t('validation.invalidCredits');
  else if (values.hours !== saved?.hours && (hours < LISTING_LIMITS.minHours || hours > LISTING_LIMITS.maxHours)) {
    errors.hours = t('validation.creditsRange');
  }

  if (rules.needsPlace && !values.place.trim()) errors.place = t('validation.placeRequired');
  return errors;
}

export function listingDescription(values: ListingFormValues, t: Translate): string {
  return buildListingDescription(values.description.trim(), values, t, values.otherDetails);
}

export type ListingPayload = Omit<CreateExchangePayload, 'type' | 'image_alt'> & { type?: ExchangeType };

/** What is sent. A part this community has switched off is left out: the server would refuse it. */
export function listingPayload(values: ListingFormValues, rules: ListingRules, t: Translate): ListingPayload {
  return {
    title: values.title.trim(),
    description: listingDescription(values, t),
    ...(rules.types.includes(values.type) ? { type: values.type } : {}),
    hours_estimate: parseDecimalInput(values.hours),
    category_id: values.categoryId,
    location: values.place,
    ...(rules.hasServiceType ? { service_type: values.serviceType } : {}),
  };
}

/** Whether what was sent is what is saved, for when the answer to a save was lost. */
export function isListingSavedAs(listing: Exchange, sent: Partial<ListingPayload>): boolean {
  const hours = Number(listing.hours_estimate ?? listing.estimated_hours ?? 0);
  return listing.title === sent.title
    && listing.description === sent.description
    && (sent.type === undefined || listing.type === sent.type)
    && hours === (sent.hours_estimate ?? 0)
    && (listing.category_id == null ? null : Number(listing.category_id)) === (sent.category_id ?? null)
    && (sent.location === undefined || (listing.location ?? '') === sent.location)
    && (sent.service_type === undefined || (listing.service_type ?? 'hybrid') === sent.service_type);
}

/** A title that only repeats its category tells nobody what is offered. */
export function isGenericListingTitle(title: string, categoryName: string | null | undefined): boolean {
  const typed = title.trim().toLowerCase();
  const category = categoryName?.trim().toLowerCase();
  if (typed.length < 3 || !category) return false;
  return typed === category
    || typed.replace(/^(i can help with|help with|looking for help with|need help with)\s+/i, '').trim() === category;
}
