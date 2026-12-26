// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Broker Sidebar Navigation
 * Five groups, in the order a broker uses them: every day, safeguarding,
 * posts and reports, checks and records, settings and help. Each group
 * opens and closes; a closed group shows how many things are waiting inside,
 * so closing one never hides work (Nov 2026 — the menu had grown to 22 links
 * and its lower half was off the screen on a laptop).
 *
 * Live badge counts are owned by BrokerLayout and passed in as a prop —
 * keeps the polling singleton even though we mount two BrokerSidebar
 * instances (desktop fixed + mobile drawer).
 */

import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

import { useAuth, useTenant } from '@/contexts';
import { hasAdminPanelAccess } from '@/lib/access';
import { isOnPanelPath } from '@/lib/panelPath';
import LayoutDashboard from 'lucide-react/icons/layout-dashboard';
import Users from 'lucide-react/icons/users';
import UserRoundCheck from 'lucide-react/icons/user-round-check';
import UserPlus from 'lucide-react/icons/user-plus';
import HeartHandshake from 'lucide-react/icons/heart-handshake';
import HandHeart from 'lucide-react/icons/hand-heart';
import ClipboardCheck from 'lucide-react/icons/clipboard-check';
import ShieldCheck from 'lucide-react/icons/shield-check';
import ArrowLeftRight from 'lucide-react/icons/arrow-left-right';
import UsersRound from 'lucide-react/icons/users-round';
import UserCheck from 'lucide-react/icons/user-check';
import SearchX from 'lucide-react/icons/search-x';
import MessageSquareWarning from 'lucide-react/icons/message-square-warning';
import ShieldPlus from 'lucide-react/icons/shield-plus';
import MessageSquare from 'lucide-react/icons/message-square';
import MessageCircle from 'lucide-react/icons/message-circle';
import Star from 'lucide-react/icons/star';
import Flag from 'lucide-react/icons/flag';
import Eye from 'lucide-react/icons/eye';
import AlertTriangle from 'lucide-react/icons/triangle-alert';
import FileText from 'lucide-react/icons/file-text';
import Archive from 'lucide-react/icons/archive';
import SlidersHorizontal from 'lucide-react/icons/sliders-horizontal';
import Settings2 from 'lucide-react/icons/settings-2';
import HelpCircle from 'lucide-react/icons/circle-help';
import PanelLeftClose from 'lucide-react/icons/panel-left-close';
import PanelLeft from 'lucide-react/icons/panel-left';
import ChevronDown from 'lucide-react/icons/chevron-down';
import Settings from 'lucide-react/icons/settings';
import { Badge, Button, Chip, Tooltip } from '@/components/ui';

export interface BrokerBadgeCounts {
  pending_members: number;
  safeguarding_alerts: number;
  vetting_review_requests: number;
  pending_exchanges: number;
  /** Group exchanges waiting for a coordinator's approval. */
  pending_group_exchanges: number;
  unreviewed_messages: number;
  monitored_users: number;
  high_risk_listings: number;
  pending_matches: number;
  /** Members who told us they need support and no broker has seen since. */
  support_needs_unseen: number;
  /** Prepared actions waiting for the supported member's answer. */
  pending_support_actions: number;
  /** Member reports still open that this broker may handle (F-454/F-549). */
  open_reports: number;
  /** Insurance certificates expiring soon plus those awaiting review (Oct 2026). */
  insurance_attention: number;
}

/**
 * What a badge's colour should say about its number.
 * - `queue`: work that should fall to zero (red, as every badge was before Oct 2026).
 * - `attention`: worth a look soon, not a failure (amber).
 * - `inventory`: a standing count that never falls — monitored members, risk tags (neutral).
 */
export type BadgeTone = 'queue' | 'attention' | 'inventory';

const TONE_COLOR: Record<BadgeTone, 'danger' | 'warning' | 'default'> = {
  queue: 'danger',
  attention: 'warning',
  inventory: 'default',
};

interface BrokerSidebarProps {
  collapsed: boolean;
  onToggle: () => void;
  badges: BrokerBadgeCounts;
}

