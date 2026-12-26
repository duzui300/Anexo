import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BookmarksPanel } from '@/app/rail/BookmarksPanel';
import type { JumpOutcome } from '@/app/rail/jump';
import { setLocale } from '@/i18n';
import { makeBookmark, resetUiStore, seedDbStore } from '../helpers/test-harness';

const mocks = vi.hoisted(() => ({
  currentConversationId: 'conv-1' as string | null,
  messages: [
    { id: 'm1', role: 'user', text: 'First prompt', createTime: null },
    { id: 'm2', role: 'assistant', text: 'First reply', createTime: null },
    { id: 'm-sys', role: 'system', text: 'System notice', createTime: null },
  ],
  dispatchAndCommit: vi.fn(async (_cmd?: unknown) => {}),
  jumpToMessage: vi.fn(async (_target?: unknown): Promise<JumpOutcome> => 'found'),
  setPendingJump: vi.fn(async (_payload?: unknown) => {}),
}));

vi.mock('@/chatgpt/use-current-conversation', () => ({
  useCurrentConversationId: () => mocks.currentConversationId,
}));

vi.mock('@/features/conversations/hooks', () => ({
  useConversationDetail: () => ({
    data: mocks.currentConversationId
      ? {
          id: mocks.currentConversationId,
          title: 'Active chat',
          messages: mocks.messages,
          createTime: null,
          updateTime: null,
        }
      : undefined,
    isLoading: false,
    error: null,
  }),
}));

vi.mock('@/stores/actions', () => ({
  dispatchAndCommit: (cmd: unknown) => mocks.dispatchAndCommit(cmd),
}));

vi.mock('@/app/rail/jump', () => ({
  jumpToMessage: (target: unknown) => mocks.jumpToMessage(target),
}));

vi.mock('@/app/rail/pending-jump', () => ({
  setPendingJump: (payload: unknown) => mocks.setPendingJump(payload),
}));

vi.mock('wxt/browser', async () => {
  const { createBrowserMock } = await import('../helpers/test-harness');
  return { browser: createBrowserMock() };
});

const originalLocation = window.location;
let assignMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  mocks.currentConversationId = 'conv-1';
  mocks.messages = [
    { id: 'm1', role: 'user', text: 'First prompt', createTime: null },
    { id: 'm2', role: 'assistant', text: 'First reply', createTime: null },
    { id: 'm-sys', role: 'system', text: 'System notice', createTime: null },
  ];
  mocks.dispatchAndCommit.mockReset().mockResolvedValue(undefined);
  mocks.jumpToMessage.mockReset().mockResolvedValue('found');
  mocks.setPendingJump.mockReset().mockResolvedValue(undefined);
  setLocale('en');
  resetUiStore();
  assignMock = vi.fn();
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...originalLocation, assign: assignMock },
  });
  seedDbStore();
});

afterEach(() => {
  cleanup();
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: originalLocation,
  });
});

