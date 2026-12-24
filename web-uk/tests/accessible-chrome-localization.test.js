// Copyright (c) 2024-2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

'use strict';

const fs = require('fs');
const nunjucks = require('nunjucks');
const path = require('path');

const {
  createChoiceTranslator,
  createTranslator
} = require('../src/lib/localization');

const viewsDirectory = path.join(__dirname, '..', 'src', 'views');
const govukViewsDirectory = path.join(__dirname, '..', 'node_modules', 'govuk-frontend', 'dist');
const templateEnvironment = nunjucks.configure([viewsDirectory, govukViewsDirectory], {
  autoescape: true,
  noCache: true
});

// Filters templates cannot render without. Shared with the server so a template using one
// does not break every hand-built test environment.
require('../src/lib/template-filters').registerTemplateFilters(templateEnvironment);

templateEnvironment.addFilter('nl2br', (value) => value);
templateEnvironment.addFilter('string', String);
templateEnvironment.addFilter('urlencode', encodeURIComponent);

function templateSource(name) {
  return fs.readFileSync(path.join(viewsDirectory, name), 'utf8');
}

function baseContext(locale) {
  return {
    alphaFooterColumns: [],
    alphaNavItems: [],
    csrfToken: 'test-csrf',
    feedbackUrl: '#',
    isAuthenticated: false,
    serviceName: 'Project NEXUS',
    t: createTranslator(locale),
    tc: createChoiceTranslator(locale),
    tenantName: 'Test community',
    title: 'Test page',
    urlFor: (pathname) => pathname
  };
}

function renderAdvancedSearch(locale) {
  return templateEnvironment.render('search/advanced.njk', {
    ...baseContext(locale),
    activeFilterCount: 0,
    communityName: 'Test community',
    counts: {},
    filters: {
      category_id: '0',
      date_from: '',
      date_to: '',
      location: '',
      skills: '',
      sort: 'relevance',
      type: 'all'
    },
    grouped: { events: [], groups: [], listings: [], users: [] },
    hasSearched: false,
    savedSearches: [{ id: 7, name: 'Care & <support>', query: 'care' }],
    searchError: false,
    searchQuery: '',
    skillsList: [],
    status: ''
  });
}

function renderCollection(locale) {
  return templateEnvironment.render('saved-collections/detail.njk', {
    ...baseContext(locale),
    collection: {
      color: '#1d70b8',
      countLabel: '1 item',
      description: '',
      id: 4,
      isPublic: false,
      itemsCount: 1,
      name: 'Care & <support>',
      visibilityLabel: 'Private'
    },
    currentPage: 1,
    errorMessage: 'Enter a collection name',
    isOwner: true,
    items: [{ id: 9, note: '', title: 'Tea & <chat>', typeLabel: 'Listing' }],
    lastPage: 2,
    status: 'collection-name-required',
    successMessage: '',
    tenant: { name: 'Test community' }
  });
}

function renderAppreciations(locale) {
  return templateEnvironment.render('saved-social/appreciations.njk', {
    ...baseContext(locale),
    appreciations: [{
      id: 8,
      message: 'Thank you for helping.',
      myReaction: 'heart',
      reactionCount: 2,
      receivedOn: '10 July 2026',
      sender: { id: 9, name: 'Amina' }
    }],
    currentPage: 2,
    isSelf: false,
    lastPage: 3,
    owner: { id: 7, name: 'Morgan' },
    reactionTypes: [
      { value: 'heart' },
      { value: 'clap' },
      { value: 'star' }
    ],
    status: 'appreciation-message-required'
  });
}

