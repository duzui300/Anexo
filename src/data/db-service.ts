import { browser } from 'wxt/browser';
import { clearAllTabHandoffs } from '@/platform/handoffs';
import { log } from '@/platform/logger';
import {
  REQUIRED_HOST_ORIGINS,
  reconcileOptionalHostPermissions,
  revokeAllOptionalHostPermissions,
} from '@/platform/permissions';
import { clearApiKey } from '@/platform/secrets';
import type { DbUpdatedMessage, DbUpdateReason } from '@/types/messages';
import { applyCommand, type DbCommand } from './commands';
import { createDefaultDb, DEFAULT_SETTINGS } from './defaults';
import { BACKUP_PREFIX, DB_KEY, LEGACY_SESSION_AI_HISTORY_KEY, MAX_BACKUPS } from './keys';
import { DbTooNewError, normalizeDb } from './migrations';
import { DbSchema, type AnexoDb } from './schema';

let cached: AnexoDb | null = null;
let queue: Promise<unknown> = Promise.resolve();

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export async function ensureTrustedLocalAccess(): Promise<void> {
  await browser.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });
}

async function broadcastDbUpdate(db: AnexoDb, reason?: DbUpdateReason): Promise<void> {
  if (!browser.tabs?.query || !browser.tabs?.sendMessage) return;
  try {
    const tabs = await browser.tabs.query({ url: [...REQUIRED_HOST_ORIGINS] });
    const message: DbUpdatedMessage = reason
      ? { type: 'db:updated', db, reason }
      : { type: 'db:updated', db };
    await Promise.all(
      tabs
        .map((tab) => tab.id)
        .filter((id): id is number => typeof id === 'number')
        .map((tabId) =>
          browser.tabs.sendMessage(tabId, message).catch(() => {
            // Ignore tabs where the content script has not mounted yet.
          }),
        ),
    );
  } catch (error) {
    log.warn('Failed to broadcast Anexo data update to tabs', error);
  }
}

