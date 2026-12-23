import { browser } from 'wxt/browser';
import { SECRETS_IDB_NAME, SECRETS_IDB_STORE, SESSION_SECRET_KEY } from '@/data/keys';

const API_KEY_ENTRY = 'aiApiKey';
const WRAPPING_KEY_ENTRY = 'aiApiKeyWrap';
const AES_GCM_IV_BYTES = 12;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export type KeyStorage = 'device' | 'session';

export type ApiKeyStatus =
  | { state: 'bound'; origin: string }
  | { state: 'mismatch'; origin: string }
  | { state: 'legacy'; origin: null }
  | { state: 'none'; origin: null };

interface SessionSecretRecord {
  v: 1;
  origin: string;
  key: string;
}

interface EncryptedDeviceSecretRecord {
  v: 1;
  origin: string;
  iv: Uint8Array;
  ciphertext: ArrayBuffer;
}

interface DeviceSecretPayload {
  origin: string;
  key: string;
}

export function normalizeSecretOrigin(baseUrl: string): string | null {
  const trimmed = baseUrl.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (!url.origin || url.origin === 'null') return null;
    return url.origin;
  } catch {
    return null;
  }
}

function isCryptoKey(value: unknown): value is CryptoKey {
  if (!value || typeof value !== 'object') return false;
  if (typeof CryptoKey !== 'undefined' && value instanceof CryptoKey) return true;
  const candidate = value as Partial<CryptoKey>;
  return (
    candidate.type === 'secret' &&
    typeof candidate.extractable === 'boolean' &&
    Array.isArray(candidate.usages)
  );
}

function isSessionSecretRecord(value: unknown): value is SessionSecretRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Partial<SessionSecretRecord>;
  return (
    record.v === 1 &&
    typeof record.origin === 'string' &&
    record.origin.length > 0 &&
    typeof record.key === 'string' &&
    record.key.length > 0
  );
}

function toArrayBufferViewBytes(value: unknown): Uint8Array<ArrayBuffer> | null {
  if (value instanceof Uint8Array) {
    const copy = new Uint8Array(value.byteLength);
    copy.set(value);
    return copy;
  }
  if (ArrayBuffer.isView(value)) {
    const view = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    const copy = new Uint8Array(view.byteLength);
    copy.set(view);
    return copy;
  }
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value.slice(0));
  }
  return null;
}

function isEncryptedDeviceSecretRecord(value: unknown): value is EncryptedDeviceSecretRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Partial<EncryptedDeviceSecretRecord>;
  if (record.v !== 1 || typeof record.origin !== 'string' || record.origin.length === 0) {
    return false;
  }
  const iv = toArrayBufferViewBytes(record.iv);
  const ciphertext = toArrayBufferViewBytes(record.ciphertext);
  return Boolean(
    iv && iv.byteLength === AES_GCM_IV_BYTES && ciphertext && ciphertext.byteLength > 0,
  );
}

function openSecretsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(SECRETS_IDB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SECRETS_IDB_STORE)) {
        db.createObjectStore(SECRETS_IDB_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open the secrets store'));
    request.onblocked = () => reject(new Error('The secrets store is blocked by another tab'));
  });
}

async function withStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openSecretsDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      let settled = false;
      const fail = (error: unknown, fallback: string) => {
        if (settled) return;
        settled = true;
        reject(error ?? new Error(fallback));
      };
      let transaction: IDBTransaction;
      let request: IDBRequest<T>;
      try {
        transaction = db.transaction(SECRETS_IDB_STORE, mode);
        request = run(transaction.objectStore(SECRETS_IDB_STORE));
      } catch (error) {
        reject(error);
        return;
      }
      let result!: T;
      request.onsuccess = () => {
        result = request.result;
      };
      request.onerror = () => fail(request.error, 'Secrets store request failed');
      transaction.oncomplete = () => {
        if (settled) return;
        settled = true;
        resolve(result);
      };
      transaction.onabort = () => fail(transaction.error, 'Secrets transaction aborted');
      transaction.onerror = () => fail(transaction.error, 'Secrets transaction failed');
    });
  } finally {
    db.close();
  }
}

