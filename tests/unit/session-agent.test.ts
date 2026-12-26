import { describe, expect, it } from 'vitest';
import {
  actionRisk,
  buildLocalUndoCommands,
  buildSessionSnapshot,
  buildSnapshotValidationScope,
  compileLocalActionsToCommands,
  createLocalUndoCheckpoint,
  extractSessionAgentOutput,
  parseValidSessionActions,
  validateActionsAgainstSnapshot,
} from '../../src/ai/session-agent';
import { applyCommand } from '../../src/data/commands';
import { createDefaultDb } from '../../src/data/defaults';

describe('extractSessionAgentOutput', () => {
  it('extracts valid actions and strips the XML block from display text', () => {
    const raw = [
      'I grouped your React chats into a new folder.',
      '<session_actions>',
      JSON.stringify([
        { type: 'create_folder', name: 'Frontend', color: '#4f7c85' },
        { type: 'move_conversations', conversationIds: ['c1', 'c2'], folderName: 'Frontend' },
        { type: 'unknown_action', foo: 'bar' },
      ]),
      '</session_actions>',
    ].join('\n');

    const result = extractSessionAgentOutput(raw);
    expect(result.displayText).toBe('I grouped your React chats into a new folder.');
    expect(result.truncated).toBe(false);
    expect(result.actions).toHaveLength(2);
    expect(result.actions[0]?.type).toBe('create_folder');
    expect(result.actions[1]?.type).toBe('move_conversations');
  });

  it('salvages complete JSON objects from a truncated <session_actions> block', () => {
    const raw = [
      'Cleaning up stale chats.',
      '<session_actions>',
      '[{"type":"archive_conversations","conversationIds":["c1"],"archived":true},{"type":"rename_conversation","conversationId":"c2","titl',
    ].join('\n');

    const result = extractSessionAgentOutput(raw);
    expect(result.truncated).toBe(true);
    expect(result.displayText).toBe('Cleaning up stale chats.');
    expect(result.actions).toEqual([
      { type: 'archive_conversations', conversationIds: ['c1'], archived: true },
    ]);
  });

  it('clamps inspect_conversations to 5 IDs and classifies risk tiers', () => {
    const raw =
      '<session_actions>[{"type":"inspect_conversations","conversationIds":["1","2","3","4","5","6","7"]},{"type":"delete_conversations","conversationIds":["1"]}]</session_actions>';
    const result = extractSessionAgentOutput(raw);
    expect(result.actions).toHaveLength(2);
    expect(result.actions[0]?.type).toBe('inspect_conversations');
    if (result.actions[0]?.type === 'inspect_conversations') {
      expect(result.actions[0].conversationIds).toHaveLength(5);
    }
    expect(actionRisk(result.actions[0]!)).toBe('read');
    expect(actionRisk(result.actions[1]!)).toBe('destructive');
  });
});