async function readStored(): Promise<{ db: AnexoDb; existed: boolean }> {
  await ensureTrustedLocalAccess();
  const stored = await browser.storage.local.get(DB_KEY);
  const raw = stored[DB_KEY];
  try {
    return { db: normalizeDb(raw) ?? createDefaultDb(), existed: raw !== undefined };
  } catch (error) {
    if (error instanceof DbTooNewError) {
      log.error('Stored Anexo data was created by a newer version; refusing to overwrite', error);
      throw error;
    }
    log.error('Stored Anexo data could not be read; preserving a backup and starting clean', error);
    await backupRaw(raw);
    return { db: createDefaultDb(), existed: raw !== undefined };
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function sanitizeBackupPayload(raw: unknown): unknown {
  if (!isPlainRecord(raw)) return raw;
  const cloned = structuredClone(raw);
  if (isPlainRecord(cloned.settings)) {
    cloned.settings.ai = structuredClone(DEFAULT_SETTINGS.ai);
  }
  return cloned;
}

async function backupRaw(raw: unknown): Promise<void> {
  if (raw === undefined) return;
  try {
    const sanitized = sanitizeBackupPayload(raw);
    await browser.storage.local.set({ [`${BACKUP_PREFIX}${Date.now()}`]: sanitized });
    await pruneBackups();
  } catch (error) {
    log.error('Failed to write Anexo backup', error);
  }
}

async function removeAllBackups(): Promise<void> {
  const all = await browser.storage.local.get(null);
  const keys = Object.keys(all).filter((key) => key.startsWith(BACKUP_PREFIX));
  if (keys.length > 0) {
    await browser.storage.local.remove(keys);
  }
}

async function pruneBackups(): Promise<void> {
  const all = await browser.storage.local.get(null);
  const keys = Object.keys(all)
    .filter((key) => key.startsWith(BACKUP_PREFIX))
    .sort();
  const excess = keys.slice(0, Math.max(0, keys.length - MAX_BACKUPS));
  if (excess.length > 0) await browser.storage.local.remove(excess);
}

async function removeLegacySessionAiHistory(): Promise<void> {
  try {
    await browser.storage.local.remove(LEGACY_SESSION_AI_HISTORY_KEY);
  } catch (error) {
    log.error('Failed to remove legacy Session AI history', error);
  }
}

export async function initDb(): Promise<AnexoDb> {
  return enqueue(async () => {
    await ensureTrustedLocalAccess();
    const { db, existed } = await readStored();
    if (!existed) {
      await browser.storage.local.set({ [DB_KEY]: db });
    }
    await removeLegacySessionAiHistory();
    cached = db;
    return db;
  });
}

export async function getDb(): Promise<AnexoDb> {
  if (cached) return cached;
  return initDb();
}

export interface BackupSummary {
  key: string;
  timestamp: number;
  folders: number;
  bookmarks: number;
  notes: number;
  prompts: number;
  valid: boolean;
}

export async function dispatchCommand(command: DbCommand): Promise<AnexoDb> {
  return enqueue(async () => {
    await ensureTrustedLocalAccess();
    const current = cached ?? (await readStored()).db;
    if (
      command.kind === 'db/merge' ||
      command.kind === 'db/replace' ||
      command.kind === 'db/resetWorkspace'
    ) {
      await backupRaw(current);
    }
    const next = applyCommand(current, command);
    next.revision = current.revision + 1;
    next.updatedAt = Date.now();
    const validated = DbSchema.parse(next);
    await browser.storage.local.set({ [DB_KEY]: validated });
    cached = validated;
    if (command.kind === 'db/reset') {
      await removeLegacySessionAiHistory();
      await removeAllBackups();
      await clearAllTabHandoffs();
      await clearApiKey();
      await revokeAllOptionalHostPermissions();
    } else if (command.kind === 'db/resetWorkspace') {
      await clearAllTabHandoffs();
    } else if (command.kind === 'settings/patch' || command.kind === 'db/replace') {
      await reconcileOptionalHostPermissions(validated.settings.ai);
    }
    const reason: DbUpdateReason | undefined =
      command.kind === 'db/reset'
        ? 'reset'
        : command.kind === 'db/resetWorkspace'
          ? 'resetWorkspace'
          : undefined;
    await broadcastDbUpdate(validated, reason);
    return validated;
  });
}

export async function listBackups(): Promise<BackupSummary[]> {
  return enqueue(async () => {
    await ensureTrustedLocalAccess();
    const all = await browser.storage.local.get(null);
    const summaries: BackupSummary[] = [];

    for (const [key, raw] of Object.entries(all)) {
      if (!key.startsWith(BACKUP_PREFIX)) continue;
      const rawTimestamp = Number(key.slice(BACKUP_PREFIX.length));
      const timestamp = Number.isFinite(rawTimestamp) && rawTimestamp >= 0 ? rawTimestamp : 0;

      try {
        const parsed = normalizeDb(raw);
        if (!parsed) {
          summaries.push({
            key,
            timestamp,
            folders: 0,
            bookmarks: 0,
            notes: 0,
            prompts: 0,
            valid: false,
          });
          continue;
        }
        summaries.push({
          key,
          timestamp,
          folders: Object.keys(parsed.folders).length,
          bookmarks: Object.keys(parsed.bookmarks).length,
          notes: Object.keys(parsed.notes).length,
          prompts: Object.keys(parsed.prompts).length,
          valid: true,
        });
      } catch {
        summaries.push({
          key,
          timestamp,
          folders: 0,
          bookmarks: 0,
          notes: 0,
          prompts: 0,
          valid: false,
        });
      }
    }

    return summaries.sort((a, b) => b.timestamp - a.timestamp || b.key.localeCompare(a.key));
  });
}

export async function restoreBackup(key: string): Promise<AnexoDb> {
  return enqueue(async () => {
    await ensureTrustedLocalAccess();
    if (!key.startsWith(BACKUP_PREFIX)) {
      throw new Error('Invalid backup key');
    }

    const stored = await browser.storage.local.get(key);
    const raw = stored[key];
    if (raw === undefined) {
      throw new Error('Backup not found');
    }

    const restored = normalizeDb(raw);
    if (!restored) {
      throw new Error('Backup contains no Anexo data');
    }

    const current = cached ?? (await readStored()).db;
    await backupRaw(current);

    restored.settings.ai = structuredClone(current.settings.ai);
    restored.revision = current.revision + 1;
    restored.updatedAt = Date.now();
    const validated = DbSchema.parse(restored);
    await browser.storage.local.set({ [DB_KEY]: validated });
    cached = validated;
    await broadcastDbUpdate(validated);
    return validated;
  });
}

export async function deleteBackup(key: string): Promise<void> {
  return enqueue(async () => {
    await ensureTrustedLocalAccess();
    if (!key.startsWith(BACKUP_PREFIX)) {
      throw new Error('Invalid backup key');
    }
    await browser.storage.local.remove(key);
  });
}

export async function clearBackups(): Promise<void> {
  return enqueue(async () => {
    await ensureTrustedLocalAccess();
    await removeAllBackups();
  });
}

/** Test-only: reset the in-memory cache so a fresh storage read happens. */
export function resetDbCache(): void {
  cached = null;
}
