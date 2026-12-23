// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Main Navigation Bar
 * Responsive header with utility bar, desktop nav, and mobile menu trigger.
 * Desktop uses grouped dropdowns and a mega menu for cleaner layout.
 * Theme-aware styling for light and dark modes.
 */

import { lazy, Suspense, useState, useEffect, useLayoutEffect, useMemo, useCallback, useRef } from 'react';
import { Link, NavLink, useNavigate, useLocation } from 'react-router-dom';

import Wallet from 'lucide-react/icons/wallet';
import Users from 'lucide-react/icons/users';
import Settings from 'lucide-react/icons/settings';
import LogOut from 'lucide-react/icons/log-out';
import Menu from 'lucide-react/icons/menu';
import Search from 'lucide-react/icons/search';
import Plus from 'lucide-react/icons/plus';
import Sun from 'lucide-react/icons/sun';
import Moon from 'lucide-react/icons/moon';
import ArrowRightLeft from 'lucide-react/icons/arrow-right-left';
import ChevronDown from 'lucide-react/icons/chevron-down';
import UserCircle from 'lucide-react/icons/circle-user';
import Building2 from 'lucide-react/icons/building-2';
import Globe from 'lucide-react/icons/globe';
import FileText from 'lucide-react/icons/file-text';
import Shield from 'lucide-react/icons/shield';
import Fingerprint from 'lucide-react/icons/fingerprint';
import ShieldCheck from 'lucide-react/icons/shield-check';
import BadgeCheck from 'lucide-react/icons/badge-check';
import ExternalLink from 'lucide-react/icons/external-link';
import Download from 'lucide-react/icons/download';
import Smartphone from 'lucide-react/icons/smartphone';
import LifeBuoy from 'lucide-react/icons/life-buoy';
import HeartHandshake from 'lucide-react/icons/heart-handshake';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/contexts/AuthContext';
import { useTenant } from '@/contexts/TenantContext';
import { useNotificationsOptional } from '@/contexts/NotificationsContext';
import { estimatedNavCount, navCountAfterMeasure } from './navFit';
import { useTheme } from '@/contexts/ThemeContext';
import { useSitePalette } from '@/contexts/SiteAccentContext';
import { accentLineClasses } from '@/lib/categoryColours';
import { useMenuContext } from '@/contexts/MenuContextCore';
import { resolveAvatarUrl, resolveUserDisplayName } from '@/lib/helpers';
import { canCreateEvents, hasAdminPanelAccess, hasBrokerPanelAccess } from '@/lib/access';
import { accessibleFrontendPathFor, buildAccessibleFrontendUrl } from '@/lib/accessible-frontend';
import { joiningOf } from '@/lib/joining';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { DesktopMenuItems } from '@/components/navigation';
import { SearchOverlay } from '@/components/layout/SearchOverlay';
import { DesktopMegaPanel, type MegaPanelGroup, type MegaPanelItem } from '@/components/layout/DesktopMegaPanel';
import {
  CREATE_SECTION_LABEL_KEYS,
  getVisibleCreateOptions,
  groupCreateOptions,
} from '@/components/layout/createOptions';
import { ThemePicker } from '@/components/layout/ThemePicker';
import { TenantLogo } from '@/components/branding';
import { useHeaderScroll } from '@/hooks/useHeaderScroll';
import { useAppBarTitle } from '@/hooks/useAppBarTitle';
import {
  getNavigationItems,
  type DesktopNavigationSection,
  type NavigationItemPolicy,
} from '@/components/navigation/navigationRegistry';
import { SignInLock } from '@/components/navigation/SignInLock';
import { showsSignInLock } from '@/components/navigation/signInRequired';
import type { MenuPage, TenantFeatures } from '@/types/api';

import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { Dropdown, DropdownTrigger, DropdownMenu, DropdownItem, DropdownSection } from '@/components/ui/Dropdown';
import { Kbd } from '@/components/ui/Kbd';
import { Tooltip } from '@/components/ui/Tooltip';
interface IdentityStatusResponse {
  has_id_verified_badge: boolean;
}

const NotificationFlyout = lazy(() =>
  import('@/components/layout/NotificationFlyout').then((module) => ({
    default: module.NotificationFlyout,
  })),
);
const PresenceIndicator = lazy(() =>
  import('@/components/social/PresenceIndicator').then((module) => ({
    default: module.PresenceIndicator,
  })),
);
const StatusSelector = lazy(() =>
  import('@/components/social/StatusSelector').then((module) => ({
    default: module.StatusSelector,
  })),
);
const ReportProblemDialog = lazy(() =>
  import('@/components/feedback/ReportProblemButton').then((module) => ({
    default: module.ReportProblemDialog,
  })),
);

interface NavbarProps {
  /** Opens mobile drawer — only used for unauthenticated users (authenticated users use MobileTabBar) */
  onMobileMenuOpen?: () => void;
  /** External control for search overlay (from MobileDrawer) */
  externalSearchOpen?: boolean;
  onSearchOpenChange?: (open: boolean) => void;
  /** Whether the mobile drawer is currently open — hides navbar on mobile when true */
  isMobileMenuOpen?: boolean;
}

export interface CommunityNavItem {
  label: string;
  desc: string;
  path: string;
  href: string;
  icon: typeof Users;
  /** Optional feature gate. Items without a feature are always visible (auth/module gates handled at build time). */
  feature?: keyof TenantFeatures;
  /** Multi-flag gate (ALL required) — mirrors NavigationItemPolicy so this re-filter can never develop a blind spot for dual-gated items. */
  features?: readonly (keyof TenantFeatures)[];
}

export function getVisibleCommunityItems(
  items: CommunityNavItem[],
  hasFeature: (feature: keyof TenantFeatures) => boolean,
): CommunityNavItem[] {
  return items.filter(item =>
    (!item.feature || hasFeature(item.feature))
    && (!item.features || item.features.every(flag => hasFeature(flag))));
}

