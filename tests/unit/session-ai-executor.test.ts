import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildSnapshotValidationScope,
  createLocalUndoCheckpoint,
  type SessionAction,
} from '../../src/ai/session-agent';
import {
  applyTurnActions,
  defaultCheckedMap,
  inspectChats,
  undoLocalBatch,
} from '../../src/app/overlay/session-ai-executor';
import type { ConversationPatch } from '../../src/chatgpt/conversations';
import { applyCommand, type DbCommand } from '../../src/data/commands';
import { createDefaultDb } from '../../src/data/defaults';
import type { AnexoDb } from '../../src/data/schema';
import { setLocale } from '../../src/i18n';
import type { SessionAiTurn } from '../../src/stores/session-ai-store';
import type { ConversationDetail, ConversationSummary } from '../../src/types/chatgpt';

function makeDb(): AnexoDb {
  const db = createDefaultDb(1000);
  db.folders.f0 = {
    id: 'f0',
    name: 'Inbox',
    color: '#8b9d77',
    parentId: null,
    order: 0,
    createdAt: 1,
    updatedAt: 1,
  };
  db.conversationFolders.c1 = 'f0';
  return db;
}

function makeConversation(id: string, title: string): ConversationSummary {
  return {
    id,
    title,
    createTime: 1,
    updateTime: 2,
    isArchived: false,
    isStarred: false,
    gizmoId: null,
  };
}

function makeDetail(id: string, title: string, texts: string[]): ConversationDetail {
  return {
    id,
    title,
    createTime: 1,
    updateTime: 2,
    messages: texts.map((text, idx) => ({
      id: `m-${idx}`,
      role: idx % 2 === 0 ? 'user' : 'assistant',
      text,
      createTime: idx + 1,
    })),
  };
}

beforeEach(() => {
  setLocale('en');
});

describe('defaultCheckedMap', () => {
  it('checks local actions, unchecks remote and destructive actions, and omits read actions', () => {
    const actions: SessionAction[] = [
      { type: 'inspect_conversations', conversationIds: ['c1'] },
      { type: 'create_folder', name: 'Work' },
      { type: 'rename_conversation', conversationId: 'c1', title: 'Renamed' },
      { type: 'delete_conversations', conversationIds: ['c1'] },
    ];
    expect(defaultCheckedMap(actions)).toEqual({
      1: true,
      2: false,
      3: false,
    });
  });
});

describe('inspectChats', () => {
  it('returns false without fetching when no valid conversation IDs remain', async () => {
    const db = makeDb();
    const scope = buildSnapshotValidationScope([makeConversation('c1', 'Chat 1')], db);
    const getConversation = vi.fn(async () => null);
    const startTurn = vi.fn();

    const ran = await inspectChats(['ghost-1', 'ghost-2'], {
      getConversation,
      validationScope: scope,
      startTurn,
    });

    expect(ran).toBe(false);
    expect(getConversation).not.toHaveBeenCalled();
    expect(startTurn).not.toHaveBeenCalled();
  });

  it('deduplicates, caps at 5 chats, formats excerpts, and handles fetch failures', async () => {
    const db = makeDb();
    const conversations = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'].map((id) =>
      makeConversation(id, `Title ${id}`),
    );
    const scope = buildSnapshotValidationScope(conversations, db);
    const getConversation = vi.fn(async (id: string) => {
      if (id === 'c2') throw new Error('network error');
      if (id === 'c3') return null;
      return makeDetail(id, `Title ${id}`, [
        'Hello   world',
        'A'.repeat(300),
        'Turn 3',
        'Turn 4',
        'Turn 5 should be sliced out',
      ]);
    });
    const startTurn = vi.fn();

    const ran = await inspectChats(['c1', 'c1', 'ghost', 'c2', 'c3', 'c4', 'c5', 'c6'], {
      getConversation,
      validationScope: scope,
      lastInstruction: 'Organize these chats',
      startTurn,
    });

    expect(ran).toBe(true);
    expect(getConversation.mock.calls.map(([id]) => id)).toEqual(['c1', 'c2', 'c3', 'c4', 'c5']);
    expect(startTurn).toHaveBeenCalledTimes(1);
    const [instruction, inspected] = startTurn.mock.calls[0] as [string, string];
    expect(instruction).toBe('Organize these chats');
    expect(inspected).toContain('### id="c1" title="Title c1"');
    expect(inspected).toContain('user: Hello world');
    expect(inspected).toContain(`assistant: ${'A'.repeat(260)}`);
    expect(inspected).not.toContain('Turn 5 should be sliced out');
    expect(inspected).toContain('### id="c2" (failed to fetch)');
    expect(inspected).not.toContain('id="c3"');
    expect(inspected).not.toContain('id="c6"');
  });

  it('uses the default localized follow-up instruction when lastInstruction is absent', async () => {
    const db = makeDb();
    const scope = buildSnapshotValidationScope([makeConversation('c1', 'Chat 1')], db);
    const startTurn = vi.fn();

    await inspectChats(['c1'], {
      getConversation: async (id) => makeDetail(id, 'Chat 1', ['Hi']),
      validationScope: scope,
      startTurn,
    });

    expect(startTurn).toHaveBeenCalledWith(
      'Continue with the inspected conversation excerpts.',
      expect.stringContaining('id="c1"'),
    );
  });
});

