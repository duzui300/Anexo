import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AI_REQUEST_LIMITS, AiSemanticRequestSchema } from '@/ai/types';
import { SideChatPanel } from '@/app/rail/SideChatPanel';
import { createDefaultDb } from '@/data/defaults';
import { useDbStore } from '@/stores/db-store';
import { useSideChatStore } from '@/stores/sidechat-store';

const mocks = vi.hoisted(() => ({
  currentConversationId: 'sidechat-test',
  selectedText: '',
  lastRequest: null as unknown,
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
  getSelectedText: () => mocks.selectedText,
  getConversationContextForChat: async () => [],
  contextToText: () => '',
}));

vi.mock('@/ai/transport', () => ({
  startAiRequest: (
    request: unknown,
    handlers: {
      onDelta: (text: string) => void;
      onDone: (text: string) => void;
      onError: (code: string, message: string) => void;
    },
  ) => {
    mocks.lastRequest = request;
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
  mocks.selectedText = '';
  mocks.lastRequest = null;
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

  it('clips oversized selection and thread history so the emitted payload passes AiSemanticRequestSchema', async () => {
    mocks.currentConversationId = 'sidechat-oversized';
    mocks.selectedText = 's'.repeat(AI_REQUEST_LIMITS.sideChat.maxSelectionChars + 5_000);
    render(<SideChatPanel />);
    act(() => {
      useSideChatStore.setState({
        messages: Array.from({ length: 8 }, (_, index) => ({
          role: index % 2 === 0 ? ('user' as const) : ('assistant' as const),
          content: `turn-${index}-${'h'.repeat(10_000)}`,
        })),
      });
    });

    fireEvent.change(screen.getByLabelText('Ask about this chat…'), {
      target: { value: 'Summarize this' },
    });
    await act(async () => {
      fireEvent.click(screen.getByTitle('Send'));
      await Promise.resolve();
      await Promise.resolve();
    });

    const parsed = AiSemanticRequestSchema.safeParse(mocks.lastRequest);
    expect(parsed.success).toBe(true);
    if (parsed.success && parsed.data.kind === 'sideChat') {
      expect(parsed.data.selection.length).toBe(AI_REQUEST_LIMITS.sideChat.maxSelectionChars);
      expect(
        parsed.data.history.reduce((sum, turn) => sum + turn.content.length, 0),
      ).toBeLessThanOrEqual(AI_REQUEST_LIMITS.sideChat.maxHistoryTotalChars);
    }
  });

  it('cancels active stream, clears store and composer, and drops retry state when AI is disabled', async () => {
    mocks.currentConversationId = 'sidechat-disable';
    render(<SideChatPanel />);

    fireEvent.change(screen.getByLabelText('Ask about this chat…'), {
      target: { value: 'Secret question' },
    });
    await act(async () => {
      fireEvent.click(screen.getByTitle('Send'));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTitle('Stop')).toBeInTheDocument();
    expect(useSideChatStore.getState().messages).toHaveLength(1);

    // Type a draft question before disabling AI.
    fireEvent.change(screen.getByLabelText('Ask about this chat…'), {
      target: { value: 'Draft text' },
    });

    // Disable AI in settings.
    act(() => {
      const next = structuredClone(useDbStore.getState().db);
      next.settings.ai.enabled = false;
      next.revision += 1;
      useDbStore.getState().setDb(next);
    });

    expect(mocks.cancel).toHaveBeenCalledTimes(1);
    expect(useSideChatStore.getState().messages).toEqual([]);
    expect(screen.getByRole('button', { name: 'Open AI settings' })).toBeInTheDocument();

    // Late stream completion after disable must be discarded.
    await act(async () => {
      mocks.handlers?.onDone('Late private reply');
      await Promise.resolve();
    });
    expect(useSideChatStore.getState().messages).toEqual([]);

    // Re-enabling AI in the same tab shows an empty panel with cleared draft and no retry error.
    act(() => {
      const next = structuredClone(useDbStore.getState().db);
      next.settings.ai.enabled = true;
      next.revision += 1;
      useDbStore.getState().setDb(next);
    });

    expect(screen.queryByText('Secret question')).toBeNull();
    expect(screen.queryByText('Late private reply')).toBeNull();
    expect(screen.getByLabelText('Ask about this chat…')).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });
});
