import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MinimapPanel } from '@/app/rail/MinimapPanel';
import { jumpToMessage } from '@/app/rail/jump';
import { createDefaultDb } from '@/data/defaults';
import { useDbStore } from '@/stores/db-store';
import type { ConversationMessage } from '@/types/chatgpt';

const mocks = vi.hoisted(() => ({
  currentConversationId: 'minimap-conversation',
  messages: [] as ConversationMessage[],
}));

vi.mock('@/chatgpt/use-current-conversation', () => ({
  useCurrentConversationId: () => mocks.currentConversationId,
}));

vi.mock('@/features/conversations/hooks', () => ({
  useConversationDetail: () => ({
    data: {
      id: 'minimap-conversation',
      title: 'Conversation',
      messages: mocks.messages,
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
  vi.mocked(jumpToMessage).mockClear();
  mocks.currentConversationId = 'minimap-conversation';
  mocks.messages = [
    {
      id: 'message-with-id',
      role: 'assistant',
      text: 'Latest answer',
      createTime: null,
    },
  ];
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

describe('MinimapPanel grouped tool steps', () => {
  beforeEach(() => {
    mocks.messages = [
      { id: 'u1', role: 'user', text: 'Compare Q4 pricing tiers', createTime: 1 },
      {
        id: 'call-1',
        role: 'assistant',
        recipient: 'web.search',
        text: 'search("Q4 competitor pricing")',
        createTime: 2,
      },
      {
        id: 'out-1',
        role: 'tool',
        toolName: 'python',
        text: 'margin_model.py calculation',
        createTime: 3,
      },
      {
        id: 'a1',
        role: 'assistant',
        recipient: 'all',
        text: 'Here is the tier comparison and updated margin model.',
        createTime: 4,
      },
      { id: 'u2', role: 'user', text: 'Summarize the key risks', createTime: 5 },
      { id: 'a2', role: 'assistant', text: 'Three launch risks stand out.', createTime: 6 },
    ];
  });

  it('groups tool steps under the assistant turn, expands inline without jumping, and filters by Tools', () => {
    const { container } = render(<MinimapPanel />);

    expect(container.querySelectorAll('.ax-outline-row')).toHaveLength(4);

    const pill = screen.getByRole('button', { name: /Show tool steps: 2 tool steps/i });
    expect(pill).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(/margin_model\.py calculation/i)).toBeNull();

    fireEvent.click(pill);
    expect(pill).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(/margin_model\.py calculation/i)).toBeInTheDocument();
    expect(jumpToMessage).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Here is the tier comparison/i }));
    expect(jumpToMessage).toHaveBeenCalledWith({
      messageId: 'a1',
      index: 1,
      total: 4,
      preview: 'Here is the tier comparison and updated margin model.',
      role: 'assistant',
    });

    const toolsFilter = screen.getByRole('button', { name: 'Tools' });
    fireEvent.click(toolsFilter);
    expect(toolsFilter).toHaveAttribute('aria-pressed', 'true');
    expect(container.querySelectorAll('.ax-outline-row')).toHaveLength(1);
    expect(screen.getByText(/Here is the tier comparison/i)).toBeInTheDocument();
  });
});
