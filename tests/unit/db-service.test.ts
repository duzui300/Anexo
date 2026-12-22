import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DbCommand } from '@/data/commands';
import { createDefaultDb } from '@/data/defaults';
import { BACKUP_PREFIX, DB_KEY, LEGACY_SESSION_AI_HISTORY_KEY, MAX_BACKUPS } from '@/data/keys';
import { DbTooNewError } from '@/data/migrations';
import { SCHEMA_VERSION, type Folder } from '@/data/schema';

const { storage, mocks } = vi.hoisted(() => {
  const store = new Map<string, unknown>();

  const getImpl = async (key: string | string[] | null): Promise<Record<string, unknown>> => {
    if (key === null) {
      return Object.fromEntries(Array.from(store.entries(), ([k, v]) => [k, structuredClone(v)]));
    }
    if (Array.isArray(key)) {
      const result: Record<string, unknown> = {};
      for (const k of key) {
        if (store.has(k)) result[k] = structuredClone(store.get(k));
      }
      return result;
    }
    return store.has(key) ? { [key]: structuredClone(store.get(key)) } : {};
  };

  const setImpl = async (items: Record<string, unknown>): Promise<void> => {
    for (const [k, v] of Object.entries(items)) {
      store.set(k, structuredClone(v));
    }
  };

  const removeImpl = async (keys: string | string[]): Promise<void> => {
    const list = Array.isArray(keys) ? keys : [keys];
    for (const k of list) {
      store.delete(k);
    }
  };

  const storageLocal = {
    get: vi.fn(getImpl),
    set: vi.fn(setImpl),
    remove: vi.fn(removeImpl),
  };

  return {
    storage: {
      store,
      getImpl,
      setImpl,
      removeImpl,
    },
    mocks: {
      storageLocal,
      clearApiKey: vi.fn(async () => {}),
      logError: vi.fn(),
    },
  };
});

vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: mocks.storageLocal,
    },
  },
}));

vi.mock('@/platform/secrets', () => ({
  clearApiKey: () => mocks.clearApiKey(),
}));

vi.mock('@/platform/logger', () => ({
  log: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: (...args: unknown[]) => mocks.logError(...args),
  },
}));

import { dispatchCommand, getDb, initDb, resetDbCache } from '@/data/db-service';

function makeFolder(id: string, name: string, now = 1_700_000_000_000): Folder {
  return {
    id,
    name,
    color: null,
    parentId: null,
    order: 0,
    createdAt: now,
    updatedAt: now,
  };
}

function createDeferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

