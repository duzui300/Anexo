import { z } from 'zod';
import type { DbCommand } from '@/data/commands';
import type { AnexoDb, Folder } from '@/data/schema';
import { FOLDER_COLORS } from '@/domain/folder-colors';
import { countAssignedConversations } from '@/domain/folder-tree';
import { countByConversationId, listFolderPaths } from '@/domain/session-board';
import type { ConversationSummary } from '@/types/chatgpt';

const idString = z.string().trim().min(1).max(128);
const idList = z.array(idString).min(1).max(100);
const hexColor = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/);

export const SessionActionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('inspect_conversations'),
    conversationIds: z.array(idString).min(1).max(5),
    reason: z.string().trim().max(240).optional(),
  }),
  z.object({
    type: z.literal('create_folder'),
    name: z.string().trim().min(1).max(120),
    color: hexColor.optional(),
    parentFolderName: z.string().trim().min(1).max(120).nullable().optional(),
  }),
  z.object({
    type: z.literal('rename_folder'),
    folderId: idString,
    name: z.string().trim().min(1).max(120),
  }),
  z.object({
    type: z.literal('delete_folder'),
    folderId: idString,
    reassignToFolderId: idString.nullable().optional(),
  }),
  z.object({
    type: z.literal('move_conversations'),
    conversationIds: idList,
    folderId: idString.nullable().optional(),
    folderName: z.string().trim().min(1).max(120).nullable().optional(),
  }),
  z.object({
    type: z.literal('rename_conversation'),
    conversationId: idString,
    title: z.string().trim().min(1).max(200),
  }),
  z.object({
    type: z.literal('star_conversations'),
    conversationIds: idList,
    starred: z.boolean(),
  }),
  z.object({
    type: z.literal('archive_conversations'),
    conversationIds: idList,
    archived: z.boolean(),
  }),
  z.object({
    type: z.literal('delete_conversations'),
    conversationIds: idList,
  }),
]);

export type SessionAction = z.infer<typeof SessionActionSchema>;
export type ActionRisk = 'read' | 'local' | 'remote' | 'destructive';

export function actionRisk(action: SessionAction): ActionRisk {
  switch (action.type) {
    case 'inspect_conversations':
      return 'read';
    case 'create_folder':
    case 'rename_folder':
    case 'delete_folder':
    case 'move_conversations':
      return 'local';
    case 'rename_conversation':
    case 'star_conversations':
    case 'archive_conversations':
      return 'remote';
    case 'delete_conversations':
      return 'destructive';
  }
}

export interface ParsedSessionAgentOutput {
  displayText: string;
  actions: SessionAction[];
  truncated: boolean;
}

const MAX_ACTIONS_PER_TURN = 30;

function salvageTruncatedJsonObjects(payload: string): unknown[] {
  const out: unknown[] = [];
  let scan = payload;
  const wrapperMatch = /^\s*\{\s*"actions"\s*:\s*\[/i.exec(scan);
  if (wrapperMatch) scan = scan.slice(wrapperMatch[0].length);

  let depth = 0;
  let inStr = false;
  let escaped = false;
  let start = -1;

  for (let i = 0; i < scan.length; i += 1) {
    const ch = scan[i];
    if (inStr) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      continue;
    }
    if (ch === '{') {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0 && start !== -1) {
        try {
          out.push(JSON.parse(scan.slice(start, i + 1)));
        } catch {
          // Ignore malformed partial object.
        }
        start = -1;
      } else if (depth < 0) {
        depth = 0;
        start = -1;
      }
    }
  }
  return out;
}

export interface ParseValidSessionActionsOptions {
  maxActions?: number;
  clampInspectIds?: boolean;
}

export function parseValidSessionActions(
  actions: readonly unknown[] | undefined,
  options: ParseValidSessionActionsOptions = {},
): SessionAction[] {
  if (!Array.isArray(actions)) return [];
  const { maxActions, clampInspectIds = false } = options;
  const valid: SessionAction[] = [];
  for (const item of actions) {
    if (maxActions !== undefined && valid.length >= maxActions) break;
    // Clamp inspect_conversations to max 5 IDs before schema check so valid requests aren't dropped.
    const normalized =
      clampInspectIds &&
      item &&
      typeof item === 'object' &&
      (item as { type?: unknown }).type === 'inspect_conversations' &&
      Array.isArray((item as { conversationIds?: unknown }).conversationIds)
        ? {
            ...(item as Record<string, unknown>),
            conversationIds: (item as { conversationIds: unknown[] }).conversationIds.slice(0, 5),
          }
        : item;
    const result = SessionActionSchema.safeParse(normalized);
    if (result.success) valid.push(result.data);
  }
  return valid;
}

