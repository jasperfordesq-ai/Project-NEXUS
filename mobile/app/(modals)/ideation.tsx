// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';

import ChallengeCard, { ChallengeCardSkeleton } from '@/components/ideation/ChallengeCard';
import { ListAction, ListEnd, ListFailed } from '@/components/ideation/listParts';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import AppTopBar from '@/components/ui/AppTopBar';
import { Choice, ChoiceStrip } from '@/components/ui/ChoiceStrip';
import Door from '@/components/ui/Door';
import ListMessage from '@/components/ui/ListMessage';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import SearchInput from '@/components/ui/SearchInput';
import { withRouteGate } from '@/components/withRouteGate';
import {
  getIdeationCategories,
  getIdeationChallenges,
  getIdeationTags,
  type IdeationChallenge,
  type IdeationStatus,
} from '@/lib/api/ideation';
import { useApi } from '@/lib/hooks/useApi';
import { useAuth } from '@/lib/hooks/useAuth';
import { useDebounce } from '@/lib/hooks/useDebounce';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { onIdeationChange } from '@/lib/ideation/ideationChanges';
import { mayRunChallenges } from '@/lib/ideation/organiser';
import { useIdeationList } from '@/lib/ideation/useIdeationList';

type Stage = 'all' | 'saved' | IdeationStatus;
type Topic = { kind: 'category'; id: number } | { kind: 'tag'; name: string } | null;

const MEMBER_STAGES: Stage[] = ['all', 'open', 'voting', 'evaluating', 'closed', 'saved'];
/** Only organisers are sent these, so only they are offered them. */
const ORGANISER_STAGES: Stage[] = [...MEMBER_STAGES, 'draft', 'archived'];
/** A row of topics, not an index: the search box finds the rest. */
const TAGS_SHOWN = 8;

