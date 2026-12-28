import { describe, expect, it } from 'vitest';
import { applyCommand } from '../../src/data/commands';
import { createDefaultDb } from '../../src/data/defaults';
import type { Bookmark, Folder, Note, Prompt } from '../../src/data/schema';

function folder(id: string, parentId: string | null = null, order = 100): Folder {
  return { id, name: id, color: null, parentId, order, createdAt: 1, updatedAt: 1 };
}

describe('folder commands', () => {
  it('creates nested folders and moves conversations', () => {
    let db = createDefaultDb(1000);
    db = applyCommand(db, { kind: 'folder/create', folder: folder('a') });
    db = applyCommand(db, { kind: 'folder/create', folder: folder('b', 'a') });
    db = applyCommand(db, { kind: 'conversation/move', conversationId: 'conv', folderId: 'b' });

    expect(db.folders.a?.name).toBe('a');
    expect(db.folders.b?.parentId).toBe('a');
    expect(db.conversationFolders.conv).toBe('b');
  });

  it('removes local metadata for a deleted conversation', () => {
    let db = createDefaultDb(1000);
    db = applyCommand(db, { kind: 'folder/create', folder: folder('a') });
    db = applyCommand(db, { kind: 'conversation/move', conversationId: 'conv', folderId: 'a' });
    db = applyCommand(db, {
      kind: 'bookmark/add',
      bookmark: {
        id: 'bm',
        conversationId: 'conv',
        messageId: 'msg',
        messageIndex: 0,
        role: 'assistant',
        preview: 'preview',
        conversationTitle: 'Title',
        createdAt: 1,
      },
    });
    db = applyCommand(db, {
      kind: 'note/add',
      note: {
        id: 'note',
        conversationId: 'conv',
        messageId: 'msg',
        messageIndex: 0,
        role: 'assistant',
        anchorText: 'anchor',
        text: 'note text',
        conversationTitle: 'Title',
        createdAt: 1,
        updatedAt: 1,
        orphaned: false,
      },
    });

    const next = applyCommand(db, { kind: 'conversation/delete', conversationId: 'conv' });
    expect(next.conversationFolders.conv).toBeUndefined();
    expect(next.bookmarks.bm).toBeUndefined();
    expect(next.notes.note).toBeUndefined();
    expect(db.bookmarks.bm).toBeDefined();
  });

  it('rejects moving a folder into a descendant', () => {
    let db = createDefaultDb(1000);
    db = applyCommand(db, { kind: 'folder/create', folder: folder('a') });
    db = applyCommand(db, { kind: 'folder/create', folder: folder('b', 'a') });

    expect(() =>
      applyCommand(db, { kind: 'folder/update', id: 'a', patch: { parentId: 'b' } }),
    ).toThrow(/descendant/);
  });

  it('deletes a folder subtree and reassigns or unfiles conversations', () => {
    let db = createDefaultDb(1000);
    db = applyCommand(db, { kind: 'folder/create', folder: folder('a') });
    db = applyCommand(db, { kind: 'folder/create', folder: folder('b', 'a') });
    db = applyCommand(db, { kind: 'folder/create', folder: folder('keep') });
    db = applyCommand(db, { kind: 'conversation/move', conversationId: 'c1', folderId: 'b' });
    db = applyCommand(db, { kind: 'conversation/move', conversationId: 'c2', folderId: 'keep' });

    const afterReassign = applyCommand(db, { kind: 'folder/delete', id: 'a', reassignTo: 'keep' });
    expect(afterReassign.folders.a).toBeUndefined();
    expect(afterReassign.folders.b).toBeUndefined();
    expect(afterReassign.conversationFolders.c1).toBe('keep');
    expect(afterReassign.conversationFolders.c2).toBe('keep');

    const afterUnfile = applyCommand(db, { kind: 'folder/delete', id: 'a', reassignTo: null });
    expect(afterUnfile.conversationFolders.c1).toBeUndefined();
    expect(afterUnfile.conversationFolders.c2).toBe('keep');
  });

  it('does not mutate the input document', () => {
    const db = createDefaultDb(1000);
    const next = applyCommand(db, { kind: 'folder/create', folder: folder('a') });
    expect(db.folders.a).toBeUndefined();
    expect(next.folders.a).toBeDefined();
  });
});