// Base styling shared by every utility-bar item, WITHOUT a text colour so each
// variant can own its own colour cleanly.
const utilityBarActionBase = 'utility-bar-action inline-flex items-center justify-center rounded-[8px] !bg-transparent hover:!bg-transparent data-[hovered=true]:!bg-transparent data-[pressed=true]:!bg-transparent !shadow-none border-0 outline-solid outline-transparent focus-visible:outline-2 focus-visible:outline-focus focus-visible:outline-offset-2 h-8 min-w-0 px-2.5 gap-1.5 text-xs shrink-0 transition-colors';
const utilityBarActionClass = `${utilityBarActionBase} text-theme-muted hover:text-theme-primary`;
const utilityBarIconActionClass = `${utilityBarActionClass} w-8 min-w-8 px-0`;
// Verified / "Verify Identity" affordance — green. Built from the colourless base
// (not utilityBarActionClass) so it never inherits text-theme-muted. The shared
// status token is WCAG-safe on both light and dark utility-bar surfaces and also
// supplies HeroUI's success-soft foreground.
const utilityBarSuccessActionClass = `${utilityBarActionBase} !text-[var(--status-success-foreground)] hover:!text-[var(--status-success-foreground)] font-semibold`;
const utilityBarDividerClass = 'text-[var(--border-default)] text-xs select-none shrink-0 opacity-70';

