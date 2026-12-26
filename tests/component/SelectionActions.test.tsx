import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SelectionActions } from '@/app/overlay/SelectionActions';
import { createDefaultDb } from '@/data/defaults';
import { useDbStore } from '@/stores/db-store';
import { makeBookmark } from '../helpers/test-harness';

const mocks = vi.hoisted(() => ({
  currentConversationId: 'selection-a',
  detailTitle: 'Mock',
  detailMessages: [] as Array<{
    id: string;
    role: 'user' | 'assistant';
    text: string;
    createTime: number | null;
  }>,
  dispatchAndCommit: vi.fn(async (_cmd?: unknown) => {}),
  updateSettings: vi.fn(async (_patch?: unknown) => {}),
}));

vi.mock('@/chatgpt/use-current-conversation', () => ({
  useCurrentConversationId: () => mocks.currentConversationId,
}));

vi.mock('@/features/conversations/hooks', () => ({
  useConversationDetail: () => ({
    data: { id: 'mock', title: mocks.detailTitle, messages: mocks.detailMessages },
  }),
}));

vi.mock('@/stores/actions', () => ({
  dispatchAndCommit: (cmd: unknown) => mocks.dispatchAndCommit(cmd),
  updateSettings: (patch: unknown) => mocks.updateSettings(patch),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      id: 'test-extension',
      sendMessage: vi.fn(),
      getURL: vi.fn(() => 'chrome-extension://test-extension/'),
      onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    storage: {
      local: { get: vi.fn(), set: vi.fn(), remove: vi.fn() },
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    },
  },
}));

function selectionFor(host: HTMLElement, text = 'selected text') {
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
  const removeAllRanges = vi.fn();
  return {
    isCollapsed: false,
    rangeCount: 1,
    toString: () => text,
    getRangeAt: () => range,
    removeAllRanges,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  mocks.currentConversationId = 'selection-a';
  mocks.detailTitle = 'Mock';
  mocks.detailMessages = [];
  mocks.dispatchAndCommit.mockReset().mockResolvedValue(undefined);
  mocks.updateSettings.mockReset().mockResolvedValue(undefined);
  const db = createDefaultDb(1000);
  db.settings.features.selectionActions = true;
  useDbStore.setState({ db, hydrated: true, error: null });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('SelectionActions conversation changes', () => {
  it('hides a toolbar captured for the previous conversation', () => {
    const host = document.createElement('div');
    host.dataset.messageAuthorRole = 'assistant';
    host.dataset.messageId = 'message-a';
    host.textContent = 'selected text';
    document.body.appendChild(host);
    vi.spyOn(window, 'getSelection').mockReturnValue(selectionFor(host) as unknown as Selection);

    const { rerender } = render(<SelectionActions />);
    act(() => {
      document.dispatchEvent(new Event('selectionchange'));
      vi.advanceTimersByTime(120);
    });
    expect(screen.getByRole('toolbar')).toBeInTheDocument();

    mocks.currentConversationId = 'selection-b';
    rerender(<SelectionActions />);

    expect(screen.queryByRole('toolbar')).toBeNull();
  });
});

describe('SelectionActions bookmark button', () => {
  it('saves a bookmark with truncated preview and dismisses the toolbar when bookmarks are enabled', () => {
    const longText = 'a'.repeat(650);
    mocks.detailTitle = 't'.repeat(350);
    const db = createDefaultDb(1000);
    db.settings.features.selectionActions = true;
    db.settings.features.bookmarks = true;
    db.settings.features.minimap = false;
    useDbStore.setState({ db, hydrated: true, error: null });

    const host = document.createElement('div');
    host.dataset.messageAuthorRole = 'assistant';
    host.dataset.messageId = 'message-a';
    host.textContent = longText;
    document.body.appendChild(host);
    const selection = selectionFor(host, longText);
    vi.spyOn(window, 'getSelection').mockReturnValue(selection as unknown as Selection);

    render(<SelectionActions />);
    act(() => {
      document.dispatchEvent(new Event('selectionchange'));
      vi.advanceTimersByTime(120);
    });

    const bookmarkBtn = screen.getByRole('button', { name: 'Bookmark' });
    expect(bookmarkBtn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(bookmarkBtn);

    expect(mocks.dispatchAndCommit).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'bookmark/add',
        bookmark: expect.objectContaining({
          conversationId: 'selection-a',
          messageId: 'message-a',
          messageIndex: 0,
          role: 'assistant',
          preview: 'a'.repeat(500),
          conversationTitle: 't'.repeat(300),
        }),
      }),
    );
    expect(mocks.updateSettings).not.toHaveBeenCalled();
    expect(selection.removeAllRanges).toHaveBeenCalled();
    expect(screen.queryByRole('toolbar')).toBeNull();
  });

  it('toggles removal instead of duplicating when the message is already bookmarked', () => {
    const db = createDefaultDb(1000);
    db.settings.features.selectionActions = true;
    db.settings.features.bookmarks = true;
    db.bookmarks['bm-existing'] = makeBookmark({
      id: 'bm-existing',
      conversationId: 'selection-a',
      messageId: 'message-a',
      messageIndex: 0,
      role: 'assistant',
      preview: 'selected text',
    });
    useDbStore.setState({ db, hydrated: true, error: null });

    const host = document.createElement('div');
    host.dataset.messageAuthorRole = 'assistant';
    host.dataset.messageId = 'message-a';
    host.textContent = 'selected text';
    document.body.appendChild(host);
    vi.spyOn(window, 'getSelection').mockReturnValue(selectionFor(host) as unknown as Selection);

    render(<SelectionActions />);
    act(() => {
      document.dispatchEvent(new Event('selectionchange'));
      vi.advanceTimersByTime(120);
    });

    const removeBtn = screen.getByRole('button', { name: 'Remove bookmark' });
    expect(removeBtn).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(removeBtn);

    expect(mocks.dispatchAndCommit).toHaveBeenCalledWith({
      kind: 'bookmark/remove',
      id: 'bm-existing',
    });
    expect(screen.queryByRole('toolbar')).toBeNull();
  });

  it('hides the Bookmark button when settings.features.bookmarks is false', () => {
    const db = createDefaultDb(1000);
    db.settings.features.selectionActions = true;
    db.settings.features.bookmarks = false;
    useDbStore.setState({ db, hydrated: true, error: null });

    const host = document.createElement('div');
    host.dataset.messageAuthorRole = 'assistant';
    host.dataset.messageId = 'message-a';
    host.textContent = 'selected text';
    document.body.appendChild(host);
    vi.spyOn(window, 'getSelection').mockReturnValue(selectionFor(host) as unknown as Selection);

    render(<SelectionActions />);
    act(() => {
      document.dispatchEvent(new Event('selectionchange'));
      vi.advanceTimersByTime(120);
    });

    expect(screen.getByRole('toolbar')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Bookmark' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove bookmark' })).toBeNull();
  });
});

