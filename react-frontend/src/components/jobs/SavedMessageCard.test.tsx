// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const { toast, confirm } = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() }, confirm: vi.fn() }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/contexts', () => ({ useToast: () => toast }));
vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), put: vi.fn() } }));
vi.mock('@/lib/logger', () => ({ logError: vi.fn() }));
vi.mock('@/components/ui/ConfirmDialog', () => ({ useConfirm: () => confirm }));

import { api } from '@/lib/api';
import { SavedMessageCard } from './SavedMessageCard';

const show = async (text: string | null) => {
  vi.mocked(api.get).mockResolvedValue({ success: true, data: { profile: text ? { cover_text: text } : null } } as never);
  const view = render(<SavedMessageCard />);
  await waitFor(() => expect(api.get).toHaveBeenCalled());
  return view;
};

describe('SavedMessageCard', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('shows nothing when nothing is kept', async () => {
    const { container } = await show(null);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the kept message and deletes it only after asking', async () => {
    await show('My usual letter.');
    expect(await screen.findByText('My usual letter.')).toBeInTheDocument();
    confirm.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByText('saved_profile.delete'));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(api.put).not.toHaveBeenCalled();

    confirm.mockResolvedValue(true);
    vi.mocked(api.put).mockResolvedValueOnce({ success: false, error: 'x' } as never);
    fireEvent.click(screen.getByText('saved_profile.delete'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('saved_profile.delete_failed'));
    expect(screen.getByText('My usual letter.')).toBeInTheDocument();

    vi.mocked(api.put).mockResolvedValueOnce({ success: true } as never);
    fireEvent.click(screen.getByText('saved_profile.delete'));
    await waitFor(() => expect(screen.queryByText('My usual letter.')).toBeNull());
    expect(api.put).toHaveBeenLastCalledWith('/v2/jobs/saved-profile', { headline: '', cover_text: '' });
    expect(toast.success).toHaveBeenCalledWith('saved_profile.deleted');
  });
});