export function Navbar({ onMobileMenuOpen, externalSearchOpen, onSearchOpenChange, isMobileMenuOpen }: NavbarProps) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { t, i18n } = useTranslation(['common', 'broker']);
  const { user, isAuthenticated, isLoading: isAuthLoading, logout } = useAuth();
  const { tenant, hasFeature, hasModule, tenantPath } = useTenant();
  const { counts } = useNotificationsOptional();
  const { resolvedTheme, toggleTheme } = useTheme();
  const { headerMenus, hasCustomMenus } = useMenuContext();
  // Page-provided title shown next to the brand on phones (pages that hide
  // their own header for vertical space publish it via useSetAppBarTitle).
  const appBarTitle = useAppBarTitle();
  const sitePalette = useSitePalette();
  const headerLineClasses = useMemo(() => accentLineClasses(sitePalette), [sitePalette]);

  // Scroll behavior for utility bar auto-hide + logo shrink
  const { isScrolled, isUtilityBarVisible } = useHeaderScroll(48);

  // Smart nav: track overflow to collapse items into the More panel
  const navRef = useRef<HTMLElement>(null);
  const [maxVisibleNav, setMaxVisibleNav] = useState(6);

  // Start from an estimate whenever the space (or the language, so the labels'
  // length) changes; the layout effect below then measures (see navFit.ts).
  useEffect(() => {
    const el = navRef.current;
    if (!el) return;
    // Only once the header has a width (not before layout, nor in tests).
    const estimate = () => {
      if (el.offsetWidth > 0) setMaxVisibleNav(estimatedNavCount(el.offsetWidth));
    };
    estimate();
    const observer = new ResizeObserver(estimate);
    observer.observe(el);
    return () => observer.disconnect();
  }, [i18n.language]);


  // Compute privileged panel access once.
  const isAdmin = hasAdminPanelAccess(user);
  const isBroker = !isAdmin && hasBrokerPanelAccess(user);

  // Search state — can be controlled externally
  const [internalSearchOpen, setInternalSearchOpen] = useState(false);
  const isSearchOpen = externalSearchOpen ?? internalSearchOpen;
  const setIsSearchOpen = useCallback((open: boolean) => {
    setInternalSearchOpen(open);
    onSearchOpenChange?.(open);
  }, [onSearchOpenChange]);

  // Dropdown state - controlled to fix close behavior
  const [timebankingOpen, setTimebankingOpen] = useState(false);
  const [communityOpen, setCommunityOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [userOpen, setUserOpen] = useState(false);
  const [tenantSwitcherOpen, setTenantSwitcherOpen] = useState(false);
  // "Help & support" from the user menu. The dialog is loaded on first use and
  // then stays mounted so its close animation can run.
  const [isSupportOpen, setIsSupportOpen] = useState(false);
  const [hasOpenedSupport, setHasOpenedSupport] = useState(false);

  /**
   * What the "+" offers, in sections. Empty sections are dropped, and if a
   * community has switched off everything a member could create the "+" itself
   * is not rendered — an empty menu is worse than no button.
   */
  const createOptionGroups = useMemo(
    () => groupCreateOptions(getVisibleCreateOptions(hasFeature, hasModule, canCreateEvents(user))),
    [hasFeature, hasModule, user],
  );

  const closeAllDropdowns = useCallback(() => {
    setTimebankingOpen(false);
    setCommunityOpen(false);
    setMoreOpen(false);
    setCreateOpen(false);
    setUserOpen(false);
    setTenantSwitcherOpen(false);
  }, []);

  const handleTimebankingOpenChange = useCallback((open: boolean) => {
    if (open) { setCommunityOpen(false); setMoreOpen(false); setCreateOpen(false); setUserOpen(false); setTenantSwitcherOpen(false); }
    setTimebankingOpen(open);
  }, []);
  const handleCommunityOpenChange = useCallback((open: boolean) => {
    if (open) { setTimebankingOpen(false); setMoreOpen(false); setCreateOpen(false); setUserOpen(false); setTenantSwitcherOpen(false); }
    setCommunityOpen(open);
  }, []);
  const handleMoreOpenChange = useCallback((open: boolean) => {
    if (open) { setTimebankingOpen(false); setCommunityOpen(false); setCreateOpen(false); setUserOpen(false); setTenantSwitcherOpen(false); }
    setMoreOpen(open);
  }, []);
  const handleCreateOpenChange = useCallback((open: boolean) => {
    if (open) { setTimebankingOpen(false); setCommunityOpen(false); setMoreOpen(false); setUserOpen(false); setTenantSwitcherOpen(false); }
    setCreateOpen(open);
  }, []);
  const handleUserOpenChange = useCallback((open: boolean) => {
    if (open) { setTimebankingOpen(false); setCommunityOpen(false); setMoreOpen(false); setCreateOpen(false); setTenantSwitcherOpen(false); }
    setUserOpen(open);
  }, []);
  const handleTenantSwitcherOpenChange = useCallback((open: boolean) => {
    if (open) { setTimebankingOpen(false); setCommunityOpen(false); setMoreOpen(false); setCreateOpen(false); setUserOpen(false); }
    setTenantSwitcherOpen(open);
  }, []);

  // Identity verification status — shows "Verify Identity" or "Identity Verified" in
  // utility bar. Gated by the per-tenant `identity_verification` feature flag.
  const identityVerificationEnabled = hasFeature('identity_verification');
  const [isIdVerified, setIsIdVerified] = useState<boolean>(false);
  const [idVerifiedLoaded, setIdVerifiedLoaded] = useState(false);
  useEffect(() => {
    if (!isAuthenticated || !user?.id || !identityVerificationEnabled) return;
    let cancelled = false;
    import('@/lib/api').then(({ api }) => {
      api.get<IdentityStatusResponse>('/v2/identity/status').then((res) => {
        if (cancelled) return;
        const data = res?.data;
        setIsIdVerified(data?.has_id_verified_badge === true);
        setIdVerifiedLoaded(true);
      }).catch(() => {
        if (!cancelled) { setIsIdVerified(false); setIdVerifiedLoaded(true); }
      });
    }).catch(() => {
      if (!cancelled) { setIsIdVerified(false); setIdVerifiedLoaded(true); }
    });
    return () => { cancelled = true; };
  }, [isAuthenticated, user?.id, identityVerificationEnabled]);

  const dropdownNavigate = useCallback((path: string) => {
    closeAllDropdowns();
    requestAnimationFrame(() => {
      navigate(path);
    });
  }, [closeAllDropdowns, navigate]);

  const handleLogout = async () => {
    closeAllDropdowns();
    await logout();
    navigate(tenantPath('/login'));
  };

  // Close all dropdowns when route changes
  useEffect(() => {
    closeAllDropdowns();
  }, [pathname, closeAllDropdowns]);

  // Keyboard shortcut: Ctrl/Cmd+K opens search
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (hasFeature('search') && (e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        setIsSearchOpen(true);
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [setIsSearchOpen, hasFeature]);

  // Check if current path matches any in a group
  const isActiveGroup = (paths: string[]) => {
    return paths.some(path => pathname.startsWith(path));
  };

  // ─── Memoized nav item arrays ──────────────────────────────────────────────
  type ResolvedDesktopNavigationItem = NavigationItemPolicy & {
    label: string;
    desc: string;
    path: string;
    href: string;
    /** A signed-out visitor is shown this link but must sign in to open it. */
    locked: boolean;
  };
  const resolveDesktopSection = useCallback((section: DesktopNavigationSection): ResolvedDesktopNavigationItem[] => (
    getNavigationItems('desktop', section, {
      isAuthenticated,
      tenantSlug: tenant?.slug,
      hasFeature,
      hasModule,
    }).map(item => ({
      ...item,
      label: t(item.labelKey),
      desc: item.descriptionKey ? t(item.descriptionKey) : '',
      path: item.href,
      href: tenantPath(item.href),
      locked: showsSignInLock(item.href, { isAuthenticated, isLoading: isAuthLoading }),
    }))
  ), [hasFeature, hasModule, isAuthenticated, isAuthLoading, t, tenant?.slug, tenantPath]);

  // Timebanking dropdown — replaces top-level Listings link
  const timebankingItems = useMemo(
    () => resolveDesktopSection('timebanking'),
    [resolveDesktopSection],
  );

  const communityLocalItems = useMemo(
    () => resolveDesktopSection('community-local'),
    [resolveDesktopSection],
  );
  const communityExploreItems = useMemo(
    () => resolveDesktopSection('community-explore'),
    [resolveDesktopSection],
  );
  const communityGroups = useMemo<MegaPanelGroup[]>(() => {
    // Dashboard, the only link the old "Main" column held, now lives in the
    // Timebanking menu (owner, 13 Nov 2026).
    const groups: MegaPanelGroup[] = [
      { key: 'community', title: t('sections.community'), tone: 'tools', items: communityLocalItems },
      { key: 'explore', title: t('sections.explore'), tone: 'explore', items: communityExploreItems },
    ];
    return groups.filter(group => group.items.length > 0);
  }, [communityExploreItems, communityLocalItems, t]);

  // ─── Collapsed primary nav items → overflow into the More panel ──────────
  const primaryNavigationItems = useMemo(
    () => resolveDesktopSection('primary'),
    [resolveDesktopSection],
  );
  const feedNavigationItem = primaryNavigationItems.find(item => item.id === 'feed');
  const exploreNavigationItem = primaryNavigationItems.find(item => item.id === 'explore');
  const messagesNavigationItem = primaryNavigationItems.find(item => item.id === 'messages');

  // While the links still spill out of their space, show one fewer (the rest
  // go under More), before the browser paints. Re-checked whenever what
  // decides their width changes: the count, the links, their language, the
  // unread-messages badge.
  useLayoutEffect(() => {
    const el = navRef.current;
    if (!el) return;
    const next = navCountAfterMeasure(maxVisibleNav, el.scrollWidth, el.clientWidth);
    if (next !== maxVisibleNav) setMaxVisibleNav(next);
  }, [maxVisibleNav, primaryNavigationItems, i18n.language, counts.messages]);
  const overflowNavItems = useMemo(() => {
    const slotThreshold: Partial<Record<NavigationItemPolicy['id'], number>> = {
      feed: 1,
      explore: 2,
      messages: 4,
    };
    return primaryNavigationItems.filter(item => maxVisibleNav < (slotThreshold[item.id] ?? 0));
  }, [maxVisibleNav, primaryNavigationItems]);
  const engageNavigationItems = useMemo(() => resolveDesktopSection('engage'), [resolveDesktopSection]);
  const progressNavigationItems = useMemo(() => resolveDesktopSection('progress'), [resolveDesktopSection]);
  const toolsNavigationItems = useMemo(() => resolveDesktopSection('tools'), [resolveDesktopSection]);
  const federationNavigationItems = useMemo(() => resolveDesktopSection('federation'), [resolveDesktopSection]);
  const aboutNavigationItems = useMemo(() => resolveDesktopSection('about'), [resolveDesktopSection]);
  const pinnedPageNavigationItems = useMemo(() => resolveDesktopSection('community-pages'), [resolveDesktopSection]);

  // A community's own Page Builder pages, as panel items.
  const toPageItems = useCallback((pages: MenuPage[] | undefined): MegaPanelItem[] => (
    (pages ?? []).map(page => ({
      label: page.title,
      desc: page.description ?? undefined,
      href: tenantPath(`/page/${page.slug}`),
      icon: FileText,
    }))
  ), [tenantPath]);

  // The bootstrap turns "1"/"0"/"true"/"false" into booleans, so only a
  // non-empty string counts as a configured title.
  const headerColumnSetting = tenant?.settings?.header_column_title;
  const communityColumnTitle = typeof headerColumnSetting === 'string' && headerColumnSetting.trim() !== ''
    ? headerColumnSetting.trim()
    : t('sections.community_pages');

  // ─── More panel groups — one open column each, in this order ─────────────
  const moreGroups = useMemo<MegaPanelGroup[]>(() => {
    const groups: MegaPanelGroup[] = [
      // Overflow — only has items when primary nav items are collapsed
      { key: 'main', title: t('sections.main'), tone: 'main', items: overflowNavItems },
      { key: 'engage', title: t('sections.engage'), tone: 'engage', items: engageNavigationItems },
      { key: 'progress', title: t('sections.progress'), tone: 'progress', items: progressNavigationItems },
      { key: 'tools', title: t('sections.tools'), tone: 'tools', items: toolsNavigationItems },
      { key: 'partner', title: t('sections.partner_communities'), tone: 'partner', items: federationNavigationItems },
      {
        key: 'about',
        title: t('sections.about'),
        tone: 'about',
        items: [...aboutNavigationItems, ...toPageItems(tenant?.menu_pages?.about)],
      },
      {
        key: 'community',
        title: communityColumnTitle,
        tone: 'community',
        items: [...pinnedPageNavigationItems, ...toPageItems(tenant?.menu_pages?.header)],
      },
    ];
    return groups.filter(group => group.items.length > 0);
  }, [
    aboutNavigationItems,
    communityColumnTitle,
    engageNavigationItems,
    federationNavigationItems,
    overflowNavItems,
    pinnedPageNavigationItems,
    progressNavigationItems,
    t,
    tenant?.menu_pages?.about,
    tenant?.menu_pages?.header,
    toPageItems,
    toolsNavigationItems,
  ]);

  const timebankingPaths = useMemo(() => timebankingItems.map(i => i.href), [timebankingItems]);
  const communityPaths = useMemo(() => communityGroups.flatMap(g => g.items.map(i => i.href)), [communityGroups]);
  const morePaths = useMemo(() => moreGroups.flatMap(g => g.items.map(i => i.href)), [moreGroups]);
  // Opens the same page on the accessible site when it has one at the same
  // address, otherwise its home page (2026-10-23).
  const accessibleFrontendUrl = useMemo(
    () => buildAccessibleFrontendUrl(
      tenant?.slug,
      accessibleFrontendPathFor(pathname, tenantPath('/')),
      undefined,
      tenant?.accessible_domain,
    ),
    [tenant?.slug, tenant?.accessible_domain, pathname, tenantPath],
  );
  const tenantSwitcherItems = tenant?.tenant_switcher?.items ?? [];
  const hasTenantSwitcherItems = tenantSwitcherItems.length > 0;
  const handleTenantSwitch = useCallback((url: string) => {
    closeAllDropdowns();
    // The session travels with the switch, and the SERVER decides whether it
    // may stay (owner, 12 Oct 2026: "If a user tries to sign in to a community
    // that they're not allowed to sign in to, it should sign them out. If
    // they're allowed to sign in, they're allowed to sign in to manage those
    // communities"). When the destination boots, TenantContext notices the
    // community changed and AuthContext asks `GET /v2/users/me` there: the
    // platform super admin and a tenant super admin of a community above keep
    // the session (the latter lands in the admin panel — ProtectedRoute); any
    // other account gets 403 `tenant_mismatch` and is signed out. A switch to a
    // community on another web address carries no session at all.
    //
    // Until 12 Oct 2026 everyone but the platform super admin was signed out
    // here before leaving, and TenantContext then cleared even the platform
    // super admin's tokens on arrival.
    window.open(url, '_self');
  }, [closeAllDropdowns]);

  return (
    <>
      {/* Skip-to-content link lives in Layout.tsx (single source). Rendering
          another one here produced two consecutive "Skip to main content"
          links in the DOM — flagged by accessibility audits. */}
      <header data-site-header className={`fixed top-0 left-0 right-0 z-300 backdrop-blur-xl border-b border-theme-default glass-surface overflow-x-clip pt-[env(safe-area-inset-top,0px)] transition-transform duration-200 ${isMobileMenuOpen ? '-translate-y-full md:translate-y-0' : ''}`}>
        {/* Utility Bar — slim top strip, auto-hides on scroll down */}
        <div
          className={`hidden sm:block border-b border-[var(--border-default)] bg-[var(--surface-elevated)] transition-all duration-200 overflow-hidden ${
            isUtilityBarVisible ? 'max-h-9 opacity-100' : 'max-h-0 opacity-0 border-b-0'
          }`}
        >
          <div className="w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex items-center justify-end gap-2 h-9 flex-nowrap overflow-x-auto">
              {hasTenantSwitcherItems && (
                <>
                  <Dropdown placement="bottom-end" isOpen={tenantSwitcherOpen} onOpenChange={handleTenantSwitcherOpenChange} shouldBlockScroll={false}>
                    <DropdownTrigger>
                      <Button
                        variant="light"
                        size="sm"
                        className={utilityBarActionClass}
                        aria-label={t('nav.switch_community')}
                        endContent={<ChevronDown className="w-3 h-3 shrink-0" aria-hidden="true" />}
                      >
                        <Globe className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span className="hidden md:inline">{t('nav.switch_community')}</span>
                      </Button>
                    </DropdownTrigger>
                    <DropdownMenu
                      aria-label={t('aria.tenant_switcher_navigation')}
                      className="min-w-[240px]"
                      classNames={{
                        base: 'bg-[var(--surface-dropdown)] border border-[var(--border-default)] shadow-xl max-h-[70vh] overflow-y-auto',
                      }}
                      onAction={(key) => {
                        handleTenantSwitch(String(key));
                      }}
                    >
                      {tenantSwitcherItems.map((item) => (
                        <DropdownItem
                          key={item.url}
                          id={item.url}
                          description={item.tagline}
                          startContent={<Building2 className="w-4 h-4" aria-hidden="true" />}
                          textValue={item.name}
                        >
                          {item.name}
                        </DropdownItem>
                      ))}
                    </DropdownMenu>
                  </Dropdown>
                  <span className={utilityBarDividerClass}>|</span>
                </>
              )}
              {/* Identity verification status — only when the feature is enabled */}
              {isAuthenticated && identityVerificationEnabled && idVerifiedLoaded && (
                <>
                  <span className={utilityBarDividerClass}>|</span>
                  {isIdVerified ? (
                    <div className={utilityBarSuccessActionClass} aria-label={t('verified')}>
                      <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span className="hidden md:inline" aria-hidden="true">{t('verified')}</span>
                    </div>
                  ) : (
                    <Button
                      variant="light"
                      size="sm"
                      className={utilityBarSuccessActionClass}
                      onPress={() => navigate(tenantPath('/verify-identity-optional'))}
                      aria-label={t('verify_identity')}
                    >
                      <Fingerprint className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span className="hidden md:inline" aria-hidden="true">{t('verify_identity')}</span>
                    </Button>
                  )}
                </>
              )}
              {/* Admin links — admin users only */}
              {isAuthenticated && (isAdmin || isBroker) && (
                <>
                  <span className={utilityBarDividerClass}>|</span>
                  <Button
                    variant="light"
                    size="sm"
                    className={utilityBarActionClass}
                    onPress={() => navigate(tenantPath(isBroker ? '/broker' : '/admin'))}
                    aria-label={isBroker ? t('broker:sidebar.title') : t('user_menu.admin_panel')}
                  >
                    <Shield className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span className="hidden md:inline">
                      {isBroker ? t('broker:sidebar.title') : t('user_menu.admin_panel')}
                    </span>
                  </Button>
                </>
              )}
              {isAuthenticated && <span className={utilityBarDividerClass}>|</span>}
              {accessibleFrontendUrl && (
                <Tooltip content={t('nav.accessibility_alpha_tooltip')} placement="bottom" delay={300}>
                  <a
                    href={accessibleFrontendUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={utilityBarActionClass}
                    aria-label={t('accessibility.accessibility_alpha_new_tab')}
                  >
                    <BadgeCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span className="hidden md:inline">{t('nav.accessibility_alpha')}</span>
                    <ExternalLink className="hidden lg:block w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  </a>
                </Tooltip>
              )}
              {/* Get the app — for members and visitors alike. Links to the
                  install page (App Store / Google Play badges and QR codes);
                  it never fires a browser install prompt itself. */}
              {accessibleFrontendUrl && <span className={utilityBarDividerClass}>|</span>}
              <Link
                to={tenantPath('/install-app')}
                className={utilityBarActionClass}
                aria-label={t('install.menu_cta')}
                data-testid="utility-bar-get-app"
              >
                <Smartphone className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="hidden md:inline" aria-hidden="true">{t('install.menu_cta')}</span>
              </Link>
              <span className={utilityBarDividerClass}>|</span>
              {/* Donate — only when the community has the Donations & Support
                  engine (member_premium) switched on. /premium is a protected
                  route, so a guest is sent to sign in first and returned. */}
              {hasFeature('member_premium') && (
                <>
                  <Button
                    variant="light"
                    size="sm"
                    className={utilityBarActionClass}
                    onPress={() => navigate(tenantPath('/premium'))}
                    aria-label={t('nav.premium')}
                  >
                    <HeartHandshake className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span className="hidden md:inline" aria-hidden="true">{t('nav.premium')}</span>
                  </Button>
                  <span className={utilityBarDividerClass}>|</span>
                </>
              )}
              <LanguageSwitcher triggerClassName={utilityBarActionClass} />
              <ThemePicker triggerSize="sm" placement="bottom-end" triggerClassName={utilityBarIconActionClass} />
              <span className={utilityBarDividerClass}>|</span>
              {/* Search — in utility bar on desktop */}
              {hasFeature('search') && <Button
                variant="light"
                size="sm"
                onPress={() => setIsSearchOpen(true)}
                aria-label={t('accessibility.search_ctrl_k')}
                className={utilityBarActionClass}
              >
                <Search className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="hidden md:inline">{t('accessibility.search')}</span>
                <Kbd className="hidden lg:inline-flex items-center gap-0.5 ms-0.5 px-0 py-0 text-[10px] font-medium !bg-transparent !border-transparent !shadow-none text-theme-subtle">
                  <span className="text-xs">{t('keyboard.command_symbol')}</span>{t('keyboard.k_key')}
                </Kbd>
              </Button>}
            </div>
          </div>
        </div>

        {/* Main Navigation Bar — the containing block (`relative`) and the
            bounds (`data-mega-panel-bounds`) for the More and Community panels.
            Nothing between this div and the panel triggers may be positioned,
            or the panels would attach to that element instead. */}
        <div data-mega-panel-bounds className="relative w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          {/* min-h keeps the bar compact for wide/initials logos but lets it grow
              to fit a tall square/stacked logo. py-1.5 gives a tall logo breathing
              room top & bottom (a no-op for compact logos, where min-h dominates);
              Layout adds a matching --logo-extra offset. */}
          <div className="flex items-center justify-between gap-2 min-h-14 sm:min-h-16 py-1.5">
            {/* Left Section: Mobile Menu + Brand */}
            <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1 lg:flex-none">
              {/* Mobile Menu Toggle — guests only (authenticated users use MobileTabBar) */}
              {!isAuthenticated && (
                <Button
                  isIconOnly
                  variant="light"
                  size="sm"
                  className="lg:hidden text-theme-muted hover:text-theme-primary min-w-[44px] min-h-[44px]"
                  onPress={onMobileMenuOpen}
                  aria-label={isMobileMenuOpen ? t('accessibility.close_menu') : t('accessibility.open_menu')}
                  aria-expanded={isMobileMenuOpen ?? false}
                  aria-controls="mobile-drawer"
                >
                  <Menu className="w-5 h-5" aria-hidden="true" />
                </Button>
              )}

              {/* Brand — shrinks when scrolled; collapses to a compact icon on
                  mobile so a large custom logo can't bleed past the header. */}
              <TenantLogo size="md" showName compact={isScrolled} collapseLogoOnMobile />
              {appBarTitle && (
                <span className="min-w-0 flex-1 truncate text-base font-semibold text-theme-primary sm:hidden">
                  {appBarTitle}
                </span>
              )}
            </div>

            {/* Desktop Navigation — uses ResizeObserver for smart collapsing */}
            {/* `data-main-nav` is the structural hook the E2E suite anchors on —
                same convention as `data-site-header` and `data-mobile-tabbar`.
                Do not remove: `aria-label` is translated, so it cannot be used
                as a stable selector, and this nav is the exact complement of
                MobileTabBar's `lg:hidden`. */}
            <nav ref={navRef} data-main-nav className="hidden lg:flex items-center gap-1 flex-1 justify-center min-w-0" aria-label={t('aria.main_navigation')}>
              {hasCustomMenus ? (
                <DesktopMenuItems menus={headerMenus} />
              ) : (
              <>
              {/* Primary nav items — collapse into More when space is tight */}
              {feedNavigationItem && maxVisibleNav >= 1 && (
                <NavLink
                  to={feedNavigationItem.href}
                  className={({ isActive }) =>
                    `flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-all ${
                      isActive
                        ? 'bg-accent-soft text-accent-soft-foreground vivid:bg-accent-strong vivid:text-white!'
                        : 'text-theme-muted hover:text-theme-primary hover:bg-theme-hover'
                    }`
                  }
                >
                  <feedNavigationItem.icon className="w-4 h-4" aria-hidden="true" />
                  <span>{feedNavigationItem.label}</span>
                </NavLink>
              )}

              {/* Explore / Discover */}
              {exploreNavigationItem && maxVisibleNav >= 2 && (
                <NavLink
                  to={exploreNavigationItem.href}
                  className={({ isActive }) =>
                    `flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-all ${
                      isActive
                        ? 'bg-accent-soft text-accent-soft-foreground vivid:bg-accent-strong vivid:text-white!'
                        : 'text-theme-muted hover:text-theme-primary hover:bg-theme-hover'
                    }`
                  }
                >
                  <exploreNavigationItem.icon className="w-4 h-4" aria-hidden="true" />
                  <span>{exploreNavigationItem.label}</span>
                </NavLink>
              )}

              {/* Timebanking Dropdown — replaces top-level Listings link */}
              {timebankingItems.length > 0 && maxVisibleNav >= 3 && (
                <Dropdown placement="bottom-start" isOpen={timebankingOpen} onOpenChange={handleTimebankingOpenChange} shouldBlockScroll={false}>
                  <DropdownTrigger>
                    <Button
                      variant="light"
                      size="sm"
                      className={`flex items-center gap-1 px-3 py-2 text-sm font-medium transition-all ${
                        isActiveGroup(timebankingPaths)
                          ? 'bg-accent-soft text-accent-soft-foreground vivid:bg-accent-strong vivid:text-white!'
                          : 'text-theme-muted hover:text-theme-primary hover:bg-theme-hover'
                      }`}
                      endContent={<ChevronDown className="w-3 h-3" aria-hidden="true" />}
                    >
                      <ArrowRightLeft className="w-4 h-4" aria-hidden="true" />
                      {t('nav.timebanking')}
                    </Button>
                  </DropdownTrigger>
                  <DropdownMenu
                    aria-label={t('aria.timebanking_navigation')}
                    className="min-w-[240px] p-1.5"
                    classNames={{
                      base: 'bg-[var(--surface-dropdown)] border border-[var(--border-default)] shadow-xl max-h-[70vh] overflow-y-auto',
                      list: 'gap-1',
                    }}
                    onAction={(key) => {
                      dropdownNavigate(String(key));
                    }}
                  >
                    {timebankingItems.map((item) => (
                      <DropdownItem
                        key={item.href} id={item.href}
                        textValue={`${item.label} ${item.desc}`}
                        className={`rounded-xl px-3 py-2.5 text-theme-primary data-[hovered=true]:bg-theme-hover data-[focus-visible=true]:bg-theme-hover ${
                          pathname.startsWith(item.href) ? 'bg-theme-active' : ''
                        }`}
                      >
                        {/* flex-1 on the row and its text column: the padlock sits
                            at the menu's edge, lined up from row to row. */}
                        <span className="flex flex-1 items-start gap-3">
                          <item.icon className="mt-0.5 h-4 w-4 shrink-0 text-theme-muted" aria-hidden="true" />
                          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span className="flex items-center gap-2 text-sm font-semibold leading-tight text-theme-primary">
                              {item.label}
                              {item.locked ? <SignInLock className="ms-auto" /> : null}
                            </span>
                            <span className="text-xs leading-snug text-theme-subtle">
                              {item.desc}
                            </span>
                          </span>
                        </span>
                      </DropdownItem>
                    ))}
                  </DropdownMenu>
                </Dropdown>
              )}

              {messagesNavigationItem && maxVisibleNav >= 4 && (
                <NavLink
                  to={messagesNavigationItem.href}
                  className={({ isActive }) =>
                    `flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-all ${
                      isActive
                        ? 'bg-accent-soft text-accent-soft-foreground vivid:bg-accent-strong vivid:text-white!'
                        : 'text-theme-muted hover:text-theme-primary hover:bg-theme-hover'
                    }`
                  }
                >
                  <messagesNavigationItem.icon className="w-4 h-4" aria-hidden="true" />
                  <span>{messagesNavigationItem.label}</span>
                  {counts.messages > 0 && isAuthenticated && (
                    <span
                      className="ms-1 inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 text-[10px] font-bold bg-red-600 text-white rounded-full"
                      aria-label={t('nav.unread_notifications', { count: counts.messages })}
                    >
                      <span aria-hidden="true">{counts.messages > 99 ? '99+' : counts.messages}</span>
                    </span>
                  )}
                </NavLink>
              )}

              {/* Community — open mega panel; renders nothing when every group is gated away */}
              <DesktopMegaPanel
                ariaLabel={t('aria.community_navigation')}
                triggerLabel={t('nav.community')}
                triggerIcon={Users}
                isActive={isActiveGroup(communityPaths)}
                isOpen={communityOpen}
                onOpenChange={handleCommunityOpenChange}
                groups={communityGroups}
                onNavigate={dropdownNavigate}
              />

              {/* More — open mega panel; renders nothing when every group is gated away */}
              <DesktopMegaPanel
                ariaLabel={t('aria.more_navigation')}
                triggerLabel={t('nav.more')}
                triggerIcon={Menu}
                isActive={isActiveGroup(morePaths)}
                isOpen={moreOpen}
                onOpenChange={handleMoreOpenChange}
                groups={moreGroups}
                onNavigate={dropdownNavigate}
              />
              </>
              )}
            </nav>

            {/* User Actions */}
            <div className="flex items-center gap-1 sm:gap-2 shrink-0">
              {/* Search — visible on mobile/tablet where utility bar is hidden */}
              {hasFeature('search') && <Button
                isIconOnly
                variant="light"
                size="sm"
                onPress={() => setIsSearchOpen(true)}
                aria-label={t('accessibility.search_ctrl_k')}
                className="sm:hidden text-theme-muted hover:text-theme-primary min-w-[44px] min-h-[44px]"
              >
                <Search className="w-5 h-5" aria-hidden="true" />
              </Button>}

              {isAuthenticated ? (
                <>
                  {/* Create Button
                      🔴 The options are NOT declared here any more. They live in
                      `createOptions.ts` and are shared with the tab-bar sheet,
                      because the two lists drifted apart until this menu offered
                      four things and the native app's offered fourteen. Add an
                      option there and it appears on both. */}
                  {createOptionGroups.length > 0 ? (
                  <Dropdown placement="bottom-end" isOpen={createOpen} onOpenChange={handleCreateOpenChange} shouldBlockScroll={false}>
                    <DropdownTrigger>
                      <Button
                        isIconOnly
                        size="sm"
                        color="primary"
                        className="hidden sm:flex"
                        aria-label={t('accessibility.create_new')}
                      >
                        <Plus className="w-4 h-4" aria-hidden="true" />
                      </Button>
                    </DropdownTrigger>
                    <DropdownMenu
                      aria-label={t('aria.create_actions')}
                      classNames={{
                        base: 'bg-[var(--surface-dropdown)] border border-[var(--border-default)] shadow-xl max-h-[70vh] overflow-y-auto',
                      }}
                      onAction={(key) => {
                        dropdownNavigate(String(key));
                      }}
                    >
                      {createOptionGroups.map((group, groupIndex) => (
                        <DropdownSection
                          key={group.section}
                          title={t(CREATE_SECTION_LABEL_KEYS[group.section])}
                          showDivider={groupIndex < createOptionGroups.length - 1}
                        >
                          {group.options.map((option) => {
                            const OptionIcon = option.icon;
                            const href = tenantPath(option.href);

                            return (
                              <DropdownItem
                                key={href} id={href}
                                startContent={<OptionIcon className="w-4 h-4" aria-hidden="true" />}
                              >
                                {t(option.labelKey)}
                              </DropdownItem>
                            );
                          })}
                        </DropdownSection>
                      ))}
                    </DropdownMenu>
                  </Dropdown>
                  ) : null}

                  {/* Notification Flyout — rich popover instead of simple navigate */}
                  {hasModule('notifications') && <Suspense fallback={null}>
                    <NotificationFlyout />
                  </Suspense>}

                  {/* Status Selector (small dot button) */}
                  <div className="hidden min-[390px]:block">
                    <Suspense fallback={null}>
                      <StatusSelector />
                    </Suspense>
                  </div>

                  {/* User Dropdown */}
                  <div className="relative h-10 w-10 shrink-0">
                    <Dropdown placement="bottom-end" isOpen={userOpen} onOpenChange={handleUserOpenChange} shouldBlockScroll={false}>
                      <DropdownTrigger>
                        <Button
                          isIconOnly
                          type="button"
                          variant="light"
                          size="sm"
                          // Structural hook for the E2E suite's "is this session
                          // signed in?" check (e2e/helpers/test-utils.ts already
                          // looks for it). The aria-label is translated and
                          // interpolates the user's name, so it is not a stable
                          // selector.
                          data-user-menu
                          aria-label={t('aria.user_menu_trigger', { name: user?.first_name || '' })}
                          className="group h-10 w-10 min-w-10 overflow-visible rounded-full bg-transparent p-0 text-theme-primary hover:bg-theme-hover focus-visible:ring-2 focus-visible:ring-accent"
                        >
                          <Avatar
                            name={resolveUserDisplayName(user)}
                            src={resolveAvatarUrl(user?.avatar_url || user?.avatar)}
                            size="sm"
                            className="pointer-events-none size-9 ring-2 ring-transparent transition-all group-hover:ring-accent/50"
                            showFallback
                          />
                        </Button>
                      </DropdownTrigger>
                      <DropdownMenu
                        aria-label={t('aria.user_actions')}
                        classNames={{
                          base: 'bg-[var(--surface-dropdown)] border border-[var(--border-default)] shadow-xl min-w-[220px] max-h-[70vh] overflow-y-auto',
                        }}
                        onAction={(key) => {
                          const k = String(key);
                          if (k === 'theme') { toggleTheme(); closeAllDropdowns(); return; }
                          if (k === 'logout') { handleLogout(); return; }
                          if (k === 'help-support') {
                            closeAllDropdowns();
                            setHasOpenedSupport(true);
                            setIsSupportOpen(true);
                            return;
                          }
                          if (k === 'profile-header') return;
                          dropdownNavigate(k);
                        }}
                      >
                      <DropdownSection showDivider>
                        {/* The member's own face, first name and balance (warmth
                            plan D2). First name only, as everywhere a member
                            sees a name (E-122); the balance is their own, the
                            same figure the wallet shows them. */}
                        <DropdownItem
                          key="profile-header" id="profile-header"
                          // Read-only rows are drawn at half strength like disabled
                          // ones; this one carries the member's name and balance.
                          className="cursor-default py-2 opacity-100!"
                          textValue={t('user_menu.my_profile')}
                          isReadOnly
                        >
                          <div data-testid="user-menu-header" className="flex min-w-0 items-center gap-3">
                            <Avatar
                              name={user?.first_name || resolveUserDisplayName(user)}
                              src={resolveAvatarUrl(user?.avatar_url || user?.avatar)}
                              size="md"
                              className="size-11 shrink-0 ring-2 ring-accent/40"
                              showFallback
                            />
                            <div className="min-w-0 flex-1">
                              <p className="truncate font-semibold text-theme-primary">{user?.first_name}</p>
                              <p className="truncate text-xs text-theme-subtle">{user?.email}</p>
                              {hasModule('wallet') && (
                                <p
                                  data-testid="user-menu-balance"
                                  className="mt-1 inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-xs font-semibold text-accent-soft-foreground"
                                >
                                  <Wallet className="h-3 w-3" aria-hidden="true" />
                                  {t('user_menu.balance', { hours: t('hours_short', { count: user?.balance ?? 0 }) })}
                                </p>
                              )}
                            </div>
                          </div>
                        </DropdownItem>
                      </DropdownSection>

                      <DropdownSection showDivider>
                        {hasModule('profile') ? <DropdownItem
                          key={tenantPath('/profile')} id={tenantPath('/profile')}
                          startContent={<UserCircle className="w-4 h-4" aria-hidden="true" />}
                        >
                          {t('user_menu.my_profile')}
                        </DropdownItem> : null}
                        {hasModule('wallet') ? (
                          <DropdownItem
                            key={tenantPath('/wallet')} id={tenantPath('/wallet')}
                            startContent={<Wallet className="w-4 h-4" aria-hidden="true" />}
                          >
                            {t('user_menu.wallet')}
                          </DropdownItem>
                        ) : null}
                        {hasModule('settings') ? <DropdownItem
                          key={tenantPath('/settings')} id={tenantPath('/settings')}
                          startContent={<Settings className="w-4 h-4" aria-hidden="true" />}
                        >
                          {t('user_menu.settings')}
                        </DropdownItem> : null}
                        <DropdownItem
                          key="help-support" id="help-support"
                          startContent={<LifeBuoy className="w-4 h-4 text-[var(--color-primary)]" aria-hidden="true" />}
                        >
                          {t('report_problem.trigger')}
                        </DropdownItem>
                      </DropdownSection>

                      <DropdownSection showDivider>
                        <DropdownItem
                          key="theme" id="theme"
                          startContent={
                            resolvedTheme === 'dark' ? (
                              <Sun className="w-4 h-4 text-amber-400" aria-hidden="true" />
                            ) : (
                              <Moon className="w-4 h-4 text-accent" aria-hidden="true" />
                            )
                          }
                        >
                          {resolvedTheme === 'dark' ? t('user_menu.light_mode') : t('user_menu.dark_mode')}
                        </DropdownItem>
                        {/* Goes to the instructions page — it must NOT fire a
                            browser install prompt. Install is broken on Apple
                            devices, so the page states what works where and
                            offers the one-tap install only when the browser has
                            actually given us a prompt. */}
                        <DropdownItem
                          key={tenantPath('/install-app')} id={tenantPath('/install-app')}
                          description={t('install.menu_sub')}
                          startContent={<Download className="w-4 h-4 text-accent" aria-hidden="true" />}
                        >
                          {t('install.menu_cta')}
                        </DropdownItem>
                      </DropdownSection>

                      <DropdownSection>
                        <DropdownItem
                          key="logout" id="logout"
                          color="danger"
                          startContent={<LogOut className="w-4 h-4" aria-hidden="true" />}
                          className="text-[var(--color-error)]"
                        >
                          {t('user_menu.log_out')}
                        </DropdownItem>
                      </DropdownSection>
                      </DropdownMenu>
                    </Dropdown>
                    {user?.id && (
                      <Suspense fallback={null}>
                        <PresenceIndicator userId={user.id} size="lg" showOffline className="pointer-events-none" />
                      </Suspense>
                    )}
                  </div>
                </>
              ) : (
                <>
                  {/* Both guest actions stay visible at every width — the brand
                      section truncates first (min-w-0 flex-1), so Log in must
                      not disappear on portrait phones. Where people cannot sign
                      up by themselves, Log In is the only one, and the main one. */}
                  {joiningOf(tenant) === 'open' ? (
                    <>
                      <Button as={Link} to={tenantPath('/login')} variant="light" size="sm" className="text-theme-secondary hover:text-theme-primary min-w-0 shrink-0 whitespace-nowrap px-2 sm:px-3">
                        {t('auth.log_in')}
                      </Button>
                      <Button as={Link} to={tenantPath('/register')} size="sm" color="primary" className="font-medium min-w-0 shrink-0 whitespace-nowrap px-2 sm:px-3">
                        {t('auth.sign_up')}
                      </Button>
                    </>
                  ) : (
                    <Button as={Link} to={tenantPath('/login')} size="sm" color="primary" className="font-medium min-w-0 shrink-0 whitespace-nowrap px-2 sm:px-3">
                      {t('auth.log_in')}
                    </Button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>

        {/* A thin line in the site's colour along the header's bottom edge,
            on every page and screen size. It follows the community colour (or
            the member's own) and its two neighbours on the colour wheel, with
            lighter shades in dark mode. Absolutely placed over the bottom
            border, so the header keeps its height and nothing below moves.
            Twice as thick for a community that chose the vivid colour
            strength (warmth phase 5). Decoration only. */}
        <div
          data-testid="site-header-accent-line"
          aria-hidden="true"
          className={`pointer-events-none absolute inset-x-0 bottom-0 h-[3px] vivid:h-1.5 bg-linear-to-r ${headerLineClasses}`}
        />

        {/* Search Overlay */}
        {hasFeature('search') && <SearchOverlay
          isOpen={isSearchOpen}
          onClose={() => setIsSearchOpen(false)}
        />}
      </header>

      {isAuthenticated && hasOpenedSupport && (
        <Suspense fallback={null}>
          <ReportProblemDialog isOpen={isSupportOpen} onClose={() => setIsSupportOpen(false)} />
        </Suspense>
      )}

    </>
  );
}

export default Navbar;
