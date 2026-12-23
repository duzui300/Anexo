import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      session: {
        setAccessLevel: vi.fn(async () => {}),
        set: vi.fn(async () => {}),
        get: vi.fn(async () => ({})),
        remove: vi.fn(async () => {}),
      },
    },
  },
}));

import { browser } from 'wxt/browser';
import { clearApiKey, getApiKey, saveApiKey } from '../../src/platform/secrets';

class FakeRequest {
  result: unknown = undefined;
  error: unknown = null;
  onsuccess: (() => void) | null = null;
  onerror: (() => void) | null = null;

  succeed(value: unknown) {
    this.result = value;
    this.onsuccess?.();
  }

  fail(error: unknown) {
    this.error = error;
    this.onerror?.();
  }
}

class FakeTransaction {
  oncomplete: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  error: unknown = null;
  requests: FakeRequest[] = [];
  values = new Map<string, unknown>();

  objectStore() {
    return {
      get: (key: string) => {
        const request = new FakeRequest();
        request.result = this.values.get(key);
        this.requests.push(request);
        return request;
      },
      put: (value: unknown, key: string) => {
        const request = new FakeRequest();
        request.result = key;
        this.requests.push(request);
        this.values.set(key, value);
        return request;
      },
      delete: (key: string) => {
        const request = new FakeRequest();
        this.requests.push(request);
        this.values.delete(key);
        return request;
      },
    };
  }

  complete() {
    this.oncomplete?.();
  }

  abort(error: unknown) {
    this.error = error;
    this.onabort?.();
  }
}

interface FakeIdb {
  transactions: FakeTransaction[];
  closed: number;
}

function installFakeIndexedDb(): FakeIdb {
  const state: FakeIdb = { transactions: [], closed: 0 };
  const db = {
    objectStoreNames: { contains: () => true },
    transaction: () => {
      const tx = new FakeTransaction();
      state.transactions.push(tx);
      return tx;
    },
    close: () => {
      state.closed += 1;
    },
  };
  const openRequest = {
    result: db,
    error: null,
    onsuccess: null as (() => void) | null,
    onerror: null as (() => void) | null,
    onblocked: null as (() => void) | null,
    onupgradeneeded: null as (() => void) | null,
  };
  vi.stubGlobal('indexedDB', {
    open: () => {
      queueMicrotask(() => openRequest.onsuccess?.());
      return openRequest;
    },
  });
  return state;
}

async function flush() {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
}

let idb: FakeIdb;

beforeEach(() => {
  idb = installFakeIndexedDb();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('secrets IndexedDB transactions', () => {
  it('waits for the transaction to commit before resolving a write', async () => {
    let settled = false;
    let value: string | null | undefined;
    const promise = getApiKey('device').then((result) => {
      settled = true;
      value = result;
      return result;
    });

    await flush();
    const tx = idb.transactions[0]!;
    const request = tx.requests[0]!;
    request.succeed('secret-key');
    await flush();

    expect(settled).toBe(false);
    tx.complete();
    await flush();
    expect(settled).toBe(true);
    expect(value).toBe('secret-key');
    await expect(promise).resolves.toBe('secret-key');
  });

  it('rejects when the transaction aborts after a successful request', async () => {
    let settled = false;
    let error: unknown;
    const promise = saveApiKey('secret-key', 'device').then(
      () => {
        settled = true;
      },
      (cause: unknown) => {
        settled = true;
        error = cause;
      },
    );

    await flush();
    const tx = idb.transactions[0]!;
    tx.requests[0]!.succeed('aiApiKey');
    await flush();
    tx.abort(new Error('Secrets transaction aborted'));

    await promise;
    expect(settled).toBe(true);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/aborted/);
  });

  it('propagates IndexedDB deletion failure when saving to session storage', async () => {
    const promise = saveApiKey('session-key', 'session');

    await flush();
    const tx = idb.transactions[0]!;
    tx.abort(new Error('Device key delete blocked'));

    await expect(promise).rejects.toThrow(/Device key delete blocked/);
  });

  it('propagates session storage removal failure when saving to device storage', async () => {
    vi.mocked(browser.storage.session.remove).mockRejectedValueOnce(
      new Error('Session remove failed'),
    );

    const promise = saveApiKey('device-key', 'device');

    await flush();
    const tx = idb.transactions[0]!;
    tx.requests[0]!.succeed('aiApiKey');
    tx.complete();

    await expect(promise).rejects.toThrow(/Session remove failed/);
  });

  it('clears reachable store and throws when clearApiKey fails in one backend', async () => {
    vi.mocked(browser.storage.session.remove).mockClear();
    vi.mocked(browser.storage.session.remove).mockResolvedValueOnce(undefined);

    const promise = clearApiKey();

    await flush();
    const tx = idb.transactions[0]!;
    tx.abort(new Error('IDB delete failed'));

    await expect(promise).rejects.toThrow(/IDB delete failed/);
    expect(browser.storage.session.remove).toHaveBeenCalledTimes(1);
  });

  it('clears device key and throws when session remove fails during clearApiKey', async () => {
    vi.mocked(browser.storage.session.remove).mockRejectedValueOnce(
      new Error('Session clear failed'),
    );

    const promise = clearApiKey();

    await flush();
    const tx = idb.transactions[0]!;
    tx.requests[0]!.succeed(undefined);
    tx.complete();

    await expect(promise).rejects.toThrow(/Session clear failed/);
  });
});
