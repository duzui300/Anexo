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
  sendMessage: vi.fn(async () => ({ ok: true })),
  startCount: 0,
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
    mocks.startCount += 1;
    return { cancel: mocks.cancel };
  },
}));

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      id: 'test-extension',
      sendMessage: mocks.sendMessage,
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
  mocks.sendMessage.mockClear();
  mocks.startCount = 0;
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

  it('opens settings when AI is disabled', async () => {
    const db = createDefaultDb(1000);
    db.settings.ai.enabled = false;
    useDbStore.setState({ db, hydrated: true, error: null });

    render(<SideChatPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Open AI settings' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(mocks.sendMessage).toHaveBeenCalledWith({ type: 'ui:openOptions' });
  });

  it('handles starter clicks, composer Enter vs Shift+Enter vs IME, and renders completed assistant messages', async () => {
    mocks.currentConversationId = 'sidechat-starters-keys';
    render(<SideChatPanel />);

    // Starter click sends starter prompt
    fireEvent.click(screen.getByRole('button', { name: 'Summarize this chat' }));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mocks.startCount).toBe(1);

    // Complete stream -> assistant message added and rendered
    await act(async () => {
      mocks.handlers?.onDone('Here is the summary.');
      await Promise.resolve();
    });
    expect(screen.getByText('Here is the summary.')).toBeInTheDocument();

    // Shift+Enter and IME composing Enter do not submit; plain Enter submits
    const input = screen.getByLabelText('Ask about this chat…');
    fireEvent.change(input, { target: { value: 'Follow-up question' } });
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(mocks.startCount).toBe(1);

    const imeEvent = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(imeEvent, 'isComposing', { value: true });
    fireEvent(input, imeEvent);
    expect(mocks.startCount).toBe(1);

    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mocks.startCount).toBe(2);
    expect(input).toHaveValue('');
  });

  it('retries failed streams and shows Open AI settings for not_configured and host_permission_required errors', async () => {
    mocks.currentConversationId = 'sidechat-errors';
    render(<SideChatPanel />);

    const input = screen.getByLabelText('Ask about this chat…');
    fireEvent.change(input, { target: { value: 'Explain this' } });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mocks.startCount).toBe(1);

    // Generic error: Retry shown, no Open AI settings button
    await act(async () => {
      mocks.handlers?.onError('upstream_error', 'Rate limited');
    });
    expect(screen.getByText('Rate limited')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open AI settings' })).toBeNull();

    // Clicking Retry replays the last request
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(mocks.startCount).toBe(2);

    // not_configured error shows Open AI settings button
    await act(async () => {
      mocks.handlers?.onError('not_configured', 'Configure a key first');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Open AI settings' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(mocks.sendMessage).toHaveBeenCalledWith({ type: 'ui:openOptions' });

    // host_permission_required error also shows Open AI settings button
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await act(async () => {
      mocks.handlers?.onError('host_permission_required', 'Grant host access');
    });
    expect(screen.getByRole('button', { name: 'Open AI settings' })).toBeInTheDocument();
  });

  it('saves partial output when Stop is clicked and ignores empty partial output', async () => {
    mocks.currentConversationId = 'sidechat-stop';
    render(<SideChatPanel />);

    // First send: Stop with partial text saves it as assistant message
    const input = screen.getByLabelText('Ask about this chat…');
    fireEvent.change(input, { target: { value: 'First question' } });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
      await Promise.resolve();
      await Promise.resolve();
    });

    await act(async () => {
      mocks.handlers?.onDelta('Partial streamed reply');
    });
    fireEvent.click(screen.getByTitle('Stop'));
    expect(mocks.cancel).toHaveBeenCalledTimes(1);
    expect(useSideChatStore.getState().messages).toEqual([
      { role: 'user', content: 'First question' },
      { role: 'assistant', content: 'Partial streamed reply' },
    ]);

    // Second send: Stop with no text does not append an empty assistant message
    fireEvent.change(input, { target: { value: 'Second question' } });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
      await Promise.resolve();
      await Promise.resolve();
    });
    fireEvent.click(screen.getByTitle('Stop'));
    expect(useSideChatStore.getState().messages).toHaveLength(3);
  });
});
