// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/** What the feed's poll form sends, keeps and says. Its layout is covered in __tests__. */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getLocalTimeZone, today } from '@internationalized/date';
import { render, screen, userEvent, waitFor } from '@/test/test-utils';

const mocks = vi.hoisted(() => ({
  post: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
  user: { id: 17, first_name: 'Alice', avatar: null },
}));

vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: mocks.post } }));
vi.mock('@/lib/logger', () => ({ logError: vi.fn() }));
vi.mock('@/contexts', () => ({
  useAuth: () => ({ isAuthenticated: true, user: mocks.user }),
  useTenant: () => ({ tenant: { id: 2 }, tenantPath: (path: string) => `/test${path}` }),
  useToast: () => mocks.toast,
}));
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => false }));
vi.mock('../shared/EmojiPicker', () => ({
  EmojiPicker: ({ onSelect }: { onSelect: (emoji: string) => void }) => (
    <button type="button" onClick={() => onSelect('😊')}>Emoji</button>
  ),
}));

import { userScopedStorageKey } from '@/lib/userScopedStorage';
import { PollTab } from './PollTab';

const DRAFT_KEY = userScopedStorageKey('compose-draft-poll', 2, 17);
const isoDay = (days: number) => today(getLocalTimeZone()).add({ days }).toString();

function show(props: Partial<React.ComponentProps<typeof PollTab>> = {}) {
  const onSuccess = vi.fn();
  const onClose = vi.fn();
  render(<PollTab onSuccess={onSuccess} onClose={onClose} groupId={null} templateData={null} {...props} />);
  return { onSuccess, onClose };
}

async function write(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByRole('textbox', { name: /^question/i }), 'Which day?');
  await user.type(screen.getByRole('textbox', { name: 'Option 1' }), 'Tuesday');
  await user.type(screen.getByRole('textbox', { name: 'Option 2' }), 'Friday');
}

const submitButton = () => screen.getByRole('button', { name: 'Create Poll' });

describe('PollTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mocks.post.mockResolvedValue({ success: true, data: { id: 31 } });
  });

  it('sends a poll that ends in two weeks unless the member says otherwise', async () => {
    const user = userEvent.setup();
    const { onSuccess, onClose } = show();
    await write(user);
    await user.click(submitButton());

    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith('poll', 31));
    expect(onClose).toHaveBeenCalled();
    expect(mocks.post).toHaveBeenCalledWith(
      '/v2/polls',
      expect.objectContaining({
        question: 'Which day?',
        options: ['Tuesday', 'Friday'],
        poll_type: 'standard',
        is_anonymous: false,
        expires_at: isoDay(14),
        group_id: undefined,
      }),
      { headers: { 'Idempotency-Key': expect.any(String) } },
    );
  });

  it('sends a ranked, anonymous poll to the group it was written in', async () => {
    const user = userEvent.setup();
    show({ groupId: 8 });
    await write(user);
    await user.click(screen.getByRole('radio', { name: /Ranked Choice/ }));
    await user.click(screen.getByRole('switch', { name: 'Anonymous Voting' }));
    await user.click(submitButton());

    await waitFor(() => expect(mocks.post).toHaveBeenCalled());
    expect(mocks.post.mock.calls[0]?.[1]).toMatchObject({ poll_type: 'ranked', is_anonymous: true, group_id: 8 });
  });

  it('accepts a poll that ends today', async () => {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ question: 'Today?', options: ['Yes', 'No'], endDate: isoDay(0) }));
    const user = userEvent.setup();
    show();
    await user.click(submitButton());

    await waitFor(() => expect(mocks.post).toHaveBeenCalled());
    expect(mocks.post.mock.calls[0]?.[1]).toMatchObject({ expires_at: isoDay(0) });
  });

  it("shows the server's reason for a refusal and keeps what was written", async () => {
    mocks.post.mockResolvedValue({ success: false, code: 'FORBIDDEN', error: 'Join the group first.' });
    const user = userEvent.setup();
    const { onClose } = show();
    await write(user);
    await user.click(submitButton());

    expect(await screen.findByRole('alert')).toHaveTextContent('Join the group first.');
    expect(screen.getByRole('textbox', { name: /^question/i })).toHaveValue('Which day?');
    expect(onClose).not.toHaveBeenCalled();
    expect(submitButton()).toBeEnabled();
  });

  it('opens a draft saved by an earlier version, and replaces an end date that has gone by', async () => {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ question: 'Old draft?', options: ['A', 'B', 'C'] }));
    const user = userEvent.setup();
    show();

    expect(screen.getByRole('textbox', { name: /^question/i })).toHaveValue('Old draft?');
    expect(screen.getByRole('textbox', { name: 'Option 3' })).toHaveValue('C');
    await user.click(submitButton());
    await waitFor(() => expect(mocks.post).toHaveBeenCalled());
    expect(mocks.post.mock.calls[0]?.[1]).toMatchObject({ expires_at: isoDay(14) });
  });

  it('allows ten options', async () => {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ question: 'Many?', options: Array.from({ length: 9 }, (_, i) => `O${i}`) }));
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('button', { name: 'Add Option' }));

    expect(screen.getByRole('textbox', { name: 'Option 10' })).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Add Option' })).not.toBeInTheDocument();
  });

  it('puts a template in the question, and an emoji only while there is room', async () => {
    const user = userEvent.setup();
    show({ templateData: { content: 'x'.repeat(254) } });
    const question = screen.getByRole('textbox', { name: /^question/i });
    expect(question).toHaveValue('x'.repeat(254));

    await user.click(screen.getByRole('button', { name: 'Emoji' }));
    expect(question).toHaveValue('x'.repeat(254));
  });
});
