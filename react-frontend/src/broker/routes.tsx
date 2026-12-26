// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Broker Panel Routes
 * All broker pages are lazy-loaded for code splitting.
 */

import { Suspense, lazy } from 'react';
import { Route, Navigate, useLocation } from 'react-router-dom';
import { useTenant } from '@/contexts';
import { BrokerSkeleton } from './components';
import { flaggedMessagesTarget, safeguardingRedirectTarget } from './safeguardingRedirect';

/**
 * Tenant-aware fallback for unmatched /broker/* paths. Without using
 * tenantPath() here a literal `/broker` redirect would drop the tenant
 * slug; with relative `to=""` React Router preserves the current path
 * and never resolves the unmatched segment.
 */
function BrokerNotFoundRedirect() {
  const { tenantPath } = useTenant();
  return <Navigate to={tenantPath('/broker')} replace />;
}

/** Bare /broker/safeguarding → the page an old `?tab=` link meant (see safeguardingRedirect.ts). */
function BrokerSafeguardingIndexRedirect() {
  const { tenantPath } = useTenant();
  const location = useLocation();
  return <Navigate to={tenantPath(safeguardingRedirectTarget(location.search))} replace />;
}

/**
 * Old /broker/safeguarding/flagged-messages links → the Messages queue,
 * which lists the same message copies (merged October 2026).
 */
function BrokerFlaggedMessagesRedirect() {
  const { tenantPath } = useTenant();
  const location = useLocation();
  const filter = new URLSearchParams(location.search).get('filter');
  return <Navigate to={tenantPath(flaggedMessagesTarget(filter))} replace />;
}

/** Volunteering incidents depend on the tenant's `volunteering` feature. */
function VolunteeringFeatureRoute({ children }: { children: React.ReactNode }) {
  const { tenantPath, hasFeature } = useTenant();
  if (!hasFeature('volunteering')) {
    return <Navigate to={tenantPath('/broker/safeguarding')} replace />;
  }
  return <>{children}</>;
}

/** Bare /broker/moderation → the Content Queue (its landing page). */
function BrokerModerationIndexRedirect() {
  const { tenantPath } = useTenant();
  return <Navigate to={tenantPath('/broker/moderation/queue')} replace />;
}

/**
 * Exchange pages depend on the `exchange_workflow` tenant feature. The rest of
 * the broker panel does not, so only these routes are feature-gated (the nav
 * item is hidden too — see BrokerSidebar). A broker on a tenant without the
 * feature who deep-links here is bounced back to the broker dashboard.
 */
/**
 * Match approvals depend on offers and requests (the `listings` module),
 * which is what matching itself runs on, not on the exchange workflow.
 */
function MatchApprovalsRoute({ children }: { children: React.ReactNode }) {
  const { tenantPath, hasModule } = useTenant();
  if (!hasModule('listings')) {
    return <Navigate to={tenantPath('/broker')} replace />;
  }
  return <>{children}</>;
}

function ExchangeFeatureRoute({ children }: { children: React.ReactNode }) {
  const { tenantPath, hasFeature } = useTenant();
  if (!hasFeature('exchange_workflow')) {
    return <Navigate to={tenantPath('/broker')} replace />;
  }
  return <>{children}</>;
}

/**
 * Generic tenant-feature gate for broker sub-pages (e.g. reviews moderation
 * on the `reviews` feature). Deep-links on a tenant without the feature bounce
 * back to the broker dashboard, matching how the admin sidebar hides them.
 */
function FeatureRoute({ feature, children }: { feature: 'reviews' | 'group_exchanges'; children: React.ReactNode }) {
  const { tenantPath, hasFeature } = useTenant();
  if (!hasFeature(feature)) {
    return <Navigate to={tenantPath('/broker')} replace />;
  }
  return <>{children}</>;
}

/** Generic tenant-module gate (e.g. feed moderation on the `feed` module). */
function ModuleRoute({ module, children }: { module: 'feed'; children: React.ReactNode }) {
  const { tenantPath, hasModule } = useTenant();
  if (!hasModule(module)) {
    return <Navigate to={tenantPath('/broker')} replace />;
  }
  return <>{children}</>;
}

