import { useCallback, useEffect, useRef, useState, type ChangeEvent, type RefObject } from 'react';
import type { BackupSummary } from '@/data/db-service';
import {
  downloadText,
  exportFileName,
  formatImportSizeLimitError,
  MAX_IMPORT_FILE_BYTES,
  parseDbFile,
  serializeDb,
} from '@/data/import-export';
import {
  clearDbBackups,
  deleteDbBackup,
  dispatchDbCommand,
  fetchBackups,
  restoreDbBackup,
} from '@/data/repository';
import type { AnexoDb } from '@/data/schema';
import type { ImportDecision } from './ImportPreviewDialog';

export interface PendingImport {
  fileName: string;
  db: AnexoDb;
}

export interface UseDataTransferOptions {
  db: AnexoDb | null;
  /** Optional reactive dependency (e.g. `db.revision`) that re-fetches backups when changed. */
  refreshKey?: unknown;
  onError: (message: string | null) => void;
  onDbReplaced: (next: AnexoDb) => void | Promise<void>;
  onBackupsChanged?: () => void | Promise<void>;
  onResetData: () => Promise<void>;
  onResetWorkspace?: () => Promise<void>;
}

export interface DataTransferController {
  backups: BackupSummary[];
  pendingImport: PendingImport | null;
  importError: string | null;
  clearImportError: () => void;
  confirmReset: boolean;
  setConfirmReset: (value: boolean) => void;
  confirmWorkspaceReset: boolean;
  setConfirmWorkspaceReset: (value: boolean) => void;
  restoringKey: string | null;
  deletingBackupKey: string | null;
  clearingBackups: boolean;
  importRef: RefObject<HTMLInputElement | null>;
  refreshBackups: () => Promise<void>;
  onExport: () => void;
  onImport: (event: ChangeEvent<HTMLInputElement>) => Promise<void>;
  onConfirmImport: (decision: ImportDecision) => Promise<void>;
  cancelImport: () => void;
  onRestoreBackup: (key: string) => Promise<void>;
  onDeleteBackup: (key: string) => Promise<void>;
  onClearBackups: () => Promise<void>;
  onReset: () => Promise<void>;
  onWorkspaceReset: () => Promise<void>;
}

export function useDataTransfer({
  db,
  refreshKey,
  onError,
  onDbReplaced,
  onBackupsChanged,
  onResetData,
  onResetWorkspace,
}: UseDataTransferOptions): DataTransferController {
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmWorkspaceReset, setConfirmWorkspaceReset] = useState(false);
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [backups, setBackups] = useState<BackupSummary[]>([]);
  const [restoringKey, setRestoringKey] = useState<string | null>(null);
  const [deletingBackupKey, setDeletingBackupKey] = useState<string | null>(null);
  const [clearingBackups, setClearingBackups] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);

  const refreshBackups = useCallback(async () => {
    try {
      setBackups(await fetchBackups());
    } catch {
      // Non-fatal: keep existing list if background is momentarily unavailable.
    }
  }, []);

  useEffect(() => {
    let live = true;
    void fetchBackups()
      .then((list) => {
        if (live) setBackups(list);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [refreshKey]);

  const clearImportError = useCallback(() => {
    setImportError(null);
  }, []);

  const onExport = () => {
    if (db) downloadText(exportFileName(), serializeDb(db));
  };

  const onImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      onError(null);
      setImportError(null);
      if (file.size > MAX_IMPORT_FILE_BYTES) {
        throw new Error(formatImportSizeLimitError());
      }
      const imported = parseDbFile(await file.text());
      setPendingImport({ fileName: file.name, db: imported });
    } catch (importError) {
      onError(importError instanceof Error ? importError.message : String(importError));
    } finally {
      event.target.value = '';
    }
  };

  const onConfirmImport = async (decision: ImportDecision) => {
    if (!pendingImport) return;
    try {
      setImportError(null);
      const next =
        decision.mode === 'merge'
          ? await dispatchDbCommand({
              kind: 'db/merge',
              db: pendingImport.db,
              options: decision.options,
            })
          : await dispatchDbCommand({ kind: 'db/replace', db: pendingImport.db });
      await onDbReplaced(next);
      setPendingImport(null);
      await refreshBackups();
    } catch (commitError) {
      setImportError(commitError instanceof Error ? commitError.message : String(commitError));
    }
  };

  const cancelImport = () => {
    setPendingImport(null);
    setImportError(null);
  };

  const onRestoreBackup = async (key: string) => {
    setRestoringKey(key);
    try {
      onError(null);
      const next = await restoreDbBackup(key);
      await onDbReplaced(next);
      await refreshBackups();
    } catch (restoreError) {
      onError(restoreError instanceof Error ? restoreError.message : String(restoreError));
    } finally {
      setRestoringKey(null);
    }
  };

  const onDeleteBackup = async (key: string) => {
    setDeletingBackupKey(key);
    try {
      onError(null);
      await deleteDbBackup(key);
      await refreshBackups();
      await onBackupsChanged?.();
    } catch (deleteError) {
      onError(deleteError instanceof Error ? deleteError.message : String(deleteError));
    } finally {
      setDeletingBackupKey(null);
    }
  };

  const onClearBackups = async () => {
    setClearingBackups(true);
    try {
      onError(null);
      await clearDbBackups();
      await refreshBackups();
      await onBackupsChanged?.();
    } catch (clearError) {
      onError(clearError instanceof Error ? clearError.message : String(clearError));
    } finally {
      setClearingBackups(false);
    }
  };

  const onReset = async () => {
    if (!confirmReset) {
      setConfirmWorkspaceReset(false);
      setConfirmReset(true);
      return;
    }
    try {
      onError(null);
      await onResetData();
      setConfirmReset(false);
      await refreshBackups();
    } catch (resetError) {
      onError(resetError instanceof Error ? resetError.message : String(resetError));
    }
  };

  const onWorkspaceReset = async () => {
    if (!onResetWorkspace) return;
    if (!confirmWorkspaceReset) {
      setConfirmReset(false);
      setConfirmWorkspaceReset(true);
      return;
    }
    try {
      onError(null);
      await onResetWorkspace();
      setConfirmWorkspaceReset(false);
      await refreshBackups();
    } catch (resetError) {
      onError(resetError instanceof Error ? resetError.message : String(resetError));
    }
  };

  return {
    backups,
    pendingImport,
    importError,
    clearImportError,
    confirmReset,
    setConfirmReset,
    confirmWorkspaceReset,
    setConfirmWorkspaceReset,
    restoringKey,
    deletingBackupKey,
    clearingBackups,
    importRef,
    refreshBackups,
    onExport,
    onImport,
    onConfirmImport,
    cancelImport,
    onRestoreBackup,
    onDeleteBackup,
    onClearBackups,
    onReset,
    onWorkspaceReset,
  };
}
