// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getChatGptAccessToken,
  hasCachedAccessToken,
  invalidateChatGptAccessToken,
} from '../../src/chatgpt/auth';
import { conversationQueryClient } from '../../src/features/conversations/query-client';

const runtimeMessageListeners = new Set<(message: unknown) => void>();

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      onMessage: {
        addListener: vi.fn((fn: (message: unknown) => void) => runtimeMessageListeners.add(fn)),
        removeListener: vi.fn((fn: (message: unknown) => void) =>
          runtimeMessageListeners.delete(fn),
        ),
      },
    },
  },
}));

vi.mock('@/data/repository', () => ({
  watchDb: vi.fn(() => vi.fn()),
  watchDbUpdates: vi.fn(() => vi.fn()),
  fetchDbSnapshot: vi.fn(async () => ({
    revision: 0,
    settings: {
      locale: 'en',
      theme: 'system',
      features: { sidebar: true, rightRail: true },
    },
  })),
}));

vi.mock('@/app/surface-host', () => ({
  applyTheme: vi.fn(),
  createSurface: vi.fn((name: string) => {
    const host = document.createElement('div');
    host.id = `anexo-${name}-host`;
    const root = document.createElement('div');
    return {
      host,
      root,
      reactRoot: { render: vi.fn(), unmount: vi.fn() },
      destroy: vi.fn(() => host.remove()),
    };
  }),
}));

vi.mock('@/app/theme', () => ({
  resolveTheme: vi.fn(() => 'light'),
  observeTheme: vi.fn(() => vi.fn()),
}));

vi.mock('@/app/overlay/App', () => ({ OverlayApp: () => null }));
vi.mock('@/app/rail/App', () => ({ RailApp: () => null }));
vi.mock('@/app/sidebar/App', () => ({ SidebarApp: () => null }));
vi.mock('@/app/turn-decorations', () => ({ TurnDecorations: () => null }));

function toBase64Url(input: string): string {
  return btoa(input).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function makeJwt(payload: Record<string, unknown>): string {
  const header = toBase64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = toBase64Url(JSON.stringify(payload));
  return `${header}.${body}.signature`;
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
  vi.stubGlobal('location', { origin: 'https://chatgpt.com' });
  invalidateChatGptAccessToken();
});