describe('library commands', () => {
  it('adds and removes bookmarks, notes and prompts', () => {
    let db = createDefaultDb(1000);
    const bookmark: Bookmark = {
      id: 'bm',
      conversationId: 'conv',
      messageId: 'msg',
      messageIndex: 2,
      role: 'assistant',
      preview: 'preview',
      conversationTitle: 'Title',
      createdAt: 1,
    };
    const note: Note = {
      id: 'note',
      conversationId: 'conv',
      messageId: 'msg',
      messageIndex: 2,
      role: 'assistant',
      anchorText: 'anchor',
      text: 'note text',
      conversationTitle: 'Title',
      createdAt: 1,
      updatedAt: 1,
      orphaned: false,
    };
    const prompt: Prompt = {
      id: 'prompt',
      label: 'Label',
      content: 'Content',
      source: 'user',
      sourceMessageId: null,
      createdAt: 1,
      updatedAt: 1,
    };

    db = applyCommand(db, { kind: 'bookmark/add', bookmark });
    db = applyCommand(db, { kind: 'note/add', note });
    db = applyCommand(db, { kind: 'prompt/add', prompt });
    expect(db.bookmarks.bm?.preview).toBe('preview');
    expect(db.notes.note?.text).toBe('note text');
    expect(db.prompts.prompt?.label).toBe('Label');

    db = applyCommand(db, { kind: 'note/update', id: 'note', patch: { text: 'updated' } });
    expect(db.notes.note?.text).toBe('updated');
    expect(db.notes.note?.updatedAt).toBeGreaterThanOrEqual(1);

    db = applyCommand(db, { kind: 'bookmark/remove', id: 'bm' });
    db = applyCommand(db, { kind: 'note/remove', id: 'note' });
    db = applyCommand(db, { kind: 'prompt/remove', id: 'prompt' });
    expect(db.bookmarks.bm).toBeUndefined();
    expect(db.notes.note).toBeUndefined();
    expect(db.prompts.prompt).toBeUndefined();
  });

  it('detaches pack prompts to manual when label or content changes, but keeps pack source on no-op saves', () => {
    let db = createDefaultDb(1000);
    const packPrompt: Prompt = {
      id: 'pack_p1',
      label: 'Review diff',
      content: 'Original content',
      source: 'pack:code-review',
      sourceMessageId: null,
      createdAt: 1,
      updatedAt: 1,
    };
    const importPrompt: Prompt = {
      id: 'import_p1',
      label: 'Imported',
      content: 'Imported content',
      source: 'import',
      sourceMessageId: null,
      createdAt: 1,
      updatedAt: 1,
    };
    db = applyCommand(db, { kind: 'prompt/add', prompt: packPrompt });
    db = applyCommand(db, { kind: 'prompt/add', prompt: importPrompt });

    // No-op save keeps pack:<slug> source
    const afterNoOp = applyCommand(db, {
      kind: 'prompt/update',
      id: 'pack_p1',
      patch: { label: 'Review diff', content: 'Original content' },
    });
    expect(afterNoOp.prompts.pack_p1?.source).toBe('pack:code-review');

    // Changing label detaches pack prompt to manual
    const afterLabelEdit = applyCommand(db, {
      kind: 'prompt/update',
      id: 'pack_p1',
      patch: { label: 'Custom review diff' },
    });
    expect(afterLabelEdit.prompts.pack_p1?.source).toBe('manual');
    expect(afterLabelEdit.prompts.pack_p1?.label).toBe('Custom review diff');

    // Changing content detaches pack prompt to manual
    const afterContentEdit = applyCommand(db, {
      kind: 'prompt/update',
      id: 'pack_p1',
      patch: { content: 'Updated content' },
    });
    expect(afterContentEdit.prompts.pack_p1?.source).toBe('manual');
    expect(afterContentEdit.prompts.pack_p1?.content).toBe('Updated content');

    // Explicit source patch detaches legacy pack prompt
    const afterExplicitDetach = applyCommand(db, {
      kind: 'prompt/update',
      id: 'pack_p1',
      patch: { source: 'manual' },
    });
    expect(afterExplicitDetach.prompts.pack_p1?.source).toBe('manual');

    // Editing a non-pack prompt preserves its existing source
    const afterImportEdit = applyCommand(db, {
      kind: 'prompt/update',
      id: 'import_p1',
      patch: { label: 'Imported v2' },
    });
    expect(afterImportEdit.prompts.import_p1?.source).toBe('import');
  });
});

describe('settings commands', () => {
  it('deep-merges settings without dropping siblings', () => {
    const db = createDefaultDb(1000);
    const next = applyCommand(db, {
      kind: 'settings/patch',
      patch: { features: { sidebar: false }, ui: { railWidth: 360 } },
    });

    expect(next.settings.features.sidebar).toBe(false);
    expect(next.settings.features.timestamps).toBe(true);
    expect(next.settings.ui.railWidth).toBe(360);
    expect(next.settings.ui.railTab).toBe('minimap');
    expect(db.settings.features.sidebar).toBe(true);
  });

  it('replaces arrays instead of merging them', () => {
    const db = createDefaultDb(1000);
    const next = applyCommand(db, {
      kind: 'settings/patch',
      patch: { ui: { collapsedFolderIds: ['a', 'b'] } },
    });
    expect(next.settings.ui.collapsedFolderIds).toEqual(['a', 'b']);
  });
});

