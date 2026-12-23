import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatGptApiError } from '@/chatgpt/client';
import { useBulkConversationActions } from '@/features/conversations/use-bulk-conversation-actions';

const mocks = vi.hoisted(() => ({
  dispatchAndCommit: vi.fn(async (_command: unknown) => {}),
}));

vi.mock('@/stores/actions', () => ({
  dispatchAndCommit: (command: unknown) => mocks.dispatchAndCommit(command),
}));

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  mocks.dispatchAndCommit.mockReset();
  mocks.dispatchAndCommit.mockResolvedValue(undefined);
});

describe('useBulkConversationActions', () => {
  it('supports autoEnterSelection, delete confirmation reset on selection change, and exitOnComplete', async () => {
    const patchConversation = vi.fn(async () => {});
    const deleteConversation = vi.fn(async () => {});

    const { result } = renderHook(() =>
      useBulkConversationActions({
        enabled: true,
        autoEnterSelection: true,
        exitOnComplete: true,
        patchConversation,
        deleteConversation,
      }),
    );

    expect(result.current.selecting).toBe(false);

    act(() => {
      result.current.toggleSelected('c1', true);
    });
    expect(result.current.selecting).toBe(true);
    expect([...result.current.selectedIds]).toEqual(['c1']);

    act(() => {
      result.current.bulkDelete();
    });
    expect(result.current.bulkConfirm).toBe(true);
    expect(deleteConversation).not.toHaveBeenCalled();

    act(() => {
      result.current.toggleSelected('c2', true);
    });
    expect(result.current.bulkConfirm).toBe(false);

    act(() => {
      result.current.bulkDelete();
    });
    expect(result.current.bulkConfirm).toBe(true);

    act(() => {
      result.current.bulkDelete();
    });

    await waitFor(() => {
      expect(result.current.selecting).toBe(false);
    });
    expect(deleteConversation).toHaveBeenCalledTimes(2);
    expect(result.current.selectedIds.size).toBe(0);
    expect(result.current.bulkProgress).toBeNull();
  });

  it('retains failed ids on partial failure, retries failed ids, and keeps selection mode when exitOnComplete is false', async () => {
    let failSecond = true;
    const patchConversation = vi.fn(async ({ id }: { id: string }) => {
      if (id === 'c2' && failSecond) {
        failSecond = false;
        throw new Error('transient');
      }
    });
    const deleteConversation = vi.fn(async () => {});

    const { result } = renderHook(() =>
      useBulkConversationActions({
        enabled: true,
        autoEnterSelection: false,
        exitOnComplete: false,
        patchConversation,
        deleteConversation,
      }),
    );

    act(() => {
      result.current.toggleSelectMode();
      result.current.toggleSelected('c1', true);
      result.current.toggleSelected('c2', true);
    });
    expect(result.current.selecting).toBe(true);

    act(() => {
      result.current.bulkStar(true);
    });

    await waitFor(() => {
      expect(result.current.bulkProgress?.status).toBe('completed');
      expect(result.current.bulkProgress?.failedIds).toEqual(['c2']);
    });
    expect([...result.current.selectedIds]).toEqual(['c2']);

    act(() => {
      result.current.retryBulkFailed();
    });

    await waitFor(() => {
      expect(result.current.bulkProgress).toBeNull();
    });
    expect(result.current.selecting).toBe(true);
    expect(result.current.selectedIds.size).toBe(0);
    expect(patchConversation).toHaveBeenCalledTimes(3);
  });

  it('pauses on 429 and resumes via resumeBulk, and stops via stopBulk', async () => {
    let rateLimitOnce = true;
    const gate = deferred();
    const patchConversation = vi.fn(async ({ id }: { id: string }) => {
      if (id === 'c1') {
        await gate.promise;
        return;
      }
      if (id === 'c2' && rateLimitOnce) {
        rateLimitOnce = false;
        throw new ChatGptApiError(429, 'Too Many Requests');
      }
    });

    const { result } = renderHook(() =>
      useBulkConversationActions({
        enabled: true,
        exitOnComplete: false,
        patchConversation,
        deleteConversation: vi.fn(async () => {}),
      }),
    );

    act(() => {
      result.current.toggleSelectMode();
      result.current.toggleSelected('c1', true);
      result.current.toggleSelected('c2', true);
      result.current.toggleSelected('c3', true);
    });

    act(() => {
      result.current.bulkArchive();
    });
    expect(result.current.bulkBusy).toBe(true);

    act(() => {
      gate.resolve();
    });

    await waitFor(() => {
      expect(result.current.bulkProgress?.status).toBe('paused');
    });

    act(() => {
      result.current.resumeBulk();
    });

    await waitFor(() => {
      expect(result.current.bulkProgress).toBeNull();
    });
    expect(result.current.bulkBusy).toBe(false);
    expect(result.current.selectedIds.size).toBe(0);
  });

  it('awaits move settlement and reports failures when awaitMove is true', async () => {
    mocks.dispatchAndCommit
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('disk full'));
    const onMoveComplete = vi.fn();

    const { result } = renderHook(() =>
      useBulkConversationActions({
        enabled: true,
        initialMoveTarget: '',
        autoEnterSelection: true,
        exitOnComplete: true,
        awaitMove: true,
        resetMoveTargetAfterMove: true,
        onMoveComplete,
        patchConversation: vi.fn(async () => {}),
        deleteConversation: vi.fn(async () => {}),
      }),
    );

    act(() => {
      result.current.toggleSelected('c1', true);
      result.current.toggleSelected('c2', true);
      result.current.setBulkMoveTarget('folder-1');
    });

    await act(async () => {
      await result.current.bulkMove();
    });

    expect(mocks.dispatchAndCommit).toHaveBeenCalledTimes(2);
    expect(onMoveComplete).toHaveBeenCalledWith({ count: 2, failed: 1 });
    expect(result.current.selecting).toBe(false);
    expect(result.current.selectedIds.size).toBe(0);
    expect(result.current.bulkMoveTarget).toBe('');
  });

  it('fires unawaited moves and keeps target/selection mode when awaitMove is false', async () => {
    const { result } = renderHook(() =>
      useBulkConversationActions({
        enabled: true,
        initialMoveTarget: 'unfiled',
        autoEnterSelection: false,
        exitOnComplete: false,
        awaitMove: false,
        resetMoveTargetAfterMove: false,
        patchConversation: vi.fn(async () => {}),
        deleteConversation: vi.fn(async () => {}),
      }),
    );

    act(() => {
      result.current.toggleSelectMode();
      result.current.toggleSelected('c1', true);
    });

    await act(async () => {
      await result.current.bulkMove();
    });

    expect(mocks.dispatchAndCommit).toHaveBeenCalledWith({
      kind: 'conversation/move',
      conversationId: 'c1',
      folderId: null,
    });
    expect(result.current.selecting).toBe(true);
    expect(result.current.selectedIds.size).toBe(0);
    expect(result.current.bulkMoveTarget).toBe('unfiled');
  });

  it('ignores toggleSelected when disabled', () => {
    const { result } = renderHook(() =>
      useBulkConversationActions({
        enabled: false,
        autoEnterSelection: true,
        patchConversation: vi.fn(async () => {}),
        deleteConversation: vi.fn(async () => {}),
      }),
    );

    act(() => {
      result.current.toggleSelected('c1', true);
    });
    expect(result.current.selecting).toBe(false);
    expect(result.current.selectedIds.size).toBe(0);
  });
});
