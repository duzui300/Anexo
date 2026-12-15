import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SideChatPanel } from '@/app/rail/SideChatPanel';
import { createDefaultDb } from '@/data/defaults';
import { useDbStore } from '@/stores/db-store';
import { useSideChatStore } from '@/stores/sidechat-store';

const mocks = vi.hoisted(() => ({
  currentConversationId: 'sidechat-test',
  handlers: null as {
    onDelta: (text: string) => void;
    onDone: (text: string) => void;
    onError: (code: string, message: string) => void;
  } | null,
  cancel: vi.fn(),
}));

vi.mock('@/chatgpt/use-current-conversation', () => ({
  useCurrentConversationId: () => mocks.currentConversationId,
}));

vi.mock('@/chatgpt/context', () => ({
  getSelectedText: () => '',
  getConversationContextForChat: async () => [],
  contextToText: () => '',
}));

vi.mock('@/ai/transport', () => ({
  startAiRequest: (
    _request: unknown,
    handlers: {
      onDelta: (text: string) => void;
      onDone: (text: string) => void;
      onError: (code: string, message: string) => void;
    },
  ) => {
    mocks.handlers = handlers;
    return { cancel: mocks.cancel };
  },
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
  mocks.currentConversationId = `sidechat-${Math.random()}`;
  mocks.handlers = null;
  mocks.cancel.mockClear();
  useSideChatStore.setState({ messages: [] });
  const db = createDefaultDb(1000);
  db.settings.ai.enabled = true;
  useDbStore.setState({ db, hydrated: true, error: null });
});

afterEach(() => {
  cleanup();
});

describe('SideChatPanel', () => {
  it('clear chat cancels the active stream and discards its late answer', async () => {
    mocks.currentConversationId = 'sidechat-clear';
    render(<SideChatPanel />);

    fireEvent.change(screen.getByLabelText('Ask about this chat…'), {
      target: { value: 'Question about this chat' },
    });
    await act(async () => {
      fireEvent.click(screen.getByTitle('Send'));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTitle('Stop')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Clear chat' }));

    expect(useSideChatStore.getState().messages).toEqual([]);
    expect(mocks.cancel).toHaveBeenCalledTimes(1);
    expect(screen.queryByTitle('Stop')).toBeNull();

    await act(async () => {
      mocks.handlers?.onDone('Late answer');
      await Promise.resolve();
    });
    expect(screen.queryByText('Late answer')).toBeNull();
    expect(useSideChatStore.getState().messages).toEqual([]);
  });

  it('does not show a thread from another conversation after switching tabs and chats', () => {
    mocks.currentConversationId = 'sidechat-conversation-a';
    const first = render(<SideChatPanel />);
    act(() => {
      useSideChatStore.setState({ messages: [{ role: 'user', content: 'Old conversation' }] });
    });
    first.unmount();

    mocks.currentConversationId = 'sidechat-conversation-b';
    render(<SideChatPanel />);

    expect(useSideChatStore.getState().messages).toEqual([]);
    expect(screen.queryByText('Old conversation')).toBeNull();
  });
});
