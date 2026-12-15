import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionBoard } from '@/app/overlay/SessionBoard';
import { createDefaultDb } from '@/data/defaults';
import { useDbStore } from '@/stores/db-store';
import type { ConversationSummary } from '@/types/chatgpt';

const mocks = vi.hoisted(() => ({
  items: [] as ConversationSummary[],
  dispatch: vi.fn(async (command: unknown) => command),
}));

vi.mock('@/chatgpt/use-current-conversation', () => ({
  useCurrentConversationId: () => 'conv-1',
}));

vi.mock('@/features/conversations/hooks', () => ({
  conversationItems: (data: { pages?: { items?: ConversationSummary[] }[] } | undefined) =>
    data?.pages?.flatMap((page) => page.items ?? []) ?? [],
  useConversationIndex: () => ({
    data: { pages: [{ items: mocks.items, total: mocks.items.length }] },
    isPending: false,
    error: null,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
  }),
  useConversationSearch: () => ({
    data: { pages: [{ items: [], total: 0 }] },
    isPending: false,
    error: null,
    hasNextPage: false,
    isFetchingNextPage: false,
    isFetching: false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
  }),
  useConversationPatch: () => ({ mutate: vi.fn() }),
  useConversationDelete: () => ({ mutateAsync: vi.fn(async () => {}) }),
}));

vi.mock('@/stores/actions', () => ({
  dispatchAndCommit: (command: unknown) => mocks.dispatch(command),
}));

vi.mock('@/ui/use-dialog-focus', () => ({
  useDialogFocus: () => {},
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
      session: { get: vi.fn(), set: vi.fn(), remove: vi.fn() },
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    },
  },
}));

function fireDrag(element: Element, type: 'dragover' | 'drop', types: string[]) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const dataTransfer = {
    types,
    getData: () => '',
    setData: vi.fn(),
    dropEffect: 'none',
    effectAllowed: 'all',
  };
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
  fireEvent(element, event);
}

beforeEach(() => {
  mocks.dispatch.mockClear();
  mocks.items = [
    {
      id: 'conv-1',
      title: 'Chat 1',
      createTime: 1,
      updateTime: Date.now(),
      isArchived: false,
      isStarred: false,
      gizmoId: null,
    },
  ];
  const db = createDefaultDb(1000);
  db.folders.f1 = {
    id: 'f1',
    name: 'Work',
    color: '#8b9d77',
    parentId: null,
    order: 100,
    createdAt: 1,
    updatedAt: 1,
  };
  useDbStore.setState({ db, hydrated: true, error: null });
});

afterEach(() => {
  cleanup();
});

describe('SessionBoard external drag targets', () => {
  it('does not highlight folder targets for drags without Anexo conversation ids', () => {
    const { container } = render(<SessionBoard onClose={vi.fn()} />);
    const folder = container.querySelector<HTMLElement>('.ax-board-rail__folder')!;
    expect(folder).toBeTruthy();

    fireDrag(folder, 'dragover', ['text/plain']);
    expect(folder.getAttribute('data-drop-active')).not.toBe('true');

    fireDrag(folder, 'dragover', ['application/x-anexo-conversation-ids', 'text/plain']);
    expect(folder).toHaveAttribute('data-drop-active', 'true');
  });

  it('ignores a drop from external text/plain data', () => {
    const { container } = render(<SessionBoard onClose={vi.fn()} />);
    const folder = container.querySelector<HTMLElement>('.ax-board-rail__folder')!;

    fireDrag(folder, 'dragover', ['text/plain']);
    fireDrag(folder, 'drop', ['text/plain']);
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });
});
