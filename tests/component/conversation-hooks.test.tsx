import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationPage } from '@/chatgpt/conversations';
import { listProjects } from '@/chatgpt/conversations';
import {
  useConversationDelete,
  useConversationPatch,
  useProjects,
} from '@/features/conversations/hooks';
import { conversationKeys } from '@/features/conversations/query-keys';

vi.mock('@/chatgpt/conversations', () => ({
  deleteConversation: vi.fn(async () => {}),
  patchConversation: vi.fn(async () => {}),
  getConversation: vi.fn(),
  listConversationPage: vi.fn(),
  listProjects: vi.fn(async () => []),
  searchConversationPage: vi.fn(),
}));

vi.mock('@/stores/actions', () => ({
  dispatchAndCommit: vi.fn(async () => {}),
}));

function page(offset: number, ids: string[], total: number): ConversationPage {
  return {
    items: ids.map((id) => ({
      id,
      title: `Chat ${id}`,
      createTime: null,
      updateTime: null,
      isArchived: false,
      isStarred: false,
      gizmoId: null,
    })),
    total,
    offset,
    limit: 40,
    cursor: null,
  };
}

let queryClient: QueryClient;

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const pages = [page(0, ['a'], 3), page(1, ['b'], 3)];
  const data = { pages, pageParams: [0, 1] };
  queryClient.setQueryData(conversationKeys.index, data);
  queryClient.setQueryData(conversationKeys.search('hello'), data);
});

afterEach(() => {
  queryClient.clear();
});

describe('conversation list total updates across loaded pages', () => {
  it('decrements every loaded page total when deleting a conversation from a later page', async () => {
    const { result } = renderHook(() => useConversationDelete(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync('b');
    });

    const index = queryClient.getQueryData<{ pages: ConversationPage[] }>(conversationKeys.index)!;
    const search = queryClient.getQueryData<{ pages: ConversationPage[] }>(
      conversationKeys.search('hello'),
    )!;
    expect(index.pages.map((item) => item.total)).toEqual([2, 2]);
    expect(index.pages[0]!.items.map((item) => item.id)).toEqual(['a']);
    expect(search.pages.map((item) => item.total)).toEqual([2, 2]);
  });

  it('decrements every loaded page total when archiving a conversation from a later page', async () => {
    const { result } = renderHook(() => useConversationPatch(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync({ id: 'b', patch: { isArchived: true } });
    });

    const index = queryClient.getQueryData<{ pages: ConversationPage[] }>(conversationKeys.index)!;
    expect(index.pages.map((item) => item.total)).toEqual([2, 2]);
    expect(index.pages[1]!.items).toEqual([]);
  });
});

describe('useProjects', () => {
  it('returns normalized ChatGPT projects from listProjects()', async () => {
    vi.mocked(listProjects).mockResolvedValueOnce([
      { id: 'g-1', name: 'Q4 Launch' },
      { id: 'g-2', name: 'Docs Audit' },
    ]);

    const { result } = renderHook(() => useProjects(true), { wrapper });

    await waitFor(() => {
      expect(result.current.data).toEqual([
        { id: 'g-1', name: 'Q4 Launch' },
        { id: 'g-2', name: 'Docs Audit' },
      ]);
    });
  });

  it('degrades silently to an empty list when listProjects() fails', async () => {
    vi.mocked(listProjects).mockRejectedValueOnce(new Error('500 failed'));

    const { result } = renderHook(() => useProjects(true), { wrapper });

    await waitFor(() => {
      expect(result.current.data).toEqual([]);
      expect(result.current.error).toBeNull();
    });
  });
});
