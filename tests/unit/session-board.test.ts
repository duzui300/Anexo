import { describe, expect, it } from 'vitest';
import type { Folder } from '../../src/data/schema';
import {
  countByConversationId,
  countByProjectId,
  deriveBoardView,
  filterBoardConversations,
  formatRelativeTimestamp,
  listFolderPaths,
  resolveBoardScopeTitle,
} from '../../src/domain/session-board';
import type { ConversationSummary, ProjectSummary } from '../../src/types/chatgpt';

function makeFolder(id: string, patch: Partial<Folder> = {}): Folder {
  return {
    id,
    name: id,
    color: '#8b9d77',
    parentId: null,
    order: 100,
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  };
}

describe('listFolderPaths', () => {
  it('builds full paths in depth-first order', () => {
    const rows = listFolderPaths({
      work: makeFolder('work', { name: 'Work', order: 100 }),
      projects: makeFolder('projects', { name: 'Projects', parentId: 'work', order: 100 }),
      anexo: makeFolder('anexo', { name: 'Anexo', parentId: 'projects', order: 100 }),
      personal: makeFolder('personal', { name: 'Personal', order: 200 }),
    });

    expect(rows.map((row) => row.folder.id)).toEqual(['work', 'projects', 'anexo', 'personal']);
    expect(rows.map((row) => row.depth)).toEqual([0, 1, 2, 0]);
    expect(rows.map((row) => row.parentPath)).toEqual(['', 'Work', 'Work / Projects', '']);
    expect(rows.map((row) => row.fullPath)).toEqual([
      'Work',
      'Work / Projects',
      'Work / Projects / Anexo',
      'Personal',
    ]);
  });

  it('keeps orphans at the root with their own name as the path', () => {
    const rows = listFolderPaths({
      orphan: makeFolder('orphan', { name: 'Orphan', parentId: 'missing' }),
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]?.depth).toBe(0);
    expect(rows[0]?.parentPath).toBe('');
    expect(rows[0]?.fullPath).toBe('Orphan');
  });

  it('walks parent chains without looping on cycles', () => {
    const folders: Record<string, Folder> = {
      a: makeFolder('a', { name: 'A', parentId: 'b', order: 100 }),
      b: makeFolder('b', { name: 'B', parentId: 'a', order: 100 }),
      self: makeFolder('self', { name: 'Self', parentId: 'self', order: 50 }),
    };

    const rows = listFolderPaths(folders);
    expect(rows).toHaveLength(3);

    const self = rows.find((row) => row.folder.id === 'self');
    expect(self?.parentPath).toBe('');
    expect(self?.fullPath).toBe('Self');

    const a = rows.find((row) => row.folder.id === 'a');
    expect(a?.fullPath).toBe('B / A');
    const b = rows.find((row) => row.folder.id === 'b');
    expect(b?.fullPath).toBe('A / B');
  });
});

describe('countByConversationId', () => {
  it('counts records per conversation', () => {
    const counts = countByConversationId({
      one: { conversationId: 'conv-1' },
      two: { conversationId: 'conv-1' },
      three: { conversationId: 'conv-2' },
    });

    expect(counts.get('conv-1')).toBe(2);
    expect(counts.get('conv-2')).toBe(1);
    expect(counts.get('conv-3')).toBeUndefined();
    expect(counts.size).toBe(2);
  });

  it('returns an empty map for no records', () => {
    expect(countByConversationId({}).size).toBe(0);
  });
});

