// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { FlatList } from 'react-native';
import { fireEvent, render, waitFor, act } from '@testing-library/react-native';

const mockUseApi = jest.fn();
const mockCreateSavedCollection = jest.fn();
const mockGetMember = jest.fn();
let mockRouteParams: Record<string, string> = {};

jest.mock('expo-router', () => ({
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn(), isFocused: () => true, setOptions: jest.fn() }),
  useFocusEffect: jest.fn(),
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: jest.fn(() => false) },
  useLocalSearchParams: () => mockRouteParams,
}));

jest.mock('@/lib/hooks/useApi', () => ({
  useApi: (...args: unknown[]) => mockUseApi(...args),
}));

jest.mock('@/lib/hooks/useTenant', () => ({
  useTenant: () => ({ tenant: { slug: 'hour-timebank' }, hasFeature: () => true, hasModule: () => true }),
  usePrimaryColor: () => '#6366f1',
}));

jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({
    text: '#111827',
    textSecondary: '#4b5563',
    textMuted: '#6b7280',
    error: '#ef4444',
  }),
}));

jest.mock('@expo/vector-icons', () => ({
  Ionicons: 'View',
}));

jest.mock('@/components/ModalErrorBoundary', () => ({ children }: { children: React.ReactNode }) => children);
jest.mock('@/components/ui/AppTopBar', () => {
  const { Text } = require('react-native');
  return function MockAppTopBar({ title, onBack }: { title: string; onBack?: () => void }) {
    return <Text testID="top-bar" onPress={onBack}>{title}</Text>;
  };
});
jest.mock('@/components/ui/ConfirmDialog', () => {
  const { Text } = require('react-native');
  return ({ visible, confirmLabel, onConfirm }: { visible: boolean; confirmLabel: string; onConfirm: () => void }) => (
    visible ? <Text onPress={onConfirm}>{confirmLabel}</Text> : null
  );
});
jest.mock('@/components/ui/LoadingSpinner', () => () => null);
// Stable references so screens that put `show` in a useCallback/useEffect
// dependency array don't re-run their effects on every render.
jest.mock('@/components/ui/AppToast', () => {
  const show = jest.fn();
  const hide = jest.fn();
  return { useAppToast: () => ({ show, hide, isToastVisible: false }) };
});
jest.mock('@/components/ui/Toggle', () => {
  const { Text } = require('react-native');
  return function MockToggle({ label }: { label?: string }) {
    return label ? <Text>{label}</Text> : null;
  };
});

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      const map: Record<string, string> = {
        'common:back': 'Back',
        'common:buttons.retry': 'Retry',
        'collections.myTitle': 'My collections',
        'collections.mySubtitle': 'Organise saved items into reusable collections.',
        'collections.publicTitle': 'Public collections',
        'collections.publicTitleFor': `${String(opts?.name ?? '')}'s public collections`,
        'collections.publicSubtitle': 'Browse collections this member has shared publicly.',
        'collections.create': 'Create collection',
        'collections.closeCreate': 'Close create form',
        'collections.createTitle': 'Create collection',
        'collections.name': 'Name',
        'collections.namePlaceholder': 'Weekend projects',
        'collections.description': 'Description',
        'collections.descriptionPlaceholder': 'Optional note',
        'collections.makePublic': 'Make public',
        'collections.public': 'Public',
        'collections.private': 'Private',
        'collections.itemsCount': `${String(opts?.count ?? 0)} items`,
        'collections.emptyMineTitle': 'No collections yet',
        'collections.emptyMineSubtitle': 'Create a collection to organise saved items.',
        'collections.errorTitle': 'Could not load collections',
        'collections.nameRequired': 'Add a collection name.',
        'collections.createFailed': 'Could not create that collection.',
      };
      return map[key] ?? key;
    },
  }),
}));

jest.mock('@/lib/api/savedCollections', () => ({
  getMySavedCollections: jest.fn(),
  getPublicSavedCollections: jest.fn(),
  getSavedCollectionItems: jest.fn(),
  removeSavedItem: jest.fn(),
  createSavedCollection: (...args: unknown[]) => mockCreateSavedCollection(...args),
}));

jest.mock('@/lib/api/members', () => ({
  getMember: (...args: unknown[]) => mockGetMember(...args),
}));

import { router } from 'expo-router';
import { getMySavedCollections, getSavedCollectionItems, removeSavedItem } from '@/lib/api/savedCollections';
import ProfileCollectionsScreen from './profile-collections';

beforeEach(() => {
  jest.clearAllMocks();
  mockRouteParams = {};
  mockGetMember.mockReset().mockReturnValue(new Promise(() => {}));
  mockCreateSavedCollection.mockResolvedValue({ data: { id: 2, name: 'New set' } });
  mockUseApi.mockImplementation((_fetchFn: unknown, _deps: unknown[], options?: { enabled?: boolean }) => {
    if (options?.enabled === false) {
      return { data: null, isLoading: false, error: null, refresh: jest.fn() };
    }
    return {
      data: {
        data: [
          {
            id: 1,
            name: 'Weekend projects',
            description: 'Things to revisit later',
            color: '#6366f1',
            items_count: 2,
            is_public: true,
          },
        ],
      },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    };
  });
});

