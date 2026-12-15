import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SelectionActions } from '@/app/overlay/SelectionActions';
import { createDefaultDb } from '@/data/defaults';
import { useDbStore } from '@/stores/db-store';

const mocks = vi.hoisted(() => ({
  currentConversationId: 'selection-a',
}));

vi.mock('@/chatgpt/use-current-conversation', () => ({
  useCurrentConversationId: () => mocks.currentConversationId,
}));

vi.mock('@/features/conversations/hooks', () => ({
  useConversationDetail: () => ({
    data: { id: 'mock', title: 'Mock', messages: [] },
  }),
}));

vi.mock('@/stores/actions', () => ({
  updateSettings: vi.fn(async () => {}),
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

function selectionFor(host: HTMLElement) {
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
    toString: () => 'selected text',
    getRangeAt: () => range,
    removeAllRanges,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  mocks.currentConversationId = 'selection-a';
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
