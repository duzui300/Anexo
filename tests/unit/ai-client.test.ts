import { afterEach, describe, expect, it, vi } from 'vitest';
import { completeChat } from '../../src/ai/client';
import type { ProviderConfig } from '../../src/ai/types';

function makeConfig(patch: Partial<ProviderConfig> = {}): ProviderConfig {
  return {
    baseUrl: 'http://127.0.0.1:11435/v1',
    model: 'mock-ok',
    apiKey: 'test-key',
    temperature: 0.7,
    maxOutputTokens: 100,
    timeoutMs: 180_000,
    stream: true,
    reasoningEffort: 'default',
    thinkingBudget: 0,
    ...patch,
  };
}

function abortError(): Error {
  const error = new Error('Aborted');
  error.name = 'AbortError';
  return error;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('completeChat timeouts', () => {
  it('aborts connect attempts after 30 seconds even when the total timeout is longer', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn((_url: string, init: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(abortError()));
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const promise = completeChat(makeConfig({ timeoutMs: 180_000 }), {
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
    });
    const settled = vi.fn();
    void promise.then(settled, settled);

    await vi.advanceTimersByTimeAsync(29_999);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledTimes(1);
    await expect(promise).rejects.toMatchObject({ code: 'timeout' });
  });

  it('aborts an idle stream after 45 seconds even when the total timeout is longer', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn((_url: string, init: RequestInit) => {
      void init;
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: { get: () => 'text/event-stream' },
        body: {
          getReader() {
            let pendingReject: ((error: unknown) => void) | null = null;
            init.signal?.addEventListener('abort', () => {
              pendingReject?.(abortError());
            });
            return {
              read: () =>
                new Promise((_resolve, reject) => {
                  pendingReject = reject;
                }),
              cancel: async () => {},
              releaseLock: () => {},
            };
          },
        },
      } as unknown as Response);
    });
    vi.stubGlobal('fetch', fetchMock);

    const promise = completeChat(makeConfig({ timeoutMs: 180_000 }), {
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
    });
    const settled = vi.fn();
    void promise.then(settled, settled);

    await vi.advanceTimersByTimeAsync(44_999);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledTimes(1);
    await expect(promise).rejects.toMatchObject({ code: 'timeout' });
  });
});
