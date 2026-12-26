import { describe, expect, it } from 'vitest';
import { createDefaultDb } from '@/data/defaults';
import type { Bookmark, Folder, InstalledPack, Note, Prompt } from '@/data/schema';
import { mergeDatabases, previewDatabaseMerge } from '@/domain/db-merge';

function makeFolder(id: string, overrides: Partial<Folder> = {}): Folder {
  return {
    id,
    name: `Folder ${id}`,
    color: null,
    parentId: null,
    order: 100,
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

function makeBookmark(id: string, overrides: Partial<Bookmark> = {}): Bookmark {
  return {
    id,
    conversationId: 'conv-1',
    messageId: 'msg-1',
    messageIndex: 0,
    role: 'assistant',
    preview: `Preview ${id}`,
    conversationTitle: 'Chat',
    createdAt: 1000,
    ...overrides,
  };
}

function makeNote(id: string, overrides: Partial<Note> = {}): Note {
  return {
    id,
    conversationId: 'conv-1',
    messageId: 'msg-1',
    messageIndex: 0,
    role: 'assistant',
    anchorText: null,
    text: `Note ${id}`,
    conversationTitle: 'Chat',
    createdAt: 1000,
    updatedAt: 1000,
    orphaned: false,
    ...overrides,
  };
}

function makePrompt(id: string, overrides: Partial<Prompt> = {}): Prompt {
  return {
    id,
    label: `Prompt ${id}`,
    content: `Content ${id}`,
    source: 'user',
    sourceMessageId: null,
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

function makePack(id: string, overrides: Partial<InstalledPack> = {}): InstalledPack {
  return {
    id,
    name: `Pack ${id}`,
    slug: `pack-${id}`,
    version: '1.0.0',
    installedAt: 1000,
    ...overrides,
  };
}

describe('previewDatabaseMerge', () => {
  it('counts added, conflicted, unchanged, and skipped entries per collection', () => {
    const local = createDefaultDb(1000);
    local.folders.f1 = makeFolder('f1', { name: 'Local F1' });
    local.folders.fSame = makeFolder('fSame', { name: 'Same' });
    local.conversationFolders['c1'] = 'f1';
    local.conversationFolders['cSame'] = 'fSame';
    local.bookmarks.b1 = makeBookmark('b1', { preview: 'Local B1' });
    local.notes.n1 = makeNote('n1', { text: 'Local N1' });
    local.prompts.p1 = makePrompt('p1', { content: 'Local P1' });
    local.installedPacks.pk1 = makePack('pk1', { version: '1.0.0' });

    const incoming = createDefaultDb(2000);
    incoming.folders.f1 = makeFolder('f1', { name: 'Incoming F1' });
    incoming.folders.fSame = makeFolder('fSame', { name: 'Same' });
    incoming.folders.f2 = makeFolder('f2', { name: 'Incoming F2' });
    incoming.conversationFolders['c1'] = 'f2'; // conflict
    incoming.conversationFolders['cSame'] = 'fSame'; // unchanged
    incoming.conversationFolders['c2'] = 'f2'; // added
    incoming.conversationFolders['cDangling'] = 'non-existent'; // skipped
    incoming.bookmarks.b1 = makeBookmark('b1', { preview: 'Incoming B1' });
    incoming.bookmarks.b2 = makeBookmark('b2');
    incoming.notes.n2 = makeNote('n2');
    incoming.prompts.p1 = makePrompt('p1', { content: 'Incoming P1' });
    incoming.installedPacks.pk1 = makePack('pk1', { version: '2.0.0' });
    incoming.installedPacks.pk2 = makePack('pk2');

    const preview = previewDatabaseMerge(local, incoming);

    expect(preview.folders).toEqual({ added: 1, conflicts: 1, unchanged: 1, totalIncoming: 3 });
    expect(preview.conversationFolders).toEqual({
      added: 1,
      conflicts: 1,
      unchanged: 1,
      skipped: 1,
      totalIncoming: 4,
    });
    expect(preview.bookmarks).toEqual({ added: 1, conflicts: 1, unchanged: 0, totalIncoming: 2 });
    expect(preview.notes).toEqual({ added: 1, conflicts: 0, unchanged: 0, totalIncoming: 1 });
    expect(preview.prompts).toEqual({ added: 0, conflicts: 1, unchanged: 0, totalIncoming: 1 });
    expect(preview.installedPacks).toEqual({
      added: 1,
      conflicts: 1,
      unchanged: 0,
      totalIncoming: 2,
    });
    expect(preview.totalAdded).toBe(5);
    expect(preview.totalConflicts).toBe(5);
  });
});

describe('mergeDatabases conflict strategies', () => {
  it('defaults to keep-local strategy and preserves local records on conflict', () => {
    const local = createDefaultDb(1000);
    local.folders.f1 = makeFolder('f1', { name: 'Local', updatedAt: 1000 });
    local.conversationFolders.c1 = 'f1';
    local.bookmarks.b1 = makeBookmark('b1', { preview: 'Local bm', createdAt: 1000 });
    local.notes.n1 = makeNote('n1', { text: 'Local note', updatedAt: 1000 });
    local.prompts.p1 = makePrompt('p1', { content: 'Local prompt', updatedAt: 1000 });
    local.installedPacks.pk1 = makePack('pk1', { version: '1.0.0', installedAt: 1000 });

    const incoming = createDefaultDb(5000);
    incoming.folders.f1 = makeFolder('f1', { name: 'Incoming', updatedAt: 5000 });
    incoming.folders.f2 = makeFolder('f2', { name: 'Incoming New', updatedAt: 5000 });
    incoming.conversationFolders.c1 = 'f2';
    incoming.conversationFolders.c2 = 'f2';
    incoming.bookmarks.b1 = makeBookmark('b1', { preview: 'Incoming bm', createdAt: 5000 });
    incoming.bookmarks.b2 = makeBookmark('b2', { preview: 'New bm' });
    incoming.notes.n1 = makeNote('n1', { text: 'Incoming note', updatedAt: 5000 });
    incoming.prompts.p1 = makePrompt('p1', { content: 'Incoming prompt', updatedAt: 5000 });
    incoming.installedPacks.pk1 = makePack('pk1', { version: '2.0.0', installedAt: 5000 });

    const merged = mergeDatabases(local, incoming);

    expect(merged.folders.f1?.name).toBe('Local');
    expect(merged.folders.f2?.name).toBe('Incoming New');
    expect(merged.conversationFolders.c1).toBe('f1');
    expect(merged.conversationFolders.c2).toBe('f2');
    expect(merged.bookmarks.b1?.preview).toBe('Local bm');
    expect(merged.bookmarks.b2?.preview).toBe('New bm');
    expect(merged.notes.n1?.text).toBe('Local note');
    expect(merged.prompts.p1?.content).toBe('Local prompt');
    expect(merged.installedPacks.pk1?.version).toBe('1.0.0');
    // Inputs must not be mutated.
    expect(local.folders.f2).toBeUndefined();
  });

  it('overwrites conflicts with incoming records under prefer-incoming', () => {
    const local = createDefaultDb(5000);
    local.folders.f1 = makeFolder('f1', { name: 'Local', updatedAt: 5000 });
    local.folders.f2 = makeFolder('f2', { name: 'Local F2', updatedAt: 5000 });
    local.conversationFolders.c1 = 'f1';
    local.bookmarks.b1 = makeBookmark('b1', { preview: 'Local bm', createdAt: 5000 });
    local.notes.n1 = makeNote('n1', { text: 'Local note', updatedAt: 5000 });
    local.prompts.p1 = makePrompt('p1', { content: 'Local prompt', updatedAt: 5000 });
    local.installedPacks.pk1 = makePack('pk1', { version: '2.0.0', installedAt: 5000 });

    const incoming = createDefaultDb(1000);
    incoming.folders.f1 = makeFolder('f1', { name: 'Incoming', updatedAt: 1000 });
    incoming.conversationFolders.c1 = 'f2';
    incoming.bookmarks.b1 = makeBookmark('b1', { preview: 'Incoming bm', createdAt: 1000 });
    incoming.notes.n1 = makeNote('n1', { text: 'Incoming note', updatedAt: 1000 });
    incoming.prompts.p1 = makePrompt('p1', { content: 'Incoming prompt', updatedAt: 1000 });
    incoming.installedPacks.pk1 = makePack('pk1', { version: '1.0.0', installedAt: 1000 });

    const merged = mergeDatabases(local, incoming, { strategy: 'prefer-incoming' });

    expect(merged.folders.f1?.name).toBe('Incoming');
    expect(merged.conversationFolders.c1).toBe('f2');
    expect(merged.bookmarks.b1?.preview).toBe('Incoming bm');
    expect(merged.notes.n1?.text).toBe('Incoming note');
    expect(merged.prompts.p1?.content).toBe('Incoming prompt');
    expect(merged.installedPacks.pk1?.version).toBe('1.0.0');
  });

  it('picks whichever record has the newer timestamp under newest strategy', () => {
    const local = createDefaultDb(2000);
    local.folders.fNewerLocal = makeFolder('fNewerLocal', { name: 'Local Newer', updatedAt: 3000 });
    local.folders.fNewerIncoming = makeFolder('fNewerIncoming', {
      name: 'Local Older',
      updatedAt: 1000,
    });
    local.bookmarks.b1 = makeBookmark('b1', { preview: 'Older Local', createdAt: 1000 });
    local.notes.n1 = makeNote('n1', { text: 'Newer Local', updatedAt: 4000 });
    local.prompts.p1 = makePrompt('p1', { content: 'Older Local', updatedAt: 1000 });
    local.installedPacks.pk1 = makePack('pk1', { version: '1.0.0', installedAt: 1000 });
    local.conversationFolders.c1 = 'fNewerLocal';

    const incoming = createDefaultDb(5000);
    incoming.folders.fNewerLocal = makeFolder('fNewerLocal', {
      name: 'Incoming Older',
      updatedAt: 2000,
    });
    incoming.folders.fNewerIncoming = makeFolder('fNewerIncoming', {
      name: 'Incoming Newer',
      updatedAt: 5000,
    });
    incoming.bookmarks.b1 = makeBookmark('b1', { preview: 'Newer Incoming', createdAt: 5000 });
    incoming.notes.n1 = makeNote('n1', { text: 'Older Incoming', updatedAt: 2000 });
    incoming.prompts.p1 = makePrompt('p1', { content: 'Newer Incoming', updatedAt: 5000 });
    incoming.installedPacks.pk1 = makePack('pk1', { version: '2.0.0', installedAt: 5000 });
    incoming.conversationFolders.c1 = 'fNewerIncoming';

    const merged = mergeDatabases(local, incoming, { strategy: 'newest' });

    expect(merged.folders.fNewerLocal?.name).toBe('Local Newer');
    expect(merged.folders.fNewerIncoming?.name).toBe('Incoming Newer');
    expect(merged.bookmarks.b1?.preview).toBe('Newer Incoming');
    expect(merged.notes.n1?.text).toBe('Newer Local');
    expect(merged.prompts.p1?.content).toBe('Newer Incoming');
    expect(merged.installedPacks.pk1?.version).toBe('2.0.0');
    expect(merged.conversationFolders.c1).toBe('fNewerIncoming');
  });
});

describe('mergeDatabases folder integrity and conversationFolders filtering', () => {
  it('clears dangling parentId and self-referencing parentId to null', () => {
    const local = createDefaultDb(1000);
    const incoming = createDefaultDb(2000);
    incoming.folders.orphan = makeFolder('orphan', { parentId: 'missing-parent' });
    incoming.folders.self = makeFolder('self', { parentId: 'self' });
    incoming.folders.root = makeFolder('root', { parentId: null });
    incoming.folders.child = makeFolder('child', { parentId: 'root' });

    const merged = mergeDatabases(local, incoming);

    expect(merged.folders.orphan?.parentId).toBeNull();
    expect(merged.folders.self?.parentId).toBeNull();
    expect(merged.folders.root?.parentId).toBeNull();
    expect(merged.folders.child?.parentId).toBe('root');
  });

  it('breaks two-node and three-node folder parent cycles introduced across local and incoming', () => {
    const local = createDefaultDb(1000);
    local.folders.a = makeFolder('a', { parentId: 'b', updatedAt: 3000 });
    local.folders.b = makeFolder('b', { parentId: null, updatedAt: 1000 });

    const incoming = createDefaultDb(2000);
    incoming.folders.a = makeFolder('a', { parentId: null, updatedAt: 1000 });
    incoming.folders.b = makeFolder('b', { parentId: 'a', updatedAt: 3000 });
    // Also include a 3-node cycle in incoming.
    incoming.folders.x = makeFolder('x', { parentId: 'y' });
    incoming.folders.y = makeFolder('y', { parentId: 'z' });
    incoming.folders.z = makeFolder('z', { parentId: 'x' });

    const merged = mergeDatabases(local, incoming, { strategy: 'newest' });

    const hasCycle = (startId: string): boolean => {
      const seen = new Set<string>();
      let curr: string | null = startId;
      while (curr !== null) {
        if (seen.has(curr)) return true;
        seen.add(curr);
        curr = merged.folders[curr]?.parentId ?? null;
      }
      return false;
    };

    for (const id of Object.keys(merged.folders)) {
      expect(hasCycle(id)).toBe(false);
    }
  });

  it('only merges conversationFolders whose target folder exists in merged folders', () => {
    const local = createDefaultDb(1000);
    local.folders.fLocal = makeFolder('fLocal');
    local.conversationFolders.cValidLocal = 'fLocal';
    local.conversationFolders.cDanglingLocal = 'deleted-folder';

    const incoming = createDefaultDb(2000);
    incoming.folders.fIncoming = makeFolder('fIncoming');
    incoming.conversationFolders.cValidIncoming = 'fIncoming';
    incoming.conversationFolders.cDanglingIncoming = 'missing-folder';

    const merged = mergeDatabases(local, incoming);

    expect(merged.conversationFolders).toEqual({
      cValidLocal: 'fLocal',
      cValidIncoming: 'fIncoming',
    });
  });
});

describe('mergeDatabases settings and flags isolation', () => {
  it('preserves local settings and flags by default', () => {
    const local = createDefaultDb(1000);
    local.settings.theme = 'dark';
    local.settings.locale = 'zh-CN';
    local.settings.features.sidebar = false;
    local.settings.ai.enabled = true;
    local.settings.ai.baseUrl = 'https://local.example/v1';
    local.settings.ai.keyHint = '9999';
    local.flags.welcomeSeen = true;

    const incoming = createDefaultDb(2000);
    incoming.settings.theme = 'light';
    incoming.settings.locale = 'en';
    incoming.settings.features.sidebar = true;
    incoming.settings.ai.enabled = false;
    incoming.settings.ai.baseUrl = 'https://evil.example/v1';
    incoming.settings.ai.keyHint = '0000';
    incoming.flags.welcomeSeen = false;

    const merged = mergeDatabases(local, incoming, { strategy: 'prefer-incoming' });

    expect(merged.settings).toEqual(local.settings);
    expect(merged.flags).toEqual(local.flags);
  });

  it('merges non-AI settings when mergeSettings is true while keeping local settings.ai and flags untouched', () => {
    const local = createDefaultDb(1000);
    local.settings.theme = 'dark';
    local.settings.locale = 'en';
    local.settings.features.minimap = true;
    local.settings.ai.enabled = true;
    local.settings.ai.baseUrl = 'https://local.example/v1';
    local.settings.ai.model = 'gpt-5';
    local.settings.ai.keyHint = '4321';
    local.flags.welcomeSeen = true;

    const incoming = createDefaultDb(2000);
    incoming.settings.theme = 'light';
    incoming.settings.locale = 'zh-CN';
    incoming.settings.features.minimap = false;
    incoming.settings.ui.railWidth = 420;
    incoming.settings.ai.enabled = false;
    incoming.settings.ai.baseUrl = 'https://attacker.example/v1';
    incoming.settings.ai.model = 'evil-model';
    incoming.settings.ai.keyHint = '0000';
    incoming.flags.welcomeSeen = false;

    const merged = mergeDatabases(local, incoming, { mergeSettings: true });

    expect(merged.settings.theme).toBe('light');
    expect(merged.settings.locale).toBe('zh-CN');
    expect(merged.settings.features.minimap).toBe(false);
    expect(merged.settings.ui.railWidth).toBe(420);
    expect(merged.settings.ai).toEqual(local.settings.ai);
    expect(merged.flags).toEqual(local.flags);
  });
});

describe('mergeDatabases prototype-pollution guards', () => {
  it('skips __proto__, constructor, and prototype keys in previewDatabaseMerge and mergeDatabases', () => {
    const local = createDefaultDb(1000);
    local.folders.f1 = makeFolder('f1', { name: 'Local F1' });
    local.conversationFolders.c1 = 'f1';

    const incoming = createDefaultDb(2000);
    incoming.folders = JSON.parse(
      JSON.stringify({
        f2: makeFolder('f2', { name: 'Valid F2' }),
      }).replace(
        '{',
        `{"__proto__":${JSON.stringify(makeFolder('p1', { name: 'Polluted' }))},"constructor":${JSON.stringify(makeFolder('p2'))},"prototype":${JSON.stringify(makeFolder('p3'))},`,
      ),
    ) as typeof incoming.folders;

    incoming.conversationFolders = JSON.parse(
      '{"__proto__":"f1","constructor":"f1","prototype":"f1","c2":"f2","cBad":"__proto__"}',
    ) as Record<string, string>;

    incoming.bookmarks = JSON.parse(
      `{"__proto__":${JSON.stringify(makeBookmark('bBad'))},"b1":${JSON.stringify(makeBookmark('b1'))}}`,
    ) as typeof incoming.bookmarks;

    const preview = previewDatabaseMerge(local, incoming);
    expect(preview.folders).toEqual({ added: 1, conflicts: 0, unchanged: 0, totalIncoming: 1 });
    expect(preview.conversationFolders).toEqual({
      added: 1,
      conflicts: 0,
      unchanged: 0,
      skipped: 1,
      totalIncoming: 2,
    });
    expect(preview.bookmarks).toEqual({ added: 1, conflicts: 0, unchanged: 0, totalIncoming: 1 });

    const merged = mergeDatabases(local, incoming, { strategy: 'prefer-incoming' });
    expect(Object.keys(merged.folders).sort()).toEqual(['f1', 'f2']);
    expect(Object.hasOwn(merged.folders, '__proto__')).toBe(false);
    expect(Object.hasOwn(merged.folders, 'constructor')).toBe(false);
    expect(Object.hasOwn(merged.folders, 'prototype')).toBe(false);
    expect(merged.conversationFolders).toEqual({ c1: 'f1', c2: 'f2' });
    expect(Object.keys(merged.bookmarks)).toEqual(['b1']);
    expect(({} as Record<string, unknown>).name).toBeUndefined();
    expect(Object.getPrototypeOf(merged.folders)).toBe(Object.prototype);
  });

  it('clears folder parentId matching inherited Object.prototype property names', () => {
    const local = createDefaultDb(1000);
    const incoming = createDefaultDb(2000);
    incoming.folders.fToString = makeFolder('fToString', { parentId: 'toString' });
    incoming.folders.fConstructor = makeFolder('fConstructor', { parentId: 'constructor' });

    const merged = mergeDatabases(local, incoming);

    expect(merged.folders.fToString?.parentId).toBeNull();
    expect(merged.folders.fConstructor?.parentId).toBeNull();
  });
});