// Core daily-workflow pages
const BrokerDashboardPage = lazy(() => import('./pages/BrokerDashboardPage'));
const MembersPage = lazy(() => import('./pages/MembersPage'));
const OnboardingPage = lazy(() => import('./pages/OnboardingPage'));
const VettingPage = lazy(() => import('./pages/VettingPage'));
const ExchangesPage = lazy(() => import('./pages/ExchangesPage'));
const GroupExchangesPage = lazy(() => import('./pages/GroupExchangesPage'));
const MessageReviewPage = lazy(() => import('./pages/MessageReviewPage'));

// Matching (gated on exchange_workflow like Exchanges)
const MatchApprovalsPage = lazy(() => import('./pages/MatchApprovalsPage'));
const UnmetNeedsPage = lazy(() => import('./pages/UnmetNeedsPage'));
const MatchApprovalDetailPage = lazy(() => import('./pages/MatchApprovalDetailPage'));

// Detail / drill-down pages
const ExchangeDetailPage = lazy(() => import('./pages/ExchangeDetailPage'));
const GroupExchangeDetailPage = lazy(() => import('./pages/GroupExchangeDetailPage'));
const MessageDetailPage = lazy(() => import('./pages/MessageDetailPage'));
const ArchiveDetailPage = lazy(() => import('./pages/ArchiveDetailPage'));

// Safeguarding — one page per job (was one page with four tabs until Oct 2026)
const SafeguardingSupportNeedsPage = lazy(() => import('./pages/SafeguardingSupportNeedsPage'));
const SafeguardingGuardiansPage = lazy(() => import('./pages/SafeguardingGuardiansPage'));
const SafeguardingSupportActionsPage = lazy(() => import('./pages/SafeguardingSupportActionsPage'));
const SafeguardingVolunteeringPage = lazy(() => import('./pages/SafeguardingVolunteeringPage'));
const SafeguardingVolunteeringCasePage = lazy(() => import('./pages/SafeguardingVolunteeringCasePage'));

// Compliance & oversight pages (ported from admin/broker-controls)
const RiskTagsPage = lazy(() => import('./pages/RiskTagsPage'));
const UserMonitoringPage = lazy(() => import('./pages/UserMonitoringPage'));
const InsuranceCertificatesPage = lazy(() => import('./pages/InsuranceCertificatesPage'));
const ReviewArchivePage = lazy(() => import('./pages/ReviewArchivePage'));
const SafeguardingOptionsPage = lazy(() => import('./pages/SafeguardingOptionsPage'));

// Moderation pages — reuse the admin modules inside the broker shell.
const ContentQueuePage = lazy(() => import('./pages/ContentQueuePage'));
const FeedModerationPage = lazy(() => import('./pages/FeedModerationPage'));
const CommentsModerationPage = lazy(() => import('./pages/CommentsModerationPage'));
const ReviewsModerationPage = lazy(() => import('./pages/ReviewsModerationPage'));
const ReportsPage = lazy(() => import('./pages/ReportsPage'));

// Settings & help
const BrokerConfigurationPage = lazy(() => import('./pages/BrokerConfigurationPage'));
const BrokerHelpPage = lazy(() => import('./pages/BrokerHelpPage'));

/**
 * Page-shaped placeholder while a broker page's chunk loads. The full-screen
 * LoadingScreen flashed over the whole shell on every page change; a skeleton
 * inside the content area keeps the sidebar and header still.
 */
function Lazy({ children }: { children: React.ReactNode }) {
  return <Suspense fallback={<BrokerSkeleton variant="cards" count={3} />}>{children}</Suspense>;
}

