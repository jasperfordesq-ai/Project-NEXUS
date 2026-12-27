// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { fireEvent, render, waitFor, within } from '@testing-library/react-native';

const mockPush = jest.fn();
const mockShow = jest.fn();
let mockParams: { id?: string } = {};
let mockSignedIn = true;

jest.mock('expo-router', () => ({
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn(), setOptions: jest.fn() }),
  useFocusEffect: jest.fn(),
  router: { push: (...args: unknown[]) => mockPush(...args), replace: jest.fn(), canGoBack: jest.fn(() => false) },
  useLocalSearchParams: () => mockParams,
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('@/components/ModalErrorBoundary', () => ({ children }: { children: React.ReactNode }) => children);
jest.mock('@/components/ui/AppToast', () => ({ useAppToast: () => ({ show: mockShow }) }));
jest.mock('@/components/ui/BottomSheet', () => ({
  __esModule: true,
  default: ({ visible, children }: { visible: boolean; children: React.ReactNode }) => (visible ? children : null),
}));
jest.mock('@/lib/hooks/useTenant', () => ({
  usePrimaryColor: () => '#006FEE',
  useTenant: () => ({ hasFeature: () => true }),
}));
jest.mock('@/lib/hooks/useAuth', () => ({ useAuth: () => ({ isAuthenticated: mockSignedIn, isLoading: false }) }));
jest.mock('@/lib/api/marketplace', () => ({
  MARKETPLACE_APPEAL_MIN_LENGTH: 20,
  MARKETPLACE_APPEAL_MAX_LENGTH: 5000,
  appealMarketplaceReport: jest.fn(),
  getMyMarketplaceReports: jest.fn(),
}));

import MarketplaceReportsRoute from './marketplace-reports';
import { appealMarketplaceReport, getMyMarketplaceReports } from '@/lib/api/marketplace';
import { ApiResponseError } from '@/lib/api/client';

const report = {
  id: 3,
  marketplace_listing_id: 41,
  reason: 'unsafe',
  description: 'The plug is bare',
  status: 'no_action',
  resolved_at: '2026-06-05T12:30:00Z',
  resolution_reason: 'The photo shows a covered plug.',
  action_taken: 'none',
  appeal_text: null,
  can_appeal: true,
  viewer_role: 'reporter',
  listing: { id: 41, title: 'Lamp', status: 'active' },
};
const waiting = { ...report, id: 4, status: 'received', resolved_at: null, resolution_reason: null, action_taken: null, can_appeal: false, listing: null };

describe('MarketplaceReportsRoute', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = {};
    mockSignedIn = true;
    jest.mocked(getMyMarketplaceReports).mockResolvedValue({ data: [report, waiting] } as never);
    jest.mocked(appealMarketplaceReport).mockResolvedValue({ data: {} } as never);
  });

  it('shows where a report stands and what was decided', async () => {
    const ui = render(<MarketplaceReportsRoute />);
    const decided = within(await ui.findByTestId('marketplace-report-3'));

    expect(decided.getByText('Lamp')).toBeTruthy();
    expect(decided.getByText('reports.status.no_action')).toBeTruthy();
    expect(decided.getByText('reports.action.none\nThe photo shows a covered plug.', { normalizer: (text) => text })).toBeTruthy();
    fireEvent.press(decided.getByText('reports.openItem'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/(modals)/marketplace-detail', params: { id: '41' } });

    const open = within(ui.getByTestId('marketplace-report-4'));
    expect(open.getByText('reports.itemGone')).toBeTruthy();
    expect(open.queryByText('reports.appeal')).toBeNull();
    expect(open.queryByText('reports.openItem')).toBeNull();
  });

  it('puts the report a message is about on top', async () => {
    mockParams = { id: '4' };
    const ui = render(<MarketplaceReportsRoute />);
    await ui.findByTestId('marketplace-report-4');
    expect(ui.getAllByTestId(/^marketplace-report-\d+$/).map((card) => card.props.testID)[0]).toBe('marketplace-report-4');
  });

  it('sends an appeal once there is enough to go on', async () => {
    const ui = render(<MarketplaceReportsRoute />);
    fireEvent.press(await ui.findByText('reports.appeal'));

    fireEvent.changeText(ui.getByTestId('marketplace-report-appeal'), 'Too short');
    fireEvent.press(ui.getByText('reports.appealSend'));
    expect(appealMarketplaceReport).not.toHaveBeenCalled();

    fireEvent.changeText(ui.getByTestId('marketplace-report-appeal'), '  The second photo shows the bare wire.  ');
    fireEvent.press(ui.getByText('reports.appealSend'));
    await waitFor(() => expect(appealMarketplaceReport).toHaveBeenCalledWith(3, 'The second photo shows the bare wire.'));
    await waitFor(() => expect(getMyMarketplaceReports).toHaveBeenCalledTimes(2));
    expect(ui.queryByTestId('marketplace-report-appeal')).toBeNull();
  });

  it('keeps the words when an appeal is refused', async () => {
    jest.mocked(appealMarketplaceReport).mockRejectedValue(new ApiResponseError(422, 'Already appealed'));
    const ui = render(<MarketplaceReportsRoute />);
    fireEvent.press(await ui.findByText('reports.appeal'));
    fireEvent.changeText(ui.getByTestId('marketplace-report-appeal'), 'The second photo shows the wire.');
    fireEvent.press(ui.getByText('reports.appealSend'));

    await waitFor(() => expect(mockShow).toHaveBeenCalledWith(expect.objectContaining({ description: 'Already appealed' })));
    expect(ui.getByTestId('marketplace-report-appeal').props.value).toBe('The second photo shows the wire.');
  });

  it('does not say "no reports" when they could not be loaded', async () => {
    jest.mocked(getMyMarketplaceReports).mockRejectedValue(new ApiResponseError(429, 'Slow down'));
    const ui = render(<MarketplaceReportsRoute />);
    expect(await ui.findByTestId('marketplace-reports-error')).toBeTruthy();
    expect(ui.queryByText('reports.empty')).toBeNull();
  });

  it('asks a visitor to sign in', () => {
    mockSignedIn = false;
    const ui = render(<MarketplaceReportsRoute />);
    expect(ui.getByText('reports.signIn')).toBeTruthy();
    expect(getMyMarketplaceReports).not.toHaveBeenCalled();
  });
});
