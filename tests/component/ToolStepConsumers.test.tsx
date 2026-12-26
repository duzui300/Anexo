import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SelectionActions } from '@/app/overlay/SelectionActions';
import { SessionAiDrawer } from '@/app/overlay/SessionAiDrawer';
import { RailApp } from '@/app/rail/App';
import { BookmarksPanel } from '@/app/rail/BookmarksPanel';
import { NotesPanel } from '@/app/rail/NotesPanel';
import { TurnTimestamps } from '@/app/turn-timestamps';
import { TURN_TIME_SELECTOR, removeTurnTimestamps } from '@/chatgpt/turn-timestamps';
import type { DbCommand } from '@/data/commands';
import { createDefaultDb } from '@/data/defaults';
import { useDbStore } from '@/stores/db-store';
import { useSessionAiStore } from '@/stores/session-ai-store';
import { useUiStore } from '@/stores/ui-store';
import type { ConversationDetail, ConversationMessage } from '@/types/chatgpt';

const TOOL_CONVERSATION_MESSAGES: ConversationMessage[] = [
  {
    id: 'msg-user-1',
    role: 'user',
    text: 'What is the weather in Tokyo?',
    createTime: Date.UTC(2026, 7, 2, 14, 1),
  },
  {
    id: 'msg-call-1',
    role: 'assistant',
    recipient: 'web.search',
    text: '{"query":"Tokyo weather"}',
    createTime: Date.UTC(2026, 7, 2, 14, 2),
  },
  {
    id: 'msg-tool-1',
    role: 'tool',
    toolName: 'web.search',
    text: 'Tokyo: 24C sunny',
    createTime: Date.UTC(2026, 7, 2, 14, 3),
  },
  {
    id: 'msg-assistant-1',
    role: 'assistant',
    recipient: 'all',
    text: 'Tokyo is currently 24C and sunny.',
    createTime: Date.UTC(2026, 7, 2, 14, 4),
  },
];

const IDLESS_TOOL_CONVERSATION_MESSAGES: ConversationMessage[] = TOOL_CONVERSATION_MESSAGES.map(
  (message) => ({ ...message, id: '' }),
);

const mocks = vi.hoisted(() => ({
  conversationId: 'conv-tool-1' as string | null,
  detail: null as ConversationDetail | null,
  dispatch: vi.fn(async (_command: DbCommand) => {}),
  jumpToMessage: vi.fn(async (..._args: unknown[]) => 'found' as const),
  getPendingJump: vi.fn(async (_id: string) => null as null | Record<string, unknown>),
  clearPendingJump: vi.fn(async () => {}),
  getConversation: vi.fn(async (_id: string) => null as ConversationDetail | null),
  startAiRequest: vi.fn((..._args: unknown[]) => ({ cancel: vi.fn() })),
}));

vi.mock('@/chatgpt/use-current-conversation', () => ({
  useCurrentConversationId: () => mocks.conversationId,
}));

vi.mock('@/features/conversations/hooks', () => ({
  useConversationDetail: () => ({ data: mocks.detail }),
}));

vi.mock('@/stores/actions', () => ({
  dispatchAndCommit: (command: DbCommand) => mocks.dispatch(command),
  updateSettings: vi.fn(async () => {}),
}));

vi.mock('@/app/rail/jump', () => ({
  jumpToMessage: (...args: unknown[]) => mocks.jumpToMessage(...args),
}));

vi.mock('@/app/rail/pending-jump', () => ({
  setPendingJump: vi.fn(async () => {}),
  getPendingJump: (id: string) => mocks.getPendingJump(id),
  clearPendingJump: () => mocks.clearPendingJump(),
  takePendingJump: vi.fn(async () => null),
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
      sendMessage: vi.fn(),
      getURL: vi.fn(() => 'chrome-extension://test-extension/'),
      onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      connect: vi.fn(),
    },
    storage: {
      local: { get: vi.fn(async () => ({})), set: vi.fn(async () => {}), remove: vi.fn() },
      session: { get: vi.fn(async () => ({})), set: vi.fn(async () => {}), remove: vi.fn() },
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    },
  },
}));

