// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { Exchange } from '@/lib/api/exchanges';
import {
  emptyListing,
  isGenericListingTitle,
  isListingSavedAs,
  listingErrors,
  listingFormFrom,
  listingPayload,
  listingRules,
  skillsOf,
} from './listingForm';

const t = (key: string, options?: Record<string, unknown>) => (options ? `${key} ${JSON.stringify(options)}` : key);
const saved = {
  id: 5, title: 'Garden help', description: 'I can help with weeding and pruning.', type: 'offer',
  hours_estimate: null, category_id: 2, location: 'Cork', service_type: 'hybrid', skill_tags: ['gardening'],
} as unknown as Exchange;
const filled = { ...emptyListing('offer', 'Cork'), title: 'Garden help', description: 'I can help with weeding and pruning.', categoryId: 2 };

describe('the community\'s own listing settings', () => {
  it('uses the server\'s defaults when nothing is set', () => {
    expect(listingRules(null)).toEqual({
      types: ['offer', 'request'], minTitle: 5, minDescription: 20, needsCategory: true, needsHours: false,
      needsPlace: false, hasSkills: true, hasServiceType: true, isReviewed: false,
    });
  });

  it('follows what the community has switched off or asks for', () => {
    const rules = listingRules({ listing_config: {
      'listing.allow_requests': false, 'listing.min_title_length': 12, 'listing.require_category': false,
      'listing.require_hours_estimate': true, 'listing.require_location': true, 'listing.enable_service_type': false,
    } });
    expect(rules.types).toEqual(['offer']);
    const errors = listingErrors({ ...filled, categoryId: null, hours: '', place: '' }, rules, t, null, true);
    expect(errors).toEqual({
      title: 'validation.titleMinLength {"min":12}', hours: 'validation.hoursRequired', place: 'validation.placeRequired',
    });
    expect(listingPayload(filled, rules, t)).not.toHaveProperty('service_type');
  });
});

describe('hours', () => {
  it('leaves a listing with no hours without them, instead of saving one hour', () => {
    const form = listingFormFrom(saved, t);
    expect(form.hours).toBe('');
    expect(listingErrors(form, listingRules(null), t, form, true)).toEqual({});
    expect(listingPayload(form, listingRules(null), t).hours_estimate).toBeNull();
  });

  it('refuses hours out of range, but not hours the listing already had', () => {
    const rules = listingRules(null);
    expect(listingErrors({ ...filled, hours: '101' }, rules, t, null, true).hours).toBe('validation.creditsRange');
    const long = listingFormFrom({ ...saved, hours_estimate: 150 } as Exchange, t);
    expect(listingErrors(long, rules, t, long, true)).toEqual({});
  });
});

it('counts skills once each, and says when there are more than the server keeps', () => {
  expect(skillsOf(' Gardening, gardening ,, music')).toEqual(['Gardening', 'music']);
  const skills = Array.from({ length: 11 }, (_, index) => `skill ${index}`).join(',');
  expect(listingErrors({ ...filled, skills }, listingRules(null), t, null, true).skills).toBe('validation.tooManySkills {"max":10}');
});

it('recognises what was sent in what is saved, with hours as the server writes them', () => {
  const sent = listingPayload({ ...filled, hours: '1.5', skills: '' }, listingRules(null), t);
  expect(isListingSavedAs({ ...saved, hours_estimate: '1.50' } as unknown as Exchange, sent)).toBe(true);
  expect(isListingSavedAs({ ...saved, hours_estimate: '1.50', title: 'Other' } as unknown as Exchange, sent)).toBe(false);
  expect(isListingSavedAs(saved, { ...sent, hours_estimate: null })).toBe(true);
});

it('spots a title that only repeats its category', () => {
  expect(isGenericListingTitle('Help with gardening', 'Gardening')).toBe(true);
  expect(isGenericListingTitle('Pruning apple trees', 'Gardening')).toBe(false);
});