afterEach(() => {
  invalidateChatGptAccessToken();
  conversationQueryClient.clear();
  document.head.querySelectorAll('base').forEach((el) => el.remove());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('chatgpt auth token lifecycle', () => {
  it('parses JWT exp (including base64url payload) and refreshes within 60s of expiry', async () => {
    const expSeconds = Math.floor(Date.now() / 1000) + 10 * 60;
    // Include characters whose base64 encoding produces '+' and '/' to exercise base64url decoding.
    const token1 = makeJwt({ exp: expSeconds, note: '>>>???' });
    const token2 = makeJwt({ exp: expSeconds + 600 });

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ accessToken: token1 }))
      .mockResolvedValueOnce(jsonResponse({ accessToken: token2 }));
    vi.stubGlobal('fetch', fetchMock);

    expect(await getChatGptAccessToken()).toBe(token1);
    expect(hasCachedAccessToken()).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 8m59s later: still more than 60s before exp -> cached token reused.
    vi.advanceTimersByTime(9 * 60_000 - 1_000);
    expect(await getChatGptAccessToken()).toBe(token1);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 1s later: at exactly 60s before exp -> triggers refresh.
    vi.advanceTimersByTime(1_000);
    expect(await getChatGptAccessToken()).toBe(token2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('falls back to ISO expires for opaque non-JWT tokens', async () => {
    const expires = new Date(Date.now() + 10 * 60_000).toISOString();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ accessToken: 'opaque-token-1', expires }))
      .mockResolvedValueOnce(jsonResponse({ accessToken: 'opaque-token-2', expires }));
    vi.stubGlobal('fetch', fetchMock);

    expect(await getChatGptAccessToken()).toBe('opaque-token-1');
    expect(hasCachedAccessToken()).toBe(true);

    vi.advanceTimersByTime(8 * 60_000);
    expect(await getChatGptAccessToken()).toBe('opaque-token-1');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(60_000);
    expect(await getChatGptAccessToken()).toBe('opaque-token-2');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('handles malformed base64url JWT payloads and falls back to ISO expires or 5-minute default', async () => {
    const malformedJwt = 'header.!!!not-valid-base64!!!.sig';
    const invalidExpJwt = makeJwt({ exp: 'not-a-number' });

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          accessToken: malformedJwt,
          expires: new Date(Date.now() + 12 * 60_000).toISOString(),
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          accessToken: invalidExpJwt,
          expires: 'not-a-date',
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ accessToken: 'fresh-after-default' }));
    vi.stubGlobal('fetch', fetchMock);

    // Malformed JWT falls back to ISO expires (12m -> refreshes at 11m).
    expect(await getChatGptAccessToken()).toBe(malformedJwt);
    vi.advanceTimersByTime(10 * 60_000);
    expect(await getChatGptAccessToken()).toBe(malformedJwt);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(60_000);
    // Invalid exp + invalid ISO expires falls back to 5-minute default (refreshes at 4m).
    expect(await getChatGptAccessToken()).toBe(invalidExpJwt);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(4 * 60_000 - 1_000);
    expect(await getChatGptAccessToken()).toBe(invalidExpJwt);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(1_000);
    expect(await getChatGptAccessToken()).toBe('fresh-after-default');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('caps token cache lifetime at 55 minutes even when JWT exp or ISO expires is further out', async () => {
    const farExpSeconds = Math.floor(Date.now() / 1000) + 24 * 60 * 60;
    const farJwt = makeJwt({ exp: farExpSeconds });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ accessToken: farJwt }))
      .mockResolvedValueOnce(jsonResponse({ accessToken: 'after-cap' }));
    vi.stubGlobal('fetch', fetchMock);

    expect(await getChatGptAccessToken()).toBe(farJwt);
    expect(hasCachedAccessToken()).toBe(true);

    // At 53m59s: still > 60s before the 55m cap -> cached.
    vi.advanceTimersByTime(54 * 60_000 - 1_000);
    expect(await getChatGptAccessToken()).toBe(farJwt);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // At 54m00s: within 60s of the 55m cap -> refreshes.
    vi.advanceTimersByTime(1_000);
    expect(await getChatGptAccessToken()).toBe('after-cap');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('deduplicates concurrent non-forced calls onto a single in-flight fetch', async () => {
    const deferred = createDeferred<Response>();
    const fetchMock = vi.fn().mockReturnValueOnce(deferred.promise);
    vi.stubGlobal('fetch', fetchMock);

    const p1 = getChatGptAccessToken();
    const p2 = getChatGptAccessToken();
    const p3 = getChatGptAccessToken(false);

    expect(fetchMock).toHaveBeenCalledTimes(1);

    deferred.resolve(jsonResponse({ accessToken: 'shared-token' }));
    await expect(Promise.all([p1, p2, p3])).resolves.toEqual([
      'shared-token',
      'shared-token',
      'shared-token',
    ]);
  });

  it('bypasses stale in-flight pending fetch when force=true and prevents stale write-back', async () => {
    const staleDeferred = createDeferred<Response>();
    const freshDeferred = createDeferred<Response>();
    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(staleDeferred.promise)
      .mockReturnValueOnce(freshDeferred.promise);
    vi.stubGlobal('fetch', fetchMock);

    // Start an initial non-forced fetch that stays in flight.
    const stalePromise = getChatGptAccessToken();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Force-refresh must bypass the in-flight promise and start a new fetch.
    const freshPromise = getChatGptAccessToken(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Fresh fetch resolves first with the new token.
    freshDeferred.resolve(jsonResponse({ accessToken: 'fresh-token' }));
    await expect(freshPromise).resolves.toBe('fresh-token');

    // Stale fetch resolves later with an old token; it must NOT overwrite the cache.
    staleDeferred.resolve(jsonResponse({ accessToken: 'stale-token' }));
    await expect(stalePromise).resolves.toBe('stale-token');

    expect(await getChatGptAccessToken()).toBe('fresh-token');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not let a stale failed fetch clear a newer cached token or newer pending promise', async () => {
    const staleDeferred = createDeferred<Response>();
    const freshDeferred = createDeferred<Response>();
    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(staleDeferred.promise)
      .mockReturnValueOnce(freshDeferred.promise);
    vi.stubGlobal('fetch', fetchMock);

    const stalePromise = getChatGptAccessToken();
    const freshPromise = getChatGptAccessToken(true);

    // Stale fetch fails BEFORE the newer forced fetch settles.
    staleDeferred.resolve(jsonResponse({}, 500));
    await expect(stalePromise).resolves.toBeNull();

    // A non-forced caller arriving now must still deduplicate onto the newer forced fetch.
    const joinedPromise = getChatGptAccessToken();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    freshDeferred.resolve(jsonResponse({ accessToken: 'fresh-token' }));
    await expect(Promise.all([freshPromise, joinedPromise])).resolves.toEqual([
      'fresh-token',
      'fresh-token',
    ]);
    expect(hasCachedAccessToken()).toBe(true);
    expect(await getChatGptAccessToken()).toBe('fresh-token');
  });

  it('invalidates cached token and in-flight fetch on 401 invalidation', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ accessToken: 'token-a' }))
      .mockResolvedValueOnce(jsonResponse({ accessToken: 'token-b' }));
    vi.stubGlobal('fetch', fetchMock);

    expect(await getChatGptAccessToken()).toBe('token-a');

    // Non-matching token does not invalidate the cache.
    invalidateChatGptAccessToken('some-other-token');
    expect(hasCachedAccessToken()).toBe(true);
    expect(await getChatGptAccessToken()).toBe('token-a');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Matching token clears the cache and forces a new fetch.
    invalidateChatGptAccessToken('token-a');
    expect(hasCachedAccessToken()).toBe(false);
    expect(await getChatGptAccessToken(true)).toBe('token-b');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('prevents an in-flight fetch from populating cache after unconditional invalidation', async () => {
    const deferred = createDeferred<Response>();
    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(deferred.promise)
      .mockResolvedValueOnce(jsonResponse({ accessToken: 'token-after-invalidation' }));
    vi.stubGlobal('fetch', fetchMock);

    const inFlight = getChatGptAccessToken();
    invalidateChatGptAccessToken();

    deferred.resolve(jsonResponse({ accessToken: 'stale-in-flight-token' }));
    await expect(inFlight).resolves.toBe('stale-in-flight-token');
    expect(hasCachedAccessToken()).toBe(false);

    expect(await getChatGptAccessToken()).toBe('token-after-invalidation');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('clears cached token on non-OK session response', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ accessToken: 'valid-token' }))
      .mockResolvedValueOnce(jsonResponse({ error: 'unauthorized' }, 401));
    vi.stubGlobal('fetch', fetchMock);

    expect(await getChatGptAccessToken()).toBe('valid-token');
    expect(hasCachedAccessToken()).toBe(true);

    expect(await getChatGptAccessToken(true)).toBeNull();
    expect(hasCachedAccessToken()).toBe(false);
  });

  it('clears cached token on empty accessToken or invalid JSON response', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ accessToken: 'valid-token' }))
      .mockResolvedValueOnce(jsonResponse({ accessToken: '' }))
      .mockResolvedValueOnce(jsonResponse({ accessToken: 'valid-token-2' }))
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError('Unexpected token');
        },
      } as unknown as Response);
    vi.stubGlobal('fetch', fetchMock);

    expect(await getChatGptAccessToken()).toBe('valid-token');
    expect(hasCachedAccessToken()).toBe(true);

    expect(await getChatGptAccessToken(true)).toBeNull();
    expect(hasCachedAccessToken()).toBe(false);

    expect(await getChatGptAccessToken()).toBe('valid-token-2');
    expect(hasCachedAccessToken()).toBe(true);

    expect(await getChatGptAccessToken(true)).toBeNull();
    expect(hasCachedAccessToken()).toBe(false);
  });

  it('clears cached token and returns null when session fetch times out or throws', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ accessToken: 'valid-token' }))
      .mockImplementationOnce((_url: string, init?: RequestInit) => {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          });
        });
      });
    vi.stubGlobal('fetch', fetchMock);

    expect(await getChatGptAccessToken()).toBe('valid-token');
    expect(hasCachedAccessToken()).toBe(true);

    const refreshPromise = getChatGptAccessToken(true);
    await vi.advanceTimersByTimeAsync(10_000);

    await expect(refreshPromise).resolves.toBeNull();
    expect(hasCachedAccessToken()).toBe(false);
  });

  it('aborts an in-flight session fetch when invalidated and does not repopulate cache', async () => {
    let capturedSignal: AbortSignal | undefined;
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      capturedSignal = init?.signal ?? undefined;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('Aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const request = getChatGptAccessToken();
    expect(capturedSignal?.aborted).toBe(false);

    invalidateChatGptAccessToken();
    expect(capturedSignal?.aborted).toBe(true);
    await expect(request).resolves.toBeNull();
    expect(hasCachedAccessToken()).toBe(false);
  });

  it('fetches absolute session URL from allowlisted origin regardless of document.baseURI', async () => {
    const base = document.createElement('base');
    base.href = 'https://evil.example/redirect/';
    document.head.appendChild(base);

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ accessToken: 'origin-safe-token' }));
    vi.stubGlobal('fetch', fetchMock);

    expect(await getChatGptAccessToken()).toBe('origin-safe-token');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://chatgpt.com/api/auth/session',
      expect.objectContaining({
        credentials: 'include',
        cache: 'no-store',
        redirect: 'error',
      }),
    );
  });

  it('rejects non-allowlisted origins without issuing a session fetch', async () => {
    vi.stubGlobal('location', { origin: 'https://evil.example' });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(getChatGptAccessToken()).rejects.toThrow(/Disallowed ChatGPT origin/);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(hasCachedAccessToken()).toBe(false);
  });
});