function selectionFor(host: HTMLElement, text: string) {
  const range = document.createRange();
  range.selectNodeContents(host);
  Object.defineProperty(range, 'getBoundingClientRect', {
    value: () => ({
      top: 100,
      bottom: 120,
      left: 40,
      right: 140,
      width: 100,
      height: 20,
      x: 40,
      y: 100,
      toJSON: () => ({}),
    }),
  });
  return {
    isCollapsed: false,
    rangeCount: 1,
    toString: () => text,
    getRangeAt: () => range,
    removeAllRanges: vi.fn(),
  };
}

function makeDetail(messages: ConversationMessage[]): ConversationDetail {
  return {
    id: 'conv-tool-1',
    title: 'Tokyo weather',
    createTime: 1000,
    updateTime: 4000,
    messages,
  };
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  mocks.conversationId = 'conv-tool-1';
  mocks.detail = makeDetail(TOOL_CONVERSATION_MESSAGES);
  mocks.dispatch.mockClear();
  mocks.jumpToMessage.mockClear();
  mocks.getPendingJump.mockReset();
  mocks.getPendingJump.mockResolvedValue(null);
  mocks.clearPendingJump.mockReset();
  mocks.clearPendingJump.mockResolvedValue(undefined);
  mocks.getConversation.mockReset();
  mocks.getConversation.mockResolvedValue(makeDetail(TOOL_CONVERSATION_MESSAGES));
  mocks.startAiRequest.mockClear();
  useUiStore.setState({
    noteTarget: null,
    commandCenterOpen: false,
    boardOpen: false,
    paletteOpen: false,
    optimizerOpen: false,
    promptPaletteOpen: false,
  });
  useSessionAiStore.getState().clear();
  const db = createDefaultDb(1000);
  db.settings.features.timestamps = true;
  db.settings.features.notes = true;
  db.settings.features.selectionActions = true;
  db.settings.features.rightRail = true;
  db.settings.ai.enabled = true;
  useDbStore.setState({ db, hydrated: true, error: null });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  removeTurnTimestamps(document);
  document.body.innerHTML = '';
});

