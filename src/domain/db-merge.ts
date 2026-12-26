import type { AnexoDb, Folder, Settings } from '@/data/schema';
import { mergeDeep } from './deep-merge';

export type MergeConflictStrategy = 'keep-local' | 'prefer-incoming' | 'newest';

export interface DbMergeOptions {
  strategy?: MergeConflictStrategy;
  mergeSettings?: boolean;
}

export interface CollectionMergeCounts {
  added: number;
  conflicts: number;
  unchanged: number;
  totalIncoming: number;
}

export interface ConversationFolderMergeCounts extends CollectionMergeCounts {
  skipped: number;
}

export interface DbMergePreview {
  folders: CollectionMergeCounts;
  conversationFolders: ConversationFolderMergeCounts;
  bookmarks: CollectionMergeCounts;
  notes: CollectionMergeCounts;
  prompts: CollectionMergeCounts;
  installedPacks: CollectionMergeCounts;
  totalAdded: number;
  totalConflicts: number;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, index) => deepEqual(item, b[index]));
  }
  const aRecord = a as Record<string, unknown>;
  const bRecord = b as Record<string, unknown>;
  const aKeys = Object.keys(aRecord);
  const bKeys = Object.keys(bRecord);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((key) => Object.hasOwn(bRecord, key) && deepEqual(aRecord[key], bRecord[key]));
}

function pickRecord<T>(
  localItem: T,
  incomingItem: T,
  strategy: MergeConflictStrategy,
  getTimestamp: (item: T) => number,
): T {
  if (strategy === 'prefer-incoming') return structuredClone(incomingItem);
  if (strategy === 'newest') {
    return getTimestamp(incomingItem) > getTimestamp(localItem)
      ? structuredClone(incomingItem)
      : structuredClone(localItem);
  }
  return structuredClone(localItem);
}

function isForbiddenKey(key: string): boolean {
  return key === '__proto__' || key === 'constructor' || key === 'prototype';
}

function mergeRecordMap<T>(
  localMap: Record<string, T>,
  incomingMap: Record<string, T>,
  strategy: MergeConflictStrategy,
  getTimestamp: (item: T) => number,
): Record<string, T> {
  const merged: Record<string, T> = {};
  for (const [id, localItem] of Object.entries(localMap)) {
    if (isForbiddenKey(id)) continue;
    merged[id] = structuredClone(localItem);
  }
  for (const [id, incomingItem] of Object.entries(incomingMap)) {
    if (isForbiddenKey(id)) continue;
    if (!Object.hasOwn(merged, id)) {
      merged[id] = structuredClone(incomingItem);
    } else {
      merged[id] = pickRecord(merged[id]!, incomingItem, strategy, getTimestamp);
    }
  }
  return merged;
}

function sanitizeFolderParents(folders: Record<string, Folder>): void {
  // First pass: clear self-references and dangling parent references.
  for (const folder of Object.values(folders)) {
    if (
      folder.parentId !== null &&
      (folder.parentId === folder.id || !Object.hasOwn(folders, folder.parentId))
    ) {
      folder.parentId = null;
    }
  }

  // Second pass: detect and break any remaining parent cycles deterministically.
  const verifiedAcyclic = new Set<string>();
  const ids = Object.keys(folders).sort();

  for (const startId of ids) {
    if (verifiedAcyclic.has(startId)) continue;
    const pathSet = new Set<string>();
    let currentId: string | null = startId;
    let previousId: string | null = null;

    while (currentId !== null && !verifiedAcyclic.has(currentId)) {
      if (pathSet.has(currentId)) {
        // The edge previousId -> currentId closes a cycle; break it.
        const previous =
          previousId !== null && Object.hasOwn(folders, previousId)
            ? folders[previousId]
            : undefined;
        if (previous) {
          previous.parentId = null;
        }
        break;
      }
      pathSet.add(currentId);
      previousId = currentId;
      currentId = Object.hasOwn(folders, currentId) ? (folders[currentId]?.parentId ?? null) : null;
    }

    for (const id of pathSet) {
      verifiedAcyclic.add(id);
    }
  }
}

function previewRecordMap<T>(
  localMap: Record<string, T>,
  incomingMap: Record<string, T>,
): CollectionMergeCounts {
  let added = 0;
  let conflicts = 0;
  let unchanged = 0;
  const entries = Object.entries(incomingMap).filter(([id]) => !isForbiddenKey(id));

  for (const [id, incomingItem] of entries) {
    if (!Object.hasOwn(localMap, id)) {
      added += 1;
    } else if (deepEqual(localMap[id], incomingItem)) {
      unchanged += 1;
    } else {
      conflicts += 1;
    }
  }

  return {
    added,
    conflicts,
    unchanged,
    totalIncoming: entries.length,
  };
}

