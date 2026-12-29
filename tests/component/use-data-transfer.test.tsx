import { act, renderHook, waitFor } from '@testing-library/react';
import type { ChangeEvent } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BackupSummary } from '@/data/db-service';
import { createDefaultDb } from '@/data/defaults';
import { MAX_IMPORT_FILE_BYTES, serializeDb } from '@/data/import-export';
import type { AnexoDb } from '@/data/schema';
import { useDataTransfer } from '@/features/data/useDataTransfer';

const mocks = vi.hoisted(() => ({
  downloadText: vi.fn(),
  dispatchDbCommand: vi.fn(),
  fetchBackups: vi.fn<() => Promise<BackupSummary[]>>(),
  restoreDbBackup: vi.fn(),
  deleteDbBackup: vi.fn(),
  clearDbBackups: vi.fn(),
}));

vi.mock('@/data/import-export', async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  return {
    ...original,
    downloadText: (...args: unknown[]) => mocks.downloadText(...args),
  };
});

vi.mock('@/data/repository', () => ({
  dispatchDbCommand: (...args: unknown[]) => mocks.dispatchDbCommand(...args),
  fetchBackups: () => mocks.fetchBackups(),
  restoreDbBackup: (...args: unknown[]) => mocks.restoreDbBackup(...args),
  deleteDbBackup: (...args: unknown[]) => mocks.deleteDbBackup(...args),
  clearDbBackups: () => mocks.clearDbBackups(),
}));

const SAMPLE_BACKUP: BackupSummary = {
  key: 'anexo:backup:1700000000000',
  timestamp: 1_700_000_000_000,
  valid: true,
  folders: 1,
  bookmarks: 2,
  notes: 3,
  prompts: 4,
};

function makeChangeEvent(file?: File): ChangeEvent<HTMLInputElement> {
  return {
    target: {
      files: file ? [file] : [],
      value: file ? file.name : '',
    },
  } as unknown as ChangeEvent<HTMLInputElement>;
}

function makeJsonFile(name: string, content: string): File {
  const file = new File([content], name, { type: 'application/json' });
  Object.defineProperty(file, 'text', {
    configurable: true,
    value: async () => content,
  });
  return file;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.fetchBackups.mockResolvedValue([SAMPLE_BACKUP]);
  mocks.dispatchDbCommand.mockResolvedValue(createDefaultDb(2000));
  mocks.restoreDbBackup.mockResolvedValue(createDefaultDb(3000));
  mocks.deleteDbBackup.mockResolvedValue(undefined);
  mocks.clearDbBackups.mockResolvedValue(undefined);
});

