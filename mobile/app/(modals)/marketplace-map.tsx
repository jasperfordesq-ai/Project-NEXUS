// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useRef, useState } from 'react';
import { Linking, Platform, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, type Href } from 'expo-router';
import * as Location from 'expo-location';
import { Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import MarketplaceItemList from '@/components/marketplace/MarketplaceItemList';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import AccentIcon from '@/components/ui/AccentIcon';
import AppTopBar from '@/components/ui/AppTopBar';
import { Choice, ChoiceStrip } from '@/components/ui/ChoiceStrip';
import ListMessage from '@/components/ui/ListMessage';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import SearchInput from '@/components/ui/SearchInput';
import { withRouteGate } from '@/components/withRouteGate';
import { getNearbyMarketplaceListings } from '@/lib/api/marketplace';
import { useDebounce } from '@/lib/hooks/useDebounce';
import { useTheme } from '@/lib/hooks/useTheme';
import { useMarketplaceCategories } from '@/lib/marketplace/useMarketplaceCategories';
import { useMarketplaceList } from '@/lib/marketplace/useMarketplaceList';
import { firstParam } from '@/lib/navigation/marketplaceParams';

const DISTANCES = [5, 10, 25, 50, 100];
const USUAL_DISTANCE = 25;
/** The most the server gives. It has no second page. */
const LIMIT = 100;

function MarketplaceMapRoute() {
  return (
    <ModalErrorBoundary>
      <MarketplaceMapScreen />
    </ModalErrorBoundary>
  );
}

interface Centre {
  latitude: number;
  longitude: number;
  /** The place typed, 'here' for the member's own position; none for a shared link. */
  from?: { place: string } | 'here';
}
/** The two ways to say where. */
type Way = 'here' | 'place';
/** Why there is no place to measure from. `again` is what Retry repeats. */
interface Problem { message: string; again?: Way; isBlocked?: boolean }

function MarketplaceMapScreen() {
  const params = useLocalSearchParams<{ latitude?: string; longitude?: string; lat?: string; lng?: string; radius?: string }>();
  return (
    <NearMe
      // A second link starts afresh.
      key={JSON.stringify(params)}
      linkedCentre={readCentre(firstParam(params.latitude ?? params.lat), firstParam(params.longitude ?? params.lng))}
      linkedDistance={readDistance(firstParam(params.radius))}
    />
  );
}

function NearMe({ linkedCentre, linkedDistance }: { linkedCentre: Centre | null; linkedDistance: number }) {
  const { t } = useTranslation(['marketplace', 'members', 'exchanges', 'notifications', 'common']);
  const theme = useTheme();
  const { categories } = useMarketplaceCategories();
  const [place, setPlace] = useState('');
  const [centre, setCentre] = useState(linkedCentre);
  const [distance, setDistance] = useState(linkedDistance);
  const [words, setWords] = useState('');
  const query = useDebounce(words, 400).trim();
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [looking, setLooking] = useState<Way | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  // Only the search started last may answer.
  const lastSearch = useRef(0);

  const list = useMarketplaceList(
    JSON.stringify([centre?.latitude, centre?.longitude, distance, query, categoryId]),
    async () => {
      if (!centre) throw new Error('No place to measure from');
      const { data } = await getNearbyMarketplaceListings({
        latitude: centre.latitude, longitude: centre.longitude, radius: distance, limit: LIMIT, q: query, category_id: categoryId,
      });
      return { data };
    },
    { enabled: centre !== null },
  );

  async function look(way: Way) {
    const typed = place.trim();
    if (way === 'place' && !typed) return;
    lastSearch.current += 1;
    const search = lastSearch.current;
    const isWanted = () => search === lastSearch.current;
    setLooking(way);
    setProblem(null);
    try {
      // 🔴 Android looks up nothing, a typed place included, until location is allowed.
      if (way === 'here' || Platform.OS === 'android') {
        const permission = await Location.requestForegroundPermissionsAsync();
        if (!isWanted()) return;
        if (permission.status !== 'granted') {
          setProblem({
            message: t(way === 'here' ? 'map.locationPermissionDenied' : 'map.placeNeedsLocation'),
            again: way,
            // No second system question after a permanent refusal (always so on iOS).
            isBlocked: permission.canAskAgain === false,
          });
          return;
        }
      }
      if (way === 'here') {
        const { coords } = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        if (!isWanted()) return;
        setPlace('');
        setCentre({ latitude: coords.latitude, longitude: coords.longitude, from: 'here' });
        return;
      }
      const [match] = await Location.geocodeAsync(typed);
      if (!isWanted()) return;
      if (match) setCentre({ latitude: match.latitude, longitude: match.longitude, from: { place: typed } });
      else setProblem({ message: t('map.placeNotFound') });
    } catch {
      // The phone's own words ("Geocoder is not running") would help nobody.
      if (isWanted()) setProblem({ message: t(way === 'here' ? 'map.locationLoadFailed' : 'map.placeLookupFailed'), again: way });
    } finally {
      if (isWanted()) setLooking(null);
    }
  }

  const { again } = problem ?? {};
  const wider = DISTANCES.find((option) => option > distance);
  const count = list.items.length;
  const summary = [
    centre?.from === 'here' ? t('map.nearYou') : centre?.from ? t('map.nearPlace', { place: centre.from.place }) : null,
    count === 0 ? null : count >= LIMIT ? t('list.countOrMore', { shown: count }) : t('list.count', { count }),
  ].filter(Boolean).join(' · ');

  const header = (
    <View className="gap-2 pb-2">
      <View className="px-4">
        <HeroButton
          size="sm"
          variant={centre ? 'secondary' : 'primary'}
          testID="marketplace-map-here"
          isDisabled={looking === 'here'}
          accessibilityState={{ busy: looking === 'here' }}
          onPress={() => void look('here')}
          style={{ minHeight: 48 }}
        >
          {centre ? null : <AccentIcon name="navigate-outline" size={16} />}
          <HeroButton.Label>{t('map.useCurrentLocation')}</HeroButton.Label>
        </HeroButton>
      </View>
      {looking ? <View className="items-center py-2" testID="marketplace-map-looking"><Spinner size="sm" /></View> : null}
      {problem ? (
        <View testID="marketplace-map-problem" accessibilityLiveRegion="polite">
          <ListMessage icon="location-outline" iconColor={theme.error} subtitle={problem.message}>
            {problem.isBlocked ? (
              <HeroButton size="sm" variant="primary" onPress={() => void Linking.openSettings()} style={{ minHeight: 48 }}>
                <HeroButton.Label>{t('notifications:permissionCard.openSettings')}</HeroButton.Label>
              </HeroButton>
            ) : again ? (
              <HeroButton size="sm" variant="primary" testID="marketplace-map-again" onPress={() => void look(again)} style={{ minHeight: 48 }}>
                <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>
              </HeroButton>
            ) : null}
          </ListMessage>
        </View>
      ) : null}

      {centre ? (
        <>
          <ChoiceStrip label={t('members:nearby.radiusLabel')}>
            {DISTANCES.map((option) => (
              <Choice
                key={option}
                testID={`marketplace-map-distance-${option}`}
                label={t('members:nearby.radiusOption', { radius: option })}
                selected={option === distance}
                onPress={() => setDistance(option)}
              />
            ))}
          </ChoiceStrip>
          <View className="px-4">
            <SearchInput
              testID="marketplace-map-words"
              value={words}
              onChangeText={setWords}
              placeholder={t('search.placeholder')}
              clearLabel={t('search.clear')}
              returnKeyType="search"
              containerClassName="mb-0"
            />
          </View>
          {categories.length > 0 ? (
            <ChoiceStrip label={t('exchanges:category')}>
              <Choice label={t('filters.allCategories')} selected={categoryId === null} onPress={() => setCategoryId(null)} />
              {categories.map((category) => (
                <Choice
                  key={category.id}
                  testID={`marketplace-map-category-${category.id}`}
                  label={category.name}
                  selected={categoryId === category.id}
                  onPress={() => setCategoryId(category.id)}
                />
              ))}
            </ChoiceStrip>
          ) : null}
          {summary ? (
            <Text testID="marketplace-map-summary" accessibilityLiveRegion="polite" className="px-4 text-sm" style={{ color: theme.textSecondary }}>
              {summary}
            </Text>
          ) : null}
        </>
      ) : null}
    </View>
  );

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      <AppTopBar title={t('map.title')} backLabel={t('common:buttons.back')} fallbackHref={'/(modals)/marketplace' as Href} />
      <View className="px-4 pb-2">
        <SearchInput
          testID="marketplace-map-place"
          value={place}
          onChangeText={setPlace}
          placeholder={t('map.placePlaceholder')}
          clearLabel={t('map.clearPlace')}
          autoCapitalize="words"
          returnKeyType="search"
          onSubmitEditing={() => void look('place')}
          containerClassName="mb-0"
        />
        {place.trim() ? (
          <HeroButton
            size="sm"
            variant="primary"
            className="mt-2"
            testID="marketplace-map-place-search"
            isDisabled={looking === 'place'}
            onPress={() => void look('place')}
            style={{ minHeight: 48 }}
          >
            <HeroButton.Label>{t('map.searchPlace')}</HeroButton.Label>
          </HeroButton>
        ) : null}
      </View>
      <MarketplaceItemList
        testID="marketplace-map-items"
        list={list}
        header={header}
        empty={centre ? (
          <ListMessage icon="location-outline" title={t('map.emptyTitle', { radius: distance })} subtitle={t('map.emptySubtitle')}>
            {wider ? (
              <HeroButton size="sm" variant="secondary" testID="marketplace-map-wider" onPress={() => setDistance(wider)} style={{ minHeight: 48 }}>
                <HeroButton.Label>{t('members:nearby.widen', { radius: wider })}</HeroButton.Label>
              </HeroButton>
            ) : null}
            {query || categoryId !== null ? (
              <HeroButton size="sm" variant="secondary" onPress={() => { setWords(''); setCategoryId(null); }} style={{ minHeight: 48 }}>
                <HeroButton.Label>{t('exchanges:clearFilters')}</HeroButton.Label>
              </HeroButton>
            ) : null}
          </ListMessage>
        ) : looking || problem ? (
          <View />
        ) : (
          <ListMessage icon="location-outline" title={t('map.startTitle')} subtitle={t('map.startSubtitle')} />
        )}
      />
    </SafeAreaView>
  );
}

function readCentre(latitude: string, longitude: string): Centre | null {
  if (!latitude || !longitude) return null;
  const centre = { latitude: Number(latitude), longitude: Number(longitude) };
  return Math.abs(centre.latitude) <= 90 && Math.abs(centre.longitude) <= 180 ? centre : null;
}

/** The smallest distance offered that covers the one in the link. */
function readDistance(radius: string): number {
  const wanted = Number(radius);
  if (!(wanted > 0)) return USUAL_DISTANCE;
  return DISTANCES.find((option) => option >= wanted) ?? DISTANCES[DISTANCES.length - 1]!;
}

export default withRouteGate(MarketplaceMapRoute, 'marketplace-map');