export function previewDatabaseMerge(local: AnexoDb, incoming: AnexoDb): DbMergePreview {
  const folders = previewRecordMap(local.folders, incoming.folders);
  const bookmarks = previewRecordMap(local.bookmarks, incoming.bookmarks);
  const notes = previewRecordMap(local.notes, incoming.notes);
  const prompts = previewRecordMap(local.prompts, incoming.prompts);
  const installedPacks = previewRecordMap(local.installedPacks, incoming.installedPacks);

  let convAdded = 0;
  let convConflicts = 0;
  let convUnchanged = 0;
  let convSkipped = 0;
  const convEntries = Object.entries(incoming.conversationFolders).filter(
    ([conversationId]) => !isForbiddenKey(conversationId),
  );

  for (const [conversationId, incomingFolderId] of convEntries) {
    const folderExists =
      !isForbiddenKey(incomingFolderId) &&
      (Object.hasOwn(local.folders, incomingFolderId) ||
        Object.hasOwn(incoming.folders, incomingFolderId));
    if (!folderExists) {
      convSkipped += 1;
      continue;
    }
    if (!Object.hasOwn(local.conversationFolders, conversationId)) {
      convAdded += 1;
    } else if (local.conversationFolders[conversationId] === incomingFolderId) {
      convUnchanged += 1;
    } else {
      convConflicts += 1;
    }
  }

  const conversationFolders: ConversationFolderMergeCounts = {
    added: convAdded,
    conflicts: convConflicts,
    unchanged: convUnchanged,
    skipped: convSkipped,
    totalIncoming: convEntries.length,
  };

  return {
    folders,
    conversationFolders,
    bookmarks,
    notes,
    prompts,
    installedPacks,
    totalAdded:
      folders.added +
      conversationFolders.added +
      bookmarks.added +
      notes.added +
      prompts.added +
      installedPacks.added,
    totalConflicts:
      folders.conflicts +
      conversationFolders.conflicts +
      bookmarks.conflicts +
      notes.conflicts +
      prompts.conflicts +
      installedPacks.conflicts,
  };
}

export function mergeDatabases(
  local: AnexoDb,
  incoming: AnexoDb,
  options: DbMergeOptions = {},
): AnexoDb {
  const strategy: MergeConflictStrategy = options.strategy ?? 'keep-local';
  const mergeSettings = options.mergeSettings ?? false;

  const folders = mergeRecordMap(local.folders, incoming.folders, strategy, (f) => f.updatedAt);
  sanitizeFolderParents(folders);

  const conversationFolders: Record<string, string> = {};
  for (const [conversationId, folderId] of Object.entries(local.conversationFolders)) {
    if (isForbiddenKey(conversationId) || isForbiddenKey(folderId)) continue;
    if (Object.hasOwn(folders, folderId)) {
      conversationFolders[conversationId] = folderId;
    }
  }

  for (const [conversationId, incomingFolderId] of Object.entries(incoming.conversationFolders)) {
    if (isForbiddenKey(conversationId) || isForbiddenKey(incomingFolderId)) continue;
    if (!Object.hasOwn(folders, incomingFolderId)) continue;
    if (!Object.hasOwn(conversationFolders, conversationId)) {
      conversationFolders[conversationId] = incomingFolderId;
    } else if (conversationFolders[conversationId] !== incomingFolderId) {
      if (
        strategy === 'prefer-incoming' ||
        (strategy === 'newest' && incoming.updatedAt > local.updatedAt)
      ) {
        conversationFolders[conversationId] = incomingFolderId;
      }
    }
  }

  const bookmarks = mergeRecordMap(
    local.bookmarks,
    incoming.bookmarks,
    strategy,
    (b) => b.createdAt,
  );
  const notes = mergeRecordMap(local.notes, incoming.notes, strategy, (n) => n.updatedAt);
  const prompts = mergeRecordMap(local.prompts, incoming.prompts, strategy, (p) => p.updatedAt);
  const installedPacks = mergeRecordMap(
    local.installedPacks,
    incoming.installedPacks,
    strategy,
    (p) => p.installedAt,
  );

  const settings: Settings = mergeSettings
    ? {
        ...mergeDeep<Settings>(structuredClone(local.settings), {
          locale: incoming.settings.locale,
          theme: incoming.settings.theme,
          features: structuredClone(incoming.settings.features),
          ui: structuredClone(incoming.settings.ui),
        }),
        ai: structuredClone(local.settings.ai),
      }
    : structuredClone(local.settings);

  return {
    schemaVersion: local.schemaVersion,
    revision: local.revision,
    updatedAt: local.updatedAt,
    folders,
    conversationFolders,
    bookmarks,
    notes,
    prompts,
    installedPacks,
    settings,
    flags: structuredClone(local.flags),
  };
}
