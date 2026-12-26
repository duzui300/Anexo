import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DbCommand } from '@/data/commands';
import { createDefaultDb, DEFAULT_SETTINGS } from '@/data/defaults';
import {
  BACKUP_PREFIX,
  DB_KEY,
  LEGACY_SESSION_AI_HISTORY_KEY,
  MAX_BACKUPS,
  PENDING_FOLDER_SESSION_PREFIX,
  PENDING_JUMP_SESSION_PREFIX,
  SESSION_SECRET_KEY,
} from '@/data/keys';
import { DbTooNewError } from '@/data/migrations';
import { SCHEMA_VERSION, type Folder } from '@/data/schema';

const { storage, mocks } = vi.hoisted(() => {
  const store = new Map<string, unknown>();
  const sessionStore = new Map<string, unknown>();

  const makeStorageImpl = (map: Map<string, unknown>) => {
    const getImpl = async (key: string | string[] | null): Promise<Record<string, unknown>> => {
      if (key === null) {
        return Object.fromEntries(Array.from(map.entries(), ([k, v]) => [k, structuredClone(v)]));
      }
      if (Array.isArray(key)) {
        const result: Record<string, unknown> = {};
        for (const k of key) {
          if (map.has(k)) result[k] = structuredClone(map.get(k));
        }
        return result;
      }
      return map.has(key) ? { [key]: structuredClone(map.get(key)) } : {};
    };

    const setImpl = async (items: Record<string, unknown>): Promise<void> => {
      for (const [k, v] of Object.entries(items)) {
        map.set(k, structuredClone(v));
      }
    };

    const removeImpl = async (keys: string | string[]): Promise<void> => {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) {
        map.delete(k);
      }
    };

    return { getImpl, setImpl, removeImpl };
  };

  const { getImpl, setImpl, removeImpl } = makeStorageImpl(store);
  const {
    getImpl: sessionGetImpl,
    setImpl: sessionSetImpl,
    removeImpl: sessionRemoveImpl,
  } = makeStorageImpl(sessionStore);

  const storageLocal = {
    get: vi.fn(getImpl),
    set: vi.fn(setImpl),
    remove: vi.fn(removeImpl),
    setAccessLevel: vi.fn(async (_opts: { accessLevel: string }) => {}),
  };

  const storageSession = {
    get: vi.fn(sessionGetImpl),
    set: vi.fn(sessionSetImpl),
    remove: vi.fn(sessionRemoveImpl),
    setAccessLevel: vi.fn(async (_opts: { accessLevel: string }) => {}),
  };

  const tabs = {
    query: vi.fn<(queryInfo: { url?: string[] }) => Promise<Array<{ id?: number }>>>(
      async () => [],
    ),
    sendMessage: vi.fn<(tabId: number, message: unknown) => Promise<unknown>>(
      async () => undefined,
    ),
  };

  const permissions = {
    getAll: vi.fn<() => Promise<{ origins?: string[] }>>(async () => ({ origins: [] })),
    remove: vi.fn<(perms: { origins?: string[] }) => Promise<boolean>>(async () => true),
  };

  const runtime = {
    getManifest: vi.fn(() => ({
      host_permissions: ['https://chatgpt.com/*', 'https://chat.openai.com/*'],
    })),
  };

  return {
    storage: {
      store,
      sessionStore,
      getImpl,
      setImpl,
      removeImpl,
      sessionGetImpl,
      sessionSetImpl,
      sessionRemoveImpl,
    },
    mocks: {
      storageLocal,
      storageSession,
      tabs,
      permissions,
      runtime,
      clearApiKey: vi.fn(async () => {}),
      logWarn: vi.fn(),
      logError: vi.fn(),
    },
  };
});

vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: mocks.storageLocal,
      session: mocks.storageSession,
    },
    tabs: mocks.tabs,
    permissions: mocks.permissions,
    runtime: mocks.runtime,
  },
}));

vi.mock('@/platform/secrets', () => ({
  clearApiKey: () => mocks.clearApiKey(),
}));

vi.mock('@/platform/logger', () => ({
  log: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: (...args: unknown[]) => mocks.logWarn(...args),
    error: (...args: unknown[]) => mocks.logError(...args),
  },
}));

