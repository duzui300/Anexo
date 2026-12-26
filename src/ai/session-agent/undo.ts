import type { DbCommand } from '@/data/commands';
import type { AnexoDb, Folder } from '@/data/schema';

export interface LocalUndoCheckpoint {
  folders: {
    before: Record<string, Folder | null>;
    after: Record<string, Folder | null>;
  };
  conversationFolders: {
    before: Record<string, string | null>;
    after: Record<string, string | null>;
  };
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Captures only the folder and conversation assignment slices changed by one
 * local batch, along with their values before and after the batch. Undo uses
 * these slices instead of replacing the whole database, so unrelated later
 * changes and remote-deleted conversation metadata are left alone.
 */
export function createLocalUndoCheckpoint(before: AnexoDb, after: AnexoDb): LocalUndoCheckpoint {
  const checkpoint: LocalUndoCheckpoint = {
    folders: { before: {}, after: {} },
    conversationFolders: { before: {}, after: {} },
  };

  const folderIds = new Set([...Object.keys(before.folders), ...Object.keys(after.folders)]);
  for (const id of folderIds) {
    const beforeFolder = before.folders[id] ?? null;
    const afterFolder = after.folders[id] ?? null;
    if (sameValue(beforeFolder, afterFolder)) continue;
    checkpoint.folders.before[id] = beforeFolder ? structuredClone(beforeFolder) : null;
    checkpoint.folders.after[id] = afterFolder ? structuredClone(afterFolder) : null;
  }

  const assignmentIds = new Set([
    ...Object.keys(before.conversationFolders),
    ...Object.keys(after.conversationFolders),
  ]);
  for (const id of assignmentIds) {
    const beforeFolderId = before.conversationFolders[id] ?? null;
    const afterFolderId = after.conversationFolders[id] ?? null;
    if (beforeFolderId === afterFolderId) continue;
    checkpoint.conversationFolders.before[id] = beforeFolderId;
    checkpoint.conversationFolders.after[id] = afterFolderId;
  }

  return checkpoint;
}

function folderDepth(folders: Record<string, Folder | null>, id: string): number {
  const seen = new Set<string>();
  let depth = 0;
  let current = folders[id]?.parentId ?? null;
  while (current && !seen.has(current)) {
    seen.add(current);
    const parent = folders[current];
    if (!parent) break;
    depth += 1;
    current = parent.parentId;
  }
  return depth;
}

/** Reverses one captured local batch with semantic commands against the current db. */
export function buildLocalUndoCommands(
  checkpoint: LocalUndoCheckpoint,
  current: AnexoDb,
): DbCommand[] {
  const active = (id: string) =>
    sameValue(current.folders[id] ?? null, checkpoint.folders.after[id] ?? null);

  const activeFolderIds = Object.keys(checkpoint.folders.after).filter(active);
  const recreated = activeFolderIds.filter(
    (id) => checkpoint.folders.after[id] === null && checkpoint.folders.before[id] !== null,
  );
  const updated = activeFolderIds.filter(
    (id) => checkpoint.folders.after[id] !== null && checkpoint.folders.before[id] !== null,
  );
  const created = activeFolderIds.filter(
    (id) => checkpoint.folders.after[id] !== null && checkpoint.folders.before[id] === null,
  );

  recreated.sort(
    (a, b) => folderDepth(checkpoint.folders.before, a) - folderDepth(checkpoint.folders.before, b),
  );

  const commands: DbCommand[] = [];
  const availableFolders = new Set(Object.keys(current.folders));

  for (const id of recreated) {
    const folder = checkpoint.folders.before[id];
    if (!folder) continue;
    commands.push({ kind: 'folder/create', folder: structuredClone(folder) });
    availableFolders.add(id);
  }

  for (const id of updated) {
    const before = checkpoint.folders.before[id];
    const after = checkpoint.folders.after[id];
    if (!before || !after) continue;
    const patch: Partial<Pick<Folder, 'name' | 'color' | 'parentId' | 'order'>> = {};
    if (before.name !== after.name) patch.name = before.name;
    if (before.color !== after.color) patch.color = before.color;
    if (before.parentId !== after.parentId) patch.parentId = before.parentId;
    if (before.order !== after.order) patch.order = before.order;
    if (Object.keys(patch).length > 0) commands.push({ kind: 'folder/update', id, patch });
  }

  for (const id of Object.keys(checkpoint.conversationFolders.after)) {
    const afterFolderId = checkpoint.conversationFolders.after[id] ?? null;
    const currentFolderId = current.conversationFolders[id] ?? null;
    // Skip assignments changed again since the batch, including remote deletes.
    if (currentFolderId !== afterFolderId) continue;
    const beforeFolderId = checkpoint.conversationFolders.before[id] ?? null;
    const target =
      beforeFolderId !== null && availableFolders.has(beforeFolderId) ? beforeFolderId : null;
    if (currentFolderId === target) continue;
    commands.push({ kind: 'conversation/move', conversationId: id, folderId: target });
  }

  const createdSet = new Set(created);
  const restoredConversationIds = new Set(
    commands
      .filter(
        (command): command is Extract<DbCommand, { kind: 'conversation/move' }> =>
          command.kind === 'conversation/move',
      )
      .map((command) => command.conversationId),
  );
  const isDescendantOf = (id: string, rootId: string): boolean => {
    const seen = new Set<string>();
    let parent = current.folders[id]?.parentId ?? null;
    while (parent && !seen.has(parent)) {
      if (parent === rootId) return true;
      seen.add(parent);
      parent = current.folders[parent]?.parentId ?? null;
    }
    return false;
  };

  created.sort((a, b) => folderDepth(current.folders, b) - folderDepth(current.folders, a));
  for (const id of created) {
    if (!current.folders[id]) continue;
    const subtreeIds = new Set([
      id,
      ...Object.keys(current.folders).filter((other) => isDescendantOf(other, id)),
    ]);
    const hasLaterChild = [...subtreeIds].some(
      (childId) => childId !== id && !createdSet.has(childId),
    );
    const hasLaterAssignment = Object.entries(current.conversationFolders).some(
      ([conversationId, folderId]) =>
        subtreeIds.has(folderId) && !restoredConversationIds.has(conversationId),
    );
    if (hasLaterChild || hasLaterAssignment) continue;
    commands.push({ kind: 'folder/delete', id, reassignTo: null });
  }

  return commands;
}
