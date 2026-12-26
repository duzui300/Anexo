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
});