describe('batch command', () => {
  it('applies multiple folder and move commands atomically', () => {
    const db = createDefaultDb(1000);
    const next = applyCommand(db, {
      kind: 'batch',
      commands: [
        {
          kind: 'folder/create',
          folder: {
            id: 'f-ai',
            name: 'AI Research',
            color: '#6b4f3a',
            parentId: null,
            order: 0,
            createdAt: 1000,
            updatedAt: 1000,
          },
        },
        { kind: 'conversation/move', conversationId: 'conv-1', folderId: 'f-ai' },
        { kind: 'conversation/move', conversationId: 'conv-2', folderId: 'f-ai' },
      ],
    });
    expect(next.folders['f-ai']?.name).toBe('AI Research');
    expect(next.conversationFolders['conv-1']).toBe('f-ai');
    expect(next.conversationFolders['conv-2']).toBe('f-ai');
    expect(db.folders['f-ai']).toBeUndefined();
  });

  it('rejects nested batch or full-db reset/merge commands', () => {
    const db = createDefaultDb(1000);
    expect(() => applyCommand(db, { kind: 'batch', commands: [{ kind: 'db/reset' }] })).toThrow(
      /Unsupported command inside batch/,
    );
    expect(() =>
      applyCommand(db, { kind: 'batch', commands: [{ kind: 'db/resetWorkspace' }] }),
    ).toThrow(/Unsupported command inside batch/);
    expect(() =>
      applyCommand(db, { kind: 'batch', commands: [{ kind: 'db/merge', db: createDefaultDb() }] }),
    ).toThrow(/Unsupported command inside batch/);
  });
});

describe('db/replace, db/merge, and db/reset commands', () => {
  it('preserves local settings.ai on db/replace while replacing other data', () => {
    const current = createDefaultDb(1000);
    current.folders.localOnly = folder('localOnly');
    current.settings.ai.enabled = true;
    current.settings.ai.baseUrl = 'https://local.example/v1';
    current.settings.ai.model = 'gpt-5';
    current.settings.ai.keyHint = '4242';
    current.settings.ai.consentAt = 1_700_000_000_000;

    const incoming = createDefaultDb(2000);
    incoming.folders.imported = folder('imported');
    incoming.settings.theme = 'dark';
    incoming.settings.ai.enabled = false;
    incoming.settings.ai.baseUrl = 'https://attacker.example/v1';
    incoming.settings.ai.model = 'evil';
    incoming.settings.ai.keyHint = '0000';

    const next = applyCommand(current, { kind: 'db/replace', db: incoming });

    expect(next.folders.localOnly).toBeUndefined();
    expect(next.folders.imported).toBeDefined();
    expect(next.settings.theme).toBe('dark');
    expect(next.settings.ai).toEqual(current.settings.ai);
    expect(next.settings.ai).not.toBe(current.settings.ai);
  });

  it('clears workspace data and non-AI settings on db/resetWorkspace while preserving settings.ai', () => {
    const current = createDefaultDb(1000);
    current.folders.localOnly = folder('localOnly');
    current.conversationFolders['conv-1'] = 'localOnly';
    current.settings.theme = 'dark';
    current.settings.features.sidebar = false;
    current.flags.welcomeSeen = true;
    current.settings.ai.enabled = true;
    current.settings.ai.baseUrl = 'https://local.example/v1';
    current.settings.ai.model = 'gpt-5';
    current.settings.ai.keyHint = '4242';
    current.settings.ai.consentAt = 1_700_000_000_000;

    const next = applyCommand(current, { kind: 'db/resetWorkspace' });

    expect(next.folders).toEqual({});
    expect(next.conversationFolders).toEqual({});
    expect(next.settings.theme).toBe('system');
    expect(next.settings.features.sidebar).toBe(true);
    expect(next.flags.welcomeSeen).toBe(false);
    expect(next.settings.ai).toEqual(current.settings.ai);
    expect(next.settings.ai).not.toBe(current.settings.ai);
  });

  it('clears settings.ai on db/reset', () => {
    const current = createDefaultDb(1000);
    current.settings.ai.enabled = true;
    current.settings.ai.baseUrl = 'https://local.example/v1';
    current.settings.ai.keyHint = '4242';

    const next = applyCommand(current, { kind: 'db/reset' });

    expect(next.settings.ai.enabled).toBe(false);
    expect(next.settings.ai.keyHint).toBeNull();
  });

  it('merges databases via db/merge respecting conflict strategy and AI isolation', () => {
    const current = createDefaultDb(1000);
    current.folders.a = folder('a');
    current.settings.ai.enabled = true;
    current.settings.ai.baseUrl = 'https://local.example/v1';

    const incoming = createDefaultDb(2000);
    incoming.folders.a = { ...folder('a'), name: 'Incoming A', updatedAt: 2000 };
    incoming.folders.b = folder('b');
    incoming.settings.theme = 'dark';
    incoming.settings.ai.baseUrl = 'https://evil.example/v1';

    const next = applyCommand(current, {
      kind: 'db/merge',
      db: incoming,
      options: { strategy: 'prefer-incoming', mergeSettings: true },
    });

    expect(next.folders.a?.name).toBe('Incoming A');
    expect(next.folders.b?.name).toBe('b');
    expect(next.settings.theme).toBe('dark');
    expect(next.settings.ai).toEqual(current.settings.ai);
  });
});
