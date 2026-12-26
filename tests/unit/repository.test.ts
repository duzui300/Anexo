import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultDb } from '@/data/defaults';
import { DB_KEY } from '@/data/keys';
import type { DbCommand } from '@/data/commands';
import type { BackupSummary } from '@/data/db-service';
import type { AnexoDb } from '@/data/schema';

type StorageChangeListener = (
  changes: Record<string, { newValue?: unknown; oldValue?: unknown }>,
  areaName: string,
) => void;

type RuntimeMessageListener = (message: unknown, sender?: { id?: string }) => void;

const mocks = vi.hoisted(() => ({
  sendMessage: vi.fn<(message: unknown) => Promise<unknown>>(),
  addListener: vi.fn<(listener: StorageChangeListener) => void>(),
  removeListener: vi.fn<(listener: StorageChangeListener) => void>(),
  addRuntimeListener: vi.fn<(listener: RuntimeMessageListener) => void>(),
  removeRuntimeListener: vi.fn<(listener: RuntimeMessageListener) => void>(),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      id: 'anexo-ext-id',
      sendMessage: (message: unknown) => mocks.sendMessage(message),
      onMessage: {
        addListener: (listener: RuntimeMessageListener) => mocks.addRuntimeListener(listener),
        removeListener: (listener: RuntimeMessageListener) => mocks.removeRuntimeListener(listener),
      },
    },
    storage: {
      onChanged: {
        addListener: (listener: StorageChangeListener) => mocks.addListener(listener),
        removeListener: (listener: StorageChangeListener) => mocks.removeListener(listener),
      },
    },
  },
}));

import {
  clearDbBackups,
  deleteDbBackup,
  dispatchDbCommand,
  fetchBackups,
  fetchDbSnapshot,
  restoreDbBackup,
  watchDb,
  watchDbUpdates,
} from '@/data/repository';

