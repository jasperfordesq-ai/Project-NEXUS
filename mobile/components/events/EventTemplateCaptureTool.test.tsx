// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

const mockShow = jest.fn();
const mockRouterPush = jest.fn();
jest.mock('expo-router', () => ({ router: { push: (...args: unknown[]) => mockRouterPush(...args) } }));
jest.mock('@/components/ui/AppToast', () => ({ useAppToast: () => ({ show: mockShow }) }));
jest.mock('@/lib/hooks/useTenant', () => ({ usePrimaryColor: () => '#006FEE' }));
jest.mock('@/lib/api/eventTemplates', () => ({ previewEventTemplateCapture: jest.fn(), captureEventTemplate: jest.fn() }));

import EventTemplateCaptureTool from './EventTemplateCaptureTool';
import { captureEventTemplate, previewEventTemplateCapture } from '@/lib/api/eventTemplates';
import type { CanonicalEvent } from '@/lib/api/events';

const event = { id: 7 } as CanonicalEvent;

beforeEach(() => jest.clearAllMocks());

describe('EventTemplateCaptureTool', () => {
  const capturePreview = {
    kind: 'capture' as const,
    schema_version: 1,
    source_event_id: 7,
    source_lifecycle_version: 2,
    source_calendar_sequence: 0,
    configuration: {
      title: 'Community Skill Share Workshop',
      description: 'Skill sharing',
      location: 'Community Hall, Main Street',
      max_attendees: 20,
      timezone: 'Europe/Dublin',
      all_day: false,
      is_online: false,
      allow_remote_attendance: false,
    },
    snapshot_hash: 'hash-1',
    copied_fields: ['title', 'description', 'timezone'],
    skipped_fields: ['start_time'],
    checklist: [{ code: 'event_template_check_source_manage', passed: true }],
  };

  it('previews before it captures, and never captures on the first press', async () => {
    (previewEventTemplateCapture as jest.Mock).mockResolvedValue(capturePreview);

    const { getByText, queryByText } = render(<EventTemplateCaptureTool event={event} />);
    fireEvent.press(getByText('Save as template'));

    await waitFor(() => expect(previewEventTemplateCapture).toHaveBeenCalledWith(7));
    expect(captureEventTemplate).not.toHaveBeenCalled();

    await waitFor(() => expect(queryByText(/^3 configuration fields copied · 1 left out$/)).toBeTruthy());
    expect(getByText('Time zone: Europe/Dublin')).toBeTruthy();
    expect(getByText('You still have permission to manage the source event')).toBeTruthy();
  });

  it('serializes rapid template previews before the busy state renders', async () => {
    let resolvePreview!: (value: unknown) => void;
    (previewEventTemplateCapture as jest.Mock).mockImplementationOnce(() => new Promise((resolve) => {
      resolvePreview = resolve;
    }));
    const screen = render(<EventTemplateCaptureTool event={event} />);

    act(() => {
      fireEvent.press(screen.getByText('Save as template'));
      fireEvent.press(screen.getByText('Save as template'));
    });

    expect(previewEventTemplateCapture).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolvePreview(capturePreview);
    });
  });

  it('captures the reviewed snapshot with one idempotency key and opens the library', async () => {
    (previewEventTemplateCapture as jest.Mock).mockResolvedValue(capturePreview);
    (captureEventTemplate as jest.Mock).mockResolvedValue({
      template: { id: 12 },
      changed: true,
      idempotent_replay: false,
    });

    const { getByText } = render(<EventTemplateCaptureTool event={event} />);
    fireEvent.press(getByText('Save as template'));
    await waitFor(() => expect(getByText('Save template')).toBeTruthy());

    fireEvent.press(getByText('Save template'));

    await waitFor(() => expect(captureEventTemplate).toHaveBeenCalledTimes(1));
    const [eventId, idempotencyKey] = (captureEventTemplate as jest.Mock).mock.calls[0];
    expect(eventId).toBe(7);
    expect(typeof idempotencyKey).toBe('string');
    expect(idempotencyKey.length).toBeGreaterThan(8);

    await waitFor(() => expect(mockRouterPush).toHaveBeenCalledWith('/(modals)/event-templates'));
    expect(mockShow).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Template saved',
      description: expect.stringContaining('reusable template'),
      variant: 'success',
    }));
  });

  it('says a replayed capture created nothing new instead of claiming a second template', async () => {
    (previewEventTemplateCapture as jest.Mock).mockResolvedValue(capturePreview);
    (captureEventTemplate as jest.Mock).mockResolvedValue({
      template: { id: 12 },
      changed: false,
      idempotent_replay: true,
    });

    const { getByText } = render(<EventTemplateCaptureTool event={event} />);
    fireEvent.press(getByText('Save as template'));
    await waitFor(() => expect(getByText('Save template')).toBeTruthy());
    fireEvent.press(getByText('Save template'));

    await waitFor(() => expect(mockShow).toHaveBeenCalledWith(expect.objectContaining({
      description: 'This event was already saved as a template.',
    })));
  });

  it('surfaces a failed preview instead of failing silently', async () => {
    (previewEventTemplateCapture as jest.Mock).mockRejectedValue(new Error('boom'));

    const { getByText, queryByText } = render(<EventTemplateCaptureTool event={event} />);
    fireEvent.press(getByText('Save as template'));

    await waitFor(() => expect(mockShow).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Unable to prepare the template',
      description: 'The server could not show what would be saved. Try again.',
      variant: 'danger',
    })));
    expect(queryByText('Save template')).toBeNull();
    expect(captureEventTemplate).not.toHaveBeenCalled();
  });

  it('surfaces a failed capture and leaves the reviewed snapshot on screen to retry', async () => {
    (previewEventTemplateCapture as jest.Mock).mockResolvedValue(capturePreview);
    (captureEventTemplate as jest.Mock).mockRejectedValue(new Error('boom'));

    const { getByText } = render(<EventTemplateCaptureTool event={event} />);
    fireEvent.press(getByText('Save as template'));
    await waitFor(() => expect(getByText('Save template')).toBeTruthy());
    fireEvent.press(getByText('Save template'));

    await waitFor(() => expect(mockShow).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Unable to save the template',
      description: 'The template could not be saved. Try again.',
      variant: 'danger',
    })));
    expect(getByText('Save template')).toBeTruthy();
    expect(mockRouterPush).not.toHaveBeenCalledWith('/(modals)/event-templates');
  });
});
