import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sessionStore = new Map<string, unknown>();

vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      session: {
        setAccessLevel: vi.fn(async () => {}),
        set: vi.fn(async (items: Record<string, unknown>) => {
          for (const [key, value] of Object.entries(items)) {
            sessionStore.set(key, value);
          }
        }),
        get: vi.fn(async (key: string) => ({ [key]: sessionStore.get(key) })),
        remove: vi.fn(async (key: string) => {
          sessionStore.delete(key);
        }),
      },
    },
  },
}));

import { browser } from 'wxt/browser';
import { SESSION_SECRET_KEY } from '../../src/data/keys';
import {
  apiKeyHint,
  clearApiKey,
  getApiKey,
  getApiKeyStatus,
  normalizeSecretOrigin,
  saveApiKey,
} from '../../src/platform/secrets';

const OPENAI_URL = 'https://api.openai.com/v1';
const OPENAI_ORIGIN = 'https://api.openai.com';
const ANTHROPIC_URL = 'https://api.anthropic.com/v1';
const OLLAMA_URL = 'http://localhost:11434/v1';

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
  operations: { op: 'get' | 'put' | 'delete'; key: string; value?: unknown }[] = [];
  active = true;
  private stagedDeletes = new Set<string>();
  private stagedPuts = new Map<string, unknown>();
  private backingStore: Map<string, unknown>;
  private onSettled: () => void;

  constructor(backingStore: Map<string, unknown>, onSettled: () => void) {
    this.backingStore = backingStore;
    this.onSettled = onSettled;
  }

  objectStore() {
    return {
      get: (key: string) => {
        const request = new FakeRequest();
        request.result = this.stagedDeletes.has(key)
          ? undefined
          : this.stagedPuts.has(key)
            ? this.stagedPuts.get(key)
            : this.backingStore.get(key);
        this.requests.push(request);
        this.operations.push({ op: 'get', key });
        return request;
      },
      put: (value: unknown, key: string) => {
        const request = new FakeRequest();
        request.result = key;
        this.requests.push(request);
        this.operations.push({ op: 'put', key, value });
        this.stagedDeletes.delete(key);
        this.stagedPuts.set(key, value);
        return request;
      },
      delete: (key: string) => {
        const request = new FakeRequest();
        this.requests.push(request);
        this.operations.push({ op: 'delete', key });
        this.stagedPuts.delete(key);
        this.stagedDeletes.add(key);
        return request;
      },
    };
  }

  complete() {
    if (!this.active) return;
    for (const key of this.stagedDeletes) this.backingStore.delete(key);
    for (const [key, value] of this.stagedPuts) this.backingStore.set(key, value);
    this.active = false;
    this.onSettled();
    this.oncomplete?.();
  }

  abort(error: unknown) {
    if (!this.active) return;
    this.active = false;
    this.error = error;
    this.onSettled();
    this.onabort?.();
  }
}

interface FakeIdb {
  store: Map<string, unknown>;
  transactions: FakeTransaction[];
  activeTransactions: number;
  closed: number;
}

function installFakeIndexedDb(options: { autoComplete?: boolean } = {}): FakeIdb {
  const autoComplete = options.autoComplete ?? false;
  const state: FakeIdb = {
    store: new Map<string, unknown>(),
    transactions: [],
    activeTransactions: 0,
    closed: 0,
  };
  const db = {
    objectStoreNames: { contains: () => true },
    transaction: () => {
      state.activeTransactions += 1;
      const tx = new FakeTransaction(state.store, () => {
        state.activeTransactions -= 1;
      });
      state.transactions.push(tx);
      if (autoComplete) {
        queueMicrotask(() => {
          for (const request of tx.requests) {
            request.succeed(request.result);
          }
          tx.complete();
        });
      }
      return tx;
    },
    close: () => {
      state.closed += 1;
    },
  };
  vi.stubGlobal('indexedDB', {
    open: () => {
      const openRequest = {
        result: db,
        error: null,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onblocked: null as (() => void) | null,
        onupgradeneeded: null as (() => void) | null,
      };
      queueMicrotask(() => openRequest.onsuccess?.());
      return openRequest;
    },
  });
  return state;
}