describe('ProfileCollectionsScreen', () => {
  it('renders saved collection cards and opens the create form', async () => {
    const { findByText, getAllByText, getByPlaceholderText, getByTestId } = render(<ProfileCollectionsScreen />);

    expect(await findByText('Weekend projects')).toBeTruthy();

    fireEvent.press(getAllByText('Create collection')[0]);

    expect(getByPlaceholderText('Weekend projects')).toBeTruthy();
    expect(getByPlaceholderText('Optional note')).toBeTruthy();
    expect(getByTestId('saved-collection-name')).toBeTruthy();
    expect(getByTestId('saved-collection-description')).toBeTruthy();
    expect(getByTestId('create-saved-collection-submit')).toBeTruthy();
  });

  it('submits new collections and opens the saved result', async () => {
    const { getAllByText, getByPlaceholderText } = render(<ProfileCollectionsScreen />);

    fireEvent.press(getAllByText('Create collection')[0]);
    fireEvent.changeText(getByPlaceholderText('Weekend projects'), 'Training links');
    fireEvent.changeText(getByPlaceholderText('Optional note'), 'Things to read later');
    fireEvent.press(getAllByText('Create collection').at(-1)!);

    await waitFor(() => {
      expect(mockCreateSavedCollection).toHaveBeenCalledWith({
        name: 'Training links',
        description: 'Things to read later',
        is_public: false,
      });
    });
    await waitFor(() => expect(getAllByText('New set')).toHaveLength(2));
  });

  it('creates one collection when Create is pressed twice in the same frame', async () => {
    let finish!: (value: unknown) => void;
    mockCreateSavedCollection.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const { getAllByText, getByPlaceholderText } = render(<ProfileCollectionsScreen />);
    fireEvent.press(getAllByText('Create collection')[0]);
    fireEvent.changeText(getByPlaceholderText('Weekend projects'), 'Training links');
    const create = getAllByText('Create collection').at(-1)!;
    act(() => { fireEvent.press(create); fireEvent.press(create); });
    expect(mockCreateSavedCollection).toHaveBeenCalledTimes(1);
    await act(async () => { finish({ data: { id: 1 } }); });
  });

  describe('an open collection', () => {
    const saved = (id: number, item_type: string) => ({ id, item_type, item_id: 40 + id, note: null, saved_at: '2026-12-01T10:00:00Z', preview: { title: `Saved ${item_type}` } });
    const refreshList = jest.fn();

    beforeEach(() => {
      jest.mocked(removeSavedItem).mockReset().mockResolvedValue({} as never);
      const list = { data: [{ id: 1, name: 'Weekend projects', color: '#6366f1', items_count: 2, is_public: true }] };
      const contents = { data: { items: [saved(1, 'listing'), saved(2, 'article')] }, meta: { last_page: 1 } };
      const nothing = { data: null, isLoading: false, error: null, refresh: jest.fn() };
      mockUseApi.mockImplementation((_fetchFn: unknown, deps: unknown[], options?: { enabled?: boolean }) => (
        options?.enabled === false ? nothing : { ...nothing, data: deps[0] === 1 ? contents : list, refresh: refreshList }
      ));
    });

    it('removes an item once the question is answered', async () => {
      const screen = render(<ProfileCollectionsScreen />);
      fireEvent.press(screen.getByText('Weekend projects'));
      fireEvent.press(screen.getAllByText('collections.removeItem')[0]);
      expect(removeSavedItem).not.toHaveBeenCalled();
      await act(async () => { fireEvent.press(screen.getByText('collections.remove')); });
      expect(removeSavedItem).toHaveBeenCalledWith(1);
      expect(screen.queryByText('Saved listing')).toBeNull();
      expect(screen.getByText('1 items')).toBeTruthy();
    });

    describe('with more items than one page holds', () => {
      let stored: number[];
      beforeEach(() => {
        stored = Array.from({ length: 50 }, (_, index) => index + 1);
        mockUseApi.mockImplementation((...args: unknown[]) => jest.requireActual('@/lib/hooks/useApi').useApi(...args));
        jest.mocked(getMySavedCollections).mockReset().mockResolvedValue({ data: [{ id: 1, name: 'Weekend projects', color: '#6366f1', items_count: 50, is_public: true }] } as never);
        jest.mocked(getSavedCollectionItems).mockReset().mockImplementation(async (_id, page = 1, size = 20) => ({
          data: { items: stored.slice((page - 1) * size, page * size).map((id) => saved(id, 'listing')) },
          meta: { current_page: page, last_page: Math.ceil(stored.length / size) },
        }) as never);
        jest.mocked(removeSavedItem).mockImplementation(async (id) => { stored = stored.filter((one) => one !== id); });
      });

      const settle = () => act(async () => {});
      const rows = (screen: ReturnType<typeof render>) => (screen.UNSAFE_getByType(FlatList).props.data as { id: number }[]).map((item) => item.id);
      async function openIt() {
        const screen = render(<ProfileCollectionsScreen />);
        await settle();
        await act(async () => { fireEvent.press(screen.getByText('Weekend projects')); });
        return screen;
      }
      const more = async (screen: ReturnType<typeof render>) => { await act(async () => { fireEvent.press(screen.getByText('collections.loadMoreItems')); }); };
      async function remove(screen: ReturnType<typeof render>, index: number) {
        fireEvent.press(screen.getAllByText('collections.removeItem')[index]);
        await act(async () => { fireEvent.press(screen.getByText('collections.remove')); });
      }

      it('adds each page once', async () => {
        const screen = await openIt();
        await more(screen);
        expect(rows(screen)).toEqual(stored.slice(0, 40));
      });

      it('misses nothing after a removal', async () => {
        const screen = await openIt();
        await more(screen);
        await remove(screen, 2);
        expect(getMySavedCollections).toHaveBeenCalledTimes(2);
        await more(screen);
        await more(screen);
        expect(rows(screen)).toEqual(stored);
        expect(stored).toHaveLength(49);
      });

      it('shows nothing twice when more is loaded while a slow removal is on its way', async () => {
        let finish!: () => void;
        jest.mocked(removeSavedItem).mockImplementationOnce((id) => new Promise<void>((resolve) => { finish = () => { stored = stored.filter((one) => one !== id); resolve(); }; }));
        const screen = await openIt();
        await remove(screen, 2);
        await more(screen);
        await act(async () => { finish(); });
        await more(screen);
        await more(screen);
        expect(rows(screen)).toEqual(stored);
      });

      it('brings back neither of two items removed one after the other', async () => {
        const finish: (() => void)[] = [];
        jest.mocked(removeSavedItem).mockImplementation((id) => new Promise<void>((resolve) => { finish.push(() => { stored = stored.filter((one) => one !== id); resolve(); }); }));
        const screen = await openIt();
        await more(screen);
        await remove(screen, 0);
        await remove(screen, 1);
        await act(async () => { finish[0](); });
        await act(async () => { finish[1](); });
        expect(rows(screen)).toEqual(stored.slice(0, 20));
      });
    });

    it('offers Open only where the app has somewhere to go', () => {
      const screen = render(<ProfileCollectionsScreen />);
      fireEvent.press(screen.getByText('Weekend projects'));
      expect(screen.getByText('Saved article')).toBeTruthy();
      expect(screen.getAllByText('collections.openItem')).toHaveLength(1);
      fireEvent.press(screen.getByText('collections.openItem'));
      expect(router.push).toHaveBeenCalledWith({ pathname: '/(modals)/exchange-detail', params: { id: '41' } });
    });

    it('can be left again when a link opened it', () => {
      mockRouteParams = { collectionId: '1' };
      const screen = render(<ProfileCollectionsScreen />);
      expect(screen.getByText('Saved listing')).toBeTruthy();
      fireEvent.press(screen.getByTestId('top-bar'));
      expect(screen.queryByText('Saved listing')).toBeNull();
      expect(screen.getByText('Weekend projects')).toBeTruthy();
    });
  });

  describe('F-198: public collections are named only from the server', () => {
    it('never shows the name carried in the link', () => {
      mockRouteParams = { userId: '7', scope: 'public', name: 'Community Coordinator' };
      const screen = render(<ProfileCollectionsScreen />);
      expect(screen.getAllByText('Public collections').length).toBeGreaterThan(0);
      expect(screen.queryByText(/Community Coordinator/)).toBeNull();
      expect(mockGetMember).toHaveBeenCalledWith(7);
    });

    it('uses the owner name the server returns', async () => {
      mockRouteParams = { userId: '7', scope: 'public', name: 'Community Coordinator' };
      mockGetMember.mockResolvedValue({ data: { id: 7, name: 'Priya Shah', first_name: 'Priya' } });
      const screen = render(<ProfileCollectionsScreen />);
      expect(await screen.findByText("Priya Shah's public collections")).toBeTruthy();
      expect(screen.queryByText(/Community Coordinator/)).toBeNull();
    });

    it('does not look anyone up for the signed-in member\'s own collections', () => {
      mockRouteParams = { name: 'Community Coordinator' };
      const screen = render(<ProfileCollectionsScreen />);
      expect(screen.getAllByText('My collections').length).toBeGreaterThan(0);
      expect(mockGetMember).not.toHaveBeenCalled();
    });
  });
});