describe('applyTurnActions', () => {
  it('returns noop when no non-read actions are selected', async () => {
    const db = makeDb();
    const turn: SessionAiTurn = {
      id: 't1',
      role: 'assistant',
      content: 'Plan',
      actions: [{ type: 'inspect_conversations', conversationIds: ['c1'] }],
    };

    const result = await applyTurnActions(
      {
        turn,
        confirmDeleteTurn: null,
        conversations: [makeConversation('c1', 'Chat 1')],
      },
      {
        getDb: () => db,
        dispatch: vi.fn(),
        onPatchConversation: vi.fn(),
        onDeleteConversation: vi.fn(),
      },
    );

    expect(result).toEqual({ status: 'noop' });
  });

  it('requires delete confirmation before permanently deleting conversations', async () => {
    const db = makeDb();
    const onDelete = vi.fn(async () => {});
    const turn: SessionAiTurn = {
      id: 't-del',
      role: 'assistant',
      content: 'Delete plan',
      actions: [{ type: 'delete_conversations', conversationIds: ['c1'] }],
    };

    const first = await applyTurnActions(
      {
        turn,
        checked: { 0: true },
        confirmDeleteTurn: null,
        conversations: [makeConversation('c1', 'Chat 1')],
      },
      {
        getDb: () => db,
        dispatch: vi.fn(),
        onPatchConversation: vi.fn(),
        onDeleteConversation: onDelete,
      },
    );
    expect(first).toEqual({ status: 'confirm_delete' });
    expect(onDelete).not.toHaveBeenCalled();

    const second = await applyTurnActions(
      {
        turn,
        checked: { 0: true },
        confirmDeleteTurn: 't-del',
        conversations: [makeConversation('c1', 'Chat 1')],
      },
      {
        getDb: () => db,
        dispatch: vi.fn(),
        onPatchConversation: vi.fn(),
        onDeleteConversation: onDelete,
      },
    );
    expect(second).toEqual({
      status: 'applied',
      appliedSummary: '1 ChatGPT updates applied',
      appliedError: null,
      undoCheckpoint: undefined,
    });
    expect(onDelete).toHaveBeenCalledWith('c1');
  });

  it('reports partial failures across remote rename, star, archive, and delete actions', async () => {
    const db = makeDb();
    const conversations = [makeConversation('c1', 'Chat 1'), makeConversation('c2', 'Chat 2')];
    const onPatch = vi.fn(async (id: string, patch: ConversationPatch) => {
      if ('title' in patch) throw new Error('rename failed');
      if ('isStarred' in patch && id === 'c2') throw new Error('star failed');
      if ('isArchived' in patch && id === 'c1') throw new Error('archive failed');
    });
    const onDelete = vi.fn(async (id: string) => {
      if (id === 'c2') throw new Error('delete failed');
    });
    const turn: SessionAiTurn = {
      id: 't-remote',
      role: 'assistant',
      content: 'Remote batch',
      actions: [
        { type: 'rename_conversation', conversationId: 'c1', title: 'New Name' },
        { type: 'star_conversations', conversationIds: ['c1', 'c2'], starred: true },
        { type: 'archive_conversations', conversationIds: ['c1', 'c2'], archived: true },
        { type: 'delete_conversations', conversationIds: ['c1', 'c2'] },
      ],
    };

    const result = await applyTurnActions(
      {
        turn,
        checked: { 0: true, 1: true, 2: true, 3: true },
        confirmDeleteTurn: 't-remote',
        conversations,
      },
      {
        getDb: () => db,
        dispatch: vi.fn(),
        onPatchConversation: onPatch,
        onDeleteConversation: onDelete,
      },
    );

    expect(result).toEqual({
      status: 'applied',
      appliedSummary: '3 ChatGPT updates applied',
      appliedError: '4 ChatGPT update(s) failed.',
      undoCheckpoint: undefined,
    });
  });

  it('returns error status when local batch dispatch throws', async () => {
    const db = makeDb();
    const turn: SessionAiTurn = {
      id: 't-err',
      role: 'assistant',
      content: 'Local plan',
      actions: [{ type: 'create_folder', name: 'Work' }],
    };

    const result = await applyTurnActions(
      {
        turn,
        checked: { 0: true },
        confirmDeleteTurn: null,
        conversations: [makeConversation('c1', 'Chat 1')],
      },
      {
        getDb: () => db,
        dispatch: vi.fn(async () => {
          throw new Error('storage quota exceeded');
        }),
        onPatchConversation: vi.fn(),
        onDeleteConversation: vi.fn(),
      },
    );

    expect(result).toEqual({
      status: 'error',
      appliedError: 'storage quota exceeded',
    });
  });

  it('returns nothingChanged when local actions compile to zero commands', async () => {
    const db = makeDb();
    const turn: SessionAiTurn = {
      id: 't-empty',
      role: 'assistant',
      content: 'No-op local plan',
      actions: [{ type: 'create_folder', name: 'Inbox' }],
    };

    const dispatch = vi.fn();
    const result = await applyTurnActions(
      {
        turn,
        checked: { 0: true },
        confirmDeleteTurn: null,
        conversations: [makeConversation('c1', 'Chat 1')],
      },
      {
        getDb: () => db,
        dispatch,
        onPatchConversation: vi.fn(),
        onDeleteConversation: vi.fn(),
      },
    );

    expect(dispatch).not.toHaveBeenCalled();
    expect(result).toEqual({
      status: 'applied',
      appliedSummary: 'No changes were needed.',
      appliedError: null,
      undoCheckpoint: undefined,
    });
  });
});