describe('compileLocalActionsToCommands', () => {
  it('resolves newly created folders by name and applies cleanly via batch command', () => {
    const db = createDefaultDb(1000);
    const compiled = compileLocalActionsToCommands(
      [
        { type: 'create_folder', name: 'Systems' },
        { type: 'create_folder', name: 'systems' }, // duplicate, should be skipped
        { type: 'move_conversations', conversationIds: ['c1', 'c2', 'c1'], folderName: 'Systems' },
      ],
      db,
      { now: 2000, createId: () => 'fld-sys' },
    );

    expect(compiled.createdFolders).toBe(1);
    expect(compiled.movedConversations).toBe(2);

    const next = applyCommand(db, { kind: 'batch', commands: compiled.commands });
    expect(next.folders['fld-sys']?.name).toBe('Systems');
    expect(next.conversationFolders.c1).toBe('fld-sys');
    expect(next.conversationFolders.c2).toBe('fld-sys');
  });

  it('ignores later actions targeting descendants of a folder deleted in the same batch', () => {
    let db = createDefaultDb(1000);
    const folder = (id: string, name: string, parentId: string | null) => ({
      id,
      name,
      color: null,
      parentId,
      order: 100,
      createdAt: 1000,
      updatedAt: 1000,
    });
    db = applyCommand(db, { kind: 'folder/create', folder: folder('parent', 'Parent', null) });
    db = applyCommand(db, { kind: 'folder/create', folder: folder('child', 'Child', 'parent') });

    const compiled = compileLocalActionsToCommands(
      [
        { type: 'delete_folder', folderId: 'parent' },
        { type: 'delete_folder', folderId: 'child' },
        { type: 'create_folder', name: 'Child' },
        { type: 'rename_folder', folderId: 'child', name: 'Renamed' },
        { type: 'move_conversations', conversationIds: ['c1'], folderId: 'child' },
      ],
      db,
      { now: 2000, createId: () => 'new-child' },
    );

    const next = applyCommand(db, { kind: 'batch', commands: compiled.commands });
    expect(next.folders.parent).toBeUndefined();
    expect(next.folders.child).toBeUndefined();
    expect(next.folders['new-child']?.name).toBe('Child');
    expect(next.conversationFolders.c1).toBeUndefined();
  });

  it('moves conversations to an existing folderId, unfiles, renames, and validates reassign targets', () => {
    let db = createDefaultDb(1000);
    const folder = (id: string, name: string, parentId: string | null, order: number) => ({
      id,
      name,
      color: '#4f7c85',
      parentId,
      order,
      createdAt: 1000,
      updatedAt: 1000,
    });
    db = applyCommand(db, { kind: 'folder/create', folder: folder('f-target', 'Target', null, 0) });
    db = applyCommand(db, { kind: 'folder/create', folder: folder('f-old', 'Old', null, 1) });
    db = applyCommand(db, {
      kind: 'folder/create',
      folder: folder('f-old-child', 'Old Child', 'f-old', 2),
    });
    db = applyCommand(db, { kind: 'conversation/move', conversationId: 'c2', folderId: 'f-old' });

    let nextId = 1;
    const compiled = compileLocalActionsToCommands(
      [
        {
          type: 'create_folder',
          name: 'Subtarget',
          parentFolderName: 'Target',
          color: '#112233',
        },
        { type: 'rename_folder', folderId: 'f-target', name: 'Target' }, // no-op same name
        { type: 'rename_folder', folderId: 'f-target', name: 'Renamed Target' },
        { type: 'move_conversations', conversationIds: ['c1'], folderId: 'f-target' },
        { type: 'move_conversations', conversationIds: ['c3'], folderId: null },
        { type: 'move_conversations', conversationIds: ['c4'], folderName: 'Does Not Exist' },
        { type: 'delete_folder', folderId: 'f-old', reassignToFolderId: 'f-target' },
      ],
      db,
      { now: 2000, createId: () => `new-${nextId++}` },
    );

    expect(compiled.createdFolders).toBe(1);
    expect(compiled.renamedFolders).toBe(1);
    expect(compiled.deletedFolders).toBe(1);
    expect(compiled.movedConversations).toBe(2);

    const next = applyCommand(db, { kind: 'batch', commands: compiled.commands });
    expect(next.folders['new-1']?.parentId).toBe('f-target');
    expect(next.folders['new-1']?.color).toBe('#112233');
    expect(next.folders['f-target']?.name).toBe('Renamed Target');
    expect(next.conversationFolders.c1).toBe('f-target');
    expect(next.conversationFolders.c2).toBe('f-target');
    expect(next.conversationFolders.c3).toBeUndefined();
    expect(next.conversationFolders.c4).toBeUndefined();
  });
});