async function flush() {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

let idb: FakeIdb;

beforeEach(() => {
  sessionStore.clear();
  vi.clearAllMocks();
  idb = installFakeIndexedDb({ autoComplete: true });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('normalizeSecretOrigin and apiKeyHint', () => {
  it('normalizes valid http/https URLs to their origin and rejects invalid ones', () => {
    expect(normalizeSecretOrigin('https://API.OPENAI.COM:443/v1/chat')).toBe(
      'https://api.openai.com',
    );
    expect(normalizeSecretOrigin('http://localhost:11434/v1/')).toBe('http://localhost:11434');
    expect(normalizeSecretOrigin('http://127.0.0.1:11435/v1')).toBe('http://127.0.0.1:11435');
    expect(normalizeSecretOrigin('')).toBeNull();
    expect(normalizeSecretOrigin('not-a-url')).toBeNull();
    expect(normalizeSecretOrigin('javascript:alert(1)')).toBeNull();
  });

  it('returns the last 4 characters of a trimmed key', () => {
    expect(apiKeyHint('  sk-test-1234  ')).toBe('1234');
  });
});

describe('origin-bound WebCrypto AES-GCM device storage', () => {
  it('encrypts device-stored keys with AES-GCM and a non-extractable CryptoKey', async () => {
    const secret = 'sk-openai-super-secret-9999';
    await saveApiKey(secret, 'device', OPENAI_URL);

    const rawEntry = idb.store.get('aiApiKey') as {
      v: number;
      origin: string;
      iv: Uint8Array;
      ciphertext: ArrayBuffer;
    };
    const wrappingKey = idb.store.get('aiApiKeyWrap') as CryptoKey;

    expect(rawEntry).toBeTruthy();
    expect(typeof rawEntry).toBe('object');
    expect(rawEntry.v).toBe(1);
    expect(rawEntry.origin).toBe(OPENAI_ORIGIN);
    expect(rawEntry.iv).toBeInstanceOf(Uint8Array);
    expect(rawEntry.iv.byteLength).toBe(12);
    expect(rawEntry.ciphertext).toBeInstanceOf(ArrayBuffer);
    expect(JSON.stringify(rawEntry)).not.toContain(secret);
    expect(new TextDecoder().decode(new Uint8Array(rawEntry.ciphertext))).not.toContain(secret);

    expect(wrappingKey).toBeTruthy();
    expect(wrappingKey.extractable).toBe(false);
    expect(wrappingKey.algorithm).toMatchObject({ name: 'AES-GCM', length: 256 });
    await expect(crypto.subtle.exportKey('raw', wrappingKey)).rejects.toThrow();

    await expect(getApiKey('device', 'https://API.OPENAI.COM:443/v1/models')).resolves.toBe(secret);
    await expect(getApiKeyStatus('device', OPENAI_URL)).resolves.toEqual({
      state: 'bound',
      origin: OPENAI_ORIGIN,
    });
  });

  it('uses a fresh 12-byte IV on every write while reusing the wrapping key', async () => {
    await saveApiKey('sk-same-key-1111', 'device', OPENAI_URL);
    const firstEntry = idb.store.get('aiApiKey') as { iv: Uint8Array; ciphertext: ArrayBuffer };
    const firstWrap = idb.store.get('aiApiKeyWrap');

    await saveApiKey('sk-same-key-1111', 'device', OPENAI_URL);
    const secondEntry = idb.store.get('aiApiKey') as { iv: Uint8Array; ciphertext: ArrayBuffer };
    const secondWrap = idb.store.get('aiApiKeyWrap');

    expect(secondWrap).toBe(firstWrap);
    expect(Array.from(secondEntry.iv)).not.toEqual(Array.from(firstEntry.iv));
    expect(Array.from(new Uint8Array(secondEntry.ciphertext))).not.toEqual(
      Array.from(new Uint8Array(firstEntry.ciphertext)),
    );
  });

  it('runs all crypto.subtle operations outside open IndexedDB transactions', async () => {
    const activeDuringCrypto: number[] = [];
    const origGenerateKey = crypto.subtle.generateKey.bind(crypto.subtle);
    const origEncrypt = crypto.subtle.encrypt.bind(crypto.subtle);
    const origDecrypt = crypto.subtle.decrypt.bind(crypto.subtle);

    vi.spyOn(crypto.subtle, 'generateKey').mockImplementation((...args) => {
      activeDuringCrypto.push(idb.activeTransactions);
      return origGenerateKey(...(args as Parameters<typeof origGenerateKey>));
    });
    vi.spyOn(crypto.subtle, 'encrypt').mockImplementation((...args) => {
      activeDuringCrypto.push(idb.activeTransactions);
      return origEncrypt(...(args as Parameters<typeof origEncrypt>));
    });
    vi.spyOn(crypto.subtle, 'decrypt').mockImplementation((...args) => {
      activeDuringCrypto.push(idb.activeTransactions);
      return origDecrypt(...(args as Parameters<typeof origDecrypt>));
    });

    await saveApiKey('sk-outside-tx-1234', 'device', OPENAI_URL);
    await expect(getApiKey('device', OPENAI_URL)).resolves.toBe('sk-outside-tx-1234');

    expect(activeDuringCrypto).toEqual([0, 0, 0]);
  });

  it('fails closed on origin mismatch in device storage', async () => {
    await saveApiKey('sk-openai-only-1234', 'device', OPENAI_URL);

    await expect(getApiKey('device', ANTHROPIC_URL)).resolves.toBeNull();
    await expect(getApiKey('device', OLLAMA_URL)).resolves.toBeNull();
    await expect(getApiKey('device', 'not-a-url')).resolves.toBeNull();
    await expect(getApiKeyStatus('device', ANTHROPIC_URL)).resolves.toEqual({
      state: 'mismatch',
      origin: OPENAI_ORIGIN,
    });
  });

  it('fails closed when stored origin metadata is tampered with', async () => {
    await saveApiKey('sk-openai-only-1234', 'device', OPENAI_URL);
    const entry = idb.store.get('aiApiKey') as {
      v: 1;
      origin: string;
      iv: Uint8Array;
      ciphertext: ArrayBuffer;
    };
    idb.store.set('aiApiKey', { ...entry, origin: 'https://api.anthropic.com' });

    await expect(getApiKey('device', ANTHROPIC_URL)).resolves.toBeNull();
    await expect(getApiKeyStatus('device', ANTHROPIC_URL)).resolves.toEqual({
      state: 'none',
      origin: null,
    });
  });

  it('fails closed on legacy unbound plaintext strings in IndexedDB', async () => {
    idb.store.set('aiApiKey', 'sk-legacy-plaintext-1234');

    await expect(getApiKey('device', OPENAI_URL)).resolves.toBeNull();
    await expect(getApiKey('device', OLLAMA_URL)).resolves.toBeNull();
    await expect(getApiKeyStatus('device', OPENAI_URL)).resolves.toEqual({
      state: 'legacy',
      origin: null,
    });
    // Does not silently migrate the legacy string.
    expect(idb.store.get('aiApiKey')).toBe('sk-legacy-plaintext-1234');
  });

  it('fails closed on corrupted ciphertext or missing wrapping key', async () => {
    await saveApiKey('sk-corrupt-test-1234', 'device', OPENAI_URL);
    const entry = idb.store.get('aiApiKey') as {
      v: 1;
      origin: string;
      iv: Uint8Array;
      ciphertext: ArrayBuffer;
    };

    const tampered = new Uint8Array(entry.ciphertext.slice(0));
    tampered[0] = (tampered[0] ?? 0) ^ 0xff;
    idb.store.set('aiApiKey', { ...entry, ciphertext: tampered.buffer });
    await expect(getApiKey('device', OPENAI_URL)).resolves.toBeNull();
    await expect(getApiKeyStatus('device', OPENAI_URL)).resolves.toEqual({
      state: 'none',
      origin: null,
    });

    await saveApiKey('sk-missing-wrap-1234', 'device', OPENAI_URL);
    idb.store.delete('aiApiKeyWrap');
    await expect(getApiKey('device', OPENAI_URL)).resolves.toBeNull();
    await expect(getApiKeyStatus('device', OPENAI_URL)).resolves.toEqual({
      state: 'none',
      origin: null,
    });
  });

  it('deletes both encrypted entry and wrapping key in one readwrite transaction on clearApiKey', async () => {
    await saveApiKey('sk-delete-both-1234', 'device', OPENAI_URL);
    expect(idb.store.has('aiApiKey')).toBe(true);
    expect(idb.store.has('aiApiKeyWrap')).toBe(true);

    const txCountBefore = idb.transactions.length;
    await clearApiKey();

    expect(idb.store.has('aiApiKey')).toBe(false);
    expect(idb.store.has('aiApiKeyWrap')).toBe(false);
    const deleteTx = idb.transactions[txCountBefore]!;
    expect(deleteTx.operations).toEqual([
      { op: 'delete', key: 'aiApiKey' },
      { op: 'delete', key: 'aiApiKeyWrap' },
    ]);
  });

  it('rejects empty keys or invalid base URLs in saveApiKey', async () => {
    await expect(saveApiKey('   ', 'device', OPENAI_URL)).rejects.toThrow(/empty/i);
    await expect(saveApiKey('sk-valid-1234', 'device', 'not-a-url')).rejects.toThrow(/origin/i);
  });
});

describe('origin-bound session storage and storage mode hygiene', () => {
  it('binds session keys to normalized origin and clears device storage', async () => {
    await saveApiKey('sk-device-old-1111', 'device', OPENAI_URL);
    expect(idb.store.has('aiApiKey')).toBe(true);
    expect(idb.store.has('aiApiKeyWrap')).toBe(true);

    await saveApiKey('sk-session-new-2222', 'session', OPENAI_URL);

    expect(browser.storage.session.setAccessLevel).toHaveBeenCalledWith({
      accessLevel: 'TRUSTED_CONTEXTS',
    });
    expect(sessionStore.get(SESSION_SECRET_KEY)).toEqual({
      v: 1,
      origin: OPENAI_ORIGIN,
      key: 'sk-session-new-2222',
    });
    expect(idb.store.has('aiApiKey')).toBe(false);
    expect(idb.store.has('aiApiKeyWrap')).toBe(false);

    await expect(getApiKey('session', OPENAI_URL)).resolves.toBe('sk-session-new-2222');
    await expect(getApiKey('session', ANTHROPIC_URL)).resolves.toBeNull();
    await expect(getApiKeyStatus('session', OPENAI_URL)).resolves.toEqual({
      state: 'bound',
      origin: OPENAI_ORIGIN,
    });
    await expect(getApiKeyStatus('session', ANTHROPIC_URL)).resolves.toEqual({
      state: 'mismatch',
      origin: OPENAI_ORIGIN,
    });
  });

  it('fails closed on legacy unbound plaintext strings in session storage', async () => {
    sessionStore.set(SESSION_SECRET_KEY, 'sk-legacy-session-key');

    await expect(getApiKey('session', OPENAI_URL)).resolves.toBeNull();
    await expect(getApiKeyStatus('session', OPENAI_URL)).resolves.toEqual({
      state: 'legacy',
      origin: null,
    });
  });

  it('removes session key when switching back to device storage', async () => {
    await saveApiKey('sk-session-1234', 'session', OPENAI_URL);
    expect(sessionStore.has(SESSION_SECRET_KEY)).toBe(true);

    await saveApiKey('sk-device-5678', 'device', OPENAI_URL);
    expect(sessionStore.has(SESSION_SECRET_KEY)).toBe(false);
    await expect(getApiKey('device', OPENAI_URL)).resolves.toBe('sk-device-5678');
  });
});

describe('secrets IndexedDB transaction semantics and error propagation', () => {
  beforeEach(() => {
    idb = installFakeIndexedDb({ autoComplete: false });
  });

  it('waits for the transaction to commit before resolving a read', async () => {
    const wrappingKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(OPENAI_ORIGIN) },
      wrappingKey,
      new TextEncoder().encode(JSON.stringify({ origin: OPENAI_ORIGIN, key: 'secret-key' })),
    );
    idb.store.set('aiApiKey', { v: 1, origin: OPENAI_ORIGIN, iv, ciphertext });
    idb.store.set('aiApiKeyWrap', wrappingKey);

    let settled = false;
    let value: string | null | undefined;
    const promise = getApiKey('device', OPENAI_URL).then((result) => {
      settled = true;
      value = result;
      return result;
    });

    await flush();
    const tx = idb.transactions[0]!;
    tx.requests[0]!.succeed(idb.store.get('aiApiKey'));
    tx.requests[1]!.succeed(idb.store.get('aiApiKeyWrap'));
    await flush();

    expect(settled).toBe(false);
    tx.complete();
    await expect(promise).resolves.toBe('secret-key');
    expect(settled).toBe(true);
    expect(value).toBe('secret-key');
  });

  it('rejects when the write transaction aborts after successful requests', async () => {
    let settled = false;
    let error: unknown;
    const promise = saveApiKey('secret-key', 'device', OPENAI_URL).then(
      () => {
        settled = true;
      },
      (cause: unknown) => {
        settled = true;
        error = cause;
      },
    );

    // First tx: readonly lookup of wrapping key
    await flush();
    const readTx = idb.transactions[0]!;
    readTx.requests[0]!.succeed(undefined);
    readTx.complete();

    // Wait for WebCrypto generateKey + encrypt to finish and open the write tx
    for (let i = 0; i < 20 && idb.transactions.length < 2; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }

    const writeTx = idb.transactions[1]!;
    for (const req of writeTx.requests) req.succeed('ok');
    await flush();
    writeTx.abort(new Error('Secrets transaction aborted'));

    await promise;
    expect(settled).toBe(true);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/aborted/);
  });

  it('propagates IndexedDB deletion failure when saving to session storage', async () => {
    const promise = saveApiKey('session-key', 'session', OPENAI_URL);

    await flush();
    const tx = idb.transactions[0]!;
    tx.abort(new Error('Device key delete blocked'));

    await expect(promise).rejects.toThrow(/Device key delete blocked/);
  });

  it('propagates session storage removal failure when saving to device storage', async () => {
    vi.mocked(browser.storage.session.remove).mockRejectedValueOnce(
      new Error('Session remove failed'),
    );

    const promise = saveApiKey('device-key', 'device', OPENAI_URL);

    await flush();
    const readTx = idb.transactions[0]!;
    readTx.requests[0]!.succeed(undefined);
    readTx.complete();

    for (let i = 0; i < 20 && idb.transactions.length < 2; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }

    const writeTx = idb.transactions[1]!;
    for (const req of writeTx.requests) req.succeed('ok');
    writeTx.complete();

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
    for (const req of tx.requests) req.succeed(undefined);
    tx.complete();

    await expect(promise).rejects.toThrow(/Session clear failed/);
  });
});