function parseRawActions(rawPayload: string): SessionAction[] {
  const payload = rawPayload
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!payload) return [];

  let parsed: unknown = null;
  try {
    parsed = JSON.parse(payload);
  } catch {
    const start = payload.indexOf('[');
    const end = payload.lastIndexOf(']');
    if (start !== -1 && end > start) {
      try {
        parsed = JSON.parse(payload.slice(start, end + 1));
      } catch {
        parsed = null;
      }
    }
  }

  let candidates: unknown[];
  if (Array.isArray(parsed)) {
    candidates = parsed;
  } else if (
    parsed &&
    typeof parsed === 'object' &&
    Array.isArray((parsed as { actions?: unknown }).actions)
  ) {
    candidates = (parsed as { actions: unknown[] }).actions;
  } else {
    candidates = salvageTruncatedJsonObjects(payload);
  }

  return parseValidSessionActions(candidates, {
    maxActions: MAX_ACTIONS_PER_TURN,
    clampInspectIds: true,
  });
}

export function extractSessionAgentOutput(rawText: string): ParsedSessionAgentOutput {
  let text = rawText;
  const collected: SessionAction[] = [];
  let truncated = false;

  const closedRe = /<session_actions>([\s\S]*?)<\/session_actions>/gi;
  text = text.replace(closedRe, (_, body: string) => {
    for (const action of parseRawActions(body)) {
      if (collected.length < MAX_ACTIONS_PER_TURN) collected.push(action);
    }
    return '';
  });

  const openMatch = /<session_actions>/i.exec(text);
  if (openMatch && openMatch.index !== undefined) {
    const body = text.slice(openMatch.index + openMatch[0].length);
    text = text.slice(0, openMatch.index);
    truncated = true;
    for (const action of parseRawActions(body)) {
      if (collected.length < MAX_ACTIONS_PER_TURN) collected.push(action);
    }
  }

  return {
    displayText: text.trim(),
    actions: collected,
    truncated,
  };
}

export interface SnapshotValidationScope {
  conversationIds: ReadonlySet<string>;
  folderIds: ReadonlySet<string>;
}

export interface ValidatedActionEntry {
  action: SessionAction;
  originalIndex: number;
}

export interface ValidatedSessionActions {
  actions: SessionAction[];
  entries: ValidatedActionEntry[];
  excludedConversationIds: string[];
  excludedFolderIds: string[];
}

export function buildSnapshotValidationScope(
  conversations: readonly Pick<ConversationSummary, 'id'>[],
  db: Pick<AnexoDb, 'folders'>,
): SnapshotValidationScope {
  return {
    conversationIds: new Set(conversations.map((conversation) => conversation.id)),
    folderIds: new Set(Object.keys(db.folders)),
  };
}

function filterConversationIds(
  ids: readonly string[],
  knownIds: ReadonlySet<string>,
  excluded: Set<string>,
): string[] {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const id of ids) {
    if (!knownIds.has(id)) {
      excluded.add(id);
      continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    kept.push(id);
  }
  return kept;
}

