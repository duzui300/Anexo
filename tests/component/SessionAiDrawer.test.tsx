import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionAiDrawer } from '@/app/overlay/SessionAiDrawer';
import { applyCommand, type DbCommand } from '@/data/commands';
import { createDefaultDb } from '@/data/defaults';
import type { AnexoDb } from '@/data/schema';
import { useDbStore } from '@/stores/db-store';
import { useSessionAiStore, type SessionAiTurn } from '@/stores/session-ai-store';

const mocks = vi.hoisted(() => ({
  dispatch: vi.fn(),
  storageLocalGet: vi.fn(async () => ({})),
  storageLocalSet: vi.fn(async () => {}),
  storageLocalRemove: vi.fn(async () => {}),
}));

vi.mock('@/stores/actions', () => ({
  dispatchAndCommit: (command: DbCommand) => mocks.dispatch(command),
}));

vi.mock('@/ai/transport', () => ({
  startAiRequest: () => ({ cancel: vi.fn() }),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      id: 'test-extension',
      sendMessage: vi.fn(),
      getURL: vi.fn(() => 'chrome-extension://test-extension/'),
      onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      connect: vi.fn(),
    },
    storage: {
      local: {
        get: mocks.storageLocalGet,
        set: mocks.storageLocalSet,
        remove: mocks.storageLocalRemove,
      },
      session: {
        set: vi.fn(async () => {}),
        get: vi.fn(async () => ({})),
        remove: vi.fn(async () => {}),
      },
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    },
  },
}));

function applyToStore(command: DbCommand): AnexoDb {
  const current = useDbStore.getState().db;
  const next = applyCommand(current, command);
  next.revision = current.revision + 1;
  useDbStore.getState().setDb(next);
  return next;
}

function makeDb(): AnexoDb {
  const db = createDefaultDb(1000);
  db.settings.ai.enabled = true;
  db.folders.f0 = {
    id: 'f0',
    name: 'Inbox',
    color: '#8b9d77',
    parentId: null,
    order: 100,
    createdAt: 1,
    updatedAt: 1,
  };
  db.conversationFolders.c1 = 'f0';
  return db;
}

function renderDrawer(overrides?: {
  onPatchConversation?: (id: string, patch: unknown) => Promise<void>;
  onDeleteConversation?: (id: string) => Promise<void>;
}) {
  return render(
    <SessionAiDrawer
      conversations={[
        {
          id: 'c1',
          title: 'Chat 1',
          createTime: 1,
          updateTime: 2,
          isArchived: false,
          isStarred: false,
          gizmoId: null,
        },
      ]}
      scopeLabel="All chats"
      onPatchConversation={overrides?.onPatchConversation ?? vi.fn(async () => {})}
      onDeleteConversation={overrides?.onDeleteConversation ?? vi.fn(async () => {})}
      onClose={vi.fn()}
    />,
  );
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  mocks.dispatch.mockReset();
  mocks.storageLocalGet.mockClear();
  mocks.storageLocalSet.mockClear();
  mocks.storageLocalRemove.mockClear();
  sessionStorage.clear();
  useSessionAiStore.getState().clear();
  useDbStore.setState({ db: makeDb(), hydrated: true, error: null });
});

afterEach(() => {
  cleanup();
});

