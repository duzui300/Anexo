import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MinimapPanel } from '@/app/rail/MinimapPanel';
import { createDefaultDb } from '@/data/defaults';
import { useDbStore } from '@/stores/db-store';

const mocks = vi.hoisted(() => ({
  currentConversationId: 'minimap-conversation',
}));

vi.mock('@/chatgpt/use-current-conversation', () => ({
  useCurrentConversationId: () => mocks.currentConversationId,
}));

vi.mock('@/features/conversations/hooks', () => ({
  useConversationDetail: () => ({
    data: {
      id: 'minimap-conversation',
      title: 'Conversation',
      messages: [
        {
          id: 'message-with-id',
          role: 'assistant',
          text: 'Latest answer',
          createTime: null,
        },
      ],
      createTime: null,
      updateTime: null,
    },
    isLoading: false,
    error: null,
  }),
}));

vi.mock('@/stores/actions', () => ({
  dispatchAndCommit: vi.fn(async () => {}),
  updateSettings: vi.fn(async () => {}),
}));

vi.mock('@/app/rail/jump', () => ({
  jumpToMessage: vi.fn(async () => {}),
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

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  mocks.currentConversationId = 'minimap-conversation';
  const db = createDefaultDb(1000);
  db.settings.ui.minimapDepth = 'all';
  db.bookmarks.b1 = {
    id: 'b1',
    conversationId: 'minimap-conversation',
    messageId: null,
    messageIndex: 0,
    role: 'assistant',
    preview: 'Latest answer',
    conversationTitle: 'Conversation',
    createdAt: 1000,
  };
  useDbStore.setState({ db, hydrated: true, error: null });
});

afterEach(() => {
  cleanup();
});

describe('MinimapPanel bookmark state', () => {
  it('marks a message bookmarked when the bookmark was stored without a message id', () => {
    render(<MinimapPanel />);

    expect(screen.getByRole('button', { name: 'Remove bookmark' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Bookmark message' })).toBeNull();
  });
});