describe('buildSessionSnapshot', () => {
  it('includes folder paths and conversation metadata', () => {
    let db = createDefaultDb(1000);
    db = applyCommand(db, {
      kind: 'folder/create',
      folder: {
        id: 'f1',
        name: 'Work',
        color: '#6b4f3a',
        parentId: null,
        order: 0,
        createdAt: 1000,
        updatedAt: 1000,
      },
    });
    db = applyCommand(db, { kind: 'conversation/move', conversationId: 'c1', folderId: 'f1' });

    const snapshot = buildSessionSnapshot(
      [
        {
          id: 'c1',
          title: 'Q4 roadmap',
          createTime: 1_700_000_000_000,
          updateTime: 1_700_000_000_000,
          isArchived: false,
          isStarred: true,
          gizmoId: null,
        },
      ],
      db,
      { scopeLabel: 'All chats' },
    );

    expect(snapshot).toContain('id="f1" path="Work" count=1');
    expect(snapshot).toContain('id="c1" title="Q4 roadmap"');
    expect(snapshot).toContain('[starred]');
  });
});

describe('validateActionsAgainstSnapshot', () => {
  it('filters unknown conversation IDs and unknown folder IDs while preserving original indices', () => {
    let db = createDefaultDb(1000);
    db = applyCommand(db, {
      kind: 'folder/create',
      folder: {
        id: 'f1',
        name: 'Research',
        color: '#6b4f3a',
        parentId: null,
        order: 0,
        createdAt: 1000,
        updatedAt: 1000,
      },
    });

    const scope = buildSnapshotValidationScope([{ id: 'c1' }, { id: 'c2' }], db);
    const result = validateActionsAgainstSnapshot(
      [
        { type: 'create_folder', name: 'New Folder' },
        { type: 'archive_conversations', conversationIds: ['c1', 'ghost-1', 'c1'], archived: true },
        { type: 'delete_conversations', conversationIds: ['ghost-2'] },
        { type: 'rename_conversation', conversationId: 'ghost-3', title: 'Nope' },
        { type: 'rename_conversation', conversationId: 'c2', title: 'Clean Title' },
        { type: 'rename_folder', folderId: 'missing-folder', name: 'Bad' },
        { type: 'delete_folder', folderId: 'f1', reassignToFolderId: 'missing-target' },
        { type: 'move_conversations', conversationIds: ['c1'], folderId: 'missing-folder' },
        { type: 'inspect_conversations', conversationIds: ['c2', 'ghost-4'] },
      ],
      scope,
    );

    expect(result.entries).toEqual([
      { originalIndex: 0, action: { type: 'create_folder', name: 'New Folder' } },
      {
        originalIndex: 1,
        action: { type: 'archive_conversations', conversationIds: ['c1'], archived: true },
      },
      {
        originalIndex: 4,
        action: { type: 'rename_conversation', conversationId: 'c2', title: 'Clean Title' },
      },
      {
        originalIndex: 6,
        action: { type: 'delete_folder', folderId: 'f1', reassignToFolderId: null },
      },
      {
        originalIndex: 8,
        action: { type: 'inspect_conversations', conversationIds: ['c2'] },
      },
    ]);
    expect(result.excludedConversationIds).toEqual(['ghost-1', 'ghost-2', 'ghost-3', 'ghost-4']);
    expect(result.excludedFolderIds).toEqual(['missing-folder', 'missing-target']);
  });
});

describe('parseValidSessionActions', () => {
  it('filters invalid entries, respects maxActions, and optionally clamps inspect IDs', () => {
    const raw = [
      { type: 'invalid_action' },
      { type: 'inspect_conversations', conversationIds: ['1', '2', '3', '4', '5', '6'] },
      { type: 'create_folder', name: 'Valid' },
    ];

    expect(parseValidSessionActions(undefined)).toEqual([]);
    expect(parseValidSessionActions(raw)).toEqual([{ type: 'create_folder', name: 'Valid' }]);
    expect(parseValidSessionActions(raw, { clampInspectIds: true, maxActions: 1 })).toEqual([
      { type: 'inspect_conversations', conversationIds: ['1', '2', '3', '4', '5'] },
    ]);
  });
});