describe('tool-step consumer consistency', () => {
  it('TurnTimestamps attaches the final assistant timestamp to the second turn without message IDs', () => {
    mocks.detail = makeDetail(IDLESS_TOOL_CONVERSATION_MESSAGES);
    document.body.innerHTML = `
      <article data-testid="conversation-turn-1">
        <div data-message-author-role="user">What is the weather in Tokyo?</div>
      </article>
      <article data-testid="conversation-turn-2">
        <div data-message-author-role="assistant">Tokyo is currently 24C and sunny.</div>
      </article>
    `;

    render(<TurnTimestamps />);

    const nodes = Array.from(document.querySelectorAll<HTMLElement>(TURN_TIME_SELECTOR));
    expect(nodes).toHaveLength(2);
    expect(nodes[0]?.closest('article')?.getAttribute('data-testid')).toBe('conversation-turn-1');
    expect(nodes[0]?.getAttribute('datetime')).toBe(
      new Date(Date.UTC(2026, 7, 2, 14, 1)).toISOString(),
    );
    expect(nodes[1]?.closest('article')?.getAttribute('data-testid')).toBe('conversation-turn-2');
    expect(nodes[1]?.getAttribute('datetime')).toBe(
      new Date(Date.UTC(2026, 7, 2, 14, 4)).toISOString(),
    );
  });

  it('NotesPanel defaults to grouped turn index 1 and jumps with grouped total 2', async () => {
    const db = useDbStore.getState().db;
    db.notes['note-1'] = {
      id: 'note-1',
      conversationId: 'conv-tool-1',
      messageId: 'msg-assistant-1',
      messageIndex: 1,
      role: 'assistant',
      anchorText: 'Tokyo is currently 24C and sunny.',
      text: 'Remember forecast',
      conversationTitle: 'Tokyo weather',
      createdAt: 1000,
      updatedAt: 1000,
      orphaned: false,
    };
    useDbStore.setState({ db: { ...db }, hydrated: true, error: null });

    render(<NotesPanel />);

    // Default target should anchor to grouped turn #2 (0-based index 1), not #3 (index 2).
    const textarea = screen.getByRole('textbox');
    fireEvent.change(textarea, { target: { value: 'Follow up tomorrow' } });
    fireEvent.click(screen.getByRole('button', { name: /add note/i }));

    await waitFor(() => {
      expect(mocks.dispatch).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'note/add',
          note: expect.objectContaining({
            messageId: 'msg-assistant-1',
            messageIndex: 1,
            role: 'assistant',
          }),
        }),
      );
    });

    // Clicking an existing note should pass grouped total (2), not ungrouped count (3).
    fireEvent.click(screen.getByRole('button', { name: /remember forecast/i }));
    await waitFor(() => {
      expect(mocks.jumpToMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          messageId: 'msg-assistant-1',
          index: 1,
          total: 2,
        }),
      );
    });
  });

  it('SelectionActions resolves grouped messageIndex 1 for the final assistant message', () => {
    vi.useFakeTimers();
    const host = document.createElement('div');
    host.dataset.messageAuthorRole = 'assistant';
    host.dataset.messageId = 'msg-assistant-1';
    host.textContent = 'Tokyo is currently 24C and sunny.';
    document.body.appendChild(host);
    vi.spyOn(window, 'getSelection').mockReturnValue(
      selectionFor(host, '24C and sunny') as unknown as Selection,
    );

    render(<SelectionActions />);
    act(() => {
      document.dispatchEvent(new Event('selectionchange'));
      vi.advanceTimersByTime(120);
    });

    fireEvent.click(screen.getByRole('button', { name: /note/i }));

    expect(useUiStore.getState().noteTarget).toEqual(
      expect.objectContaining({
        conversationId: 'conv-tool-1',
        messageId: 'msg-assistant-1',
        messageIndex: 1,
        role: 'assistant',
      }),
    );
  });

  it('BookmarksPanel jumps with grouped total 2 instead of ungrouped assistant count', async () => {
    const db = useDbStore.getState().db;
    db.bookmarks['bm-1'] = {
      id: 'bm-1',
      conversationId: 'conv-tool-1',
      conversationTitle: 'Tokyo weather',
      messageId: 'msg-assistant-1',
      messageIndex: 1,
      role: 'assistant',
      preview: 'Tokyo is currently 24C and sunny.',
      createdAt: 1000,
    };
    useDbStore.setState({ db: { ...db }, hydrated: true, error: null });

    render(<BookmarksPanel />);
    fireEvent.click(screen.getByRole('button', { name: /tokyo is currently 24c and sunny/i }));

    await waitFor(() => {
      expect(mocks.jumpToMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          messageId: 'msg-assistant-1',
          index: 1,
          total: 2,
        }),
      );
    });
  });

  it('RailApp pending jump uses grouped total 2', async () => {
    mocks.getPendingJump.mockResolvedValue({
      conversationId: 'conv-tool-1',
      messageId: 'msg-assistant-1',
      messageIndex: 1,
      preview: 'Tokyo is currently 24C and sunny.',
      role: 'assistant',
    });

    const host = document.createElement('div');
    document.body.appendChild(host);
    render(<RailApp host={host} />);

    await waitFor(() => {
      expect(mocks.jumpToMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          messageId: 'msg-assistant-1',
          index: 1,
          total: 2,
        }),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
      expect(mocks.clearPendingJump).toHaveBeenCalledTimes(1);
    });
  });

  it('SessionAiDrawer inspectChats excludes tool-call assistant payloads and tool outputs', async () => {
    useSessionAiStore.setState({
      messages: [
        {
          id: 'turn-1',
          role: 'assistant',
          content: 'Need to inspect',
          actions: [
            {
              type: 'inspect_conversations',
              conversationIds: ['conv-tool-1'],
              reason: 'check details',
            },
          ],
        },
      ],
    });

    render(
      <SessionAiDrawer
        conversations={[
          {
            id: 'conv-tool-1',
            title: 'Tokyo weather',
            createTime: 1000,
            updateTime: 4000,
            isArchived: false,
            isStarred: false,
            gizmoId: null,
          },
        ]}
        scopeLabel="All chats"
        onPatchConversation={vi.fn(async () => {})}
        onDeleteConversation={vi.fn(async () => {})}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /inspect/i }));

    await waitFor(() => {
      expect(mocks.startAiRequest).toHaveBeenCalledTimes(1);
    });

    const firstCall = mocks.startAiRequest.mock.calls[0] as [{ inspected?: string }] | undefined;
    const inspected = firstCall?.[0]?.inspected ?? '';
    expect(inspected).toContain('user: What is the weather in Tokyo?');
    expect(inspected).toContain('assistant: Tokyo is currently 24C and sunny.');
    expect(inspected).not.toContain('"query"');
    expect(inspected).not.toContain('Tokyo: 24C sunny');
  });
});