describe('repository adapter', () => {
  beforeEach(() => {
    mocks.sendMessage.mockReset();
    mocks.addListener.mockReset();
    mocks.removeListener.mockReset();
    mocks.addRuntimeListener.mockReset();
    mocks.removeRuntimeListener.mockReset();
  });

  describe('fetchDbSnapshot', () => {
    it('returns the DB snapshot when background responds with ok: true', async () => {
      const db = createDefaultDb();
      mocks.sendMessage.mockResolvedValueOnce({ ok: true, data: db });

      await expect(fetchDbSnapshot()).resolves.toBe(db);
      expect(mocks.sendMessage).toHaveBeenCalledWith({ type: 'db:snapshot' });
    });

    it('throws the reported error message when ok: false', async () => {
      mocks.sendMessage.mockResolvedValueOnce({ ok: false, error: 'Snapshot unavailable' });

      await expect(fetchDbSnapshot()).rejects.toThrow('Snapshot unavailable');
    });

    it('throws the fallback message when response is undefined', async () => {
      mocks.sendMessage.mockResolvedValueOnce(undefined);

      await expect(fetchDbSnapshot()).rejects.toThrow('Anexo background did not respond');
    });
  });

  describe('dispatchDbCommand', () => {
    const command: DbCommand = { kind: 'folder/delete', id: 'folder-1', reassignTo: null };

    it('sends the command and returns the updated DB on ok: true', async () => {
      const db: AnexoDb = { ...createDefaultDb(), revision: 3 };
      mocks.sendMessage.mockResolvedValueOnce({ ok: true, data: db });

      await expect(dispatchDbCommand(command)).resolves.toBe(db);
      expect(mocks.sendMessage).toHaveBeenCalledWith({ type: 'db:command', command });
    });

    it('throws the reported error message when ok: false', async () => {
      mocks.sendMessage.mockResolvedValueOnce({ ok: false, error: 'Invalid command' });

      await expect(dispatchDbCommand(command)).rejects.toThrow('Invalid command');
    });

    it('throws the fallback message when response is undefined', async () => {
      mocks.sendMessage.mockResolvedValueOnce(undefined);

      await expect(dispatchDbCommand(command)).rejects.toThrow('Anexo command failed');
    });
  });

  describe('fetchBackups', () => {
    it('returns backup summaries on ok: true', async () => {
      const backups: BackupSummary[] = [
        {
          key: 'anexo:backup:1',
          timestamp: 1_700_000_000_000,
          folders: 1,
          bookmarks: 2,
          notes: 3,
          prompts: 4,
          valid: true,
        },
      ];
      mocks.sendMessage.mockResolvedValueOnce({ ok: true, data: backups });

      await expect(fetchBackups()).resolves.toEqual(backups);
      expect(mocks.sendMessage).toHaveBeenCalledWith({ type: 'db:backups:list' });
    });

    it('throws the reported error message when ok: false', async () => {
      mocks.sendMessage.mockResolvedValueOnce({ ok: false, error: 'Storage locked' });

      await expect(fetchBackups()).rejects.toThrow('Storage locked');
    });

    it('throws the fallback message when response is undefined', async () => {
      mocks.sendMessage.mockResolvedValueOnce(undefined);

      await expect(fetchBackups()).rejects.toThrow('Could not load Anexo backups');
    });
  });

  describe('restoreDbBackup', () => {
    it('restores the requested backup key on ok: true', async () => {
      const db: AnexoDb = { ...createDefaultDb(), revision: 7 };
      mocks.sendMessage.mockResolvedValueOnce({ ok: true, data: db });

      await expect(restoreDbBackup('anexo:backup:1')).resolves.toBe(db);
      expect(mocks.sendMessage).toHaveBeenCalledWith({
        type: 'db:backups:restore',
        key: 'anexo:backup:1',
      });
    });

    it('throws the reported error message when ok: false', async () => {
      mocks.sendMessage.mockResolvedValueOnce({ ok: false, error: 'Backup not found' });

      await expect(restoreDbBackup('missing')).rejects.toThrow('Backup not found');
    });

    it('throws the fallback message when response is undefined', async () => {
      mocks.sendMessage.mockResolvedValueOnce(undefined);

      await expect(restoreDbBackup('missing')).rejects.toThrow('Could not restore Anexo backup');
    });
  });

  describe('deleteDbBackup', () => {
    it('resolves when ok: true', async () => {
      mocks.sendMessage.mockResolvedValueOnce({ ok: true, data: true });

      await expect(deleteDbBackup('anexo:backup:1')).resolves.toBeUndefined();
      expect(mocks.sendMessage).toHaveBeenCalledWith({
        type: 'db:backups:delete',
        key: 'anexo:backup:1',
      });
    });

    it('throws the reported error message when ok: false', async () => {
      mocks.sendMessage.mockResolvedValueOnce({ ok: false, error: 'Delete failed' });

      await expect(deleteDbBackup('anexo:backup:1')).rejects.toThrow('Delete failed');
    });

    it('throws the fallback message when response is undefined', async () => {
      mocks.sendMessage.mockResolvedValueOnce(undefined);

      await expect(deleteDbBackup('anexo:backup:1')).rejects.toThrow(
        'Could not delete Anexo backup',
      );
    });
  });

  describe('clearDbBackups', () => {
    it('resolves when ok: true', async () => {
      mocks.sendMessage.mockResolvedValueOnce({ ok: true, data: true });

      await expect(clearDbBackups()).resolves.toBeUndefined();
      expect(mocks.sendMessage).toHaveBeenCalledWith({ type: 'db:backups:clear' });
    });

    it('throws the reported error message when ok: false', async () => {
      mocks.sendMessage.mockResolvedValueOnce({ ok: false, error: 'Clear failed' });

      await expect(clearDbBackups()).rejects.toThrow('Clear failed');
    });

    it('throws the fallback message when response is undefined', async () => {
      mocks.sendMessage.mockResolvedValueOnce(undefined);

      await expect(clearDbBackups()).rejects.toThrow('Could not clear Anexo backups');
    });
  });

  describe('watchDb', () => {
    it('invokes listener only for local area changes with a DB_KEY newValue and unsubscribes cleanly', () => {
      const listener = vi.fn();
      const unsubscribe = watchDb(listener);

      expect(mocks.addListener).toHaveBeenCalledTimes(1);
      const handler = mocks.addListener.mock.calls[0]?.[0];
      expect(handler).toBeTypeOf('function');

      const nextDb: AnexoDb = { ...createDefaultDb(), revision: 5 };

      // Ignore non-local storage areas.
      handler?.({ [DB_KEY]: { newValue: nextDb } }, 'sync');
      handler?.({ [DB_KEY]: { newValue: nextDb } }, 'session');
      expect(listener).not.toHaveBeenCalled();

      // Ignore changes that do not include DB_KEY or have no newValue.
      handler?.({ otherKey: { newValue: nextDb } }, 'local');
      handler?.({ [DB_KEY]: { oldValue: nextDb } }, 'local');
      handler?.({ [DB_KEY]: { newValue: undefined } }, 'local');
      expect(listener).not.toHaveBeenCalled();

      // Deliver valid local DB_KEY change.
      handler?.({ [DB_KEY]: { newValue: nextDb } }, 'local');
      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener).toHaveBeenCalledWith(nextDb);

      // Unsubscribe removes the exact handler.
      unsubscribe();
      expect(mocks.removeListener).toHaveBeenCalledTimes(1);
      expect(mocks.removeListener).toHaveBeenCalledWith(handler);
    });
  });

  describe('watchDbUpdates', () => {
    it('invokes listener only for db:updated runtime messages from this extension and unsubscribes cleanly', () => {
      const listener = vi.fn();
      const unsubscribe = watchDbUpdates(listener);

      expect(mocks.addRuntimeListener).toHaveBeenCalledTimes(1);
      const handler = mocks.addRuntimeListener.mock.calls[0]?.[0];
      expect(handler).toBeTypeOf('function');

      const nextDb: AnexoDb = { ...createDefaultDb(), revision: 8 };

      // Ignore non-object, unrelated, malformed, or foreign-extension messages.
      handler?.(null);
      handler?.('not-an-object');
      handler?.({ type: 'ui:openCommandCenter' });
      handler?.({ type: 'db:updated', db: null });
      handler?.({ type: 'db:updated', db: nextDb }, { id: 'other-extension-id' });
      expect(listener).not.toHaveBeenCalled();

      // Deliver valid db:updated message.
      handler?.({ type: 'db:updated', db: nextDb }, { id: 'anexo-ext-id' });
      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener).toHaveBeenCalledWith(nextDb);

      // Unsubscribe removes the exact handler.
      unsubscribe();
      expect(mocks.removeRuntimeListener).toHaveBeenCalledTimes(1);
      expect(mocks.removeRuntimeListener).toHaveBeenCalledWith(handler);
    });

    it('forwards valid reason metadata as an optional second argument and ignores invalid reasons', () => {
      const listener = vi.fn();
      const unsubscribe = watchDbUpdates(listener);
      const handler = mocks.addRuntimeListener.mock.calls[0]?.[0];
      const nextDb: AnexoDb = { ...createDefaultDb(), revision: 9 };

      handler?.({ type: 'db:updated', db: nextDb, reason: 'reset' }, { id: 'anexo-ext-id' });
      expect(listener).toHaveBeenLastCalledWith(nextDb, { reason: 'reset' });

      handler?.(
        { type: 'db:updated', db: nextDb, reason: 'resetWorkspace' },
        { id: 'anexo-ext-id' },
      );
      expect(listener).toHaveBeenLastCalledWith(nextDb, { reason: 'resetWorkspace' });

      handler?.({ type: 'db:updated', db: nextDb, reason: 'update' }, { id: 'anexo-ext-id' });
      expect(listener).toHaveBeenLastCalledWith(nextDb, { reason: 'update' });

      handler?.({ type: 'db:updated', db: nextDb, reason: 'unknown' }, { id: 'anexo-ext-id' });
      expect(listener).toHaveBeenLastCalledWith(nextDb);

      unsubscribe();
    });
  });
});