describe('formatRelativeTimestamp', () => {
  const now = new Date('2026-10-24T15:30:00.000Z').getTime();

  it('returns null for a missing timestamp', () => {
    expect(formatRelativeTimestamp(null, 'en-US', now)).toBeNull();
  });

  it('uses relative units below a week', () => {
    expect(formatRelativeTimestamp(now - 30_000, 'en-US', now)).toBe('now');
    expect(formatRelativeTimestamp(now - 5 * 60_000, 'en-US', now)).toBe('5 minutes ago');
    expect(formatRelativeTimestamp(now - 3 * 3_600_000, 'en-US', now)).toBe('3 hours ago');
    expect(formatRelativeTimestamp(now - 3 * 86_400_000, 'en-US', now)).toBe('3 days ago');
  });

  it('switches to a short date after a week', () => {
    expect(formatRelativeTimestamp(now - 7 * 86_400_000, 'en-US', now)).toBe('Oct 17');
    expect(
      formatRelativeTimestamp(new Date('2025-03-04T12:00:00.000Z').getTime(), 'en-US', now),
    ).toBe('Mar 4, 2025');
  });

  it('treats future timestamps as now', () => {
    expect(formatRelativeTimestamp(now + 60_000, 'en-US', now)).toBe('now');
  });

  it('handles auto/invalid locales and non-finite timestamps safely', () => {
    expect(formatRelativeTimestamp(Number.NaN, 'en-US', now)).toBeNull();
    expect(formatRelativeTimestamp(now - 120_000, 'auto', now)).toBeTruthy();
    expect(formatRelativeTimestamp(now - 120_000, 'not_a_locale!!!', now)).toBeTruthy();
  });
});

function makeConversation(
  id: string,
  patch: Partial<ConversationSummary> = {},
): ConversationSummary {
  return {
    id,
    title: `Chat ${id}`,
    createTime: 100,
    updateTime: 200,
    isArchived: false,
    isStarred: false,
    gizmoId: null,
    ...patch,
  };
}

describe('countByProjectId', () => {
  it('counts conversations per gizmoId and ignores unassigned chats', () => {
    const counts = countByProjectId([
      makeConversation('c1', { gizmoId: 'g-1' }),
      makeConversation('c2', { gizmoId: 'g-1' }),
      makeConversation('c3', { gizmoId: 'g-2' }),
      makeConversation('c4', { gizmoId: null }),
    ]);

    expect(counts).toEqual({ 'g-1': 2, 'g-2': 1 });
  });
});

describe('filterBoardConversations', () => {
  const folders: Record<string, Folder> = {
    work: makeFolder('work', { name: 'Work', order: 100 }),
    sub: makeFolder('sub', { name: 'Sub', parentId: 'work', order: 100 }),
    personal: makeFolder('personal', { name: 'Personal', order: 200 }),
  };
  const conversationFolders: Record<string, string> = {
    c1: 'work',
    c2: 'sub',
    c3: 'personal',
  };
  const conversations = [
    makeConversation('c1', { isStarred: true, gizmoId: 'g-q4' }),
    makeConversation('c2', { isStarred: false, gizmoId: 'g-q4' }),
    makeConversation('c3', { isStarred: true, gizmoId: 'g-docs' }),
    makeConversation('c4', { isStarred: false, gizmoId: null }),
  ];
  const noteCounts = new Map([
    ['c1', 2],
    ['c4', 1],
  ]);
  const bookmarkCounts = new Map([
    ['c1', 1],
    ['c3', 3],
  ]);

  const base = {
    conversations,
    folders,
    conversationFolders,
    notesOnly: false,
    bookmarksOnly: false,
    noteCounts,
    bookmarkCounts,
  };

  it('returns all conversations for all scope', () => {
    expect(filterBoardConversations({ ...base, scope: 'all' }).map((c) => c.id)).toEqual([
      'c1',
      'c2',
      'c3',
      'c4',
    ]);
  });

  it('filters starred and unfiled scopes', () => {
    expect(filterBoardConversations({ ...base, scope: 'starred' }).map((c) => c.id)).toEqual([
      'c1',
      'c3',
    ]);
    expect(filterBoardConversations({ ...base, scope: 'unfiled' }).map((c) => c.id)).toEqual([
      'c4',
    ]);
  });

  it('filters folder scopes including descendant folders and project scopes by gizmoId', () => {
    expect(
      filterBoardConversations({ ...base, scope: { folderId: 'work' } }).map((c) => c.id),
    ).toEqual(['c1', 'c2']);
    expect(
      filterBoardConversations({ ...base, scope: { folderId: 'sub' } }).map((c) => c.id),
    ).toEqual(['c2']);
    expect(
      filterBoardConversations({ ...base, scope: { projectId: 'g-q4' } }).map((c) => c.id),
    ).toEqual(['c1', 'c2']);
  });

  it('applies notesOnly and bookmarksOnly flags independently and together', () => {
    expect(
      filterBoardConversations({ ...base, scope: 'all', notesOnly: true }).map((c) => c.id),
    ).toEqual(['c1', 'c4']);
    expect(
      filterBoardConversations({ ...base, scope: 'all', bookmarksOnly: true }).map((c) => c.id),
    ).toEqual(['c1', 'c3']);
    expect(
      filterBoardConversations({
        ...base,
        scope: 'all',
        notesOnly: true,
        bookmarksOnly: true,
      }).map((c) => c.id),
    ).toEqual(['c1']);
  });
});