describe('SelectionActions note button', () => {
  it('hides the Note button when rightRail is disabled even if notes is enabled', () => {
    const db = createDefaultDb(1000);
    db.settings.features.selectionActions = true;
    db.settings.features.rightRail = false;
    db.settings.features.notes = true;
    useDbStore.setState({ db, hydrated: true, error: null });

    const host = document.createElement('div');
    host.dataset.messageAuthorRole = 'assistant';
    host.dataset.messageId = 'message-a';
    host.textContent = 'selected text';
    document.body.appendChild(host);
    vi.spyOn(window, 'getSelection').mockReturnValue(selectionFor(host) as unknown as Selection);

    render(<SelectionActions />);
    act(() => {
      document.dispatchEvent(new Event('selectionchange'));
      vi.advanceTimersByTime(120);
    });

    expect(screen.getByRole('toolbar')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Note' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
    expect(mocks.updateSettings).not.toHaveBeenCalled();
  });

  it('shows the Note button and opens the notes rail tab when both rightRail and notes are enabled', () => {
    const db = createDefaultDb(1000);
    db.settings.features.selectionActions = true;
    db.settings.features.rightRail = true;
    db.settings.features.notes = true;
    useDbStore.setState({ db, hydrated: true, error: null });

    const host = document.createElement('div');
    host.dataset.messageAuthorRole = 'assistant';
    host.dataset.messageId = 'message-a';
    host.textContent = 'selected text';
    document.body.appendChild(host);
    vi.spyOn(window, 'getSelection').mockReturnValue(selectionFor(host) as unknown as Selection);

    render(<SelectionActions />);
    act(() => {
      document.dispatchEvent(new Event('selectionchange'));
      vi.advanceTimersByTime(120);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Note' }));
    expect(mocks.updateSettings).toHaveBeenCalledWith({
      ui: { railTab: 'notes', railOpen: true },
    });
  });
});

describe('SelectionActions DOM-order turn index fallback', () => {
  it('resolves the real DOM turn index when cached detail is behind and conversation-turn testids are absent', () => {
    const db = createDefaultDb(1000);
    db.settings.features.selectionActions = true;
    db.settings.features.bookmarks = true;
    useDbStore.setState({ db, hydrated: true, error: null });

    // Cached detail only contains the first two turns
    mocks.detailMessages = [
      { id: 'msg-1', role: 'user', text: 'First prompt', createTime: 1000 },
      { id: 'msg-2', role: 'assistant', text: 'First reply', createTime: 1001 },
    ];

    const nodes = [
      { id: 'msg-1', role: 'user', text: 'First prompt' },
      { id: 'msg-2', role: 'assistant', text: 'First reply' },
      { id: 'msg-3', role: 'user', text: 'Second prompt' },
      { id: 'msg-4', role: 'assistant', text: 'Brand new streamed reply' },
    ].map(({ id, role, text }) => {
      const el = document.createElement('div');
      el.dataset.messageAuthorRole = role;
      el.dataset.messageId = id;
      const p = document.createElement('p');
      p.textContent = text;
      el.appendChild(p);
      document.body.appendChild(el);
      return p;
    });

    const newReplyParagraph = nodes[3]!;
    vi.spyOn(window, 'getSelection').mockReturnValue(
      selectionFor(newReplyParagraph, 'Brand new streamed reply') as unknown as Selection,
    );

    render(<SelectionActions />);
    act(() => {
      document.dispatchEvent(new Event('selectionchange'));
      vi.advanceTimersByTime(120);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Bookmark' }));

    expect(mocks.dispatchAndCommit).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'bookmark/add',
        bookmark: expect.objectContaining({
          conversationId: 'selection-a',
          messageId: 'msg-4',
          messageIndex: 3,
          role: 'assistant',
        }),
      }),
    );
  });
});