describe('SessionAiDrawer applying turns', () => {
  it('disables other turns while one turn is applying', async () => {
    useSessionAiStore.setState({
      messages: [
        {
          id: 'turn-a',
          role: 'assistant',
          content: 'Plan A',
          actions: [{ type: 'create_folder', name: 'Alpha' }],
        },
        {
          id: 'turn-b',
          role: 'assistant',
          content: 'Plan B',
          actions: [{ type: 'create_folder', name: 'Beta' }],
        },
      ],
    });
    let resolveFirst: ((db: AnexoDb) => void) | null = null;
    let calls = 0;
    mocks.dispatch.mockImplementation((command: DbCommand) => {
      calls += 1;
      if (calls === 1) {
        return new Promise<AnexoDb>((resolve) => {
          resolveFirst = resolve;
        });
      }
      return Promise.resolve(applyToStore(command));
    });

    renderDrawer();
    expect(await screen.findByText('Plan A')).toBeInTheDocument();

    const applies = screen.getAllByRole('button', { name: 'Apply selected (1)' });
    expect(applies).toHaveLength(2);
    fireEvent.click(applies[0]!);
    await act(async () => {
      await Promise.resolve();
    });
    expect(mocks.dispatch).toHaveBeenCalledTimes(1);

    const otherApply = screen.getByRole('button', { name: 'Apply selected (1)' });
    expect(otherApply).toBeDisabled();
    for (const checkbox of screen.getAllByRole('checkbox')) {
      expect(checkbox).toBeDisabled();
    }
    fireEvent.click(otherApply);
    await act(async () => {
      await Promise.resolve();
    });
    expect(mocks.dispatch).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveFirst?.(useDbStore.getState().db);
      await Promise.resolve();
    });
  });

  it('undoes local actions without reverting later local changes', async () => {
    useSessionAiStore.setState({
      messages: [
        {
          id: 'turn-local',
          role: 'assistant',
          content: 'Plan',
          actions: [
            { type: 'create_folder', name: 'Work' },
            { type: 'move_conversations', conversationIds: ['c1'], folderName: 'Work' },
          ],
        },
      ],
    });
    mocks.dispatch.mockImplementation(async (command: DbCommand) => applyToStore(command));

    renderDrawer();
    expect(await screen.findByText('Plan')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Apply selected (2)' }));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(
      Object.values(useDbStore.getState().db.folders).some((folder) => folder.name === 'Work'),
    ).toBe(true);

    const afterApply = useDbStore.getState().db;
    const later = applyCommand(afterApply, {
      kind: 'bookmark/add',
      bookmark: {
        id: 'bm-later',
        conversationId: 'c1',
        messageId: 'msg',
        messageIndex: 0,
        role: 'assistant',
        preview: 'Later bookmark',
        conversationTitle: 'Chat 1',
        createdAt: 10,
      },
    });
    later.revision = afterApply.revision + 1;
    useDbStore.getState().setDb(later);

    const undo = await screen.findByRole('button', { name: 'Undo local changes' });
    fireEvent.click(undo);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const finalDb = useDbStore.getState().db;
    expect(finalDb.bookmarks['bm-later']).toBeDefined();
    expect(Object.values(finalDb.folders).some((folder) => folder.name === 'Work')).toBe(false);
    expect(finalDb.conversationFolders.c1).toBe('f0');
  });

  it('does not restore folder metadata for a conversation deleted after applying', async () => {
    useSessionAiStore.setState({
      messages: [
        {
          id: 'turn-delete',
          role: 'assistant',
          content: 'Plan',
          actions: [
            { type: 'create_folder', name: 'Work' },
            { type: 'move_conversations', conversationIds: ['c1'], folderName: 'Work' },
          ],
        },
      ],
    });
    mocks.dispatch.mockImplementation(async (command: DbCommand) => applyToStore(command));

    renderDrawer();
    expect(await screen.findByText('Plan')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Apply selected (2)' }));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    applyToStore({ kind: 'conversation/delete', conversationId: 'c1' });
    expect(useDbStore.getState().db.conversationFolders.c1).toBeUndefined();

    const undo = await screen.findByRole('button', { name: 'Undo local changes' });
    fireEvent.click(undo);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const finalDb = useDbStore.getState().db;
    expect(finalDb.conversationFolders.c1).toBeUndefined();
    expect(Object.values(finalDb.folders).some((folder) => folder.name === 'Work')).toBe(false);
  });

  it('undoes a folder rename when the stored timestamp differs from a replay', async () => {
    useSessionAiStore.setState({
      messages: [
        {
          id: 'turn-rename',
          role: 'assistant',
          content: 'Plan',
          actions: [{ type: 'rename_folder', folderId: 'f0', name: 'Renamed' }],
        },
      ],
    });
    mocks.dispatch.mockImplementation(async (command: DbCommand) => {
      const current = useDbStore.getState().db;
      const next = applyCommand(current, command);
      next.revision = current.revision + 1;
      if (next.folders.f0) next.folders.f0 = { ...next.folders.f0, updatedAt: 2 };
      useDbStore.getState().setDb(next);
      return next;
    });

    renderDrawer();
    expect(await screen.findByText('Plan')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Apply selected (1)' }));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(useDbStore.getState().db.folders.f0!.name).toBe('Renamed');

    const undo = await screen.findByRole('button', { name: 'Undo local changes' });
    fireEvent.click(undo);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(useDbStore.getState().db.folders.f0!.name).toBe('Inbox');
  });

  it('keeps prompts strictly in memory and writes zero keys to browser.storage.local or sessionStorage', async () => {
    const sessionSetSpy = vi.spyOn(Storage.prototype, 'setItem');
    renderDrawer();

    const textarea = screen.getByRole('textbox');
    fireEvent.change(textarea, { target: { value: 'Organize my work chats' } });
    fireEvent.submit(textarea.closest('form')!);

    expect(await screen.findByText('Organize my work chats')).toBeInTheDocument();
    expect(mocks.storageLocalGet).not.toHaveBeenCalled();
    expect(mocks.storageLocalSet).not.toHaveBeenCalled();
    expect(mocks.storageLocalRemove).not.toHaveBeenCalled();
    expect(sessionSetSpy).not.toHaveBeenCalled();
    expect(sessionStorage.length).toBe(0);
    sessionSetSpy.mockRestore();
  });

  it('ignores malformed SessionAction items via SessionActionSchema before executing mutations', async () => {
    const onPatch = vi.fn(async () => {});
    const onDelete = vi.fn(async () => {});
    useSessionAiStore.setState({
      messages: [
        {
          id: 'turn-malformed',
          role: 'assistant',
          content: 'Mixed plan',
          actions: [
            { type: 'delete_conversations', conversationIds: [] },
            { type: 'rename_conversation', conversationId: '', title: 'Bad' },
            { type: 'create_folder', name: 'Valid Folder' },
          ] as unknown as SessionAiTurn['actions'],
        },
      ],
    });
    mocks.dispatch.mockImplementation(async (command: DbCommand) => applyToStore(command));

    renderDrawer({ onPatchConversation: onPatch, onDeleteConversation: onDelete });
    expect(await screen.findByText('Mixed plan')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Apply selected (1)' }));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(onPatch).not.toHaveBeenCalled();
    expect(onDelete).not.toHaveBeenCalled();
    expect(
      Object.values(useDbStore.getState().db.folders).some(
        (folder) => folder.name === 'Valid Folder',
      ),
    ).toBe(true);
  });
});
