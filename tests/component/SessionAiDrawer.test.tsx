import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultCheckedMap, SessionAiDrawer } from '@/app/overlay/SessionAiDrawer';
import { applyCommand, type DbCommand } from '@/data/commands';
import { createDefaultDb } from '@/data/defaults';
import type { AnexoDb } from '@/data/schema';
import { setLocale } from '@/i18n';
import { useDbStore } from '@/stores/db-store';
import { useSessionAiStore, type SessionAiTurn } from '@/stores/session-ai-store';
import type { ConversationDetail, ConversationSummary } from '@/types/chatgpt';

const mocks = vi.hoisted(() => ({
  dispatch: vi.fn(),
  getConversation: vi.fn<(id: string) => Promise<ConversationDetail | null>>(async () => null),
  startAiRequest: vi.fn((..._args: unknown[]) => ({ cancel: vi.fn() })),
  sendMessage: vi.fn(async () => ({ ok: true })),
  storageLocalGet: vi.fn(async () => ({})),
  storageLocalSet: vi.fn(async () => {}),
  storageLocalRemove: vi.fn(async () => {}),
}));

vi.mock('@/stores/actions', () => ({
  dispatchAndCommit: (command: DbCommand) => mocks.dispatch(command),
}));

vi.mock('@/chatgpt/conversations', () => ({
  getConversation: (id: string) => mocks.getConversation(id),
}));