export function validateActionsAgainstSnapshot(
  actions: readonly SessionAction[],
  scope: SnapshotValidationScope,
): ValidatedSessionActions {
  const entries: ValidatedActionEntry[] = [];
  const excludedConversationIds = new Set<string>();
  const excludedFolderIds = new Set<string>();

  actions.forEach((action, originalIndex) => {
    switch (action.type) {
      case 'inspect_conversations': {
        const kept = filterConversationIds(
          action.conversationIds,
          scope.conversationIds,
          excludedConversationIds,
        );
        if (kept.length > 0) {
          entries.push({ action: { ...action, conversationIds: kept }, originalIndex });
        }
        break;
      }
      case 'create_folder': {
        entries.push({ action, originalIndex });
        break;
      }
      case 'rename_folder': {
        if (scope.folderIds.has(action.folderId)) {
          entries.push({ action, originalIndex });
        } else {
          excludedFolderIds.add(action.folderId);
        }
        break;
      }
      case 'delete_folder': {
        if (!scope.folderIds.has(action.folderId)) {
          excludedFolderIds.add(action.folderId);
          break;
        }
        let reassignToFolderId = action.reassignToFolderId;
        if (reassignToFolderId && !scope.folderIds.has(reassignToFolderId)) {
          excludedFolderIds.add(reassignToFolderId);
          reassignToFolderId = null;
        }
        entries.push({ action: { ...action, reassignToFolderId }, originalIndex });
        break;
      }
      case 'move_conversations': {
        const kept = filterConversationIds(
          action.conversationIds,
          scope.conversationIds,
          excludedConversationIds,
        );
        if (action.folderId && !scope.folderIds.has(action.folderId)) {
          excludedFolderIds.add(action.folderId);
          break;
        }
        if (kept.length > 0) {
          entries.push({ action: { ...action, conversationIds: kept }, originalIndex });
        }
        break;
      }
      case 'rename_conversation': {
        if (scope.conversationIds.has(action.conversationId)) {
          entries.push({ action, originalIndex });
        } else {
          excludedConversationIds.add(action.conversationId);
        }
        break;
      }
      case 'star_conversations':
      case 'archive_conversations':
      case 'delete_conversations': {
        const kept = filterConversationIds(
          action.conversationIds,
          scope.conversationIds,
          excludedConversationIds,
        );
        if (kept.length > 0) {
          entries.push({ action: { ...action, conversationIds: kept }, originalIndex });
        }
        break;
      }
    }
  });

  return {
    actions: entries.map((entry) => entry.action),
    entries,
    excludedConversationIds: Array.from(excludedConversationIds),
    excludedFolderIds: Array.from(excludedFolderIds),
  };
}

export interface SnapshotOptions {
  scopeLabel: string;
  maxConversations?: number;
}

function shortDate(ts: number | null): string {
  if (ts === null || !Number.isFinite(ts)) return 'unknown';
  return new Date(ts).toISOString().slice(0, 10);
}

export function buildSessionSnapshot(
  conversations: readonly ConversationSummary[],
  db: AnexoDb,
  options: SnapshotOptions,
): string {
  const max = options.maxConversations ?? 150;
  const folderPaths = listFolderPaths(db.folders);
  const pathById = new Map(folderPaths.map((row) => [row.folder.id, row.fullPath]));
  const counts = countAssignedConversations(db.folders, db.conversationFolders);
  const noteCounts = countByConversationId(db.notes);
  const bookmarkCounts = countByConversationId(db.bookmarks);

  const lines: string[] = [
    `Scope: ${options.scopeLabel} (showing ${Math.min(conversations.length, max)} of ${conversations.length} loaded chats)`,
    '',
    'Folders:',
  ];

  if (folderPaths.length === 0) {
    lines.push('(none)');
  } else {
    for (const row of folderPaths) {
      const count = counts[row.folder.id] ?? 0;
      lines.push(`- id="${row.folder.id}" path="${row.fullPath}" count=${count}`);
    }
  }

  lines.push('', 'Conversations:');
  if (conversations.length === 0) {
    lines.push('(none)');
  } else {
    for (const conv of conversations.slice(0, max)) {
      const folderId = db.conversationFolders[conv.id] ?? null;
      const folderLabel = folderId ? (pathById.get(folderId) ?? folderId) : 'Unfiled';
      const flags: string[] = [];
      if (conv.isStarred) flags.push('starred');
      const n = noteCounts.get(conv.id) ?? 0;
      const b = bookmarkCounts.get(conv.id) ?? 0;
      if (n > 0) flags.push(`notes=${n}`);
      if (b > 0) flags.push(`bookmarks=${b}`);
      const suffix = flags.length > 0 ? ` [${flags.join(', ')}]` : '';
      lines.push(
        `- id="${conv.id}" title=${JSON.stringify(conv.title)} updated=${shortDate(conv.updateTime)} folder=${JSON.stringify(folderLabel)}${suffix}`,
      );
    }
  }

  return lines.join('\n');
}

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
