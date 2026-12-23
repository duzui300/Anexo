import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BookmarksPanel } from '@/app/rail/BookmarksPanel';
import { makeBookmark, seedDbStore } from '../helpers/test-harness';

const mocks = vi.hoisted(() => ({
  currentConversationId: 'conv-1' as string | null,
  messages: [
    { id: 'm1', role: 'user', text: 'First prompt', createTime: null },
    { id: 'm2', role: 'assistant', text: 'First reply', createTime: null },
    { id: 'm-sys', role: 'system', text: 'System notice', createTime: null },
  ],
  dispatchAndCommit: vi.fn(async (_cmd?: unknown) => {}),
  jumpToMessage: vi.fn(async (_target?: unknown) => true),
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
  mocks.dispatchAndCommit.mockReset().mockResolvedValue(undefined);
  mocks.jumpToMessage.mockReset().mockResolvedValue(true);
  mocks.setPendingJump.mockReset().mockResolvedValue(undefined);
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
});