function renderNetwork(locale) {
  const emptySection = { items: [] };
  return templateEnvironment.render('connections/network.njk', {
    ...baseContext(locale),
    activeTab: 'accepted',
    communityName: 'Test community',
    connSearch: '',
    counts: { received: 0, sent: 0, total_friends: 1 },
    countLabels: { accepted: '1', received: '0', sent: '0' },
    hasSearch: false,
    loadMoreHrefs: { accepted: '/connections/network?cursor=next' },
    sections: {
      accepted: {
        items: [{ bio: 'Offers practical help', name: 'Amina', profileHref: '/members/1' }]
      },
      pending_received: emptySection,
      pending_sent: emptySection
    },
    status: '',
    tabHrefs: {
      accepted: '/connections/network?tab=accepted',
      pending_received: '/connections/network?tab=pending_received',
      pending_sent: '/connections/network?tab=pending_sent'
    }
  });
}

function renderCourse(locale) {
  return templateEnvironment.render('courses/learn.njk', {
    ...baseContext(locale),
    course: { id: 3, title: 'First aid' },
    currentLesson: null,
    isCompleted: false,
    progressPercent: 42,
    sections: [],
    status: null
  });
}

describe('localized accessible chrome', () => {
  it('delegates dynamic labels and hidden prefixes to exact Laravel keys', () => {
    const search = templateSource('search/advanced.njk');
    const appreciations = templateSource('saved-social/appreciations.njk');
    const collection = templateSource('saved-collections/detail.njk');
    const collectionIndex = templateSource('saved-collections/index.njk');
    const publicCollections = templateSource('saved-social/public-collections.njk');
    const savedItems = templateSource('saved/index.njk');
    const network = templateSource('connections/network.njk');
    const course = templateSource('courses/learn.njk');

    expect(search).toContain("t('govuk_alpha_search.saved.run_aria', { name: saved.name })");
    expect(search).toContain("t('govuk_alpha_search.saved.delete_aria', { name: saved.name })");
    expect(search).not.toContain('aria-label="Run saved search {{ saved.name }}"');

    expect(collection).toContain("t('govuk_alpha_saved.detail.remove_item_label', { title: item.title })");
    expect(collection).toContain("t('govuk_alpha_saved.pagination.page_of', { current: currentPage, last: lastPage })");
    expect(collection).toContain("t('govuk_alpha_saved.edit.delete_confirm_label', { name: collection.name or t('govuk_alpha_saved.detail.title') })");
    expect(collection).not.toContain('There is a problem:</span>');

    expect(collectionIndex).toContain('tc("govuk_alpha_saved.collections.count", collection.itemsCount');
    expect(collectionIndex).toContain('t("govuk_alpha_saved.create.public_hint")');
    expect(collectionIndex).not.toContain('>Create a collection</h2>');
    expect(publicCollections).toContain('t("govuk_alpha_saved.public.heading", { name: ownerLabel })');
    expect(publicCollections).toContain('tc("govuk_alpha_saved.collections.count", collection.itemsCount');
    expect(savedItems).toContain('t("polish_discovery.saved_type_filter_label")');
    expect(savedItems).toContain("t('polish_discovery.saved_remove_label', { title: item.title })");
    expect(savedItems).not.toContain('id="saved-status-title"');

    expect(appreciations).toContain('t("govuk_alpha_saved.wall.heading", { name: ownerLabel })');
    expect(appreciations).toContain('t("govuk_alpha_saved.send.message_hint")');
    expect(appreciations).toContain('maxlength="500"');
    expect(appreciations).toContain('tc("govuk_alpha_saved.wall.reactions_count", appreciation.reactionCount');
    expect(appreciations).toContain('t("govuk_alpha_saved.pagination.previous")');
    expect(appreciations).toContain('t("govuk_alpha_saved.pagination.next")');
    expect(appreciations).not.toContain('maxlength="1000"');
    expect(appreciations).not.toContain('Show this thank-you publicly');

    expect(network).toContain('t("govuk_alpha_connections.network.about", { name: connection.name })');
    expect(network.match(/govuk_alpha_connections\.network\.load_more_sr/g)).toHaveLength(3);
    expect(network).not.toContain('>About {{ connection.name }}: </span>');

    expect(course.match(/govuk_alpha_commerce\.learn\.progress_label/g)).toHaveLength(2);
    expect(course).not.toContain('aria-label="Course progress: {{ progressPercent }}% complete"');
  });

  it.each(['ga', 'ar'])('renders safe interpolated labels and available native %s copy', (locale) => {
    const english = createTranslator('en');
    const t = createTranslator(locale);
    const tc = createChoiceTranslator(locale);
    const search = renderAdvancedSearch(locale);
    const appreciations = renderAppreciations(locale);
    const collection = renderCollection(locale);
    const network = renderNetwork(locale);
    const course = renderCourse(locale);

    for (const key of ['states.error_title', 'notifications.load_more']) {
      expect(t(key)).not.toBe(english(key));
    }

    // 🔴 These four hard-coded ENGLISH aria-labels while the surrounding test
    // renders in `locale` (ga and ar). They passed only because the generated
    // catalogs were ~47% English placeholders — the test was asserting the bug.
    //
    // Built from the translator now, matching the assertion immediately below
    // that already did so. The names are passed pre-escaped because the labels
    // are interpolated into HTML attributes.
    const escapedSupport = 'Care &amp; &lt;support&gt;';
    const escapedChat = 'Tea &amp; &lt;chat&gt;';
    expect(search).toContain(`aria-label="${t('govuk_alpha_search.saved.run_aria', { name: escapedSupport })}"`);
    expect(search).toContain(`aria-label="${t('govuk_alpha_search.saved.delete_aria', { name: escapedSupport })}"`);
    expect(collection).toContain(`aria-label="${t('govuk_alpha_saved.detail.remove_item_label', { title: escapedChat })}"`);
    expect(collection).toContain(`aria-label="${t('govuk_alpha_saved.edit.delete_confirm_label', { name: escapedSupport })}"`);
    expect(collection).toContain(`<span class="govuk-visually-hidden">${t('govuk_alpha_saved.errors.summary_title')}:</span>`);
    expect(collection).toContain(tc('govuk_alpha_saved.detail.count', 1, { count: 1 }));
    expect(appreciations).toContain(t('govuk_alpha_saved.wall.heading', { name: 'Morgan' }));
    expect(appreciations).toContain(t('govuk_alpha_saved.send.message_hint'));
    expect(appreciations).toContain(t('govuk_alpha_saved.status.appreciation_message_required'));
    expect(appreciations).toContain(`aria-label="${t('govuk_alpha_saved.pagination.page_of', { current: 2, last: 3 })}"`);
    expect(appreciations).toContain(t('govuk_alpha_saved.pagination.previous'));
    expect(appreciations).toContain(t('govuk_alpha_saved.pagination.next'));
    expect(appreciations).toContain('aria-pressed="true"');
    // Rendered into an HTML attribute, so Nunjucks escapes it. That only
    // started to matter once the catalogs became genuinely translated: the
    // Irish label is "Bain d'fhreagairt :reaction", and its APOSTROPHE escapes to
    // &#39;. The English placeholder it replaced had none, so the raw
    // comparison happened to work.
    const attrEscape = (s) => s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
    expect(appreciations).toContain(attrEscape(t('govuk_alpha_saved.react.remove_label', {
      reaction: t('govuk_alpha_saved.react.heart')
    })));
    expect(network).toContain(`${t('govuk_alpha_connections.network.about', { name: 'Amina' })}: </span>`);
    expect(network).toContain(t('govuk_alpha_connections.network.load_more'));
    // Was hard-coded English on a page rendered in `locale`. Same cause as the
    // aria-labels above.
    expect(course).toContain(`aria-label="${attrEscape(t('govuk_alpha_commerce.learn.progress_label', { percent: 42 }))}"`);
    expect(search).not.toContain('<support>');
    expect(collection).not.toContain('<chat>');
  });
});
