// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { act, fireEvent, render } from '@testing-library/react-native';

const mockToast = jest.fn();
const mockConfirm = jest.fn();
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string, values?: Record<string, unknown>) => [key, ...Object.values(values ?? {})].join(' ') }) }));
jest.mock('@/lib/hooks/useTenant', () => ({ usePrimaryColor: () => '#006fee', useTenant: () => ({ tenant: { id: 2 } }) }));
jest.mock('@/components/ui/AppToast', () => ({ useAppToast: () => ({ show: mockToast }) }));
jest.mock('@/components/ui/useConfirm', () => ({ useConfirm: () => ({ confirm: mockConfirm, confirmDialog: null }) }));
jest.mock('@/lib/haptics', () => ({ notificationAsync: jest.fn(), impactAsync: jest.fn(), NotificationFeedbackType: {}, ImpactFeedbackStyle: {} }));
jest.mock('@/lib/groupContentCreationOperation', () => ({
  loadGroupContentCreationOperation: jest.fn().mockResolvedValue(null),
  reserveGroupContentCreationOperation: jest.fn(),
  completeGroupContentCreationOperation: jest.fn(),
  discardGroupContentCreationOperation: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/lib/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 4 } }) }));
jest.mock('@/lib/api/groups', () => ({
  getGroupWikiPages: jest.fn(), getGroupWikiPage: jest.fn(), getGroupWikiRevisions: jest.fn(),
  createGroupWikiPage: jest.fn(), updateGroupWikiPage: jest.fn(), deleteGroupWikiPage: jest.fn(),
}));

import { getGroupWikiPage, getGroupWikiPages, updateGroupWikiPage } from '@/lib/api/groups';

import { GroupWikiPanel } from './GroupWikiPanel';

const page = (id: number, title: string, content: string, over = {}) => ({
  id, title, slug: `page-${id}`, content, parent_id: null, sort_order: 0, is_published: true, created_by: 4, last_edited_by: null,
  author: { id: 4, name: 'Alex' }, updated_at: '2026-06-01T00:00:00Z', ...over,
});

async function show(pages: ReturnType<typeof page>[], canManage = false) {
  jest.mocked(getGroupWikiPages).mockResolvedValue({ data: pages } as never);
  jest.mocked(getGroupWikiPage).mockImplementation(async (_group, slug) => ({ data: pages.find((item) => item.slug === slug) }) as never);
  const screen = render(<GroupWikiPanel groupId={7} canView canEdit canManage={canManage} onAuthorityLost={jest.fn()} />);
  await act(async () => {});
  return screen;
}

beforeEach(() => jest.clearAllMocks());

it('starts every edit from the page on screen, never from the page looked at before', async () => {
  const screen = await show([page(1, 'Compost', 'About compost.'), page(2, 'Watering', 'About watering.')]);
  fireEvent.press(screen.getByText('detail.wiki.edit'));
  fireEvent.changeText(screen.getByDisplayValue('About compost.'), 'Half a thought');
  await act(async () => { fireEvent.press(screen.getByTestId('group-wiki-page-2')); });
  fireEvent.press(screen.getByText('detail.wiki.edit'));
  expect(screen.getByDisplayValue('About watering.')).toBeTruthy();
  fireEvent.press(screen.getByText('common:buttons.cancel'));
  fireEvent.press(screen.getByText('detail.wiki.edit'));
  jest.mocked(updateGroupWikiPage).mockResolvedValue({ data: page(2, 'Watering', 'About watering.') } as never);
  await act(async () => { fireEvent.press(screen.getByText('detail.wiki.save')); });
  expect(updateGroupWikiPage).toHaveBeenCalledWith(7, 2, expect.objectContaining({ content: 'About watering.' }));
});