describe('BookmarksPanel', () => {
  it('shows empty states for current chat and all scopes', () => {
    render(<BookmarksPanel />);

    expect(screen.getByText(/No bookmarks in this conversation\./)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(screen.getByText(/No bookmarked messages yet\./)).toBeInTheDocument();
  });

  it('filters by scope, sorts newest-first, and jumps within the current conversation', async () => {
    seedDbStore((db) => {
      db.bookmarks.b1 = makeBookmark({
        id: 'b1',
        conversationId: 'conv-1',
        messageId: 'm1',
        messageIndex: 0,
        role: 'user',
        preview: 'Older bookmark',
        conversationTitle: null,
        createdAt: 1_000,
      });
      db.bookmarks.b2 = makeBookmark({
        id: 'b2',
        conversationId: 'conv-1',
        messageId: 'm2',
        messageIndex: 1,
        role: 'assistant',
        preview: 'Newer   bookmark   text',
        conversationTitle: 'Active chat',
        createdAt: 2_000,
      });
      db.bookmarks.b3 = makeBookmark({
        id: 'b3',
        conversationId: 'conv-2',
        messageId: 'm9',
        messageIndex: 3,
        role: 'assistant',
        preview: 'Other chat bookmark',
        conversationTitle: 'Other chat',
        createdAt: 3_000,
      });
    });

    const { container } = render(<BookmarksPanel />);

    // Current scope shows only conv-1 bookmarks sorted newest first
    const rows = container.querySelectorAll('.ax-outline-row__text');
    expect(Array.from(rows).map((el) => el.textContent)).toEqual([
      'Newer bookmark text',
      'Older bookmark',
    ]);
    expect(screen.getByText(/Untitled/)).toBeInTheDocument();
    expect(screen.queryByText('Other chat bookmark')).toBeNull();

    // Clicking a current-chat bookmark calls jumpToMessage with visible user/assistant count (2)
    fireEvent.click(screen.getByText('Newer bookmark text'));
    await waitFor(() => {
      expect(mocks.jumpToMessage).toHaveBeenCalledWith({
        messageId: 'm2',
        index: 1,
        total: 2,
        preview: 'Newer   bookmark   text',
        role: 'assistant',
      });
    });
    expect(mocks.setPendingJump).not.toHaveBeenCalled();

    // Switch to All scope and open a bookmark from another conversation
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(screen.getByText('Other chat bookmark')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Other chat bookmark'));
    await waitFor(() => {
      expect(mocks.setPendingJump).toHaveBeenCalledWith({
        conversationId: 'conv-2',
        messageId: 'm9',
        messageIndex: 3,
        preview: 'Other chat bookmark',
        role: 'assistant',
      });
      expect(assignMock).toHaveBeenCalledWith('/c/conv-2');
    });
  });

  it('still navigates to another conversation when setPendingJump fails', async () => {
    mocks.setPendingJump.mockRejectedValueOnce(new Error('storage full'));
    seedDbStore((db) => {
      db.bookmarks.bRemote = makeBookmark({
        id: 'bRemote',
        conversationId: 'conv-remote',
        preview: 'Remote bookmark',
      });
    });

    render(<BookmarksPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    fireEvent.click(screen.getByText('Remote bookmark'));

    await waitFor(() => {
      expect(assignMock).toHaveBeenCalledWith('/c/conv-remote');
    });
  });

  it('aborts navigation and shows an error for bookmarks with an unsafe conversationId', async () => {
    seedDbStore((db) => {
      db.bookmarks.bBad = makeBookmark({
        id: 'bBad',
        conversationId: '../auth/logout',
        preview: 'Crafted bookmark',
      });
    });

    render(<BookmarksPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    fireEvent.click(screen.getByText('Crafted bookmark'));

    expect(await screen.findByRole('alert')).toHaveTextContent(/Invalid conversation ID/);
    expect(mocks.setPendingJump).not.toHaveBeenCalled();
    expect(assignMock).not.toHaveBeenCalled();
  });

  it('removes a bookmark and surfaces errors if deletion fails', async () => {
    seedDbStore((db) => {
      db.bookmarks.b1 = makeBookmark({
        id: 'b1',
        conversationId: 'conv-1',
        preview: 'Removable bookmark',
      });
    });

    render(<BookmarksPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(mocks.dispatchAndCommit).toHaveBeenCalledWith({
        kind: 'bookmark/remove',
        id: 'b1',
      });
    });

    mocks.dispatchAndCommit.mockRejectedValueOnce(new Error('Delete failed'));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Delete failed')).toBeInTheDocument();
  });

  it('defaults the turn picker to the latest turn and bookmarks user and assistant turns with minimap off', async () => {
    seedDbStore((db) => {
      db.settings.features.minimap = false;
      db.settings.ui.minimapDepth = 'prompts';
    });

    render(<BookmarksPanel />);

    // Empty state must not mention minimap when minimap is disabled.
    const empty = screen.getByText(/No bookmarks in this conversation\./);
    expect(empty.textContent).not.toMatch(/minimap/i);

    // Turn picker lists both user and assistant turns (independent of minimapDepth) and defaults to latest (#2).
    const select = screen.getByRole('combobox', {
      name: 'Message to bookmark',
    }) as HTMLSelectElement;
    expect(select.options).toHaveLength(2);
    expect(select.value).toBe('m2');
    expect(select.options[0]?.textContent).toBe('#1 · You · First prompt');
    expect(select.options[1]?.textContent).toBe('#2 · Assistant · First reply');

    // Add bookmark for the default assistant turn.
    fireEvent.click(screen.getByRole('button', { name: 'Bookmark message' }));
    await waitFor(() => {
      expect(mocks.dispatchAndCommit).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'bookmark/add',
          bookmark: expect.objectContaining({
            conversationId: 'conv-1',
            messageId: 'm2',
            messageIndex: 1,
            role: 'assistant',
            preview: 'First reply',
            conversationTitle: 'Active chat',
          }),
        }),
      );
    });

    // Switch turn picker to user turn #1 and add bookmark.
    fireEvent.change(select, { target: { value: 'm1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Bookmark message' }));
    await waitFor(() => {
      expect(mocks.dispatchAndCommit).toHaveBeenLastCalledWith(
        expect.objectContaining({
          kind: 'bookmark/add',
          bookmark: expect.objectContaining({
            conversationId: 'conv-1',
            messageId: 'm1',
            messageIndex: 0,
            role: 'user',
            preview: 'First prompt',
          }),
        }),
      );
    });
  });

  it('removes an existing bookmark instead of duplicating when the selected turn is already bookmarked', async () => {
    seedDbStore((db) => {
      db.bookmarks.b2 = makeBookmark({
        id: 'b2',
        conversationId: 'conv-1',
        messageId: 'm2',
        messageIndex: 1,
        role: 'assistant',
        preview: 'First reply',
      });
    });

    render(<BookmarksPanel />);

    // Default selected turn (m2) is already bookmarked.
    fireEvent.click(screen.getByRole('button', { name: 'Remove bookmark' }));
    await waitFor(() => {
      expect(mocks.dispatchAndCommit).toHaveBeenCalledWith({
        kind: 'bookmark/remove',
        id: 'b2',
      });
    });
  });

  it('deduplicates bookmarks saved by index fallback when messageId is null', async () => {
    seedDbStore((db) => {
      db.bookmarks.bIndex = makeBookmark({
        id: 'bIndex',
        conversationId: 'conv-1',
        messageId: null,
        messageIndex: 1,
        role: 'assistant',
        preview: 'First reply',
      });
    });

    render(<BookmarksPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'Remove bookmark' }));
    await waitFor(() => {
      expect(mocks.dispatchAndCommit).toHaveBeenCalledWith({
        kind: 'bookmark/remove',
        id: 'bIndex',
      });
    });
  });

  it('hides the bookmark creator when no conversation is open or there are zero turns', () => {
    mocks.currentConversationId = null;
    const { rerender } = render(<BookmarksPanel />);

    expect(screen.queryByRole('combobox', { name: 'Message to bookmark' })).toBeNull();
    expect(
      screen.getByText('Open a chat with messages to add a bookmark. Stored on this device only.'),
    ).toBeInTheDocument();

    mocks.currentConversationId = 'conv-empty';
    mocks.messages = [];
    rerender(<BookmarksPanel />);

    expect(screen.queryByRole('combobox', { name: 'Message to bookmark' })).toBeNull();
    expect(
      screen.getByText('Open a chat with messages to add a bookmark. Stored on this device only.'),
    ).toBeInTheDocument();
  });

  it('truncates preview and surfaces errors when bookmark creation fails', async () => {
    mocks.messages = [{ id: 'm-long', role: 'assistant', text: 'x'.repeat(700), createTime: null }];
    render(<BookmarksPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'Bookmark message' }));
    await waitFor(() => {
      expect(mocks.dispatchAndCommit).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'bookmark/add',
          bookmark: expect.objectContaining({
            preview: 'x'.repeat(500),
          }),
        }),
      );
    });

    mocks.dispatchAndCommit.mockRejectedValueOnce(new Error('Save failed'));
    fireEvent.click(screen.getByRole('button', { name: 'Bookmark message' }));
    expect(await screen.findByText('Save failed')).toBeInTheDocument();
  });

  it('shows localized error banner when a same-chat bookmark jump fails and clears it on success', async () => {
    seedDbStore((db) => {
      db.bookmarks.b1 = makeBookmark({
        id: 'b1',
        conversationId: 'conv-1',
        messageId: 'm2',
        messageIndex: 1,
        preview: 'Missing reply bookmark',
      });
    });

    render(<BookmarksPanel />);

    mocks.jumpToMessage.mockResolvedValueOnce('not_found');
    fireEvent.click(screen.getByText('Missing reply bookmark'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not locate that message in this conversation.',
    );

    setLocale('zh-CN');
    mocks.jumpToMessage.mockResolvedValueOnce('not_found');
    fireEvent.click(screen.getByText('Missing reply bookmark'));
    expect(await screen.findByRole('alert')).toHaveTextContent('无法在当前会话中定位到该消息。');

    mocks.jumpToMessage.mockResolvedValueOnce('found');
    fireEvent.click(screen.getByText('Missing reply bookmark'));
    await waitFor(() => {
      expect(screen.queryByRole('alert')).toBeNull();
    });

    mocks.jumpToMessage.mockResolvedValueOnce('superseded');
    fireEvent.click(screen.getByText('Missing reply bookmark'));
    await waitFor(() => {
      expect(mocks.jumpToMessage).toHaveBeenCalledTimes(4);
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
