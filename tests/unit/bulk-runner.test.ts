import { describe, expect, it, vi } from 'vitest';
import { ChatGptApiError } from '@/chatgpt/client';
import { retryFailedBulkItems, runBulkQueue, type BulkProgress } from '@/domain/bulk-runner';

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('runBulkQueue', () => {
  it('completes immediately for an empty queue', async () => {
    const snapshots: BulkProgress[] = [];
    const runItem = vi.fn(async () => {});

    const handle = runBulkQueue({
      ids: [],
      runItem,
      onProgress: (progress) => snapshots.push(progress),
    });

    const result = await handle.promise;
    expect(runItem).not.toHaveBeenCalled();
    expect(result).toEqual({
      completed: 0,
      total: 0,
      succeededIds: [],
      failedIds: [],
      remainingIds: [],
      pausedReason: null,
      status: 'completed',
    });
    expect(snapshots).toHaveLength(1);
  });

  it('executes items serially and emits live progress updates', async () => {
    const first = deferred();
    const second = deferred();
    const started: string[] = [];
    const snapshots: BulkProgress[] = [];

    const handle = runBulkQueue({
      ids: ['c1', 'c2', 'c1'],
      runItem: async (id) => {
        started.push(id);
        if (id === 'c1') await first.promise;
        else await second.promise;
      },
      onProgress: (progress) => snapshots.push(progress),
    });

    await Promise.resolve();
    expect(started).toEqual(['c1']);
    expect(snapshots.at(-1)).toMatchObject({
      completed: 0,
      total: 2,
      status: 'running',
      pausedReason: null,
    });

    first.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(started).toEqual(['c1', 'c2']);
    expect(snapshots.at(-1)).toMatchObject({
      completed: 1,
      total: 2,
      succeededIds: ['c1'],
      remainingIds: ['c2'],
      status: 'running',
    });

    second.resolve();
    const result = await handle.promise;
    expect(result).toEqual({
      completed: 2,
      total: 2,
      succeededIds: ['c1', 'c2'],
      failedIds: [],
      remainingIds: [],
      pausedReason: null,
      status: 'completed',
    });
  });

  it('stops after the current item settles and keeps remaining ids unprocessed', async () => {
    const first = deferred();
    const started: string[] = [];
    const signals: AbortSignal[] = [];

    const handle = runBulkQueue({
      ids: ['c1', 'c2', 'c3'],
      runItem: async (id, signal) => {
        started.push(id);
        signals.push(signal);
        if (id === 'c1') await first.promise;
      },
    });

    await Promise.resolve();
    expect(started).toEqual(['c1']);

    handle.stop();
    expect(signals[0]?.aborted).toBe(true);

    first.resolve();
    const result = await handle.promise;
    expect(started).toEqual(['c1']);
    expect(result).toEqual({
      completed: 1,
      total: 3,
      succeededIds: ['c1'],
      failedIds: [],
      remainingIds: ['c2', 'c3'],
      pausedReason: null,
      status: 'stopped',
    });
  });

  it('supports external AbortController signal and treats AbortError as stopped without failing the item', async () => {
    const controller = new AbortController();

    const handle = runBulkQueue({
      ids: ['c1', 'c2'],
      signal: controller.signal,
      runItem: (_id, signal) =>
        new Promise<void>((_resolve, reject) => {
          signal.addEventListener(
            'abort',
            () => reject(new DOMException('The operation was aborted.', 'AbortError')),
            { once: true },
          );
        }),
    });

    await Promise.resolve();
    controller.abort();

    const result = await handle.promise;
    expect(result).toEqual({
      completed: 0,
      total: 2,
      succeededIds: [],
      failedIds: [],
      remainingIds: ['c1', 'c2'],
      pausedReason: null,
      status: 'stopped',
    });
  });

  it('pauses on HTTP 429 and retries the rate-limited item on resume', async () => {
    const attempts: Record<string, number> = {};
    const snapshots: BulkProgress[] = [];

    const handle = runBulkQueue({
      ids: ['c1', 'c2', 'c3'],
      runItem: async (id) => {
        attempts[id] = (attempts[id] ?? 0) + 1;
        if (id === 'c2' && attempts[id] === 1) {
          throw new ChatGptApiError(429, 'Too Many Requests');
        }
      },
      onProgress: (progress) => snapshots.push(progress),
    });

    await vi.waitFor(() => {
      expect(snapshots.at(-1)?.status).toBe('paused');
    });

    expect(snapshots.at(-1)).toEqual({
      completed: 1,
      total: 3,
      succeededIds: ['c1'],
      failedIds: [],
      remainingIds: ['c2', 'c3'],
      pausedReason: 'rate_limit',
      status: 'paused',
    });

    handle.resume();
    const result = await handle.promise;
    expect(attempts).toEqual({ c1: 1, c2: 2, c3: 1 });
    expect(result).toEqual({
      completed: 3,
      total: 3,
      succeededIds: ['c1', 'c2', 'c3'],
      failedIds: [],
      remainingIds: [],
      pausedReason: null,
      status: 'completed',
    });
  });

  it('allows stopping while paused on HTTP 429 and preserves the paused item in remainingIds', async () => {
    const snapshots: BulkProgress[] = [];

    const handle = runBulkQueue({
      ids: ['c1', 'c2', 'c3'],
      runItem: async (id) => {
        if (id === 'c2') {
          throw new ChatGptApiError(429, 'Too Many Requests');
        }
      },
      onProgress: (progress) => snapshots.push(progress),
    });

    await vi.waitFor(() => {
      expect(snapshots.at(-1)?.status).toBe('paused');
    });

    handle.stop();
    const result = await handle.promise;
    expect(result).toEqual({
      completed: 1,
      total: 3,
      succeededIds: ['c1'],
      failedIds: [],
      remainingIds: ['c2', 'c3'],
      pausedReason: null,
      status: 'stopped',
    });
  });

  it('records failedIds on non-429 errors and retries only failedIds via retryFailedBulkItems', async () => {
    const firstPass = runBulkQueue({
      ids: ['c1', 'c2', 'c3'],
      runItem: async (id) => {
        if (id === 'c2') throw new ChatGptApiError(500, 'Server error');
      },
    });

    const firstResult = await firstPass.promise;
    expect(firstResult).toEqual({
      completed: 3,
      total: 3,
      succeededIds: ['c1', 'c3'],
      failedIds: ['c2'],
      remainingIds: [],
      pausedReason: null,
      status: 'completed',
    });

    const retried: string[] = [];
    const retryHandle = retryFailedBulkItems(firstResult, {
      runItem: async (id) => {
        retried.push(id);
      },
    });

    const retryResult = await retryHandle.promise;
    expect(retried).toEqual(['c2']);
    expect(retryResult).toEqual({
      completed: 1,
      total: 1,
      succeededIds: ['c2'],
      failedIds: [],
      remainingIds: [],
      pausedReason: null,
      status: 'completed',
    });
  });
});