export function BrokerRoutes() {
  return (
    <>
      <Route index element={<Lazy><BrokerDashboardPage /></Lazy>} />

      {/* Daily workflow */}
      <Route path="members" element={<Lazy><MembersPage /></Lazy>} />
      <Route path="onboarding" element={<Lazy><OnboardingPage /></Lazy>} />

      {/* Safeguarding — the bare path maps old ?tab= links onto the pages */}
      <Route path="safeguarding" element={<BrokerSafeguardingIndexRedirect />} />
      <Route path="safeguarding/support-needs" element={<Lazy><SafeguardingSupportNeedsPage /></Lazy>} />
      <Route path="safeguarding/flagged-messages" element={<BrokerFlaggedMessagesRedirect />} />
      <Route path="safeguarding/guardians" element={<Lazy><SafeguardingGuardiansPage /></Lazy>} />
      <Route path="safeguarding/support-actions" element={<Lazy><SafeguardingSupportActionsPage /></Lazy>} />
      <Route path="safeguarding/volunteering" element={<VolunteeringFeatureRoute><Lazy><SafeguardingVolunteeringPage /></Lazy></VolunteeringFeatureRoute>} />
      <Route path="safeguarding/volunteering/:id" element={<VolunteeringFeatureRoute><Lazy><SafeguardingVolunteeringCasePage /></Lazy></VolunteeringFeatureRoute>} />

      {/* Exchanges — gated on the exchange_workflow feature */}
      <Route path="exchanges" element={<ExchangeFeatureRoute><Lazy><ExchangesPage /></Lazy></ExchangeFeatureRoute>} />
      <Route path="exchanges/:id" element={<ExchangeFeatureRoute><Lazy><ExchangeDetailPage /></Lazy></ExchangeFeatureRoute>} />

      {/* Group exchanges — on their own feature, whether or not one-to-one exchanges are on */}
      <Route path="group-exchanges" element={<FeatureRoute feature="group_exchanges"><Lazy><GroupExchangesPage /></Lazy></FeatureRoute>} />
      <Route path="group-exchanges/:id" element={<FeatureRoute feature="group_exchanges"><Lazy><GroupExchangeDetailPage /></Lazy></FeatureRoute>} />

      {/* Match approvals — wherever the community has offers and requests. */}
      <Route path="match-approvals" element={<MatchApprovalsRoute><Lazy><MatchApprovalsPage /></Lazy></MatchApprovalsRoute>} />
      <Route path="match-approvals/:id" element={<MatchApprovalsRoute><Lazy><MatchApprovalDetailPage /></Lazy></MatchApprovalsRoute>} />
      {/* Unmet needs: requests nobody has taken up. Same condition: offers and requests. */}
      <Route path="unmet-needs" element={<MatchApprovalsRoute><Lazy><UnmetNeedsPage /></Lazy></MatchApprovalsRoute>} />

      {/* Messages */}
      <Route path="messages" element={<Lazy><MessageReviewPage /></Lazy>} />
      <Route path="messages/:id" element={<Lazy><MessageDetailPage /></Lazy>} />

      {/* Moderation — reuses the admin modules; feed gated on the feed module,
          reviews on the reviews feature (mirrors the old admin sidebar gates). */}
      <Route path="moderation" element={<BrokerModerationIndexRedirect />} />
      <Route path="moderation/queue" element={<Lazy><ContentQueuePage /></Lazy>} />
      <Route path="moderation/feed" element={<ModuleRoute module="feed"><Lazy><FeedModerationPage /></Lazy></ModuleRoute>} />
      <Route path="moderation/comments" element={<Lazy><CommentsModerationPage /></Lazy>} />
      <Route path="moderation/reviews" element={<FeatureRoute feature="reviews"><Lazy><ReviewsModerationPage /></Lazy></FeatureRoute>} />
      <Route path="moderation/reports" element={<Lazy><ReportsPage /></Lazy>} />

      {/* Vetting */}
      <Route path="vetting" element={<Lazy><VettingPage /></Lazy>} />

      {/* Compliance & oversight */}
      <Route path="monitoring" element={<Lazy><UserMonitoringPage /></Lazy>} />
      <Route path="risk-tags" element={<Lazy><RiskTagsPage /></Lazy>} />
      <Route path="insurance" element={<Lazy><InsuranceCertificatesPage /></Lazy>} />
      <Route path="safeguarding-options" element={<Lazy><SafeguardingOptionsPage /></Lazy>} />

      {/* Records */}
      <Route path="archives" element={<Lazy><ReviewArchivePage /></Lazy>} />
      <Route path="archives/:id" element={<Lazy><ArchiveDetailPage /></Lazy>} />

      {/* Settings & help */}
      <Route path="configuration" element={<Lazy><BrokerConfigurationPage /></Lazy>} />
      <Route path="help" element={<Lazy><BrokerHelpPage /></Lazy>} />
      <Route path="help/:sectionId/:articleId" element={<Lazy><BrokerHelpPage /></Lazy>} />

      {/* Unknown sub-route under /broker → bounce back to the broker dashboard. */}
      <Route path="*" element={<BrokerNotFoundRedirect />} />
    </>
  );
}