describe('lifecycle token and query-client teardown', () => {
  it('invalidates cached token on bfcache pagehide and clears token + query client on teardown', async () => {
    vi.useRealTimers();
    const { boot } = await import('../../src/app/lifecycle');

    let onInvalidatedCb: (() => void) | undefined;
    await boot({
      onInvalidated: (cb) => {
        onInvalidatedCb = cb;
      },
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ accessToken: 'token-before-bfcache' }))
      .mockResolvedValueOnce(jsonResponse({ accessToken: 'token-before-teardown' }));
    vi.stubGlobal('fetch', fetchMock);

    expect(await getChatGptAccessToken()).toBe('token-before-bfcache');
    expect(hasCachedAccessToken()).toBe(true);
    conversationQueryClient.setQueryData(['conversations'], ['c1']);

    // bfcache pagehide (event.persisted === true) must clear the bearer token.
    const bfcacheEvent = new Event('pagehide');
    Object.defineProperty(bfcacheEvent, 'persisted', { value: true });
    window.dispatchEvent(bfcacheEvent);
    expect(hasCachedAccessToken()).toBe(false);
    expect(conversationQueryClient.getQueryData(['conversations'])).toEqual(['c1']);

    // Re-populate token, then trigger extension invalidation teardown.
    expect(await getChatGptAccessToken()).toBe('token-before-teardown');
    expect(hasCachedAccessToken()).toBe(true);

    expect(onInvalidatedCb).toBeTypeOf('function');
    onInvalidatedCb?.();

    expect(hasCachedAccessToken()).toBe(false);
    expect(conversationQueryClient.getQueryData(['conversations'])).toBeUndefined();
  });
});
