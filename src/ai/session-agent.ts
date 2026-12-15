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

  const actions: SessionAction[] = [];
  for (const item of candidates) {
    if (actions.length >= MAX_ACTIONS_PER_TURN) break;
    // Clamp inspect_conversations to max 5 IDs before schema check so valid requests aren't dropped.
    const normalized =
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
    if (result.success) actions.push(result.data);
  }
  return actions;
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