beforeEach(() => {
  resetDbCache();
  storage.store.clear();
  mocks.storageLocal.get.mockReset();
  mocks.storageLocal.get.mockImplementation(storage.getImpl);
  mocks.storageLocal.set.mockReset();
  mocks.storageLocal.set.mockImplementation(storage.setImpl);
  mocks.storageLocal.remove.mockReset();
  mocks.storageLocal.remove.mockImplementation(storage.removeImpl);
  mocks.clearApiKey.mockReset();
  mocks.clearApiKey.mockResolvedValue(undefined);
  mocks.logError.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('db-service initialization and caching', () => {
  it('initializes and persists a default database when storage is empty', async () => {
    const db = await initDb();

    expect(db.schemaVersion).toBe(SCHEMA_VERSION);
    expect(db.revision).toBe(0);
    expect(mocks.storageLocal.get).toHaveBeenCalledWith(DB_KEY);
    expect(mocks.storageLocal.set).toHaveBeenCalledTimes(1);
    expect(mocks.storageLocal.set).toHaveBeenCalledWith({ [DB_KEY]: db });
    expect(storage.store.get(DB_KEY)).toEqual(db);
  });

  it('loads existing stored data without rewriting storage', async () => {
    const existing = createDefaultDb(1_700_000_000_000);
    existing.revision = 4;
    existing.settings.theme = 'dark';
    storage.store.set(DB_KEY, existing);

    const db = await initDb();

    expect(db.revision).toBe(4);
    expect(db.settings.theme).toBe('dark');
    expect(mocks.storageLocal.set).not.toHaveBeenCalled();
  });

  it('reuses the in-memory cache in getDb and reloads after resetDbCache', async () => {
    const initialized = await initDb();
    expect(mocks.storageLocal.get).toHaveBeenCalledTimes(1);

    const cached = await getDb();
    expect(cached).toBe(initialized);
    expect(mocks.storageLocal.get).toHaveBeenCalledTimes(1);

    resetDbCache();

    const reloaded = await getDb();
    expect(reloaded).toEqual(initialized);
    expect(reloaded).not.toBe(initialized);
    expect(mocks.storageLocal.get).toHaveBeenCalledTimes(2);
  });
});

describe('db-service command serialization and mutations', () => {
  it('serializes concurrent dispatchCommand calls in FIFO order', async () => {
    await initDb();
    mocks.storageLocal.set.mockClear();

    const firstWriteStarted = createDeferred();
    const releaseFirstWrite = createDeferred();
    const writeOrder: number[] = [];

    mocks.storageLocal.set.mockImplementation(async (items: Record<string, unknown>) => {
      const db = items[DB_KEY] as { revision: number };
      writeOrder.push(db.revision);
      if (db.revision === 1) {
        firstWriteStarted.resolve();
        await releaseFirstWrite.promise;
      }
      await storage.setImpl(items);
    });

    const p1 = dispatchCommand({
      kind: 'folder/create',
      folder: makeFolder('f-1', 'First'),
    });
    const p2 = dispatchCommand({
      kind: 'folder/create',
      folder: makeFolder('f-2', 'Second'),
    });
    const p3 = dispatchCommand({
      kind: 'folder/update',
      id: 'f-1',
      patch: { name: 'First Renamed' },
    });

    await firstWriteStarted.promise;
    // While the first write is still pending, later queued commands must not have written yet.
    expect(writeOrder).toEqual([1]);

    releaseFirstWrite.resolve();
    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);

    expect(writeOrder).toEqual([1, 2, 3]);
    expect(r1.revision).toBe(1);
    expect(r2.revision).toBe(2);
    expect(r3.revision).toBe(3);
    expect(Object.keys(r3.folders).sort()).toEqual(['f-1', 'f-2']);
    expect(r3.folders['f-1']?.name).toBe('First Renamed');
  });

  it('continues processing queued commands after an earlier command fails', async () => {
    await initDb();

    const failing = dispatchCommand({
      kind: 'folder/update',
      id: 'missing-folder',
      patch: { name: 'Nope' },
    });
    const succeeding = dispatchCommand({
      kind: 'flags/patch',
      patch: { welcomeSeen: true },
    });

    await expect(failing).rejects.toThrow(/Folder not found: missing-folder/);
    const result = await succeeding;
    expect(result.revision).toBe(1);
    expect(result.flags.welcomeSeen).toBe(true);
  });

  it('increments revision and updates updatedAt on each mutation', async () => {
    const nowSpy = vi.spyOn(Date, 'now');
    nowSpy.mockReturnValue(1_700_000_001_000);
    const initial = await initDb();
    expect(initial.revision).toBe(0);
    expect(initial.updatedAt).toBe(1_700_000_001_000);

    nowSpy.mockReturnValue(1_700_000_005_000);
    const afterFirst = await dispatchCommand({
      kind: 'settings/patch',
      patch: { theme: 'dark' },
    });
    expect(afterFirst.revision).toBe(1);
    expect(afterFirst.updatedAt).toBe(1_700_000_005_000);
    expect(afterFirst.settings.theme).toBe('dark');

    nowSpy.mockReturnValue(1_700_000_010_000);
    const afterSecond = await dispatchCommand({
      kind: 'flags/patch',
      patch: { welcomeSeen: true },
    });
    expect(afterSecond.revision).toBe(2);
    expect(afterSecond.updatedAt).toBe(1_700_000_010_000);
    expect(afterSecond.flags.welcomeSeen).toBe(true);

    const cached = await getDb();
    expect(cached).toBe(afterSecond);
    expect(storage.store.get(DB_KEY)).toEqual(afterSecond);
  });
});

describe('db-service schema version protection and corruption recovery', () => {
  it('refuses to overwrite newer stored data and throws DbTooNewError', async () => {
    const futureDb = {
      ...createDefaultDb(1_700_000_000_000),
      schemaVersion: SCHEMA_VERSION + 1,
      revision: 99,
    };
    storage.store.set(DB_KEY, futureDb);

    await expect(initDb()).rejects.toBeInstanceOf(DbTooNewError);
    await expect(getDb()).rejects.toBeInstanceOf(DbTooNewError);
    await expect(
      dispatchCommand({ kind: 'flags/patch', patch: { welcomeSeen: true } }),
    ).rejects.toBeInstanceOf(DbTooNewError);

    expect(mocks.storageLocal.set).not.toHaveBeenCalled();
    expect(storage.store.get(DB_KEY)).toEqual(futureDb);
    const backupKeys = Array.from(storage.store.keys()).filter((k) => k.startsWith(BACKUP_PREFIX));
    expect(backupKeys).toHaveLength(0);
    expect(mocks.logError).toHaveBeenCalled();
  });

  it('backs up corrupted storage and recovers with a clean default DB', async () => {
    const corrupted = { schemaVersion: 1, folders: 'not-a-record' };
    storage.store.set(DB_KEY, corrupted);

    vi.spyOn(Date, 'now').mockReturnValue(1_700_000_123_456);
    const recovered = await initDb();

    expect(recovered.schemaVersion).toBe(SCHEMA_VERSION);
    expect(recovered.revision).toBe(0);
    expect(recovered.folders).toEqual({});
    expect(storage.store.get(`${BACKUP_PREFIX}1700000123456`)).toEqual(corrupted);
    expect(mocks.logError).toHaveBeenCalled();
  });

  it('prunes oldest backups when exceeding MAX_BACKUPS while preserving other keys', async () => {
    storage.store.set('anexo:unrelated', { keep: true });
    const nowSpy = vi.spyOn(Date, 'now');

    const totalBackups = MAX_BACKUPS + 2;
    for (let i = 1; i <= totalBackups; i += 1) {
      resetDbCache();
      storage.store.set(DB_KEY, `corrupted-payload-${i}`);
      nowSpy.mockReturnValue(1_700_000_000_000 + i * 1_000);
      await initDb();
    }

    const remainingBackupKeys = Array.from(storage.store.keys())
      .filter((k) => k.startsWith(BACKUP_PREFIX))
      .sort();

    expect(remainingBackupKeys).toHaveLength(MAX_BACKUPS);
    expect(remainingBackupKeys).toEqual([
      `${BACKUP_PREFIX}${1_700_000_003_000}`,
      `${BACKUP_PREFIX}${1_700_000_004_000}`,
      `${BACKUP_PREFIX}${1_700_000_005_000}`,
    ]);
    expect(storage.store.get(`${BACKUP_PREFIX}${1_700_000_005_000}`)).toBe('corrupted-payload-5');
    expect(storage.store.get('anexo:unrelated')).toEqual({ keep: true });
  });

  it('recovers cleanly even if writing the corrupted backup fails', async () => {
    storage.store.set(DB_KEY, 'corrupted-data');
    mocks.storageLocal.set.mockRejectedValueOnce(new Error('Quota exceeded'));

    const recovered = await initDb();

    expect(recovered.schemaVersion).toBe(SCHEMA_VERSION);
    expect(recovered.revision).toBe(0);
    expect(mocks.logError).toHaveBeenCalledWith('Failed to write Anexo backup', expect.any(Error));
  });
});

describe('db-service replace and reset commands', () => {
  it('backs up current DB on db/replace without calling clearApiKey', async () => {
    const nowSpy = vi.spyOn(Date, 'now');
    nowSpy.mockReturnValue(1_700_000_001_000);
    await initDb();
    const beforeReplace = await dispatchCommand({
      kind: 'folder/create',
      folder: makeFolder('f-old', 'Old Folder', 1_700_000_001_000),
    });

    const replacement = createDefaultDb(1_700_000_002_000);
    replacement.settings.theme = 'light';
    nowSpy.mockReturnValue(1_700_000_003_000);

    const command: DbCommand = { kind: 'db/replace', db: replacement };
    const afterReplace = await dispatchCommand(command);

    expect(afterReplace.revision).toBe(beforeReplace.revision + 1);
    expect(afterReplace.updatedAt).toBe(1_700_000_003_000);
    expect(afterReplace.settings.theme).toBe('light');
    expect(afterReplace.folders).toEqual({});
    expect(storage.store.get(`${BACKUP_PREFIX}1700000003000`)).toEqual(beforeReplace);
    expect(mocks.clearApiKey).not.toHaveBeenCalled();
  });

  it('backs up current DB and calls clearApiKey on db/reset', async () => {
    const nowSpy = vi.spyOn(Date, 'now');
    nowSpy.mockReturnValue(1_700_000_001_000);
    await initDb();
    const beforeReset = await dispatchCommand({
      kind: 'settings/patch',
      patch: { theme: 'dark' },
    });

    nowSpy.mockReturnValue(1_700_000_009_000);
    const afterReset = await dispatchCommand({ kind: 'db/reset' });

    expect(afterReset.revision).toBe(beforeReset.revision + 1);
    expect(afterReset.updatedAt).toBe(1_700_000_009_000);
    expect(afterReset.settings.theme).toBe('system');
    expect(storage.store.get(`${BACKUP_PREFIX}1700000009000`)).toEqual(beforeReset);
    expect(mocks.clearApiKey).toHaveBeenCalledTimes(1);
  });

  it('still resolves db/reset and logs an error if clearApiKey rejects', async () => {
    await initDb();
    mocks.clearApiKey.mockRejectedValueOnce(new Error('IndexedDB unavailable'));

    const afterReset = await dispatchCommand({ kind: 'db/reset' });

    expect(afterReset.revision).toBe(1);
    expect(mocks.clearApiKey).toHaveBeenCalledTimes(1);
    expect(mocks.logError).toHaveBeenCalledWith(
      'Failed to clear API key during db/reset',
      expect.any(Error),
    );
  });

  it('removes legacy anexo:sessionAiHistory during initDb and db/reset', async () => {
    storage.store.set(LEGACY_SESSION_AI_HISTORY_KEY, {
      messages: [{ id: 't1', role: 'assistant', content: 'Secret response' }],
    });

    await initDb();
    expect(storage.store.has(LEGACY_SESSION_AI_HISTORY_KEY)).toBe(false);
    expect(mocks.storageLocal.remove).toHaveBeenCalledWith(LEGACY_SESSION_AI_HISTORY_KEY);

    storage.store.set(LEGACY_SESSION_AI_HISTORY_KEY, {
      messages: [{ id: 't2', role: 'assistant', content: 'Another response' }],
    });
    await dispatchCommand({ kind: 'db/reset' });
    expect(storage.store.has(LEGACY_SESSION_AI_HISTORY_KEY)).toBe(false);
    expect(mocks.storageLocal.remove).toHaveBeenCalledWith(LEGACY_SESSION_AI_HISTORY_KEY);
  });
});
