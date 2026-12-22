// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * PollsPage — the community's polls: open, closed and the member's own, with
 * voting in place and a form to start a new one.
 */

import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import BarChart3 from 'lucide-react/icons/chart-column';
import ChevronUp from 'lucide-react/icons/chevron-up';
import Filter from 'lucide-react/icons/filter';
import Plus from 'lucide-react/icons/plus';
import { useTranslation } from 'react-i18next';
import { EmptyState } from '@/components/feedback';
import { LoadError } from '@/components/feedback/LoadError';
import { PublicPageHero } from '@/components/public/PublicPageHero';
import { PageMeta } from '@/components/seo';
import { Button } from '@/components/ui/Button';
import { GlassCard } from '@/components/ui/GlassCard';
import { CardRowsSkeleton } from '@/components/ui/Skeletons';
import { Tab, Tabs } from '@/components/ui/Tabs';
import { ToggleButton, ToggleButtonGroup } from '@/components/ui/ToggleButtonGroup';
import { useAuth } from '@/contexts';
import { usePageTitle } from '@/hooks';
import { api } from '@/lib/api';
import { logError } from '@/lib/logger';
import { CreatePollForm } from './CreatePollForm';
import { PollCard } from './PollCard';
import { PRIMARY_ACTION } from './pollStyles';
import type { PollTab } from './types';
import { usePollActions } from './usePollActions';
import { usePollsList } from './usePollsList';

const ALL_CATEGORIES = '__all__';
const FILTER_CHIP = 'min-h-11 border border-[var(--border-hover)] bg-theme-elevated text-theme-muted data-[selected=true]:border-transparent data-[selected=true]:bg-gradient-to-r data-[selected=true]:from-accent-strong data-[selected=true]:to-accent-strong-end data-[selected=true]:text-white!';

const EMPTY_DESCRIPTION: Record<PollTab, 'empty.description' | 'empty.description_closed' | 'empty.description_mine'> = {
  open: 'empty.description',
  closed: 'empty.description_closed',
  mine: 'empty.description_mine',
};

export function PollsPage() {
  const { t } = useTranslation('polls');
  usePageTitle(t('page_title'));
  const { isAuthenticated, user } = useAuth();

  const [tab, setTab] = useState<PollTab>('open');
  const [category, setCategory] = useState<string | null>(null);
  const [categories, setCategories] = useState<string[]>([]);
  const list = usePollsList(tab, category);
  const actions = usePollActions({ onChange: list.replacePoll, onRemove: list.removePoll });

  /**
   * `?create=1` opens the create form on arrival. There is no `/polls/create`
   * route, so the Create menu links here with the flag. It is stripped once
   * honoured so a reload does not reopen the form.
   */
  const [searchParams, setSearchParams] = useSearchParams();
  const [showCreate, setShowCreate] = useState(() => searchParams.get('create') === '1');

  useEffect(() => {
    if (searchParams.get('create') !== '1') return;
    setShowCreate(true);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('create');
      return next;
    }, { replace: true });
  }, [searchParams, setSearchParams]);

  const loadCategories = useCallback(async () => {
    try {
      const response = await api.get<string[]>('/v2/polls/categories');
      if (response.success && Array.isArray(response.data)) setCategories(response.data);
    } catch (err) {
      logError('Failed to load poll categories', err);
    }
  }, []);

  useEffect(() => { void loadCategories(); }, [loadCategories]);

  /** Show the new poll: on the open tab, with no category hiding it. */
  const onCreated = () => {
    setShowCreate(false);
    void loadCategories();
    if (tab !== 'closed' && category === null) {
      void list.reload();
      return;
    }
    setCategory(null);
    if (tab === 'closed') setTab('open');
  };

  return (
    <div className="space-y-6">
      <PageMeta title={t('page_meta.title')} noIndex />
      <PublicPageHero
        size="compact"
        title={t('title')}
        description={t('subtitle')}
        icon={<BarChart3 className="h-6 w-6" aria-hidden="true" />}
        accent="amber"
        action={isAuthenticated ? (
          <Button
            className={`min-h-11 ${PRIMARY_ACTION}`}
            startContent={showCreate ? <ChevronUp className="h-4 w-4" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
            onPress={() => setShowCreate((shown) => !shown)}
            aria-expanded={showCreate}
          >
            {showCreate ? t('collapse') : t('expand')}
          </Button>
        ) : undefined}
      />

      {showCreate && isAuthenticated && (
        <CreatePollForm onCreated={onCreated} onCancel={() => setShowCreate(false)} />
      )}

      <GlassCard className="p-2">
        <Tabs
          selectedKey={tab}
          onSelectionChange={(key) => setTab(key as PollTab)}
          variant="secondary"
          aria-label={t('tabs.aria_label')}
          // The list below is shared by every tab, so the panels are empty: they must take no room.
          classNames={{ tabList: 'gap-2', tab: 'min-h-11 px-4 py-2', panel: 'hidden' }}
        >
          <Tab key="open" title={t('tabs.open')} />
          <Tab key="closed" title={t('tabs.closed')} />
          <Tab key="mine" title={t('tabs.mine')} />
        </Tabs>
      </GlassCard>

      {categories.length > 0 && (
        <ToggleButtonGroup
          aria-label={t('category_filter_label')}
          selectionMode="single"
          disallowEmptySelection
          isDetached
          size="sm"
          selectedKeys={new Set([category ?? ALL_CATEGORIES])}
          onSelectionChange={(keys) => {
            const [key] = Array.from(keys);
            setCategory(!key || key === ALL_CATEGORIES ? null : String(key));
          }}
          className="flex flex-wrap gap-2"
        >
          <ToggleButton id={ALL_CATEGORIES} variant="ghost" className={FILTER_CHIP}>
            <Filter className="h-3.5 w-3.5" aria-hidden="true" />
            {t('all_categories')}
          </ToggleButton>
          {categories.map((name) => (
            <ToggleButton key={name} id={name} variant="ghost" className={FILTER_CHIP}>
              {name}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
      )}

      {list.isLoading ? (
        <div className="space-y-4" role="status" aria-label={t('loading')} aria-busy="true">
          {[1, 2, 3].map((row) => <CardRowsSkeleton key={row} />)}
        </div>
      ) : list.hasError ? (
        <LoadError title={t('errors.load_failed')} onRetry={list.reload} />
      ) : list.polls.length === 0 ? (
        <EmptyState
          icon={<BarChart3 className="h-12 w-12" aria-hidden="true" />}
          title={t('empty.title')}
          description={category === null ? t(EMPTY_DESCRIPTION[tab]) : t('empty.description_category', { category })}
          action={isAuthenticated && tab !== 'closed' && !showCreate ? (
            <Button
              className={`min-h-11 ${PRIMARY_ACTION}`}
              startContent={<Plus className="h-4 w-4" aria-hidden="true" />}
              onPress={() => setShowCreate(true)}
            >
              {t('create_poll')}
            </Button>
          ) : undefined}
        />
      ) : (
        <div className="space-y-4">
          {list.polls.map((poll) => (
            <PollCard key={poll.id} poll={poll} currentUserId={user?.id} actions={actions} onChange={list.replacePoll} />
          ))}
          {list.hasMore && (
            <div className="pt-4 text-center">
              <Button
                variant="secondary"
                className="min-h-11 border border-[var(--border-hover)] bg-theme-elevated text-theme-primary"
                onPress={list.loadMore}
                isLoading={list.isLoadingMore}
              >
                {t('load_more')}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default PollsPage;
