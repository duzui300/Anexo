import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatGptApiError } from '@/chatgpt/client';
import { useBulkConversationActions } from '@/features/conversations/use-bulk-conversation-actions';
import type { ConversationDetail } from '@/types/chatgpt';

const mocks = vi.hoisted(() => ({
  dispatchAndCommit: vi.fn(async (_command: unknown) => {}),
  downloadBlob: vi.fn((..._args: unknown[]) => {}),
  buildConversationZip: vi.fn((..._args: unknown[]) => ({
    bytes: new Uint8Array([1, 2, 3]),
    conversations: 1,
    files: 3,
  })),
  printBulkConversationsAsPdf: vi.fn(async (..._args: unknown[]) => true),
}));

vi.mock('@/stores/actions', () => ({
  dispatchAndCommit: (command: unknown) => mocks.dispatchAndCommit(command),
}));

vi.mock('@/data/import-export', () => ({
  downloadBlob: (...args: unknown[]) => mocks.downloadBlob(...args),
}));

vi.mock('@/domain/export-bulk', () => ({
  buildConversationZip: (...args: unknown[]) => mocks.buildConversationZip(...args),
  printBulkConversationsAsPdf: (...args: unknown[]) => mocks.printBulkConversationsAsPdf(...args),
}));

function makeDetail(id: string): ConversationDetail {
  return {
    id,
    title: `Chat ${id}`,
    createTime: null,
    updateTime: null,
    messages: [{ id: `m-${id}`, role: 'user', text: `Hello ${id}`, createTime: null }],
  };
}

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
  mocks.downloadBlob.mockReset();
  mocks.buildConversationZip.mockReset();
  mocks.buildConversationZip.mockReturnValue({
    bytes: new Uint8Array([1, 2, 3]),
    conversations: 1,
    files: 3,
  });
  mocks.printBulkConversationsAsPdf.mockReset();
  mocks.printBulkConversationsAsPdf.mockResolvedValue(true);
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

  it('aborts in-flight mutation requests via stopBulk and keeps aborted items in remainingIds and selectedIds', async () => {
    let capturedSignal: AbortSignal | undefined;
    const deleteConversation = vi.fn(
      ({ signal }: { id: string; signal?: AbortSignal }) =>
        new Promise<void>((_resolve, reject) => {
          capturedSignal = signal;
          signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted.', 'AbortError'));
          });
        }),
    );

    const { result } = renderHook(() =>
      useBulkConversationActions({
        enabled: true,
        exitOnComplete: false,
        patchConversation: vi.fn(async () => {}),
        deleteConversation,
      }),
    );

    act(() => {
      result.current.toggleSelectMode();
      result.current.toggleSelected('c1', true);
      result.current.toggleSelected('c2', true);
    });

    act(() => {
      result.current.bulkDelete();
    });
    act(() => {
      result.current.bulkDelete();
    });

    await waitFor(() => {
      expect(deleteConversation).toHaveBeenCalledTimes(1);
    });
    expect(capturedSignal).toBeInstanceOf(AbortSignal);
    expect(capturedSignal?.aborted).toBe(false);

    act(() => {
      result.current.stopBulk();
    });

    expect(capturedSignal?.aborted).toBe(true);
    await waitFor(() => {
      expect(result.current.bulkProgress?.status).toBe('stopped');
    });
    expect(result.current.bulkProgress?.failedIds).toEqual([]);
    expect(result.current.bulkProgress?.remainingIds).toEqual(['c1', 'c2']);
    expect([...result.current.selectedIds]).toEqual(['c1', 'c2']);
  });

  it('queues bulk ZIP exports with 429 pause/resume, partial failure retry, and buffered details', async () => {
    let rateLimitC1 = true;
    let failC2 = true;
    const d1 = makeDetail('c1');
    const d2 = makeDetail('c2');
    const fetchConversation = vi.fn(async (id: string) => {
      if (id === 'c1' && rateLimitC1) {
        rateLimitC1 = false;
        throw new ChatGptApiError(429, 'Too Many Requests');
      }
      if (id === 'c2' && failC2) {
        failC2 = false;
        return null;
      }
      return id === 'c1' ? d1 : d2;
    });

    const { result } = renderHook(() =>
      useBulkConversationActions({
        enabled: true,
        exitOnComplete: true,
        patchConversation: vi.fn(async () => {}),
        deleteConversation: vi.fn(async () => {}),
        fetchConversation,
      }),
    );

    act(() => {
      result.current.toggleSelectMode();
      result.current.toggleSelected('c1', true);
      result.current.toggleSelected('c2', true);
    });

    act(() => {
      result.current.bulkExportZip();
    });

    await waitFor(() => {
      expect(result.current.bulkProgress?.status).toBe('paused');
      expect(result.current.bulkProgress?.pausedReason).toBe('rate_limit');
    });
    expect(mocks.downloadBlob).not.toHaveBeenCalled();

    act(() => {
      result.current.resumeBulk();
    });

    await waitFor(() => {
      expect(result.current.bulkProgress?.status).toBe('completed');
      expect(result.current.bulkProgress?.failedIds).toEqual(['c2']);
    });
    expect([...result.current.selectedIds]).toEqual(['c2']);
    expect(mocks.downloadBlob).not.toHaveBeenCalled();

    act(() => {
      result.current.retryBulkFailed();
    });

    await waitFor(() => {
      expect(result.current.bulkProgress).toBeNull();
      expect(result.current.bulkExportNotice).toBe('Exported 2 conversations.');
    });

    expect(mocks.buildConversationZip).toHaveBeenCalledWith([d1, d2], expect.any(Date), {
      includePrintableHtml: true,
    });
    expect(mocks.downloadBlob).toHaveBeenCalledWith(
      expect.stringMatching(/^anexo-conversations-\d{4}-\d{2}-\d{2}\.zip$/),
      expect.any(Uint8Array),
      'application/zip',
    );
    // Export is non-destructive and keeps selection mode active even when exitOnComplete is true
    expect(result.current.selecting).toBe(true);
    // c1 was fetched once (after 429 retry) and buffered, NOT refetched on retryBulkFailed
    expect(fetchConversation.mock.calls.filter(([id]) => id === 'c1')).toHaveLength(2);
    expect(fetchConversation.mock.calls.filter(([id]) => id === 'c2')).toHaveLength(2);
  });

  it('queues bulk PDF export, surfaces error on false/throw, and does not print when stopped', async () => {
    const d1 = makeDetail('c1');
    let abortableReject: ((reason?: unknown) => void) | undefined;
    const fetchConversation = vi.fn(
      (id: string, options?: { signal?: AbortSignal }) =>
        new Promise<ConversationDetail | null>((resolve, reject) => {
          if (id === 'c1') {
            abortableReject = reject;
            options?.signal?.addEventListener('abort', () => {
              reject(new DOMException('The operation was aborted.', 'AbortError'));
            });
            return;
          }
          resolve(makeDetail(id));
        }),
    );

    const { result } = renderHook(() =>
      useBulkConversationActions({
        enabled: true,
        patchConversation: vi.fn(async () => {}),
        deleteConversation: vi.fn(async () => {}),
        fetchConversation,
      }),
    );

    act(() => {
      result.current.toggleSelectMode();
      result.current.toggleSelected('c1', true);
    });

    act(() => {
      result.current.bulkExportPdf();
    });

    await waitFor(() => {
      expect(fetchConversation).toHaveBeenCalledTimes(1);
    });

    act(() => {
      result.current.stopBulk();
    });

    await waitFor(() => {
      expect(result.current.bulkProgress?.status).toBe('stopped');
    });
    expect(abortableReject).toBeDefined();
    expect(mocks.printBulkConversationsAsPdf).not.toHaveBeenCalled();

    // Now test failed PDF print notice
    fetchConversation.mockResolvedValueOnce(d1);
    mocks.printBulkConversationsAsPdf.mockResolvedValueOnce(false);

    act(() => {
      result.current.bulkExportPdf();
    });

    await waitFor(() => {
      expect(result.current.bulkExportNotice).toBe('Could not export this conversation.');
    });
    expect(mocks.printBulkConversationsAsPdf).toHaveBeenCalledWith([d1]);
  });

  it('exits selection and blocks actions when enabled turns false, resets on resetKey change, and prunes hidden visibleIds', async () => {
    const patchConversation = vi.fn(async () => {});
    const deleteConversation = vi.fn(async () => {});
    const fetchConversation = vi.fn(async (id: string) => makeDetail(id));

    const { result, rerender } = renderHook(
      ({ enabled, resetKey, visibleIds }) =>
        useBulkConversationActions({
          enabled,
          resetKey,
          visibleIds,
          initialMoveTarget: 'unfiled',
          patchConversation,
          deleteConversation,
          fetchConversation,
        }),
      {
        initialProps: {
          enabled: true,
          resetKey: 'folder-a',
          visibleIds: ['c1', 'c2', 'c3'] as readonly string[],
        },
      },
    );

    act(() => {
      result.current.toggleSelectMode();
      result.current.toggleSelected('c1', true);
      result.current.toggleSelected('c2', true);
    });
    act(() => {
      result.current.bulkDelete();
    });
    expect(result.current.selectionActive).toBe(true);
    expect(result.current.bulkConfirm).toBe(true);

    // Pruning visibleIds removes hidden IDs and resets bulkConfirm
    rerender({ enabled: true, resetKey: 'folder-a', visibleIds: ['c1', 'c3'] });
    await waitFor(() => {
      expect([...result.current.selectedIds]).toEqual(['c1']);
    });
    expect(result.current.bulkConfirm).toBe(false);

    // Changing resetKey exits selection mode
    rerender({ enabled: true, resetKey: 'folder-b', visibleIds: ['c1', 'c3'] });
    await waitFor(() => {
      expect(result.current.selectionActive).toBe(false);
    });
    expect(result.current.selectedIds.size).toBe(0);

    // Re-enter selection and disable bulk actions
    act(() => {
      result.current.toggleSelectMode();
      result.current.toggleSelected('c1', true);
    });
    expect(result.current.selectionActive).toBe(true);

    rerender({ enabled: false, resetKey: 'folder-b', visibleIds: ['c1', 'c3'] });
    await waitFor(() => {
      expect(result.current.selectionActive).toBe(false);
    });
    expect(result.current.selectedIds.size).toBe(0);

    // Actions are guarded when enabled is false
    act(() => {
      result.current.toggleSelectMode();
      result.current.bulkStar(true);
      result.current.bulkArchive();
      result.current.bulkDelete();
      result.current.bulkExportZip();
      result.current.bulkExportPdf();
      result.current.retryBulkFailed();
    });
    await act(async () => {
      await result.current.bulkMove();
    });
    expect(result.current.selecting).toBe(false);
    expect(patchConversation).not.toHaveBeenCalled();
    expect(deleteConversation).not.toHaveBeenCalled();
    expect(fetchConversation).not.toHaveBeenCalled();
    expect(mocks.dispatchAndCommit).not.toHaveBeenCalled();
  });
});