interface NavItem {
  key: string;
  label: string;
  icon: React.ElementType;
  path: string;
  badgeKey?: keyof BrokerBadgeCounts;
  /** Defaults to `queue` — the red badge every count had before Oct 2026. */
  badgeTone?: BadgeTone;
}

interface NavSection {
  key: string;
  title: string;
  items: NavItem[];
}

/** Groups open the first time a broker sees the menu; the rest start closed. */
const OPEN_BY_DEFAULT: Record<string, boolean> = { daily: true, safeguarding: true };
const SECTIONS_STORAGE_KEY = 'nexus_broker_menu_sections';

/** Which groups this browser last left open. A per-viewer convenience only. */
function readStoredSections(): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(SECTIONS_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, boolean> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'boolean') out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

function storeSections(sections: Record<string, boolean>): void {
  try {
    window.localStorage.setItem(SECTIONS_STORAGE_KEY, JSON.stringify(sections));
  } catch {
    // Private window or blocked storage: the menu still works, it just
    // forgets which groups were open.
  }
}

export function BrokerSidebar({ collapsed, onToggle, badges }: BrokerSidebarProps) {
  const { t } = useTranslation('broker');
  const location = useLocation();
  const { tenantPath, tenant, hasFeature, hasModule } = useTenant();
  const { user } = useAuth();

  // Exchanges is the only broker surface that depends on the exchange_workflow
  // feature; the rest of the panel (compliance, members, monitoring) is always
  // available to brokers. Hide the nav item on tenants without the feature.
  const showExchanges = hasFeature('exchange_workflow');
  // Group exchanges are a feature of their own, on or off whatever one-to-one
  // exchanges do.
  const showGroupExchanges = hasFeature('group_exchanges');
  // Match approvals follow offers and requests, which is what matching runs
  // on. They were tied to the exchange workflow: with that switched off the
  // server still held matches for a coordinator, and no page could show them.
  const showMatchApprovals = hasModule('listings');
  const showFeedModeration = hasModule('feed');
  const showReviewsModeration = hasFeature('reviews');
  const showVolunteering = hasFeature('volunteering');

  // Check if user also has admin access for the "Full Admin" link.
  const hasAdminAccess = hasAdminPanelAccess(user);

  const sections: NavSection[] = [
    {
      key: 'overview',
      title: t('sidebar.section_overview'),
      items: [
        { key: 'dashboard', label: t('nav.dashboard'), icon: LayoutDashboard, path: '/broker' },
      ],
    },
    {
      key: 'daily',
      title: t('sidebar.section_daily'),
      items: [
        { key: 'members', label: t('nav.members'), icon: Users, path: '/broker/members', badgeKey: 'pending_members' },
        { key: 'onboarding', label: t('nav.onboarding'), icon: UserPlus, path: '/broker/onboarding' },
        ...(showExchanges
          ? ([
              { key: 'exchanges', label: t('nav.exchanges'), icon: ArrowLeftRight, path: '/broker/exchanges', badgeKey: 'pending_exchanges' },
            ] as NavItem[])
          : []),
        ...(showGroupExchanges
          ? ([
              { key: 'group-exchanges', label: t('nav.group_exchanges'), icon: UsersRound, path: '/broker/group-exchanges', badgeKey: 'pending_group_exchanges' },
            ] as NavItem[])
          : []),
        ...(showMatchApprovals
          ? ([
              { key: 'match-approvals', label: t('nav.match_approvals'), icon: UserCheck, path: '/broker/match-approvals', badgeKey: 'pending_matches' },
              { key: 'unmet-needs', label: t('nav.unmet_needs'), icon: SearchX, path: '/broker/unmet-needs' },
            ] as NavItem[])
          : []),
        { key: 'messages', label: t('nav.messages'), icon: MessageSquareWarning, path: '/broker/messages', badgeKey: 'unreviewed_messages' },
      ],
    },
    {
      // One page per safeguarding job (Oct 2026). These were tabs on a
      // single page and brokers said things were hidden; Members' support
      // needs leads because those answers change what a member can do.
      // Flagged messages are not here: they are the message checks above.
      key: 'safeguarding',
      title: t('sidebar.section_safeguarding'),
      items: [
        { key: 'safeguarding-support-needs', label: t('nav.safeguarding_support_needs'), icon: HeartHandshake, path: '/broker/safeguarding/support-needs', badgeKey: 'support_needs_unseen' },
        { key: 'safeguarding-guardians', label: t('nav.safeguarding_guardians'), icon: UserRoundCheck, path: '/broker/safeguarding/guardians' },
        { key: 'safeguarding-support-actions', label: t('nav.safeguarding_support_actions'), icon: ClipboardCheck, path: '/broker/safeguarding/support-actions', badgeKey: 'pending_support_actions' },
        ...(showVolunteering
          ? ([{ key: 'safeguarding-volunteering', label: t('nav.safeguarding_volunteering'), icon: HandHeart, path: '/broker/safeguarding/volunteering' }] as NavItem[])
          : []),
      ],
    },
    {
      key: 'moderation',
      title: t('sidebar.section_moderation'),
      items: [
        { key: 'moderation-queue', label: t('nav.moderation_queue'), icon: ShieldPlus, path: '/broker/moderation/queue' },
        ...(showFeedModeration
          ? ([{ key: 'moderation-feed', label: t('nav.moderation_feed'), icon: MessageSquare, path: '/broker/moderation/feed' }] as NavItem[])
          : []),
        { key: 'moderation-comments', label: t('nav.moderation_comments'), icon: MessageCircle, path: '/broker/moderation/comments' },
        ...(showReviewsModeration
          ? ([{ key: 'moderation-reviews', label: t('nav.moderation_reviews'), icon: Star, path: '/broker/moderation/reviews' }] as NavItem[])
          : []),
        { key: 'moderation-reports', label: t('nav.moderation_reports'), icon: Flag, path: '/broker/moderation/reports', badgeKey: 'open_reports' },
      ],
    },
    {
      // The record of past message checks sits with the other registers; it
      // was a group of its own with a single link in it.
      key: 'compliance',
      title: t('sidebar.section_compliance'),
      items: [
        { key: 'vetting', label: t('nav.vetting'), icon: ShieldCheck, path: '/broker/vetting', badgeKey: 'vetting_review_requests' },
        { key: 'monitoring', label: t('nav.monitoring'), icon: Eye, path: '/broker/monitoring', badgeKey: 'monitored_users', badgeTone: 'inventory' },
        { key: 'risk-tags', label: t('nav.risk_tags'), icon: AlertTriangle, path: '/broker/risk-tags', badgeKey: 'high_risk_listings', badgeTone: 'inventory' },
        { key: 'insurance', label: t('nav.insurance'), icon: FileText, path: '/broker/insurance', badgeKey: 'insurance_attention', badgeTone: 'attention' },
        { key: 'archives', label: t('nav.archives'), icon: Archive, path: '/broker/archives' },
      ],
    },
    {
      // The safeguarding options page sets up the questions members are
      // asked; it is a setting, not day-to-day safeguarding work.
      key: 'settings',
      title: t('sidebar.section_settings'),
      items: [
        { key: 'configuration', label: t('nav.configuration'), icon: Settings2, path: '/broker/configuration' },
        { key: 'safeguarding-options', label: t('nav.safeguarding_options'), icon: SlidersHorizontal, path: '/broker/safeguarding-options' },
        { key: 'help', label: t('nav.help'), icon: HelpCircle, path: '/broker/help' },
      ],
    },
  ];

  const isActive = (path: string) => {
    // The dashboard matches exactly; every other page also matches its own
    // sub-pages, on a `/` boundary only (so "/broker/safeguarding" does not
    // light up for "/broker/safeguarding-options"). isOnPanelPath accepts the
    // address with or without the community slug — see lib/panelPath.ts.
    if (path === '/broker' || path === `${tenant?.slug ? `/${tenant.slug}` : ''}/broker`) {
      return isOnPanelPath(location.pathname, '/broker', tenantPath, { exact: true });
    }
    return isOnPanelPath(location.pathname, path, tenantPath);
  };

  const [storedSections, setStoredSections] = useState<Record<string, boolean>>(readStoredSections);
  const isSectionOpen = (key: string) => storedSections[key] ?? OPEN_BY_DEFAULT[key] ?? false;

  const toggleSection = (key: string) => {
    setStoredSections((current) => {
      const next = { ...current, [key]: !(current[key] ?? OPEN_BY_DEFAULT[key] ?? false) };
      storeSections(next);
      return next;
    });
  };

  // Arriving on a page (from the dashboard, the search box, a link in an
  // email) opens its group, so the menu always shows where you are. Only on
  // arrival: a broker may still close the group afterwards.
  const activeSectionKey = sections.find((section) => section.items.some((item) => isActive(item.path)))?.key;
  useEffect(() => {
    if (!activeSectionKey || activeSectionKey === 'overview') return;
    setStoredSections((current) => {
      if (current[activeSectionKey] ?? OPEN_BY_DEFAULT[activeSectionKey] ?? false) return current;
      const next = { ...current, [activeSectionKey]: true };
      storeSections(next);
      return next;
    });
  }, [activeSectionKey, location.pathname]);

  /** What is waiting inside a group: work and things to look at, never the standing counts. */
  const waitingIn = (section: NavSection) =>
    section.items.reduce((sum, item) => {
      if (!item.badgeKey || item.badgeTone === 'inventory') return sum;
      return sum + (badges[item.badgeKey] || 0);
    }, 0);

  const renderItem = (item: NavItem) => {
    const active = isActive(item.path);
    const badgeCount = item.badgeKey ? badges[item.badgeKey] : 0;
    const badgeLabel = badgeCount > 99 ? '99+' : String(badgeCount);
    const tone: BadgeTone = item.badgeTone ?? 'queue';
    const toneColor = active ? 'accent' : TONE_COLOR[tone];
    const Icon = item.icon;

    const link = (
      <li key={item.key}>
        <Link
          to={tenantPath(item.path)}
          aria-current={active ? 'page' : undefined}
          className={`group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors motion-reduce:transition-none ${
            active
              ? 'bg-accent/10 text-accent-soft-foreground'
              : 'text-muted hover:bg-surface-secondary hover:text-foreground'
          } ${collapsed ? 'justify-center px-2' : ''}`}
        >
          {/* Active rail — anchors the eye to the current section */}
          {active && (
            <span
              aria-hidden="true"
              className="absolute left-0 top-1/2 h-6 w-1 -translate-y-1/2 rounded-r-full bg-accent"
            />
          )}
          {collapsed && badgeCount > 0 ? (
            // Collapsed: the number sits on the icon (a bare dot said nothing
            // about how much was waiting), coloured by the same tone.
            <Badge
              content={badgeLabel}
              color={toneColor}
              size="sm"
              placement="top-right"
              data-tone={tone}
              className="min-w-4 px-1 text-[10px] font-semibold tabular-nums"
            >
              <Icon
                size={20}
                className={`shrink-0 transition-transform group-hover:scale-105 motion-reduce:transition-none ${active ? 'text-accent' : 'text-muted group-hover:text-foreground'}`}
              />
            </Badge>
          ) : (
            <Icon
              size={20}
              className={`shrink-0 transition-transform group-hover:scale-105 motion-reduce:transition-none ${active ? 'text-accent' : 'text-muted group-hover:text-foreground'}`}
            />
          )}
          {!collapsed && (
            <>
              {/* Long names wrap onto a second line: cut off with an ellipsis, half the
                  menu was unreadable in German, French, Spanish and Portuguese. */}
              <span className="min-w-0 flex-1 hyphens-auto break-words leading-5">{item.label}</span>
              {badgeCount > 0 && (
                <Chip
                  size="sm"
                  color={toneColor}
                  variant="tertiary"
                  data-tone={tone}
                  className="min-w-[24px] h-5 text-xs tabular-nums"
                >
                  {badgeLabel}
                </Chip>
              )}
            </>
          )}
        </Link>
      </li>
    );

    return collapsed ? (
      <Tooltip key={item.key} content={item.label} placement="right">
        {link}
      </Tooltip>
    ) : (
      link
    );
  };

  return (
    <aside
      className={`fixed left-0 top-0 z-40 h-screen border-r border-divider bg-surface transition-all duration-300 flex flex-col ${
        collapsed ? 'w-16' : 'w-64'
      }`}
    >
      {/* Header */}
      <div className="flex h-16 items-center justify-between border-b border-divider px-3">
        {!collapsed && (
          <Link to={tenantPath('/broker')} className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent-soft-foreground ring-1 ring-inset ring-accent/20">
              <ShieldCheck size={18} />
            </span>
            <span className="truncate text-base font-semibold tracking-tight text-foreground">
              {t('sidebar.title')}
            </span>
          </Link>
        )}
        <Button
          isIconOnly
          variant="tertiary"
          size="sm"
          onPress={onToggle}
          className="text-muted"
          aria-label={collapsed ? t('sidebar.expand') : t('sidebar.collapse')}
        >
          {collapsed ? <PanelLeft size={18} /> : <PanelLeftClose size={18} />}
        </Button>
      </div>

      {/* Navigation */}
      <nav aria-label={t('sidebar.nav_label')} className="flex-1 overflow-y-auto px-2 py-3">
        {sections.map((section, idx) => {
          // The narrow icon rail has no headings to press, so it shows every link.
          const isGroup = !collapsed && section.key !== 'overview';
          const open = !isGroup || isSectionOpen(section.key);
          const waiting = isGroup && !open ? waitingIn(section) : 0;
          const listId = `broker-menu-${section.key}`;
          return (
            <div key={section.key} className={idx > 0 ? 'mt-3' : ''}>
              {isGroup && (
                <button
                  type="button"
                  onClick={() => toggleSection(section.key)}
                  aria-expanded={open}
                  aria-controls={open ? listId : undefined}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-semibold text-foreground transition-colors hover:bg-surface-secondary motion-reduce:transition-none"
                >
                  <span className="min-w-0 flex-1 hyphens-auto break-words leading-5">{section.title}</span>
                  {waiting > 0 && (
                    <Chip
                      size="sm"
                      color="danger"
                      variant="tertiary"
                      className="h-5 min-w-[24px] text-xs tabular-nums"
                      aria-label={t('sidebar.section_waiting', { count: waiting })}
                    >
                      {waiting > 99 ? '99+' : String(waiting)}
                    </Chip>
                  )}
                  <ChevronDown
                    size={16}
                    aria-hidden="true"
                    className={`shrink-0 text-muted transition-transform motion-reduce:transition-none ${open ? '' : '-rotate-90'}`}
                  />
                </button>
              )}
              {open && (
                <ul id={listId} className="flex flex-col gap-1">
                  {section.items.map(renderItem)}
                </ul>
              )}
            </div>
          );
        })}
      </nav>

      {/* Footer — Admin panel link for admins */}
      {hasAdminAccess && (
        <div className="border-t border-divider px-2 py-3">
          {collapsed ? (
            <Tooltip content={t('sidebar.full_admin')} placement="right">
              <Link
                to={tenantPath('/admin')}
                className="flex items-center justify-center rounded-lg px-2 py-2 text-muted transition-colors hover:bg-surface-secondary hover:text-foreground"
              >
                <Settings size={18} />
              </Link>
            </Tooltip>
          ) : (
            <Link
              to={tenantPath('/admin')}
              className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted transition-colors hover:bg-surface-secondary hover:text-foreground"
            >
              <Settings size={18} />
              <span>{t('sidebar.full_admin')}</span>
            </Link>
          )}
        </div>
      )}
    </aside>
  );
}

export default BrokerSidebar;
