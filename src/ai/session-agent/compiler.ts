import type { DbCommand } from '@/data/commands';
import type { AnexoDb, Folder } from '@/data/schema';
import { FOLDER_COLORS } from '@/domain/folder-colors';
import type { SessionAction } from './schema';

export interface CompileLocalOptions {
  now?: number;
  createId?: () => string;
}

export interface CompiledLocalBatch {
  commands: DbCommand[];
  createdFolders: number;
  renamedFolders: number;
  deletedFolders: number;
  movedConversations: number;
}

function defaultId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `fld_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function compileLocalActionsToCommands(
  actions: readonly SessionAction[],
  db: AnexoDb,
  options: CompileLocalOptions = {},
): CompiledLocalBatch {
  const now = options.now ?? Date.now();
  const createId = options.createId ?? defaultId;
  const commands: DbCommand[] = [];

  // Track existing + newly created folders by id and lowercased name for same-batch resolution.
  const folderById = new Map<string, Folder>(Object.entries(db.folders));
  const folderIdByName = new Map<string, string>();
  for (const folder of folderById.values()) {
    folderIdByName.set(folder.name.trim().toLowerCase(), folder.id);
  }
  const deletedFolderIds = new Set<string>();

  const descendantIds = (rootId: string): Set<string> => {
    const result = new Set<string>([rootId]);
    const queue = [rootId];
    while (queue.length > 0) {
      const current = queue.pop()!;
      for (const folder of folderById.values()) {
        if (folder.parentId === current && !result.has(folder.id)) {
          result.add(folder.id);
          queue.push(folder.id);
        }
      }
    }
    return result;
  };

  let createdFolders = 0;
  let renamedFolders = 0;
  let deletedFolders = 0;
  let movedConversations = 0;

  let nextOrder =
    Object.values(db.folders).reduce((max, folder) => Math.max(max, folder.order), -1) + 1;

  for (const action of actions) {
    if (action.type === 'create_folder') {
      const key = action.name.trim().toLowerCase();
      if (folderIdByName.has(key)) continue;

      const parentId = action.parentFolderName
        ? (folderIdByName.get(action.parentFolderName.trim().toLowerCase()) ?? null)
        : null;
      const color =
        action.color ?? FOLDER_COLORS[(folderById.size + createdFolders) % FOLDER_COLORS.length]!;
      const id = createId();
      const folder: Folder = {
        id,
        name: action.name.trim(),
        color,
        parentId: parentId && !deletedFolderIds.has(parentId) ? parentId : null,
        order: nextOrder,
        createdAt: now,
        updatedAt: now,
      };
      nextOrder += 1;
      folderById.set(id, folder);
      folderIdByName.set(key, id);
      commands.push({ kind: 'folder/create', folder });
      createdFolders += 1;
      continue;
    }

    if (action.type === 'rename_folder') {
      const existing = folderById.get(action.folderId);
      if (!existing || deletedFolderIds.has(action.folderId)) continue;
      if (existing.name === action.name.trim()) continue;
      const nextName = action.name.trim();
      folderIdByName.delete(existing.name.trim().toLowerCase());
      folderIdByName.set(nextName.toLowerCase(), existing.id);
      folderById.set(existing.id, { ...existing, name: nextName });
      commands.push({ kind: 'folder/update', id: existing.id, patch: { name: nextName } });
      renamedFolders += 1;
      continue;
    }

    if (action.type === 'delete_folder') {
      const existing = folderById.get(action.folderId);
      if (!existing || deletedFolderIds.has(action.folderId)) continue;
      const removedIds = descendantIds(action.folderId);
      const reassignTo =
        action.reassignToFolderId &&
        folderById.has(action.reassignToFolderId) &&
        !deletedFolderIds.has(action.reassignToFolderId) &&
        !removedIds.has(action.reassignToFolderId) &&
        action.reassignToFolderId !== action.folderId
          ? action.reassignToFolderId
          : null;
      for (const id of removedIds) {
        const removed = folderById.get(id);
        if (removed) {
          const key = removed.name.trim().toLowerCase();
          if (folderIdByName.get(key) === id) folderIdByName.delete(key);
        }
        deletedFolderIds.add(id);
      }
      commands.push({ kind: 'folder/delete', id: action.folderId, reassignTo });
      deletedFolders += 1;
      continue;
    }

    if (action.type === 'move_conversations') {
      let targetFolderId: string | null = null;
      if (action.folderId) {
        if (folderById.has(action.folderId) && !deletedFolderIds.has(action.folderId)) {
          targetFolderId = action.folderId;
        } else {
          continue;
        }
      } else if (action.folderName) {
        const resolved = folderIdByName.get(action.folderName.trim().toLowerCase()) ?? null;
        if (!resolved || deletedFolderIds.has(resolved)) continue;
        targetFolderId = resolved;
      }

      const seen = new Set<string>();
      for (const conversationId of action.conversationIds) {
        if (seen.has(conversationId)) continue;
        seen.add(conversationId);
        commands.push({
          kind: 'conversation/move',
          conversationId,
          folderId: targetFolderId,
        });
        movedConversations += 1;
      }
    }
  }

  return {
    commands,
    createdFolders,
    renamedFolders,
    deletedFolders,
    movedConversations,
  };
}
