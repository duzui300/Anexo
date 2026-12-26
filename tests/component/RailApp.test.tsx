import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RailApp } from '@/app/rail/App';
import type { JumpOutcome } from '@/app/rail/jump';
import { setLocale } from '@/i18n';
import type { StoredPendingJump } from '@/platform/handoffs';
import { resetUiStore, seedDbStore } from '../helpers/test-harness';

const mocks = vi.hoisted(() => ({
  conversationId: 'conv-target' as string | null,
  detailEnabledCalls: [] as boolean[],
  jumpToMessage: vi.fn(
    async (_target?: unknown, _options?: unknown): Promise<JumpOutcome> => 'found',
  ),
  getPendingJump: vi.fn(async (_id: string): Promise<StoredPendingJump | null> => null),
  clearPendingJump: vi.fn(async () => {}),
}));

vi.mock('@/chatgpt/use-current-conversation', () => ({
  useCurrentConversationId: () => mocks.conversationId,
}));

vi.mock('@/features/conversations/hooks', () => ({
  useConversationDetail: (_id: string | null, enabled = true) => {
    mocks.detailEnabledCalls.push(enabled);
    return {
      data: enabled
        ? {
            id: mocks.conversationId,
            title: 'Target Chat',
            messages: [],
            createTime: null,
            updateTime: null,
          }
        : undefined,
      isLoading: false,
      error: null,
    };
  },
}));

vi.mock('@/stores/actions', () => ({
  dispatchAndCommit: vi.fn(async () => {}),
  updateSettings: vi.fn(async () => {}),
}));

vi.mock('@/app/rail/jump', () => ({
  jumpToMessage: (target: unknown, options?: unknown) => mocks.jumpToMessage(target, options),
}));

vi.mock('@/app/rail/pending-jump', () => ({
  setPendingJump: vi.fn(async () => {}),
  getPendingJump: (id: string) => mocks.getPendingJump(id),
  clearPendingJump: () => mocks.clearPendingJump(),
  takePendingJump: vi.fn(async () => null),
}));

vi.mock('wxt/browser', async () => {
  const { createBrowserMock } = await import('../helpers/test-harness');
  return { browser: createBrowserMock() };
});

describe('RailApp cross-chat pending jump orchestration', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    mocks.conversationId = 'conv-target';
    mocks.detailEnabledCalls = [];
    mocks.jumpToMessage.mockReset().mockResolvedValue('found');
    mocks.getPendingJump.mockReset().mockResolvedValue(null);
    mocks.clearPendingJump.mockReset().mockResolvedValue(undefined);
    setLocale('en');
    resetUiStore();
    seedDbStore((db) => {
      db.settings.ui.railOpen = false;
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    host.remove();
  });

  it('executes pending jumps even when railOpen is false and clears the handoff only after resolution', async () => {
    let resolveJump!: (outcome: JumpOutcome) => void;
    mocks.getPendingJump.mockResolvedValueOnce({
      conversationId: 'conv-target',
      messageId: 'msg-42',
      messageIndex: 3,
      preview: 'Saved answer',
      role: 'assistant',
      at: 1_700_000_000_000,
    });
    mocks.jumpToMessage.mockImplementationOnce(
      () =>
        new Promise<JumpOutcome>((resolve) => {
          resolveJump = resolve;
        }),
    );

    render(<RailApp host={host} />);

    await waitFor(() => {
      expect(mocks.getPendingJump).toHaveBeenCalledWith('conv-target');
      expect(mocks.jumpToMessage).toHaveBeenCalledWith(
        {
          messageId: 'msg-42',
          index: 3,
          total: 4,
          preview: 'Saved answer',
          role: 'assistant',
        },
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });

    // Handoff must remain stored while the jump is still in flight.
    expect(mocks.clearPendingJump).not.toHaveBeenCalled();

    await act(async () => {
      resolveJump('found');
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(mocks.clearPendingJump).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps the pending jump intact when unmounted before completion', async () => {
    let resolveJump!: (outcome: JumpOutcome) => void;
    mocks.getPendingJump.mockResolvedValueOnce({
      conversationId: 'conv-target',
      messageId: 'msg-42',
      messageIndex: 1,
      preview: 'Pending answer',
      role: 'assistant',
      at: 1_700_000_000_000,
    });
    mocks.jumpToMessage.mockImplementationOnce(
      () =>
        new Promise<JumpOutcome>((resolve) => {
          resolveJump = resolve;
        }),
    );

    const { unmount } = render(<RailApp host={host} />);
    await waitFor(() => {
      expect(mocks.jumpToMessage).toHaveBeenCalledTimes(1);
    });

    unmount();
    await act(async () => {
      resolveJump('superseded');
      await Promise.resolve();
    });

    expect(mocks.clearPendingJump).not.toHaveBeenCalled();
  });

  it('shows a dismissible localized notice when a closed-rail cross-chat jump fails', async () => {
    mocks.getPendingJump.mockResolvedValueOnce({
      conversationId: 'conv-target',
      messageId: 'msg-missing',
      messageIndex: 2,
      preview: 'Deleted message',
      role: 'assistant',
      at: 1_700_000_000_000,
    });
    mocks.jumpToMessage.mockResolvedValueOnce('not_found');

    render(<RailApp host={host} />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not locate that message in this conversation.');
    expect(mocks.clearPendingJump).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