describe('buildLocalUndoCommands', () => {
  const makeFolder = (
    id: string,
    name: string,
    parentId: string | null = null,
    order = 0,
    color: string | null = '#4f7c85',
  ) => ({
    id,
    name,
    color,
    parentId,
    order,
    createdAt: 1000,
    updatedAt: 1000,
  });

  it('deletes batch-created nested folders deepest-first and preserves ancestors with later descendants or assignments', () => {
    const before = createDefaultDb(1000);
    let after = applyCommand(before, {
      kind: 'folder/create',
      folder: makeFolder('root', 'Root', null, 0),
    });
    after = applyCommand(after, {
      kind: 'folder/create',
      folder: makeFolder('child', 'Child', 'root', 1),
    });
    after = applyCommand(after, {
      kind: 'folder/create',
      folder: makeFolder('grandchild', 'Grandchild', 'child', 2),
    });
    after = applyCommand(after, {
      kind: 'conversation/move',
      conversationId: 'c1',
      folderId: 'grandchild',
    });

    const checkpoint = createLocalUndoCheckpoint(before, after);

    // Clean undo deletes grandchild -> child -> root after moving c1 back to unfiled.
    const cleanCommands = buildLocalUndoCommands(checkpoint, after);
    expect(cleanCommands).toEqual([
      { kind: 'conversation/move', conversationId: 'c1', folderId: null },
      { kind: 'folder/delete', id: 'grandchild', reassignTo: null },
      { kind: 'folder/delete', id: 'child', reassignTo: null },
      { kind: 'folder/delete', id: 'root', reassignTo: null },
    ]);

    // Adding a later child under grandchild prevents deleting grandchild, child, and root.
    const withLaterChild = applyCommand(after, {
      kind: 'folder/create',
      folder: makeFolder('later-leaf', 'Later Leaf', 'grandchild', 3),
    });
    const childProtectedCommands = buildLocalUndoCommands(checkpoint, withLaterChild);
    expect(childProtectedCommands).toEqual([
      { kind: 'conversation/move', conversationId: 'c1', folderId: null },
    ]);

    // Adding a later conversation inside grandchild also protects the entire ancestor chain.
    const withLaterAssignment = applyCommand(after, {
      kind: 'conversation/move',
      conversationId: 'c2',
      folderId: 'grandchild',
    });
    const assignmentProtectedCommands = buildLocalUndoCommands(checkpoint, withLaterAssignment);
    expect(assignmentProtectedCommands).toEqual([
      { kind: 'conversation/move', conversationId: 'c1', folderId: null },
    ]);
  });

  it('recreates deleted nested folders shallowest-first and reverts updated folder metadata', () => {
    let before = createDefaultDb(1000);
    before = applyCommand(before, {
      kind: 'folder/create',
      folder: makeFolder('parent', 'Parent', null, 0, '#111111'),
    });
    before = applyCommand(before, {
      kind: 'folder/create',
      folder: makeFolder('child', 'Child', 'parent', 1, '#222222'),
    });
    before = applyCommand(before, {
      kind: 'folder/create',
      folder: makeFolder('edited', 'Before Name', null, 2, '#333333'),
    });
    before = applyCommand(before, {
      kind: 'conversation/move',
      conversationId: 'c1',
      folderId: 'child',
    });

    let after = applyCommand(before, {
      kind: 'folder/delete',
      id: 'parent',
      reassignTo: 'edited',
    });
    after = applyCommand(after, {
      kind: 'folder/update',
      id: 'edited',
      patch: { name: 'After Name', color: '#444444', order: 9 },
    });

    const checkpoint = createLocalUndoCheckpoint(before, after);
    const commands = buildLocalUndoCommands(checkpoint, after);

    const createIds = commands
      .filter((cmd) => cmd.kind === 'folder/create')
      .map((cmd) => cmd.folder.id);
    expect(createIds).toEqual(['parent', 'child']);

    const restored = applyCommand(after, { kind: 'batch', commands });
    expect(restored.folders.parent?.name).toBe('Parent');
    expect(restored.folders.child?.parentId).toBe('parent');
    expect(restored.folders.edited?.name).toBe('Before Name');
    expect(restored.folders.edited?.color).toBe('#333333');
    expect(restored.folders.edited?.order).toBe(2);
    expect(restored.conversationFolders.c1).toBe('child');
  });
});