async function withStoreBatch(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest[],
): Promise<unknown[]> {
  const db = await openSecretsDb();
  try {
    return await new Promise<unknown[]>((resolve, reject) => {
      let settled = false;
      const fail = (error: unknown, fallback: string) => {
        if (settled) return;
        settled = true;
        reject(error ?? new Error(fallback));
      };
      let transaction: IDBTransaction;
      let requests: IDBRequest[];
      try {
        transaction = db.transaction(SECRETS_IDB_STORE, mode);
        requests = run(transaction.objectStore(SECRETS_IDB_STORE));
      } catch (error) {
        reject(error);
        return;
      }
      const results = new Array<unknown>(requests.length);
      for (const [index, request] of requests.entries()) {
        request.onsuccess = () => {
          results[index] = request.result;
        };
        request.onerror = () => fail(request.error, 'Secrets store request failed');
      }
      transaction.oncomplete = () => {
        if (settled) return;
        settled = true;
        resolve(results);
      };
      transaction.onabort = () => fail(transaction.error, 'Secrets transaction aborted');
      transaction.onerror = () => fail(transaction.error, 'Secrets transaction failed');
    });
  } finally {
    db.close();
  }
}

async function generateWrappingKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function encryptDeviceSecret(
  wrappingKey: CryptoKey,
  key: string,
  origin: string,
): Promise<EncryptedDeviceSecretRecord> {
  const iv = crypto.getRandomValues(new Uint8Array(AES_GCM_IV_BYTES));
  const payload: DeviceSecretPayload = { origin, key };
  const plaintext = textEncoder.encode(JSON.stringify(payload));
  const additionalData = textEncoder.encode(origin);
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData },
    wrappingKey,
    plaintext,
  );
  return {
    v: 1,
    origin,
    iv,
    ciphertext,
  };
}

async function decryptDeviceSecret(
  wrappingKey: CryptoKey,
  record: EncryptedDeviceSecretRecord,
  expectedOrigin: string,
): Promise<string | null> {
  if (record.origin !== expectedOrigin) return null;
  const iv = toArrayBufferViewBytes(record.iv);
  const ciphertext = toArrayBufferViewBytes(record.ciphertext);
  if (!iv || iv.byteLength !== AES_GCM_IV_BYTES || !ciphertext || ciphertext.byteLength === 0) {
    return null;
  }
  try {
    const additionalData = textEncoder.encode(expectedOrigin);
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData },
      wrappingKey,
      ciphertext,
    );
    const parsed = JSON.parse(textDecoder.decode(decrypted)) as Partial<DeviceSecretPayload>;
    if (
      parsed &&
      typeof parsed === 'object' &&
      parsed.origin === expectedOrigin &&
      typeof parsed.key === 'string' &&
      parsed.key.length > 0
    ) {
      return parsed.key;
    }
    return null;
  } catch {
    return null;
  }
}

async function readDeviceEntries(): Promise<{ entry: unknown; wrappingKey: unknown } | null> {
  try {
    const [entry, wrappingKey] = await withStoreBatch('readonly', (store) => [
      store.get(API_KEY_ENTRY),
      store.get(WRAPPING_KEY_ENTRY),
    ]);
    return { entry, wrappingKey };
  } catch {
    return null;
  }
}

async function readDeviceKey(expectedOrigin: string): Promise<string | null> {
  const entries = await readDeviceEntries();
  if (!entries) return null;
  const { entry, wrappingKey } = entries;
  if (!isEncryptedDeviceSecretRecord(entry)) return null;
  if (entry.origin !== expectedOrigin) return null;
  if (!isCryptoKey(wrappingKey)) return null;
  return decryptDeviceSecret(wrappingKey, entry, expectedOrigin);
}

async function writeDeviceKey(key: string, origin: string): Promise<void> {
  const existingWrappingKey = await withStore<unknown>('readonly', (store) =>
    store.get(WRAPPING_KEY_ENTRY),
  );
  let wrappingKey: CryptoKey;
  let shouldStoreWrappingKey = false;
  if (isCryptoKey(existingWrappingKey)) {
    wrappingKey = existingWrappingKey;
  } else {
    wrappingKey = await generateWrappingKey();
    shouldStoreWrappingKey = true;
  }

  const encryptedRecord = await encryptDeviceSecret(wrappingKey, key, origin);

  await withStoreBatch('readwrite', (store) => {
    const requests: IDBRequest[] = [];
    if (shouldStoreWrappingKey) {
      requests.push(store.put(wrappingKey, WRAPPING_KEY_ENTRY));
    }
    requests.push(store.put(encryptedRecord, API_KEY_ENTRY));
    return requests;
  });
}