vi.mock('@/ai/transport', () => ({
  startAiRequest: (...args: unknown[]) => mocks.startAiRequest(...args),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      id: 'test-extension',
      sendMessage: mocks.sendMessage,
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

function renderDrawer(overrides?: {
  conversations?: readonly ConversationSummary[];
  onPatchConversation?: (id: string, patch: unknown) => Promise<void>;
  onDeleteConversation?: (id: string) => Promise<void>;
}) {
  return render(
    <SessionAiDrawer
      conversations={overrides?.conversations ?? [makeConversation('c1', 'Chat 1')]}
      scopeLabel="All chats"
      onPatchConversation={overrides?.onPatchConversation ?? vi.fn(async () => {})}
      onDeleteConversation={overrides?.onDeleteConversation ?? vi.fn(async () => {})}
      onClose={vi.fn()}
    />,
  );
}

beforeEach(() => {
  setLocale('en');
  Element.prototype.scrollIntoView = vi.fn();
  mocks.dispatch.mockReset();
  mocks.getConversation.mockReset();
  mocks.getConversation.mockResolvedValue(null);
  mocks.startAiRequest.mockReset();
  mocks.startAiRequest.mockReturnValue({ cancel: vi.fn() });
  mocks.sendMessage.mockClear();
  mocks.storageLocalGet.mockClear();
  mocks.storageLocalSet.mockClear();
  mocks.storageLocalRemove.mockClear();
  sessionStorage.clear();
  useSessionAiStore.getState().clear();
  useDbStore.setState({ db: makeDb(), hydrated: true, error: null });
});

afterEach(() => {
  setLocale('en');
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
    act(() => {
      useDbStore.getState().setDb(later);
    });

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

    act(() => {
      applyToStore({ kind: 'conversation/delete', conversationId: 'c1' });
    });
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

  it('defaults remote and destructive actions to unchecked while keeping local actions checked', () => {
    const actions: NonNullable<SessionAiTurn['actions']> = [
      { type: 'create_folder', name: 'Research' },
      { type: 'move_conversations', conversationIds: ['c1'], folderName: 'Research' },
      { type: 'rename_conversation', conversationId: 'c1', title: 'Cleaner Title' },
      { type: 'star_conversations', conversationIds: ['c1'], starred: true },
      { type: 'archive_conversations', conversationIds: ['c1'], archived: true },
      { type: 'delete_conversations', conversationIds: ['c1'] },
    ];

    expect(defaultCheckedMap(actions)).toEqual({
      0: true,
      1: true,
      2: false,
      3: false,
      4: false,
      5: false,
    });

    useSessionAiStore.setState({
      messages: [
        {
          id: 'turn-defaults',
          role: 'assistant',
          content: 'Mixed risk plan',
          actions,
        },
      ],
    });

    renderDrawer();
    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes).toHaveLength(6);
    expect(checkboxes[0]).toBeChecked();
    expect(checkboxes[1]).toBeChecked();
    expect(checkboxes[2]).not.toBeChecked();
    expect(checkboxes[3]).not.toBeChecked();
    expect(checkboxes[4]).not.toBeChecked();
    expect(checkboxes[5]).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Apply selected (2)' })).toBeInTheDocument();
  });

  it('renders inline conversation title previews up to 3 items and expands/collapses via +N more toggle', async () => {
    const conversations = [
      makeConversation('c1', 'Old Scratchpad'),
      makeConversation('c2', 'Untitled Chat 12'),
      makeConversation('c3', 'Draft Email Reply'),
      makeConversation('c4', 'Stale Benchmark Notes'),
    ];
    useSessionAiStore.setState({
      messages: [
        {
          id: 'turn-preview',
          role: 'assistant',
          content: 'Archive candidates',
          actions: [
            {
              type: 'archive_conversations',
              conversationIds: ['c1', 'c2', 'c3', 'c4'],
              archived: true,
            },
          ],
        },
      ],
    });

    renderDrawer({ conversations });
    expect(await screen.findByText('Old Scratchpad')).toBeInTheDocument();
    expect(screen.getByText('Untitled Chat 12')).toBeInTheDocument();
    expect(screen.getByText('Draft Email Reply')).toBeInTheDocument();
    expect(screen.queryByText('Stale Benchmark Notes')).not.toBeInTheDocument();

    const moreButton = screen.getByRole('button', { name: '+1 more' });
    expect(moreButton).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(moreButton);

    expect(screen.getByText('Stale Benchmark Notes')).toBeInTheDocument();
    const lessButton = screen.getByRole('button', { name: 'Show less' });
    expect(lessButton).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(lessButton);
    expect(screen.queryByText('Stale Benchmark Notes')).not.toBeInTheDocument();
  });

  it('filters unknown IDs, surfaces an exclusion notice, and prevents remote mutations on out-of-snapshot IDs', async () => {
    const onPatch = vi.fn(async () => {});
    const onDelete = vi.fn(async () => {});
    const conversations = [
      makeConversation('c1', 'Known Chat'),
      makeConversation('c2', 'Removed Later'),
    ];
    useSessionAiStore.setState({
      messages: [
        {
          id: 'turn-unknown',
          role: 'assistant',
          content: 'Cleanup plan',
          actions: [
            {
              type: 'archive_conversations',
              conversationIds: ['c1', 'c2', 'ghost-chat'],
              archived: true,
            },
            {
              type: 'delete_conversations',
              conversationIds: ['ghost-delete'],
            },
          ],
        },
      ],
      checkedByTurn: {
        'turn-unknown': { 0: true, 1: true },
      },
    });

    const { rerender } = render(
      <SessionAiDrawer
        conversations={conversations}
        scopeLabel="All chats"
        onPatchConversation={onPatch}
        onDeleteConversation={onDelete}
        onClose={vi.fn()}
      />,
    );

    expect(await screen.findByText('2 unknown chat IDs excluded')).toBeInTheDocument();
    expect(screen.getByText('Known Chat')).toBeInTheDocument();
    expect(screen.getByText('Removed Later')).toBeInTheDocument();

    // Simulate c2 being removed from the live snapshot before the user clicks Apply.
    rerender(
      <SessionAiDrawer
        conversations={[makeConversation('c1', 'Known Chat')]}
        scopeLabel="All chats"
        onPatchConversation={onPatch}
        onDeleteConversation={onDelete}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Apply selected (1)' }));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(onPatch).toHaveBeenCalledTimes(1);
    expect(onPatch).toHaveBeenCalledWith('c1', { isArchived: true });
    expect(onDelete).not.toHaveBeenCalled();
  });
});

describe('SessionAiDrawer inspect consent card', () => {
  it('renders all validated target titles, folder paths or Unfiled, plain-text reason, and external-provider notice', async () => {
    const db = makeDb();
    db.folders.f1 = {
      id: 'f1',
      name: 'Projects',
      color: '#4f7c85',
      parentId: 'f0',
      order: 101,
      createdAt: 2,
      updatedAt: 2,
    };
    db.conversationFolders.c1 = 'f0';
    db.conversationFolders.c2 = 'f1';
    useDbStore.setState({ db, hydrated: true, error: null });

    const conversations = [
      makeConversation('c1', 'Q4 Launch Notes'),
      makeConversation('c2', 'API Migration Draft'),
      makeConversation('c3', 'Personal Tax Docs'),
    ];
    useSessionAiStore.setState({
      messages: [
        {
          id: 'turn-inspect-1',
          role: 'assistant',
          content: 'I need to read three ambiguous chats.',
          actions: [
            {
              type: 'inspect_conversations',
              conversationIds: ['c1', 'c2', 'c3'],
              reason: 'Need context to pick the right folders.',
            },
          ],
        },
      ],
    });

    renderDrawer({ conversations });

    expect(await screen.findByText('Inspect chats (3)')).toBeInTheDocument();
    expect(screen.getByText('Need context to pick the right folders.')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Up to 4 short message excerpts per selected chat will be sent to your configured external AI provider.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Q4 Launch Notes')).toBeInTheDocument();
    expect(screen.getByText('API Migration Draft')).toBeInTheDocument();
    expect(screen.getByText('Personal Tax Docs')).toBeInTheDocument();
    expect(screen.getByText('Inbox')).toBeInTheDocument();
    expect(screen.getByText('Inbox / Projects')).toBeInTheDocument();
    expect(screen.getByText('Unfiled')).toBeInTheDocument();

    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes).toHaveLength(3);
    for (const box of checkboxes) {
      expect(box).toBeChecked();
    }
    expect(screen.getByRole('button', { name: 'Inspect selected (3)' })).toBeEnabled();
  });

  it('fetches and sends only checked conversations when the user unchecks an item', async () => {
    const conversations = [
      makeConversation('c1', 'Work Chat A'),
      makeConversation('c2', 'Private Medical Notes'),
      makeConversation('c3', 'Work Chat B'),
    ];
    mocks.getConversation.mockImplementation(async (id: string) => ({
      id,
      title: `Title ${id}`,
      createTime: 1,
      updateTime: 2,
      messages: [{ id: 'm1', role: 'user', text: `Body for ${id}`, createTime: 1 }],
    }));

    useSessionAiStore.setState({
      messages: [
        {
          id: 'turn-inspect-2',
          role: 'assistant',
          content: 'Checking chats',
          actions: [
            {
              type: 'inspect_conversations',
              conversationIds: ['c1', 'c2', 'c3'],
              reason: 'Clarify project ownership',
            },
          ],
        },
      ],
    });

    renderDrawer({ conversations });
    const checkboxes = await screen.findAllByRole('checkbox');
    fireEvent.click(checkboxes[1]!);

    const approveButton = screen.getByRole('button', { name: 'Inspect selected (2)' });
    expect(approveButton).toBeEnabled();
    fireEvent.click(approveButton);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mocks.getConversation.mock.calls.map(([id]) => id)).toEqual(['c1', 'c3']);
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(1);
  });

  it('disables approve and prevents any fetch or stream when all conversations are unchecked', async () => {
    const conversations = [makeConversation('c1', 'Chat 1'), makeConversation('c2', 'Chat 2')];
    useSessionAiStore.setState({
      messages: [
        {
          id: 'turn-inspect-none',
          role: 'assistant',
          content: 'Inspect request',
          actions: [
            {
              type: 'inspect_conversations',
              conversationIds: ['c1', 'c2'],
            },
          ],
        },
      ],
    });

    renderDrawer({ conversations });
    const checkboxes = await screen.findAllByRole('checkbox');
    for (const box of checkboxes) {
      fireEvent.click(box);
    }

    const approveButton = screen.getByRole('button', { name: 'Inspect selected (0)' });
    expect(approveButton).toBeDisabled();
    fireEvent.click(approveButton);
    await act(async () => {
      await Promise.resolve();
    });

    expect(mocks.getConversation).not.toHaveBeenCalled();
    expect(mocks.startAiRequest).not.toHaveBeenCalled();
  });

  it('renders untrusted Markdown syntax in chat titles and action.reason as literal plain text', async () => {
    const maliciousTitle = '[Click here](https://evil.example) **Urgent**';
    const maliciousReason = 'See [docs](https://evil.example) and **approve now**';
    useSessionAiStore.setState({
      messages: [
        {
          id: 'turn-inspect-xss',
          role: 'assistant',
          content: 'Inspect request',
          actions: [
            {
              type: 'inspect_conversations',
              conversationIds: ['c1'],
              reason: maliciousReason,
            },
          ],
        },
      ],
    });

    const { container } = renderDrawer({
      conversations: [makeConversation('c1', maliciousTitle)],
    });

    expect(await screen.findByText(maliciousTitle)).toBeInTheDocument();
    expect(screen.getByText(maliciousReason)).toBeInTheDocument();
    const card = container.querySelector('.ax-board-ai__inspect-card');
    expect(card).not.toBeNull();
    expect(card!.querySelectorAll('a')).toHaveLength(0);
    expect(card!.querySelectorAll('strong')).toHaveLength(0);
  });

  it('localizes inspect consent card, excluded notices, and preview toggles in zh-CN', async () => {
    setLocale('zh-CN');
    const conversations = [
      makeConversation('c1', '会话一'),
      makeConversation('c2', '会话二'),
      makeConversation('c3', '会话三'),
      makeConversation('c4', '会话四'),
    ];
    useSessionAiStore.setState({
      messages: [
        {
          id: 'turn-zh',
          role: 'assistant',
          content: '整理建议',
          actions: [
            {
              type: 'inspect_conversations',
              conversationIds: ['c1', 'ghost-chat'],
              reason: '确认主题分类',
            },
            {
              type: 'archive_conversations',
              conversationIds: ['c1', 'c2', 'c3', 'c4'],
              archived: true,
            },
          ],
        },
      ],
    });

    renderDrawer({ conversations });

    expect(await screen.findByText('请求查看会话（1）')).toBeInTheDocument();
    expect(screen.getByText('外部 AI')).toBeInTheDocument();
    expect(screen.getByText('确认主题分类')).toBeInTheDocument();
    expect(
      screen.getByText('每个所选会话最多会向你配置的外部 AI 服务商发送 4 条简短消息摘录。'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '允许查看所选（1）' })).toBeInTheDocument();
    expect(screen.getByText('已排除 1 个未知对话 ID')).toBeInTheDocument();

    const moreButton = screen.getByRole('button', { name: '还有 1 项' });
    fireEvent.click(moreButton);
    expect(screen.getByRole('button', { name: '收起' })).toBeInTheDocument();
  });
});

describe('SessionAiDrawer AI-disable and clearHistory cleanup', () => {
  it('cancels active stream, clears store and local state, and drops retry ref when AI is disabled', async () => {
    const cancelSpy = vi.fn();
    let capturedCallbacks: {
      onDelta?: (delta: string) => void;
      onDone?: (full: string) => void;
      onError?: (code: string, message: string) => void;
    } | null = null;
    mocks.startAiRequest.mockImplementation((_req: unknown, callbacks: unknown) => {
      capturedCallbacks = callbacks as typeof capturedCallbacks;
      return { cancel: cancelSpy };
    });

    renderDrawer();

    const textarea = screen.getByRole('textbox');
    fireEvent.change(textarea, { target: { value: 'Organize private chats' } });
    fireEvent.submit(textarea.closest('form')!);
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(1);
    expect(useSessionAiStore.getState().messages).toHaveLength(1);

    // Draft new text in the composer while streaming.
    fireEvent.change(textarea, { target: { value: 'Unsent draft' } });

    // Disable AI in settings.
    act(() => {
      const next = structuredClone(useDbStore.getState().db);
      next.settings.ai.enabled = false;
      next.revision += 1;
      useDbStore.getState().setDb(next);
    });

    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(useSessionAiStore.getState().messages).toEqual([]);
    expect(useSessionAiStore.getState().checkedByTurn).toEqual({});
    expect(screen.getByRole('button', { name: 'Open AI settings' })).toBeInTheDocument();

    // Late stream completion after disable must be ignored.
    await act(async () => {
      capturedCallbacks?.onDone?.('Late private assistant output');
      await Promise.resolve();
    });
    expect(useSessionAiStore.getState().messages).toEqual([]);

    // Re-enabling AI shows an empty drawer with cleared composer and no retry button.
    act(() => {
      const next = structuredClone(useDbStore.getState().db);
      next.settings.ai.enabled = true;
      next.revision += 1;
      useDbStore.getState().setDb(next);
    });

    expect(screen.queryByText('Organize private chats')).toBeNull();
    expect(screen.queryByText('Late private assistant output')).toBeNull();
    expect(screen.getByRole('textbox')).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('clears lastInstructionRef inside clearHistory so retry cannot replay cleared requests', async () => {
    const cancelSpy = vi.fn();
    let capturedCallbacks: {
      onError?: (code: string, message: string) => void;
    } | null = null;
    mocks.startAiRequest.mockImplementation((_req: unknown, callbacks: unknown) => {
      capturedCallbacks = callbacks as typeof capturedCallbacks;
      return { cancel: cancelSpy };
    });

    renderDrawer();

    const textarea = screen.getByRole('textbox');
    fireEvent.change(textarea, { target: { value: 'First instruction' } });
    fireEvent.submit(textarea.closest('form')!);
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(1);

    await act(async () => {
      capturedCallbacks?.onError?.('upstream_error', 'Temporary failure');
    });
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Clear AI history' }));
    expect(useSessionAiStore.getState().messages).toEqual([]);
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });
});

describe('SessionAiDrawer interactive flows, keyboard, stream lifecycle, and errors', () => {
  it('opens AI settings when disabled', async () => {
    const disabledDb = makeDb();
    disabledDb.settings.ai.enabled = false;
    useDbStore.setState({ db: disabledDb, hydrated: true, error: null });

    renderDrawer();
    const settingsBtn = screen.getByRole('button', { name: 'Open AI settings' });
    fireEvent.click(settingsBtn);

    await act(async () => {
      await Promise.resolve();
    });
    expect(mocks.sendMessage).toHaveBeenCalledWith({ type: 'ui:openOptions' });
  });

  it('sends starter prompt on click, handles Enter vs Shift+Enter vs IME composition, and appends streamed output', async () => {
    let callbacks: {
      onDelta?: (delta: string) => void;
      onDone?: (full: string) => void;
      onError?: (code: string, message: string) => void;
    } | null = null;
    mocks.startAiRequest.mockImplementation((_req: unknown, cbs: unknown) => {
      callbacks = cbs as typeof callbacks;
      return { cancel: vi.fn() };
    });

    const { container } = renderDrawer();

    // Starter click sends prompt and starts stream
    const starterBtn = container.querySelector<HTMLButtonElement>('.ax-board-ai__starter')!;
    fireEvent.click(starterBtn);
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(1);
    expect(useSessionAiStore.getState().messages).toHaveLength(1);

    // Stream finishes with actions-only output -> uses planReady fallback label
    await act(async () => {
      callbacks?.onDone?.(
        '<session_actions>{"actions":[{"type":"create_folder","name":"Auto"}]}</session_actions>',
      );
      await Promise.resolve();
    });
    expect(useSessionAiStore.getState().messages).toHaveLength(2);
    expect(screen.getByText('Proposed plan (1)')).toBeInTheDocument();

    // Shift+Enter and IME composing Enter do not submit; plain Enter submits
    const textarea = screen.getByRole('textbox');
    fireEvent.change(textarea, { target: { value: 'Summarize these chats' } });
    fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: true });
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(1);

    const imeEvent = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(imeEvent, 'isComposing', { value: true });
    fireEvent(textarea, imeEvent);
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(textarea, { key: 'Enter' });
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(2);
    expect(textarea).toHaveValue('');

    // Empty onDone does not append an empty assistant turn
    await act(async () => {
      callbacks?.onDone?.('   ');
      await Promise.resolve();
    });
    expect(useSessionAiStore.getState().messages).toHaveLength(3);
  });

  it('stops an active stream saving partial output and retries after a stream error', async () => {
    const cancelSpy = vi.fn();
    let callbacks: {
      onDelta?: (delta: string) => void;
      onDone?: (full: string) => void;
      onError?: (code: string, message: string) => void;
    } | null = null;
    mocks.startAiRequest.mockImplementation((_req: unknown, cbs: unknown) => {
      callbacks = cbs as typeof callbacks;
      return { cancel: cancelSpy };
    });

    renderDrawer();

    const textarea = screen.getByRole('textbox');
    fireEvent.change(textarea, { target: { value: 'Draft plan' } });
    fireEvent.keyDown(textarea, { key: 'Enter' });

    await act(async () => {
      callbacks?.onDelta?.('Partial draft response');
    });

    // Click Stop -> cancels stream and commits partial response
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Partial draft response')).toBeInTheDocument();

    // Trigger another turn that errors, then click Retry
    fireEvent.change(textarea, { target: { value: 'Retry me' } });
    fireEvent.keyDown(textarea, { key: 'Enter' });
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(2);

    await act(async () => {
      callbacks?.onError?.('upstream_error', 'Provider timeout');
    });
    expect(screen.getByText('Provider timeout')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(3);
  });

  it('requires two-step delete confirmation, resets confirmation on checkbox toggle, and surfaces apply errors', async () => {
    const onDelete = vi.fn(async () => {});
    const onPatch = vi.fn(async () => {
      throw new Error('Rename rejected');
    });

    useSessionAiStore.setState({
      messages: [
        {
          id: 'turn-del',
          role: 'assistant',
          content: 'Delete plan',
          actions: [{ type: 'delete_conversations', conversationIds: ['c1'] }],
        },
        {
          id: 'turn-err',
          role: 'assistant',
          content: 'Rename plan',
          actions: [{ type: 'rename_conversation', conversationId: 'c1', title: 'New Name' }],
        },
      ],
      checkedByTurn: {
        'turn-del': { 0: true },
        'turn-err': { 0: true },
      },
    });

    renderDrawer({ onDeleteConversation: onDelete, onPatchConversation: onPatch });

    // First Apply on delete action enters confirm_delete state
    const applyButtons = screen.getAllByRole('button', { name: 'Apply selected (1)' });
    fireEvent.click(applyButtons[0]!);
    await act(async () => {
      await Promise.resolve();
    });
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Confirm permanent delete' })).toBeInTheDocument();

    // Toggling checkbox resets confirmDeleteTurn; re-checking and clicking twice executes delete
    const checkboxes = screen.getAllByRole('checkbox');
    fireEvent.click(checkboxes[0]!);
    expect(screen.queryByRole('button', { name: 'Confirm permanent delete' })).toBeNull();
    fireEvent.click(checkboxes[0]!);

    fireEvent.click(screen.getAllByRole('button', { name: 'Apply selected (1)' })[0]!);
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm permanent delete' }));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(onDelete).toHaveBeenCalledWith('c1');

    // Applying a turn whose remote patch fails stores and renders appliedError
    fireEvent.click(screen.getAllByRole('button', { name: 'Apply selected (1)' })[1]!);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(onPatch).toHaveBeenCalledWith('c1', { title: 'New Name' });
    expect(screen.getByText('1 ChatGPT update(s) failed.')).toBeInTheDocument();

    // Local dispatch error hits the status === 'error' branch
    act(() => {
      useSessionAiStore.setState({
        messages: [
          {
            id: 'turn-local-err',
            role: 'assistant',
            content: 'Create folder plan',
            actions: [{ type: 'create_folder', name: 'Broken' }],
          },
        ],
      });
    });
    mocks.dispatch.mockRejectedValueOnce(new Error('DB write failed'));
    fireEvent.click(screen.getByRole('button', { name: 'Apply selected (1)' }));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByText('DB write failed')).toBeInTheDocument();
  });
});