it.each([
  ['the writer', { created_by: 4 }, false, true],
  ['the last editor', { created_by: 9, last_edited_by: 4 }, false, true],
  ['another member', { created_by: 9, last_edited_by: 8 }, false, false],
  ['an organiser', { created_by: 9, last_edited_by: 8 }, true, true],
  ['a member of an older server that names no writer', { created_by: undefined }, false, true],
])('offers Edit to %s: %s, organiser %s, shown %s', async (_who, over, canManage, shown) => {
  const screen = await show([page(1, 'Compost', 'About compost.', over)], canManage);
  expect(Boolean(screen.queryByText('detail.wiki.edit'))).toBe(shown);
  expect(Boolean(screen.queryByText('detail.wiki.revisions'))).toBe(shown);
});

it('keeps the paragraphs of a page, and says which page is open', async () => {
  const screen = await show([page(1, 'Compost', '<h2>Bins</h2><p>Use a lid.</p>', { is_published: false }), page(2, 'Watering', 'Evening.')]);
  expect(screen.getByText(/Use a lid\./).props.children).toMatch(/Bins\n+Use a lid\./);
  const row = screen.getByTestId('group-wiki-page-1');
  expect(row.props.accessibilityLabel).toMatch(/^Compost\. detail\.wiki\.draft\. Alex/);
  expect(row.props.accessibilityState).toMatchObject({ selected: true });
  expect(screen.getByTestId('group-wiki-page-2').props.accessibilityState).toMatchObject({ selected: false });
});

it('shows the latest page on a pull', async () => {
  const screen = await show([page(1, 'Compost', 'Old words.')]);
  jest.mocked(getGroupWikiPage).mockResolvedValue({ data: page(1, 'Compost', 'New words.') } as never);
  await act(async () => { screen.rerender(<GroupWikiPanel groupId={7} canView canEdit canManage={false} onAuthorityLost={jest.fn()} refreshToken={1} />); });
  expect(getGroupWikiPages).toHaveBeenCalledTimes(2);
  expect(screen.getByText('New words.')).toBeTruthy();
});

it('never throws away an edit on a pull', async () => {
  const screen = await show([page(1, 'Compost', 'Old words.')]);
  fireEvent.press(screen.getByText('detail.wiki.edit'));
  fireEvent.changeText(screen.getByDisplayValue('Old words.'), 'Half a thought');
  await act(async () => { screen.rerender(<GroupWikiPanel groupId={7} canView canEdit canManage={false} onAuthorityLost={jest.fn()} refreshToken={1} />); });
  expect(screen.getByDisplayValue('Half a thought')).toBeTruthy();
  expect(getGroupWikiPage).toHaveBeenCalledTimes(1);
});

const pulled = (token: number) => <GroupWikiPanel groupId={7} canView canEdit canManage={false} onAuthorityLost={jest.fn()} refreshToken={token} />;

it('opens the page tapped during a refresh', async () => {
  const pages = [page(1, 'Compost', 'About compost.'), page(2, 'Watering', 'About watering.')];
  const screen = await show(pages);
  let answerList: (value: unknown) => void = () => undefined;
  jest.mocked(getGroupWikiPages).mockReturnValueOnce(new Promise((resolve) => { answerList = resolve; }) as never);
  let answerPage: (value: unknown) => void = () => undefined;
  jest.mocked(getGroupWikiPage).mockReturnValueOnce(new Promise((resolve) => { answerPage = resolve; }) as never);
  await act(async () => { screen.rerender(pulled(1)); });
  await act(async () => { fireEvent.press(screen.getByTestId('group-wiki-page-2')); });
  await act(async () => { answerList({ data: pages }); });
  await act(async () => { answerPage({ data: pages[1] }); });
  expect(screen.getByText('About watering.')).toBeTruthy();
});

it('keeps a half-written edit when someone else has deleted the page', async () => {
  const screen = await show([page(1, 'Compost', 'Old words.')]);
  fireEvent.press(screen.getByText('detail.wiki.edit'));
  fireEvent.changeText(screen.getByDisplayValue('Old words.'), 'Half a thought');
  jest.mocked(getGroupWikiPages).mockResolvedValue({ data: [] } as never);
  await act(async () => { screen.rerender(pulled(1)); });
  expect(screen.getByDisplayValue('Half a thought')).toBeTruthy();
});
