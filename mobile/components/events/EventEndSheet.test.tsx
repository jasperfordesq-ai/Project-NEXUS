// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

const mockShow = jest.fn();
jest.mock('@/components/ui/AppToast', () => ({ useAppToast: () => ({ show: mockShow }) }));
jest.mock('@/components/ui/BottomSheet', () => ({ visible, children }: { visible: boolean; children: React.ReactNode }) => (visible ? children : null));
jest.mock('@/lib/api/events', () => ({ cancelEvent: jest.fn(), archiveEvent: jest.fn(), getEvent: jest.fn() }));

import EventEndSheet from './EventEndSheet';
import { ApiResponseError } from '@/lib/api/client';
import { archiveEvent, cancelEvent, getEvent, type CanonicalEvent } from '@/lib/api/events';
import { eventsVersion } from '@/lib/events/eventChanges';

const event = { id: 7, title: 'Seed swap', series: { recurrence: null }, schedule: { operational_state: 'scheduled', publication_state: 'published' } } as unknown as CanonicalEvent;
const onClose = jest.fn();
const onDone = jest.fn();
const sheet = (action: 'cancelEvent' | 'archiveEvent' = 'cancelEvent', over: object = {}) => render(<EventEndSheet event={{ ...event, ...over } as CanonicalEvent} action={action} onClose={onClose} onDone={onDone} />);

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(cancelEvent).mockResolvedValue(undefined as never);
  jest.mocked(archiveEvent).mockResolvedValue(undefined as never);
});

describe('EventEndSheet', () => {
  it('asks for a reason before it cancels anything', async () => {
    const screen = sheet();
    fireEvent.press(screen.getByTestId('event-end-confirm'));
    expect(cancelEvent).not.toHaveBeenCalled();

    const before = eventsVersion();
    fireEvent.changeText(screen.getByTestId('event-end-reason'), '  The hall is flooded ');
    fireEvent.press(screen.getByTestId('event-end-confirm'));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(cancelEvent).toHaveBeenCalledWith(7, 'The hall is flooded', expect.any(String));
    expect(onClose).toHaveBeenCalled();
    expect(eventsVersion()).toBe(before + 1);
  });

  it('archives with the same care', async () => {
    const screen = sheet('archiveEvent');
    fireEvent.changeText(screen.getByTestId('event-end-reason'), 'Over');
    fireEvent.press(screen.getByTestId('event-end-confirm'));
    await waitFor(() => expect(archiveEvent).toHaveBeenCalledWith(7, 'Over', expect.any(String)));
    expect(cancelEvent).not.toHaveBeenCalled();
  });

  it('keeps the reason after a failure, and sends the same request again', async () => {
    jest.mocked(cancelEvent).mockRejectedValueOnce(new ApiResponseError(500, 'No'));
    const screen = sheet();
    fireEvent.changeText(screen.getByTestId('event-end-reason'), 'Storm');
    fireEvent.press(screen.getByTestId('event-end-confirm'));
    await waitFor(() => expect(mockShow).toHaveBeenCalledWith(expect.objectContaining({ variant: 'danger' })));
    await act(async () => {});
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.press(screen.getByTestId('event-end-confirm'));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    const [first, second] = jest.mocked(cancelEvent).mock.calls;
    expect(second).toEqual(first);
  });

  it('does not say that it failed when only the reply was lost', async () => {
    jest.mocked(cancelEvent).mockRejectedValueOnce(new ApiResponseError(0, 'Network request failed'));
    jest.mocked(getEvent).mockResolvedValue({ data: { ...event, schedule: { ...event.schedule, operational_state: 'cancelled' } } } as never);
    const screen = sheet();
    fireEvent.changeText(screen.getByTestId('event-end-reason'), 'Storm');
    fireEvent.press(screen.getByTestId('event-end-confirm'));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(mockShow).toHaveBeenCalledWith(expect.objectContaining({ variant: 'success' }));
  });
});