function IdeationScreen() {
  const { t } = useTranslation(['ideation', 'common']);
  const primary = usePrimaryColor();
  const { user } = useAuth();
  const isOrganiser = mayRunChallenges(user);
  const stages = isOrganiser ? ORGANISER_STAGES : MEMBER_STAGES;

  const link = useLocalSearchParams<{ status?: string; tag?: string; q?: string }>();
  const linkedStage = stages.find((value) => value === link.status) ?? 'all';
  const [stage, setStage] = useState<Stage>(linkedStage);
  const [topic, setTopic] = useState<Topic>(link.tag ? { kind: 'tag', name: link.tag } : null);
  const [search, setSearch] = useState(link.q ?? '');
  const debouncedSearch = useDebounce(search, 400).trim();
  const [pulling, setPulling] = useState(false);

  const { data: categories, refresh: refreshCategories } = useApi(() => getIdeationCategories(), []);
  const { data: tags, refresh: refreshTags } = useApi(() => getIdeationTags(), []);

  const listKey = JSON.stringify([stage, topic, debouncedSearch]);
  const { items, isLoading, isLoadingMore, firstPageError, nextPageError, hasMore, loadMore, refresh, mutateItems } =
    useIdeationList<IdeationChallenge>(listKey, (cursor) => getIdeationChallenges({
      status: stage === 'saved' ? 'all' : stage,
      saved: stage === 'saved',
      search: debouncedSearch,
      categoryId: topic?.kind === 'category' ? topic.id : null,
      tag: topic?.kind === 'tag' ? topic.name : null,
      cursor,
    }));

  useEffect(() => { if (!isLoading) setPulling(false); }, [isLoading]);

  // What was done on a challenge's own page shows here without a reload, so the member keeps their place.
  useEffect(() => onIdeationChange((change) => {
    if (change.type === 'challenges-stale') refresh();
    else if (change.type === 'challenge-deleted') mutateItems((rows) => rows.filter((row) => row.id !== change.id));
    else if (change.type === 'challenge') {
      mutateItems((rows) => rows
        .map((row) => (row.id === change.id ? { ...row, ...change.fields } : row))
        .filter((row) => row.id !== change.id || (stage === 'saved' ? row.is_favorited !== false : stage === 'all' || row.status === stage)));
    }
  }), [mutateItems, refresh, stage]);

  const showAll = useCallback(() => { setStage('all'); setTopic(null); setSearch(''); }, []);

  function renderEmpty() {
    if (isLoading) return <>{[0, 1, 2, 3, 4].map((key) => <ChallengeCardSkeleton key={key} />)}</>;
    if (firstPageError) return <ListFailed title={t('challenges.load_error')} error={firstPageError} onRetry={refresh} />;
    if (stage === 'saved' && !topic && !debouncedSearch) {
      return (
        <ListMessage icon="bookmark-outline" title={t('favorites.empty_title')} subtitle={t('favorites.empty_description')}>
          <ListAction label={t('list.show_all')} onPress={showAll} testID="ideation-show-all" />
        </ListMessage>
      );
    }
    if (stage !== 'all' || topic || debouncedSearch) {
      return (
        <ListMessage icon="search-outline" title={t('list.no_match')} subtitle={t('list.no_match_hint')}>
          <ListAction label={t('list.show_all')} onPress={showAll} testID="ideation-show-all" />
        </ListMessage>
      );
    }
    return (
      <ListMessage icon="bulb-outline" title={t('list.none')} subtitle={isOrganiser ? t('create.subtitle') : t('list.none_hint')}>
        {isOrganiser ? <ListAction label={t('create.title')} onPress={openNew} primary /> : null}
      </ListMessage>
    );
  }

  // The tag a link asked for is offered even when it is not among the popular ones.
  const popular = (tags ?? []).map(({ tag }) => tag).slice(0, TAGS_SHOWN);
  const shownTags = topic?.kind === 'tag' && !popular.includes(topic.name) ? [topic.name, ...popular] : popular;

  return (
    <SafeAreaView testID="ideation-screen" className="flex-1 bg-background" style={{ flex: 1 }}>
      <AppTopBar
        title={t('title')}
        backLabel={t('common:back')}
        fallbackHref="/(tabs)/profile"
        rightAction={isOrganiser ? { accessibilityLabel: t('create.title'), icon: 'add-outline', onPress: openNew } : undefined}
      />
      <View className="px-4 pb-3">
        <SearchInput
          testID="ideation-search"
          value={search}
          onChangeText={setSearch}
          placeholder={t('search.label')}
          accessibilityLabel={t('search.label')}
          clearLabel={t('search.clear')}
          returnKeyType="search"
          containerClassName="mb-0"
        />
      </View>
      <FlatList<IdeationChallenge>
        testID="ideation-scroll"
        data={items}
        keyExtractor={(item) => String(item.id)}
        renderItem={({ item }) => <ChallengeCard challenge={item} />}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshControl={(
          <RefreshControl
            refreshing={pulling}
            onRefresh={() => { setPulling(true); refresh(); refreshCategories(); refreshTags(); }}
            tintColor={primary}
            colors={[primary]}
          />
        )}
        onEndReached={() => { if (!nextPageError) loadMore(); }}
        onEndReachedThreshold={0.3}
        ListHeaderComponent={(
          <View className="gap-3 pb-2">
            <ChoiceStrip label={t('list.stage_label')}>
              {stages.map((value) => (
                <Choice
                  key={value}
                  testID={`ideation-stage-${value}`}
                  label={value === 'saved' ? t('tabs.favorites') : value === 'draft' ? t('status.draft') : t(`tabs.${value}`)}
                  icon={value === 'saved' ? 'bookmark-outline' : undefined}
                  selected={stage === value}
                  onPress={() => setStage(value)}
                />
              ))}
            </ChoiceStrip>
            {(categories?.length ?? 0) + shownTags.length > 0 ? (
              <ChoiceStrip label={t('challenge.category')}>
                {/* Pressing the chosen one again lets it go. */}
                {(categories ?? []).map((category) => {
                  const selected = topic?.kind === 'category' && topic.id === category.id;
                  return (
                    <Choice
                      key={`category-${category.id}`}
                      testID={`ideation-category-${category.id}`}
                      label={category.name}
                      selected={selected}
                      onPress={() => setTopic(selected ? null : { kind: 'category', id: category.id })}
                    />
                  );
                })}
                {shownTags.map((tag) => {
                  const selected = topic?.kind === 'tag' && topic.name === tag;
                  return (
                    <Choice
                      key={`tag-${tag}`}
                      testID={`ideation-tag-${tag}`}
                      label={`#${tag}`}
                      selected={selected}
                      onPress={() => setTopic(selected ? null : { kind: 'tag', name: tag })}
                    />
                  );
                })}
              </ChoiceStrip>
            ) : null}
            <View className="flex-row flex-wrap gap-2 px-4">
              <Door testID="ideation-campaigns" icon="layers-outline" label={t('campaigns.title')} onPress={() => router.push('/(modals)/ideation-campaigns' as Href)} />
              <Door testID="ideation-results" icon="trophy-outline" label={t('outcomes.title')} onPress={() => router.push('/(modals)/ideation-outcomes' as Href)} />
            </View>
            {items.length > 0 && firstPageError ? (
              <View className="px-4"><RefreshFailedNotice error={firstPageError} onRetry={refresh} isRetrying={isLoading} /></View>
            ) : null}
          </View>
        )}
        ListEmptyComponent={renderEmpty()}
        ListFooterComponent={(
          <ListEnd count={items.length} isLoading={isLoading} isLoadingMore={isLoadingMore} hasMore={hasMore} error={nextPageError} onRetry={loadMore} />
        )}
        contentContainerStyle={{ flexGrow: 1, paddingBottom: 24 }}
      />
    </SafeAreaView>
  );
}

function openNew() {
  router.push('/(modals)/new-challenge' as Href);
}

function IdeationRoute() {
  return <ModalErrorBoundary><IdeationScreen /></ModalErrorBoundary>;
}

export default withRouteGate(IdeationRoute, 'ideation');