describe('resolveBoardScopeTitle', () => {
  const labels = {
    all: 'All chats',
    starred: 'Starred',
    unfiled: 'Unfiled',
    projects: 'Projects',
  };
  const folders: Record<string, Folder> = {
    work: makeFolder('work', { name: 'Work' }),
    sub: makeFolder('sub', { name: 'Sub', parentId: 'work' }),
  };
  const pathById = new Map([['sub', 'Work / Sub']]);
  const projectsById = new Map<string, ProjectSummary>([['g-1', { id: 'g-1', name: 'Q4 Launch' }]]);

  it('resolves static scopes, folder paths, fallbacks, and project titles', () => {
    expect(resolveBoardScopeTitle('all', pathById, folders, projectsById, labels)).toBe(
      'All chats',
    );
    expect(resolveBoardScopeTitle('starred', pathById, folders, projectsById, labels)).toBe(
      'Starred',
    );
    expect(resolveBoardScopeTitle('unfiled', pathById, folders, projectsById, labels)).toBe(
      'Unfiled',
    );
    expect(
      resolveBoardScopeTitle({ folderId: 'sub' }, pathById, folders, projectsById, labels),
    ).toBe('Work / Sub');
    expect(
      resolveBoardScopeTitle({ folderId: 'work' }, pathById, folders, projectsById, labels),
    ).toBe('Work');
    expect(
      resolveBoardScopeTitle({ folderId: 'missing' }, pathById, folders, projectsById, labels),
    ).toBe('Unfiled');
    expect(
      resolveBoardScopeTitle({ projectId: 'g-1' }, pathById, folders, projectsById, labels),
    ).toBe('Q4 Launch');
    expect(
      resolveBoardScopeTitle({ projectId: 'missing' }, pathById, folders, projectsById, labels),
    ).toBe('Projects');
  });
});

describe('deriveBoardView', () => {
  it('computes counts, filtered groups, bulk options, and scope title in one pass', () => {
    const now = Date.now();
    const items = [
      makeConversation('c1', { isStarred: true, gizmoId: 'g-1', updateTime: now }),
      makeConversation('c2', { isStarred: false, gizmoId: null, updateTime: now }),
    ];
    const view = deriveBoardView({
      items,
      sourceItems: items,
      projects: [{ id: 'g-1', name: 'Q4 Launch' }],
      db: {
        folders: { f1: makeFolder('f1', { name: 'Work' }) },
        conversationFolders: { c1: 'f1' },
        notes: { n1: { conversationId: 'c1' } },
        bookmarks: { b1: { conversationId: 'c1' } },
      },
      scope: { folderId: 'f1' },
      notesOnly: true,
      bookmarksOnly: false,
      labels: { all: 'All', starred: 'Starred', unfiled: 'Unfiled', projects: 'Projects' },
    });

    expect(view.starredCount).toBe(1);
    expect(view.unfiledCount).toBe(1);
    expect(view.projectCounts).toEqual({ 'g-1': 1 });
    expect(view.folderCounts).toEqual({ f1: 1 });
    expect(view.bulkFolderOptions).toEqual([{ value: 'f1', label: 'Work' }]);
    expect(view.visibleIds).toEqual(['c1']);
    expect(view.groups).toHaveLength(1);
    expect(view.scopeTitle).toBe('Work');
  });
});