describe('useDataTransfer', () => {
  it('exports DB JSON, parses valid/invalid imports, and confirms merge or replace', async () => {
    const db = createDefaultDb(1000);
    const onError = vi.fn();
    const onDbReplaced = vi.fn();
    const onResetData = vi.fn(async () => {});

    const { result } = renderHook(() =>
      useDataTransfer({ db, onError, onDbReplaced, onResetData }),
    );

    await waitFor(() => {
      expect(result.current.backups).toEqual([SAMPLE_BACKUP]);
    });

    // Export
    act(() => {
      result.current.onExport();
    });
    expect(mocks.downloadText).toHaveBeenCalledTimes(1);

    // Invalid JSON import
    const badEvent = makeChangeEvent(makeJsonFile('bad.json', '{invalid'));
    await act(async () => {
      await result.current.onImport(badEvent);
    });
    expect(onError).toHaveBeenCalledWith('The selected file is not valid JSON');
    expect(badEvent.target.value).toBe('');

    // Valid JSON import + cancel
    const incoming = createDefaultDb(5000);
    incoming.revision = 8;
    const goodEvent = makeChangeEvent(makeJsonFile('good.json', serializeDb(incoming)));
    await act(async () => {
      await result.current.onImport(goodEvent);
    });
    expect(result.current.pendingImport?.fileName).toBe('good.json');

    act(() => {
      result.current.cancelImport();
    });
    expect(result.current.pendingImport).toBeNull();

    // Valid JSON import + confirm replace
    await act(async () => {
      await result.current.onImport(
        makeChangeEvent(makeJsonFile('good.json', serializeDb(incoming))),
      );
    });
    const replacedDb: AnexoDb = createDefaultDb(6000);
    mocks.dispatchDbCommand.mockResolvedValueOnce(replacedDb);
    await act(async () => {
      await result.current.onConfirmImport({ mode: 'replace' });
    });
    expect(mocks.dispatchDbCommand).toHaveBeenCalledWith({
      kind: 'db/replace',
      db: expect.objectContaining({ revision: 8 }),
    });
    expect(onDbReplaced).toHaveBeenCalledWith(replacedDb);
    expect(result.current.pendingImport).toBeNull();
  });

  it('handles backup restore, delete, clear, two-step reset, and surfaces errors', async () => {
    const db = createDefaultDb(1000);
    const onError = vi.fn();
    const onDbReplaced = vi.fn();
    const onBackupsChanged = vi.fn();
    const onResetData = vi.fn(async () => {});

    const { result } = renderHook(() =>
      useDataTransfer({ db, onError, onDbReplaced, onBackupsChanged, onResetData }),
    );
    await waitFor(() => {
      expect(result.current.backups).toHaveLength(1);
    });

    // Restore backup
    await act(async () => {
      await result.current.onRestoreBackup(SAMPLE_BACKUP.key);
    });
    expect(mocks.restoreDbBackup).toHaveBeenCalledWith(SAMPLE_BACKUP.key);
    expect(onDbReplaced).toHaveBeenCalledTimes(1);

    // Delete backup
    await act(async () => {
      await result.current.onDeleteBackup(SAMPLE_BACKUP.key);
    });
    expect(mocks.deleteDbBackup).toHaveBeenCalledWith(SAMPLE_BACKUP.key);
    expect(onBackupsChanged).toHaveBeenCalledTimes(1);

    // Clear backups
    await act(async () => {
      await result.current.onClearBackups();
    });
    expect(mocks.clearDbBackups).toHaveBeenCalledTimes(1);
    expect(onBackupsChanged).toHaveBeenCalledTimes(2);

    // Two-step reset
    await act(async () => {
      await result.current.onReset();
    });
    expect(result.current.confirmReset).toBe(true);
    expect(onResetData).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.onReset();
    });
    expect(onResetData).toHaveBeenCalledTimes(1);
    expect(result.current.confirmReset).toBe(false);

    // Error propagation on restore failure
    mocks.restoreDbBackup.mockRejectedValueOnce(new Error('Backup corrupt'));
    await act(async () => {
      await result.current.onRestoreBackup(SAMPLE_BACKUP.key);
    });
    expect(onError).toHaveBeenCalledWith('Backup corrupt');
  });

  it('rejects oversized backup files before reading file.text() and clears the file input', async () => {
    const db = createDefaultDb(1000);
    const onError = vi.fn();
    const onDbReplaced = vi.fn();
    const onResetData = vi.fn(async () => {});

    const { result } = renderHook(() =>
      useDataTransfer({ db, onError, onDbReplaced, onResetData }),
    );
    await waitFor(() => {
      expect(result.current.backups).toHaveLength(1);
    });

    const textSpy = vi.fn(async () => '{}');
    const hugeFile = {
      name: 'huge.json',
      size: MAX_IMPORT_FILE_BYTES + 1,
      text: textSpy,
    } as unknown as File;
    const hugeEvent = makeChangeEvent(hugeFile);

    await act(async () => {
      await result.current.onImport(hugeEvent);
    });

    expect(textSpy).not.toHaveBeenCalled();
    expect(result.current.pendingImport).toBeNull();
    expect(onError).toHaveBeenCalledWith(expect.stringMatching(/too large/i));
    expect(hugeEvent.target.value).toBe('');
  });

  it('supports merge import mode, null db export, empty file selection, and no-op confirm without pendingImport', async () => {
    const onError = vi.fn();
    const onDbReplaced = vi.fn();
    const onResetData = vi.fn(async () => {});

    const { result } = renderHook(() =>
      useDataTransfer({ db: null, onError, onDbReplaced, onResetData }),
    );
    await waitFor(() => {
      expect(result.current.backups).toHaveLength(1);
    });

    // Null db export is a no-op
    act(() => {
      result.current.onExport();
    });
    expect(mocks.downloadText).not.toHaveBeenCalled();

    // Empty file selection returns early
    const emptyEvent = makeChangeEvent(undefined);
    await act(async () => {
      await result.current.onImport(emptyEvent);
    });
    expect(result.current.pendingImport).toBeNull();
    expect(onError).not.toHaveBeenCalled();

    // Confirming import without pendingImport is a no-op
    await act(async () => {
      await result.current.onConfirmImport({ mode: 'replace' });
    });
    expect(mocks.dispatchDbCommand).not.toHaveBeenCalled();

    // Import and confirm merge mode
    const incoming = createDefaultDb(5100);
    incoming.revision = 12;
    await act(async () => {
      await result.current.onImport(
        makeChangeEvent(makeJsonFile('merge.json', serializeDb(incoming))),
      );
    });
    const mergedDb = createDefaultDb(5200);
    mocks.dispatchDbCommand.mockResolvedValueOnce(mergedDb);
    const mergeOptions = {
      strategy: 'keep-local' as const,
      mergeSettings: false,
    };
    await act(async () => {
      await result.current.onConfirmImport({ mode: 'merge', options: mergeOptions });
    });
    expect(mocks.dispatchDbCommand).toHaveBeenCalledWith({
      kind: 'db/merge',
      db: expect.objectContaining({ revision: 12 }),
      options: mergeOptions,
    });
    expect(onDbReplaced).toHaveBeenCalledWith(mergedDb);
    expect(result.current.pendingImport).toBeNull();
  });

  it('ignores failed fetchBackups on mount and refreshBackups, and guards unmount race', async () => {
    mocks.fetchBackups.mockRejectedValueOnce(new Error('Background offline'));
    const onError = vi.fn();
    const onDbReplaced = vi.fn();
    const onResetData = vi.fn(async () => {});

    const { result } = renderHook(() =>
      useDataTransfer({ db: createDefaultDb(1000), onError, onDbReplaced, onResetData }),
    );

    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.backups).toEqual([]);

    // Populate backups, then fail refreshBackups — existing list stays intact
    mocks.fetchBackups.mockResolvedValueOnce([SAMPLE_BACKUP]);
    await act(async () => {
      await result.current.refreshBackups();
    });
    expect(result.current.backups).toEqual([SAMPLE_BACKUP]);

    mocks.fetchBackups.mockRejectedValueOnce('offline');
    await act(async () => {
      await result.current.refreshBackups();
    });
    expect(result.current.backups).toEqual([SAMPLE_BACKUP]);

    // Unmount before mount fetch resolves skips state update cleanly
    let resolvePending!: (list: BackupSummary[]) => void;
    mocks.fetchBackups.mockImplementationOnce(
      () =>
        new Promise<BackupSummary[]>((resolve) => {
          resolvePending = resolve;
        }),
    );
    const second = renderHook(() =>
      useDataTransfer({ db: createDefaultDb(1000), onError, onDbReplaced, onResetData }),
    );
    second.unmount();
    await act(async () => {
      resolvePending([SAMPLE_BACKUP]);
      await Promise.resolve();
    });
  });

  it('reports Error and non-Error failures across import, confirm, restore, delete, clear, reset, and workspace reset', async () => {
    const db = createDefaultDb(1000);
    const onError = vi.fn();
    const onDbReplaced = vi.fn();
    const onResetData = vi.fn(async () => {});
    const onResetWorkspace = vi.fn(async () => {});

    // First verify onWorkspaceReset is a no-op when onResetWorkspace is omitted
    const withoutWorkspace = renderHook(() =>
      useDataTransfer({ db, onError, onDbReplaced, onResetData }),
    );
    await act(async () => {
      await withoutWorkspace.result.current.onWorkspaceReset();
    });
    expect(withoutWorkspace.result.current.confirmWorkspaceReset).toBe(false);
    withoutWorkspace.unmount();

    const { result } = renderHook(() =>
      useDataTransfer({ db, onError, onDbReplaced, onResetData, onResetWorkspace }),
    );
    await waitFor(() => {
      expect(result.current.backups).toHaveLength(1);
    });

    // onImport non-Error throw
    const badTextFile = {
      name: 'err.json',
      size: 10,
      text: vi.fn(async () => {
        throw 'disk read failed';
      }),
    } as unknown as File;
    await act(async () => {
      await result.current.onImport(makeChangeEvent(badTextFile));
    });
    expect(onError).toHaveBeenLastCalledWith('disk read failed');

    // onConfirmImport Error and non-Error stay in importError (not page-level onError)
    const incoming = createDefaultDb(2000);
    await act(async () => {
      await result.current.onImport(
        makeChangeEvent(makeJsonFile('valid.json', serializeDb(incoming))),
      );
    });
    expect(onError).toHaveBeenLastCalledWith(null);
    onError.mockClear();

    mocks.dispatchDbCommand.mockRejectedValueOnce(new Error('Write rejected'));
    await act(async () => {
      await result.current.onConfirmImport({ mode: 'replace' });
    });
    expect(result.current.importError).toBe('Write rejected');
    expect(result.current.pendingImport?.fileName).toBe('valid.json');
    expect(onError).not.toHaveBeenCalled();

    mocks.dispatchDbCommand.mockRejectedValueOnce('storage quota');
    await act(async () => {
      await result.current.onConfirmImport({ mode: 'replace' });
    });
    expect(result.current.importError).toBe('storage quota');
    expect(result.current.pendingImport?.fileName).toBe('valid.json');
    expect(onError).not.toHaveBeenCalled();

    act(() => {
      result.current.clearImportError();
    });
    expect(result.current.importError).toBeNull();
    expect(result.current.pendingImport?.fileName).toBe('valid.json');

    mocks.dispatchDbCommand.mockRejectedValueOnce(new Error('Retry failed'));
    await act(async () => {
      await result.current.onConfirmImport({ mode: 'replace' });
    });
    expect(result.current.importError).toBe('Retry failed');

    act(() => {
      result.current.cancelImport();
    });
    expect(result.current.pendingImport).toBeNull();
    expect(result.current.importError).toBeNull();

    // onRestoreBackup non-Error
    mocks.restoreDbBackup.mockRejectedValueOnce('restore failed');
    await act(async () => {
      await result.current.onRestoreBackup(SAMPLE_BACKUP.key);
    });
    expect(onError).toHaveBeenLastCalledWith('restore failed');
    expect(result.current.restoringKey).toBeNull();

    // onDeleteBackup Error and non-Error (also exercises optional onBackupsChanged omitted)
    mocks.deleteDbBackup.mockRejectedValueOnce(new Error('Delete error'));
    await act(async () => {
      await result.current.onDeleteBackup(SAMPLE_BACKUP.key);
    });
    expect(onError).toHaveBeenLastCalledWith('Delete error');
    expect(result.current.deletingBackupKey).toBeNull();

    mocks.deleteDbBackup.mockRejectedValueOnce('delete string');
    await act(async () => {
      await result.current.onDeleteBackup(SAMPLE_BACKUP.key);
    });
    expect(onError).toHaveBeenLastCalledWith('delete string');

    // onClearBackups Error and non-Error
    mocks.clearDbBackups.mockRejectedValueOnce(new Error('Clear error'));
    await act(async () => {
      await result.current.onClearBackups();
    });
    expect(onError).toHaveBeenLastCalledWith('Clear error');
    expect(result.current.clearingBackups).toBe(false);

    mocks.clearDbBackups.mockRejectedValueOnce('clear string');
    await act(async () => {
      await result.current.onClearBackups();
    });
    expect(onError).toHaveBeenLastCalledWith('clear string');

    // onReset Error and non-Error
    await act(async () => {
      await result.current.onReset();
    });
    expect(result.current.confirmReset).toBe(true);
    onResetData.mockRejectedValueOnce(new Error('Reset failed'));
    await act(async () => {
      await result.current.onReset();
    });
    expect(onError).toHaveBeenLastCalledWith('Reset failed');

    onResetData.mockRejectedValueOnce('reset string');
    await act(async () => {
      await result.current.onReset();
    });
    expect(onError).toHaveBeenLastCalledWith('reset string');

    // onWorkspaceReset two-step success + Error and non-Error
    await act(async () => {
      await result.current.onWorkspaceReset();
    });
    expect(result.current.confirmWorkspaceReset).toBe(true);
    expect(result.current.confirmReset).toBe(false);
    expect(onResetWorkspace).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.onWorkspaceReset();
    });
    expect(onResetWorkspace).toHaveBeenCalledTimes(1);
    expect(result.current.confirmWorkspaceReset).toBe(false);

    await act(async () => {
      await result.current.onWorkspaceReset();
    });
    onResetWorkspace.mockRejectedValueOnce(new Error('Workspace reset failed'));
    await act(async () => {
      await result.current.onWorkspaceReset();
    });
    expect(onError).toHaveBeenLastCalledWith('Workspace reset failed');

    onResetWorkspace.mockRejectedValueOnce('workspace string');
    await act(async () => {
      await result.current.onWorkspaceReset();
    });
    expect(onError).toHaveBeenLastCalledWith('workspace string');
  });

  it('clears importError when starting a retry or selecting a new file', async () => {
    const db = createDefaultDb(1000);
    const onError = vi.fn();
    const onDbReplaced = vi.fn();
    const onResetData = vi.fn(async () => {});

    const { result } = renderHook(() =>
      useDataTransfer({ db, onError, onDbReplaced, onResetData }),
    );
    await waitFor(() => {
      expect(result.current.backups).toHaveLength(1);
    });

    const incoming = createDefaultDb(2000);
    await act(async () => {
      await result.current.onImport(
        makeChangeEvent(makeJsonFile('first.json', serializeDb(incoming))),
      );
    });

    mocks.dispatchDbCommand.mockRejectedValueOnce(new Error('Commit failed'));
    await act(async () => {
      await result.current.onConfirmImport({
        mode: 'merge',
        options: { strategy: 'keep-local', mergeSettings: false },
      });
    });
    expect(result.current.importError).toBe('Commit failed');

    // Selecting a new file clears importError
    await act(async () => {
      await result.current.onImport(
        makeChangeEvent(makeJsonFile('second.json', serializeDb(incoming))),
      );
    });
    expect(result.current.importError).toBeNull();
    expect(result.current.pendingImport?.fileName).toBe('second.json');

    // Fail again, then verify retry clears importError before resolving
    mocks.dispatchDbCommand.mockRejectedValueOnce(new Error('Temporary lock'));
    await act(async () => {
      await result.current.onConfirmImport({ mode: 'replace' });
    });
    expect(result.current.importError).toBe('Temporary lock');

    let resolveRetry!: (next: AnexoDb) => void;
    mocks.dispatchDbCommand.mockImplementationOnce(
      () =>
        new Promise<AnexoDb>((resolve) => {
          resolveRetry = resolve;
        }),
    );
    let retryPromise!: Promise<void>;
    await act(async () => {
      retryPromise = result.current.onConfirmImport({ mode: 'replace' });
      await Promise.resolve();
    });
    expect(result.current.importError).toBeNull();

    await act(async () => {
      resolveRetry(createDefaultDb(9000));
      await retryPromise;
    });
    expect(result.current.pendingImport).toBeNull();
    expect(result.current.importError).toBeNull();
  });
});
