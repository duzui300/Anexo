import type { Folder } from '@/data/schema';
import type { ConversationSummary, ProjectSummary } from '@/types/chatgpt';
import {
  buildFolderTree,
  countAssignedConversations,
  flattenFolderTree,
  folderDescendantIds,
} from './folder-tree';
import { groupByTimeBucket, type TimeGroup } from './time-buckets';

export type BoardScope =
  'all' | 'starred' | 'unfiled' | { folderId: string } | { projectId: string };

export interface BoardScopeTitleLabels {
  all: string;
  starred: string;
  unfiled: string;
  projects: string;
}

export interface FilterBoardConversationsInput {
  conversations: readonly ConversationSummary[];
  scope: BoardScope;
  folders: Record<string, Folder>;
  conversationFolders: Record<string, string>;
  notesOnly: boolean;
  bookmarksOnly: boolean;
  noteCounts: ReadonlyMap<string, number>;
  bookmarkCounts: ReadonlyMap<string, number>;
}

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

export function countByProjectId(
  conversations: readonly Pick<ConversationSummary, 'gizmoId'>[],
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const conversation of conversations) {
    if (!conversation.gizmoId) continue;
    counts[conversation.gizmoId] = (counts[conversation.gizmoId] ?? 0) + 1;
  }
  return counts;
}

export function filterBoardConversations({
  conversations,
  scope,
  folders,
  conversationFolders,
  notesOnly,
  bookmarksOnly,
  noteCounts,
  bookmarkCounts,
}: FilterBoardConversationsInput): ConversationSummary[] {
  const selectedFolderIds =
    typeof scope === 'object' && 'folderId' in scope
      ? folderDescendantIds(folders, scope.folderId)
      : null;

  return conversations.filter((conversation) => {
    const assigned = conversationFolders[conversation.id] ?? null;
    if (scope === 'starred' && !conversation.isStarred) return false;
    if (scope === 'unfiled' && assigned !== null) return false;
    if (typeof scope === 'object') {
      if ('folderId' in scope) {
        if (assigned === null || selectedFolderIds?.has(assigned) !== true) return false;
      } else if (conversation.gizmoId !== scope.projectId) {
        return false;
      }
    }
    if (notesOnly && !noteCounts.has(conversation.id)) return false;
    if (bookmarksOnly && !bookmarkCounts.has(conversation.id)) return false;
    return true;
  });
}

export function resolveBoardScopeTitle(
  scope: BoardScope,
  pathById: ReadonlyMap<string, string>,
  folders: Record<string, Folder>,
  projectsById: ReadonlyMap<string, Pick<ProjectSummary, 'name'>>,
  labels: BoardScopeTitleLabels,
): string {
  if (scope === 'all') return labels.all;
  if (scope === 'starred') return labels.starred;
  if (scope === 'unfiled') return labels.unfiled;
  if ('folderId' in scope) {
    return pathById.get(scope.folderId) ?? folders[scope.folderId]?.name ?? labels.unfiled;
  }
  return projectsById.get(scope.projectId)?.name ?? labels.projects;
}

export interface DeriveBoardViewInput {
  items: readonly ConversationSummary[];
  sourceItems: readonly ConversationSummary[];
  projects: readonly ProjectSummary[];
  db: {
    folders: Record<string, Folder>;
    conversationFolders: Record<string, string>;
    notes: Record<string, { conversationId: string }>;
    bookmarks: Record<string, { conversationId: string }>;
  };
  scope: BoardScope;
  notesOnly: boolean;
  bookmarksOnly: boolean;
  labels: BoardScopeTitleLabels;
}

export interface DerivedBoardView {
  projectsById: Map<string, ProjectSummary>;
  projectCounts: Record<string, number>;
  folderRows: FolderPathRow[];
  bulkFolderOptions: { value: string; label: string }[];
  pathById: Map<string, string>;
  folderCounts: Record<string, number>;
  noteCounts: Map<string, number>;
  bookmarkCounts: Map<string, number>;
  starredCount: number;
  unfiledCount: number;
  filtered: ConversationSummary[];
  groups: TimeGroup<ConversationSummary>[];
  visibleIds: string[];
  scopeTitle: string;
}

export function deriveBoardView({
  items,
  sourceItems,
  projects,
  db,
  scope,
  notesOnly,
  bookmarksOnly,
  labels,
}: DeriveBoardViewInput): DerivedBoardView {
  const { folders, conversationFolders, notes, bookmarks } = db;
  const projectsById = new Map(projects.map((project) => [project.id, project]));
  const projectCounts = countByProjectId(items);
  const folderRows = listFolderPaths(folders);
  const bulkFolderOptions = folderRows.map(({ folder, fullPath }) => ({
    value: folder.id,
    label: fullPath,
  }));
  const pathById = new Map(folderRows.map((row) => [row.folder.id, row.fullPath]));
  const folderCounts = countAssignedConversations(folders, conversationFolders);
  const noteCounts = countByConversationId(notes);
  const bookmarkCounts = countByConversationId(bookmarks);
  const starredCount = items.filter((conversation) => conversation.isStarred).length;
  const unfiledCount = items.filter((conversation) => !conversationFolders[conversation.id]).length;
  const filtered = filterBoardConversations({
    conversations: sourceItems,
    scope,
    folders,
    conversationFolders,
    notesOnly,
    bookmarksOnly,
    noteCounts,
    bookmarkCounts,
  });
  const groups = groupByTimeBucket(filtered, (conversation) => conversation.updateTime);
  const visibleIds = filtered.map((conversation) => conversation.id);
  const scopeTitle = resolveBoardScopeTitle(scope, pathById, folders, projectsById, labels);

  return {
    projectsById,
    projectCounts,
    folderRows,
    bulkFolderOptions,
    pathById,
    folderCounts,
    noteCounts,
    bookmarkCounts,
    starredCount,
    unfiledCount,
    filtered,
    groups,
    visibleIds,
    scopeTitle,
  };
}

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const WEEK = 604_800_000;

function safeLocale(locale: string): string | undefined {
  if (!locale || locale === 'auto') return undefined;
  try {
    return Intl.getCanonicalLocales(locale)[0];
  } catch {
    return undefined;
  }
}

export function formatRelativeTimestamp(
  timestamp: number | null,
  locale: string,
  now = Date.now(),
): string | null {
  if (timestamp === null || !Number.isFinite(timestamp)) return null;

  const resolvedLocale = safeLocale(locale);
  const diff = Math.max(0, now - timestamp);
  const relative = new Intl.RelativeTimeFormat(resolvedLocale, { numeric: 'auto' });

  if (diff < MINUTE) return relative.format(0, 'second');
  if (diff < HOUR) return relative.format(-Math.floor(diff / MINUTE), 'minute');
  if (diff < DAY) return relative.format(-Math.floor(diff / HOUR), 'hour');
  if (diff < WEEK) return relative.format(-Math.floor(diff / DAY), 'day');

  const date = new Date(timestamp);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return new Intl.DateTimeFormat(resolvedLocale, {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  }).format(date);
}