import {
  clearBackups,
  deleteBackup,
  dispatchCommand,
  getDb,
  initDb,
  listBackups,
  resetDbCache,
  restoreBackup,
} from '@/data/db-service';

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
  storage.sessionStore.clear();
  mocks.storageLocal.get.mockReset();
  mocks.storageLocal.get.mockImplementation(storage.getImpl);
  mocks.storageLocal.set.mockReset();
  mocks.storageLocal.set.mockImplementation(storage.setImpl);
  mocks.storageLocal.remove.mockReset();
  mocks.storageLocal.remove.mockImplementation(storage.removeImpl);
  mocks.storageLocal.setAccessLevel.mockReset();
  mocks.storageLocal.setAccessLevel.mockResolvedValue(undefined);
  mocks.storageSession.get.mockReset();
  mocks.storageSession.get.mockImplementation(storage.sessionGetImpl);
  mocks.storageSession.set.mockReset();
  mocks.storageSession.set.mockImplementation(storage.sessionSetImpl);
  mocks.storageSession.remove.mockReset();
  mocks.storageSession.remove.mockImplementation(storage.sessionRemoveImpl);
  mocks.storageSession.setAccessLevel.mockReset();
  mocks.storageSession.setAccessLevel.mockResolvedValue(undefined);
  mocks.tabs.query.mockReset();
  mocks.tabs.query.mockResolvedValue([]);
  mocks.tabs.sendMessage.mockReset();
  mocks.tabs.sendMessage.mockResolvedValue(undefined);
  mocks.clearApiKey.mockReset();
  mocks.clearApiKey.mockResolvedValue(undefined);
  mocks.permissions.getAll.mockReset();
  mocks.permissions.getAll.mockResolvedValue({ origins: [] });
  mocks.permissions.remove.mockReset();
  mocks.permissions.remove.mockResolvedValue(true);
  mocks.runtime.getManifest.mockReset();
  mocks.runtime.getManifest.mockReturnValue({
    host_permissions: ['https://chatgpt.com/*', 'https://chat.openai.com/*'],
  });
  mocks.logWarn.mockReset();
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

  it('sanitizes settings.ai when backing up corrupted object payloads during recovery', async () => {
    const corrupted = {
      schemaVersion: 1,
      folders: 'not-a-record',
      settings: {
        theme: 'dark',
        ai: {
          enabled: true,
          baseUrl: 'https://secret.example/v1',
          model: 'gpt-5',
          keyHint: '9999',
        },
      },
    };
    storage.store.set(DB_KEY, corrupted);

    vi.spyOn(Date, 'now').mockReturnValue(1_700_000_234_567);
    const recovered = await initDb();

    expect(recovered.schemaVersion).toBe(SCHEMA_VERSION);
    const backedUp = storage.store.get(`${BACKUP_PREFIX}1700000234567`) as {
      settings: { theme: string; ai: unknown };
    };
    expect(backedUp.settings.theme).toBe('dark');
    expect(backedUp.settings.ai).toEqual(DEFAULT_SETTINGS.ai);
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
  it('backs up current DB with sanitized settings.ai on db/replace without calling clearApiKey', async () => {
    const nowSpy = vi.spyOn(Date, 'now');
    nowSpy.mockReturnValue(1_700_000_001_000);
    await initDb();
    await dispatchCommand({
      kind: 'settings/patch',
      patch: {
        ai: {
          enabled: true,
          baseUrl: 'https://private.example/v1',
          model: 'gpt-5',
          utilityModel: 'gpt-5-mini',
          keyHint: '4242',
          consentAt: 1_700_000_001_000,
        },
      },
    });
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
    const expectedBackup = structuredClone(beforeReplace);
    expectedBackup.settings.ai = structuredClone(DEFAULT_SETTINGS.ai);
    expect(storage.store.get(`${BACKUP_PREFIX}1700000003000`)).toEqual(expectedBackup);
    expect(mocks.clearApiKey).not.toHaveBeenCalled();
  });

  it('backs up sanitized DB, preserves settings.ai, and skips clearApiKey/permission revocation on db/resetWorkspace', async () => {
    const nowSpy = vi.spyOn(Date, 'now');
    nowSpy.mockReturnValue(1_700_000_001_000);
    await initDb();
    await dispatchCommand({
      kind: 'settings/patch',
      patch: {
        theme: 'dark',
        ai: {
          enabled: true,
          baseUrl: 'https://private.example/v1',
          model: 'gpt-5',
          keyHint: '7777',
          consentAt: 1_700_000_001_000,
        },
      },
    });
    const beforeReset = await dispatchCommand({
      kind: 'folder/create',
      folder: makeFolder('f-work', 'Work', 1_700_000_001_000),
    });
    mocks.permissions.remove.mockClear();
    mocks.permissions.getAll.mockResolvedValue({
      origins: ['https://chatgpt.com/*', 'https://private.example/*'],
    });

    nowSpy.mockReturnValue(1_700_000_008_000);
    const afterReset = await dispatchCommand({ kind: 'db/resetWorkspace' });

    expect(afterReset.revision).toBe(beforeReset.revision + 1);
    expect(afterReset.updatedAt).toBe(1_700_000_008_000);
    expect(afterReset.folders).toEqual({});
    expect(afterReset.settings.theme).toBe('system');
    expect(afterReset.settings.ai).toEqual(beforeReset.settings.ai);

    const expectedBackup = structuredClone(beforeReset);
    expectedBackup.settings.ai = structuredClone(DEFAULT_SETTINGS.ai);
    expect(storage.store.get(`${BACKUP_PREFIX}1700000008000`)).toEqual(expectedBackup);
    expect(mocks.clearApiKey).not.toHaveBeenCalled();
    expect(mocks.permissions.remove).not.toHaveBeenCalled();
  });

  it('writes no backup, purges existing backups, and calls clearApiKey on db/reset', async () => {
    const nowSpy = vi.spyOn(Date, 'now');
    nowSpy.mockReturnValue(1_700_000_001_000);
    await initDb();
    storage.store.set(`${BACKUP_PREFIX}1700000000100`, createDefaultDb(1_700_000_000_100));
    storage.store.set(`${BACKUP_PREFIX}1700000000200`, createDefaultDb(1_700_000_000_200));
    storage.store.set('anexo:unrelated', { keep: true });

    const beforeReset = await dispatchCommand({
      kind: 'settings/patch',
      patch: {
        theme: 'dark',
        ai: {
          enabled: true,
          baseUrl: 'https://private.example/v1',
          model: 'gpt-5',
          keyHint: '1234',
        },
      },
    });

    nowSpy.mockReturnValue(1_700_000_009_000);
    const afterReset = await dispatchCommand({ kind: 'db/reset' });

    expect(afterReset.revision).toBe(beforeReset.revision + 1);
    expect(afterReset.updatedAt).toBe(1_700_000_009_000);
    expect(afterReset.settings.theme).toBe('system');
    expect(afterReset.settings.ai).toEqual(DEFAULT_SETTINGS.ai);
    const remainingBackups = Array.from(storage.store.keys()).filter((k) =>
      k.startsWith(BACKUP_PREFIX),
    );
    expect(remainingBackups).toEqual([]);
    expect(storage.store.get('anexo:unrelated')).toEqual({ keep: true });
    expect(mocks.clearApiKey).toHaveBeenCalledTimes(1);
  });

  it('propagates clearApiKey errors from db/reset', async () => {
    await initDb();
    mocks.clearApiKey.mockRejectedValueOnce(new Error('IndexedDB unavailable'));

    await expect(dispatchCommand({ kind: 'db/reset' })).rejects.toThrow(/IndexedDB unavailable/);
    expect(mocks.clearApiKey).toHaveBeenCalledTimes(1);
  });

  it('backs up sanitized DB before applying db/merge without calling clearApiKey', async () => {
    const nowSpy = vi.spyOn(Date, 'now');
    nowSpy.mockReturnValue(1_700_000_001_000);
    await initDb();
    await dispatchCommand({
      kind: 'settings/patch',
      patch: {
        ai: {
          enabled: true,
          baseUrl: 'https://merge.example/v1',
          model: 'gpt-5',
          keyHint: '8888',
        },
      },
    });
    const beforeMerge = await dispatchCommand({
      kind: 'folder/create',
      folder: makeFolder('f-local', 'Local Folder', 1_700_000_001_000),
    });

    const incoming = createDefaultDb(1_700_000_002_000);
    incoming.folders['f-incoming'] = makeFolder('f-incoming', 'Incoming Folder', 1_700_000_002_000);
    nowSpy.mockReturnValue(1_700_000_005_000);

    const afterMerge = await dispatchCommand({ kind: 'db/merge', db: incoming });

    expect(afterMerge.revision).toBe(beforeMerge.revision + 1);
    expect(Object.keys(afterMerge.folders).sort()).toEqual(['f-incoming', 'f-local']);
    const expectedBackup = structuredClone(beforeMerge);
    expectedBackup.settings.ai = structuredClone(DEFAULT_SETTINGS.ai);
    expect(storage.store.get(`${BACKUP_PREFIX}1700000005000`)).toEqual(expectedBackup);
    expect(mocks.clearApiKey).not.toHaveBeenCalled();
  });

  it('lists automatic backups newest-first with counts and flags invalid backups', async () => {
    const db1 = createDefaultDb(1_700_000_001_000);
    db1.folders.f1 = makeFolder('f1', 'One');
    const db2 = createDefaultDb(1_700_000_002_000);
    db2.folders.f1 = makeFolder('f1', 'One');
    db2.folders.f2 = makeFolder('f2', 'Two');

    storage.store.set(`${BACKUP_PREFIX}1700000001000`, db1);
    storage.store.set(`${BACKUP_PREFIX}1700000003000`, db2);
    storage.store.set(`${BACKUP_PREFIX}1700000002000`, 'corrupted-backup');
    storage.store.set('anexo:unrelated', { ignored: true });

    const backups = await listBackups();

    expect(backups).toEqual([
      {
        key: `${BACKUP_PREFIX}1700000003000`,
        timestamp: 1_700_000_003_000,
        folders: 2,
        bookmarks: 0,
        notes: 0,
        prompts: 0,
        valid: true,
      },
      {
        key: `${BACKUP_PREFIX}1700000002000`,
        timestamp: 1_700_000_002_000,
        folders: 0,
        bookmarks: 0,
        notes: 0,
        prompts: 0,
        valid: false,
      },
      {
        key: `${BACKUP_PREFIX}1700000001000`,
        timestamp: 1_700_000_001_000,
        folders: 1,
        bookmarks: 0,
        notes: 0,
        prompts: 0,
        valid: true,
      },
    ]);
  });

  it('restores a backup while backing up current DB and preserving local settings.ai', async () => {
    const nowSpy = vi.spyOn(Date, 'now');
    nowSpy.mockReturnValue(1_700_000_001_000);
    await initDb();
    await dispatchCommand({
      kind: 'settings/patch',
      patch: {
        ai: {
          enabled: true,
          baseUrl: 'https://local.example/v1',
          model: 'gpt-5',
          keyHint: '5678',
        },
      },
    });
    const current = await dispatchCommand({
      kind: 'folder/create',
      folder: makeFolder('f-current', 'Current', 1_700_000_001_000),
    });

    const snapshot = createDefaultDb(1_700_000_000_500);
    snapshot.folders['f-restored'] = makeFolder('f-restored', 'Restored', 1_700_000_000_500);
    snapshot.settings.theme = 'dark';
    snapshot.settings.ai.enabled = false;
    snapshot.settings.ai.baseUrl = 'https://old.example/v1';
    const backupKey = `${BACKUP_PREFIX}1700000000500`;
    storage.store.set(backupKey, snapshot);

    nowSpy.mockReturnValue(1_700_000_010_000);
    const restored = await restoreBackup(backupKey);

    expect(restored.revision).toBe(current.revision + 1);
    expect(restored.updatedAt).toBe(1_700_000_010_000);
    expect(restored.folders['f-restored']?.name).toBe('Restored');
    expect(restored.folders['f-current']).toBeUndefined();
    expect(restored.settings.theme).toBe('dark');
    expect(restored.settings.ai).toEqual(current.settings.ai);
    const expectedBackup = structuredClone(current);
    expectedBackup.settings.ai = structuredClone(DEFAULT_SETTINGS.ai);
    expect(storage.store.get(`${BACKUP_PREFIX}1700000010000`)).toEqual(expectedBackup);
  });

  it('rejects invalid or missing keys in restoreBackup without overwriting current DB', async () => {
    await initDb();
    await expect(restoreBackup('anexo:db')).rejects.toThrow(/Invalid backup key/);
    await expect(restoreBackup(`${BACKUP_PREFIX}9999`)).rejects.toThrow(/Backup not found/);
  });

  it('deletes a single backup key and rejects non-backup keys in deleteBackup', async () => {
    await initDb();
    const key1 = `${BACKUP_PREFIX}1700000001000`;
    const key2 = `${BACKUP_PREFIX}1700000002000`;
    storage.store.set(key1, createDefaultDb(1_700_000_001_000));
    storage.store.set(key2, createDefaultDb(1_700_000_002_000));

    await deleteBackup(key1);
    expect(storage.store.has(key1)).toBe(false);
    expect(storage.store.has(key2)).toBe(true);
    expect(storage.store.has(DB_KEY)).toBe(true);

    await expect(deleteBackup(DB_KEY)).rejects.toThrow(/Invalid backup key/);
    await expect(deleteBackup('anexo:other')).rejects.toThrow(/Invalid backup key/);
    expect(storage.store.has(DB_KEY)).toBe(true);
  });

  it('clears all backup keys while leaving anexo:db and unrelated keys intact in clearBackups', async () => {
    await initDb();
    storage.store.set(`${BACKUP_PREFIX}1700000001000`, createDefaultDb(1_700_000_001_000));
    storage.store.set(`${BACKUP_PREFIX}1700000002000`, 'corrupted');
    storage.store.set('anexo:unrelated', { keep: true });

    await clearBackups();

    const remainingBackups = Array.from(storage.store.keys()).filter((k) =>
      k.startsWith(BACKUP_PREFIX),
    );
    expect(remainingBackups).toEqual([]);
    expect(storage.store.has(DB_KEY)).toBe(true);
    expect(storage.store.get('anexo:unrelated')).toEqual({ keep: true });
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

  it('clears all session tab handoffs on db/reset and db/resetWorkspace while keeping unrelated session keys', async () => {
    await initDb();
    storage.sessionStore.set(`${PENDING_JUMP_SESSION_PREFIX}10`, { conversationId: 'c1' });
    storage.sessionStore.set(`${PENDING_FOLDER_SESSION_PREFIX}20`, { folderId: 'f1' });
    storage.sessionStore.set(SESSION_SECRET_KEY, { keep: 'secret' });
    storage.sessionStore.set('anexo:otherSession', { keep: true });

    await dispatchCommand({ kind: 'db/resetWorkspace' });

    expect(storage.sessionStore.has(`${PENDING_JUMP_SESSION_PREFIX}10`)).toBe(false);
    expect(storage.sessionStore.has(`${PENDING_FOLDER_SESSION_PREFIX}20`)).toBe(false);
    expect(storage.sessionStore.get(SESSION_SECRET_KEY)).toEqual({ keep: 'secret' });
    expect(storage.sessionStore.get('anexo:otherSession')).toEqual({ keep: true });

    storage.sessionStore.set(`${PENDING_JUMP_SESSION_PREFIX}30`, { conversationId: 'c2' });
    storage.sessionStore.set(`${PENDING_FOLDER_SESSION_PREFIX}40`, { folderId: 'f2' });

    await dispatchCommand({ kind: 'db/reset' });

    expect(storage.sessionStore.has(`${PENDING_JUMP_SESSION_PREFIX}30`)).toBe(false);
    expect(storage.sessionStore.has(`${PENDING_FOLDER_SESSION_PREFIX}40`)).toBe(false);
    expect(storage.sessionStore.get(SESSION_SECRET_KEY)).toEqual({ keep: 'secret' });
    expect(storage.sessionStore.get('anexo:otherSession')).toEqual({ keep: true });
  });
});

describe('db-service optional host permission reconciliation', () => {
  it('revokes stale provider origin on settings/patch when switching providers', async () => {
    await initDb();
    mocks.permissions.getAll.mockResolvedValue({
      origins: [
        'https://chatgpt.com/*',
        'https://chat.openai.com/*',
        'https://api.openai.com/*',
        'https://api.anthropic.com/*',
      ],
    });

    await dispatchCommand({
      kind: 'settings/patch',
      patch: {
        ai: {
          enabled: true,
          preset: 'anthropic',
          baseUrl: 'https://api.anthropic.com/v1',
          model: 'claude-sonnet-4',
        },
      },
    });

    expect(mocks.permissions.remove).toHaveBeenCalledTimes(1);
    expect(mocks.permissions.remove).toHaveBeenCalledWith({
      origins: ['https://api.openai.com/*'],
    });
  });

  it('preserves local provider origin on settings/patch without an API key', async () => {
    await initDb();
    mocks.permissions.getAll.mockResolvedValue({
      origins: ['https://chatgpt.com/*', 'https://api.openai.com/*', 'http://localhost/*'],
    });

    await dispatchCommand({
      kind: 'settings/patch',
      patch: {
        ai: {
          enabled: true,
          preset: 'ollama',
          baseUrl: 'http://localhost:11434/v1',
          model: 'llama3',
          keyHint: null,
        },
      },
    });

    expect(mocks.permissions.remove).toHaveBeenCalledWith({
      origins: ['https://api.openai.com/*'],
    });
  });

  it('revokes all optional origins on settings/patch when AI is disabled (key cleared)', async () => {
    await initDb();
    mocks.permissions.getAll.mockResolvedValue({
      origins: ['https://chatgpt.com/*', 'https://api.openai.com/*'],
    });

    await dispatchCommand({
      kind: 'settings/patch',
      patch: {
        ai: {
          enabled: false,
          keyHint: null,
        },
      },
    });

    expect(mocks.permissions.remove).toHaveBeenCalledWith({
      origins: ['https://api.openai.com/*'],
    });
  });

  it('reconciles stale optional origins on db/replace while keeping active local AI origin', async () => {
    await initDb();
    await dispatchCommand({
      kind: 'settings/patch',
      patch: {
        ai: {
          enabled: true,
          preset: 'openai',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-5',
        },
      },
    });
    mocks.permissions.remove.mockClear();
    mocks.permissions.getAll.mockResolvedValue({
      origins: ['https://chatgpt.com/*', 'https://api.openai.com/*', 'https://stale.example.com/*'],
    });

    await dispatchCommand({ kind: 'db/replace', db: createDefaultDb(1_700_000_002_000) });

    expect(mocks.permissions.remove).toHaveBeenCalledWith({
      origins: ['https://stale.example.com/*'],
    });
  });

  it('revokes all optional origins on db/reset while preserving required ChatGPT origins', async () => {
    await initDb();
    mocks.permissions.getAll.mockResolvedValue({
      origins: [
        'https://chatgpt.com/*',
        'https://chat.openai.com/*',
        'https://api.openai.com/*',
        'https://openrouter.ai/*',
      ],
    });

    await dispatchCommand({ kind: 'db/reset' });

    expect(mocks.clearApiKey).toHaveBeenCalledTimes(1);
    expect(mocks.permissions.remove).toHaveBeenCalledWith({
      origins: ['https://api.openai.com/*', 'https://openrouter.ai/*'],
    });
  });

  it('treats permission revocation failures as non-fatal during settings/patch and db/reset', async () => {
    await initDb();
    mocks.permissions.getAll.mockResolvedValue({
      origins: ['https://api.openai.com/*'],
    });
    mocks.permissions.remove.mockRejectedValue(new Error('Permission removal failed'));

    const patched = await dispatchCommand({
      kind: 'settings/patch',
      patch: { ai: { enabled: false } },
    });
    expect(patched.settings.ai.enabled).toBe(false);

    const reset = await dispatchCommand({ kind: 'db/reset' });
    expect(reset.settings.ai.enabled).toBe(false);
    expect(mocks.logWarn).toHaveBeenCalled();
  });
});

describe('db-service trusted local storage access and tab broadcasts', () => {
  it('enforces TRUSTED_CONTEXTS access level before reads and writes', async () => {
    await initDb();
    expect(mocks.storageLocal.setAccessLevel).toHaveBeenCalledWith({
      accessLevel: 'TRUSTED_CONTEXTS',
    });

    mocks.storageLocal.setAccessLevel.mockClear();
    await dispatchCommand({ kind: 'settings/patch', patch: { theme: 'dark' } });
    expect(mocks.storageLocal.setAccessLevel).toHaveBeenCalledWith({
      accessLevel: 'TRUSTED_CONTEXTS',
    });
  });

  it('broadcasts committed updates from dispatchCommand and restoreBackup to ChatGPT tabs and ignores unmounted tab rejections', async () => {
    await initDb();
    mocks.tabs.query.mockResolvedValue([{ id: 101 }, { id: undefined }, { id: 202 }]);
    mocks.tabs.sendMessage
      .mockRejectedValueOnce(
        new Error('Could not establish connection. Receiving end does not exist.'),
      )
      .mockResolvedValueOnce(undefined);

    const updated = await dispatchCommand({
      kind: 'folder/create',
      folder: makeFolder('f1', 'Work'),
    });

    expect(mocks.tabs.query).toHaveBeenCalledWith({
      url: ['https://chatgpt.com/*', 'https://chat.openai.com/*'],
    });
    expect(mocks.tabs.sendMessage).toHaveBeenCalledTimes(2);
    expect(mocks.tabs.sendMessage).toHaveBeenNthCalledWith(1, 101, {
      type: 'db:updated',
      db: updated,
    });
    expect(mocks.tabs.sendMessage).toHaveBeenNthCalledWith(2, 202, {
      type: 'db:updated',
      db: updated,
    });

    // Trigger a backup via db/resetWorkspace, then restore it and verify broadcast on restoreBackup.
    await dispatchCommand({ kind: 'db/resetWorkspace' });
    const backups = await listBackups();
    expect(backups.length).toBeGreaterThan(0);

    mocks.tabs.query.mockClear();
    mocks.tabs.sendMessage.mockClear();
    mocks.tabs.query.mockResolvedValue([{ id: 303 }]);
    mocks.tabs.sendMessage.mockResolvedValue(undefined);

    const restored = await restoreBackup(backups[0]!.key);
    expect(mocks.tabs.query).toHaveBeenCalledWith({
      url: ['https://chatgpt.com/*', 'https://chat.openai.com/*'],
    });
    expect(mocks.tabs.sendMessage).toHaveBeenCalledTimes(1);
    expect(mocks.tabs.sendMessage).toHaveBeenCalledWith(303, {
      type: 'db:updated',
      db: restored,
    });
  });

  it('broadcasts reason: "reset" on db/reset and reason: "resetWorkspace" on db/resetWorkspace', async () => {
    await initDb();
    mocks.tabs.query.mockResolvedValue([{ id: 404 }, { id: 505 }]);

    const workspaceReset = await dispatchCommand({ kind: 'db/resetWorkspace' });
    expect(mocks.tabs.sendMessage).toHaveBeenCalledTimes(2);
    expect(mocks.tabs.sendMessage).toHaveBeenNthCalledWith(1, 404, {
      type: 'db:updated',
      db: workspaceReset,
      reason: 'resetWorkspace',
    });
    expect(mocks.tabs.sendMessage).toHaveBeenNthCalledWith(2, 505, {
      type: 'db:updated',
      db: workspaceReset,
      reason: 'resetWorkspace',
    });

    mocks.tabs.sendMessage.mockClear();
    const fullReset = await dispatchCommand({ kind: 'db/reset' });
    expect(mocks.tabs.sendMessage).toHaveBeenCalledTimes(2);
    expect(mocks.tabs.sendMessage).toHaveBeenNthCalledWith(1, 404, {
      type: 'db:updated',
      db: fullReset,
      reason: 'reset',
    });
    expect(mocks.tabs.sendMessage).toHaveBeenNthCalledWith(2, 505, {
      type: 'db:updated',
      db: fullReset,
      reason: 'reset',
    });
  });
});
