import type { AnexoDb } from '@/data/schema';
import { countAssignedConversations } from '@/domain/folder-tree';
import { countByConversationId, listFolderPaths } from '@/domain/session-board';
import type { ConversationSummary } from '@/types/chatgpt';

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
