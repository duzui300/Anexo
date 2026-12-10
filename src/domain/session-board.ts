import type { Folder } from '@/data/schema';
import { buildFolderTree, flattenFolderTree } from './folder-tree';

export interface FolderPathRow {
  folder: Folder;
  depth: number;
  parentPath: string;
  fullPath: string;
}

const PATH_SEPARATOR = ' / ';

/** Every folder as one flat row, keeping the depth-first order of the folder tree. */
export function listFolderPaths(folders: Record<string, Folder>): FolderPathRow[] {
  return flattenFolderTree(buildFolderTree(folders), new Set()).map(({ folder, depth }) => {
    const parts: string[] = [];
    const seen = new Set<string>([folder.id]);
    let parentId = folder.parentId;

    while (parentId) {
      if (seen.has(parentId)) break;
      const parent = folders[parentId];
      if (!parent) break;
      seen.add(parentId);
      parts.unshift(parent.name);
      parentId = parent.parentId;
    }

    const parentPath = parts.join(PATH_SEPARATOR);
    return {
      folder,
      depth,
      parentPath,
      fullPath: parentPath ? `${parentPath}${PATH_SEPARATOR}${folder.name}` : folder.name,
    };
  });
}

export function countByConversationId(
  records: Record<string, { conversationId: string }>,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const record of Object.values(records)) {
    counts.set(record.conversationId, (counts.get(record.conversationId) ?? 0) + 1);
  }
  return counts;
}

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const WEEK = 604_800_000;

export function formatRelativeTimestamp(
  timestamp: number | null,
  locale: string,
  now = Date.now(),
): string | null {
  if (timestamp === null) return null;

  const diff = Math.max(0, now - timestamp);
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });

  if (diff < MINUTE) return relative.format(0, 'second');
  if (diff < HOUR) return relative.format(-Math.floor(diff / MINUTE), 'minute');
  if (diff < DAY) return relative.format(-Math.floor(diff / HOUR), 'hour');
  if (diff < WEEK) return relative.format(-Math.floor(diff / DAY), 'day');

  const date = new Date(timestamp);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  }).format(date);
}