describe('undoLocalBatch', () => {
  it('reverses local folder changes via batch dispatch', async () => {
    const before = makeDb();
    let current = applyCommand(before, {
      kind: 'folder/create',
      folder: {
        id: 'f-new',
        name: 'Work',
        color: '#4f7c85',
        parentId: null,
        order: 1,
        createdAt: 2,
        updatedAt: 2,
      },
    });
    current = applyCommand(current, {
      kind: 'conversation/move',
      conversationId: 'c1',
      folderId: 'f-new',
    });
    const checkpoint = createLocalUndoCheckpoint(before, current);

    const dispatch = vi.fn(async (command: DbCommand) => {
      current = applyCommand(current, command);
      return current;
    });

    const result = await undoLocalBatch(checkpoint, {
      getDb: () => current,
      dispatch,
    });

    expect(result).toEqual({ appliedSummary: 'Local folder changes undone.' });
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(current.folders['f-new']).toBeUndefined();
    expect(current.conversationFolders.c1).toBe('f0');
  });

  it('skips dispatch when checkpoint produces zero undo commands', async () => {
    const db = makeDb();
    const checkpoint = createLocalUndoCheckpoint(db, db);
    const dispatch = vi.fn();

    const result = await undoLocalBatch(checkpoint, {
      getDb: () => db,
      dispatch,
    });

    expect(dispatch).not.toHaveBeenCalled();
    expect(result).toEqual({ appliedSummary: 'Local folder changes undone.' });
  });
});
