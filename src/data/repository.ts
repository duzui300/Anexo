import { browser } from 'wxt/browser';
import type { DbUpdateReason, RuntimeResult } from '@/types/messages';
import type { DbCommand } from './commands';
import type { BackupSummary } from './db-service';
import { DB_KEY } from './keys';
import type { AnexoDb } from './schema';

export async function fetchDbSnapshot(): Promise<AnexoDb> {
  const response = (await browser.runtime.sendMessage({ type: 'db:snapshot' })) as
    RuntimeResult<AnexoDb> | undefined;
  if (!response?.ok) throw new Error(response?.error ?? 'Anexo background did not respond');
  return response.data;
}

export async function dispatchDbCommand(command: DbCommand): Promise<AnexoDb> {
  const response = (await browser.runtime.sendMessage({ type: 'db:command', command })) as
    RuntimeResult<AnexoDb> | undefined;
  if (!response?.ok) throw new Error(response?.error ?? 'Anexo command failed');
  return response.data;
}

export async function fetchBackups(): Promise<BackupSummary[]> {
  const response = (await browser.runtime.sendMessage({ type: 'db:backups:list' })) as
    RuntimeResult<BackupSummary[]> | undefined;
  if (!response?.ok) throw new Error(response?.error ?? 'Could not load Anexo backups');
  return response.data;
}

export async function restoreDbBackup(key: string): Promise<AnexoDb> {
  const response = (await browser.runtime.sendMessage({ type: 'db:backups:restore', key })) as
    RuntimeResult<AnexoDb> | undefined;
  if (!response?.ok) throw new Error(response?.error ?? 'Could not restore Anexo backup');
  return response.data;
}

export async function deleteDbBackup(key: string): Promise<void> {
  const response = (await browser.runtime.sendMessage({ type: 'db:backups:delete', key })) as
    RuntimeResult<boolean> | undefined;
  if (!response?.ok) throw new Error(response?.error ?? 'Could not delete Anexo backup');
}

export async function clearDbBackups(): Promise<void> {
  const response = (await browser.runtime.sendMessage({ type: 'db:backups:clear' })) as
    RuntimeResult<boolean> | undefined;
  if (!response?.ok) throw new Error(response?.error ?? 'Could not clear Anexo backups');
}

export function watchDb(listener: (db: AnexoDb) => void): () => void {
  const handler = (
    changes: Record<string, { newValue?: unknown; oldValue?: unknown }>,
    areaName: string,
  ) => {
    if (areaName !== 'local') return;
    const change = changes[DB_KEY];
    if (!change?.newValue) return;
    listener(change.newValue as AnexoDb);
  };

  browser.storage.onChanged.addListener(handler);
  return () => browser.storage.onChanged.removeListener(handler);
}

export interface DbUpdateMeta {
  reason?: DbUpdateReason;
}

export function watchDbUpdates(listener: (db: AnexoDb, meta?: DbUpdateMeta) => void): () => void {
  const handler = (message: unknown, sender?: { id?: string }) => {
    if (sender?.id && browser.runtime?.id && sender.id !== browser.runtime.id) return;
    if (message === null || typeof message !== 'object') return;
    const candidate = message as { type?: unknown; db?: unknown; reason?: unknown };
    if (candidate.type !== 'db:updated') return;
    if (!candidate.db || typeof candidate.db !== 'object') return;
    const reason: DbUpdateReason | undefined =
      candidate.reason === 'update' ||
      candidate.reason === 'reset' ||
      candidate.reason === 'resetWorkspace'
        ? candidate.reason
        : undefined;
    if (reason !== undefined) {
      listener(candidate.db as AnexoDb, { reason });
    } else {
      listener(candidate.db as AnexoDb);
    }
  };

  browser.runtime.onMessage.addListener(handler);
  return () => browser.runtime.onMessage.removeListener(handler);
}