async function deleteDeviceKey(): Promise<void> {
  await withStoreBatch('readwrite', (store) => [
    store.delete(API_KEY_ENTRY),
    store.delete(WRAPPING_KEY_ENTRY),
  ]);
}

export async function saveApiKey(key: string, storage: KeyStorage, baseUrl: string): Promise<void> {
  const trimmed = key.trim();
  if (!trimmed) throw new Error('API key cannot be empty');

  const origin = normalizeSecretOrigin(baseUrl);
  if (!origin) throw new Error('Provider base URL must be a valid origin');

  if (storage === 'session') {
    await browser.storage.session.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });
    const record: SessionSecretRecord = { v: 1, origin, key: trimmed };
    await browser.storage.session.set({ [SESSION_SECRET_KEY]: record });
    await deleteDeviceKey();
    return;
  }

  await writeDeviceKey(trimmed, origin);
  await browser.storage.session.remove(SESSION_SECRET_KEY);
}

export async function getApiKey(storage: KeyStorage, baseUrl: string): Promise<string | null> {
  const expectedOrigin = normalizeSecretOrigin(baseUrl);
  if (!expectedOrigin) return null;

  if (storage === 'session') {
    try {
      const result = await browser.storage.session.get(SESSION_SECRET_KEY);
      const value = result[SESSION_SECRET_KEY];
      if (!isSessionSecretRecord(value)) return null;
      return value.origin === expectedOrigin ? value.key : null;
    } catch {
      return null;
    }
  }

  return readDeviceKey(expectedOrigin);
}

export async function getApiKeyStatus(storage: KeyStorage, baseUrl: string): Promise<ApiKeyStatus> {
  const expectedOrigin = normalizeSecretOrigin(baseUrl);

  if (storage === 'session') {
    try {
      const result = await browser.storage.session.get(SESSION_SECRET_KEY);
      const value = result[SESSION_SECRET_KEY];
      if (typeof value === 'string' && value.length > 0) {
        return { state: 'legacy', origin: null };
      }
      if (!isSessionSecretRecord(value)) {
        return { state: 'none', origin: null };
      }
      if (expectedOrigin && value.origin === expectedOrigin) {
        return { state: 'bound', origin: value.origin };
      }
      return { state: 'mismatch', origin: value.origin };
    } catch {
      return { state: 'none', origin: null };
    }
  }

  const entries = await readDeviceEntries();
  if (!entries) return { state: 'none', origin: null };
  const { entry, wrappingKey } = entries;
  if (typeof entry === 'string' && entry.length > 0) {
    return { state: 'legacy', origin: null };
  }
  if (!isEncryptedDeviceSecretRecord(entry) || !isCryptoKey(wrappingKey)) {
    return { state: 'none', origin: null };
  }
  if (!expectedOrigin || entry.origin !== expectedOrigin) {
    return { state: 'mismatch', origin: entry.origin };
  }
  const decrypted = await decryptDeviceSecret(wrappingKey, entry, expectedOrigin);
  return decrypted ? { state: 'bound', origin: entry.origin } : { state: 'none', origin: null };
}

export async function clearApiKey(): Promise<void> {
  const results = await Promise.allSettled([
    deleteDeviceKey(),
    browser.storage.session.remove(SESSION_SECRET_KEY),
  ]);
  const failures = results.filter(
    (result): result is PromiseRejectedResult => result.status === 'rejected',
  );
  if (failures.length > 0) {
    const messages = failures.map((failure) =>
      failure.reason instanceof Error ? failure.reason.message : String(failure.reason),
    );
    throw new Error(`Failed to clear API key: ${messages.join('; ')}`);
  }
}

export function apiKeyHint(key: string): string {
  return key.trim().slice(-4);
}
