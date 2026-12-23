import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationPage } from '@/chatgpt/conversations';
import {
  deleteConversation,
  getConversation,
  listProjects,
  patchConversation,
} from '@/chatgpt/conversations';
import {
  useConversationDelete,
  useConversationDetail,
  useConversationPatch,
  useProjects,
} from '@/features/conversations/hooks';
import { conversationKeys } from '@/features/conversations/query-keys';
import { dispatchAndCommit } from '@/stores/actions';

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
  vi.clearAllMocks();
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

  it('forwards React Query signal in useConversationDetail', async () => {
    vi.mocked(getConversation).mockResolvedValueOnce({
      id: 'a',
      title: 'Chat a',
      createTime: null,
      updateTime: null,
      messages: [],
    });

    const { result } = renderHook(() => useConversationDetail('a', true), { wrapper });

    await waitFor(() => {
      expect(result.current.data?.id).toBe('a');
    });
    expect(getConversation).toHaveBeenCalledWith('a', { signal: expect.any(AbortSignal) });
  });

  it('forwards signal in useConversationDelete and skips dispatchAndCommit and cache removal on AbortError', async () => {
    const controller = new AbortController();
    vi.mocked(deleteConversation).mockRejectedValueOnce(
      new DOMException('The operation was aborted.', 'AbortError'),
    );

    const { result } = renderHook(() => useConversationDelete(), { wrapper });

    await expect(
      act(async () => {
        await result.current.mutateAsync({ id: 'b', signal: controller.signal });
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });

    expect(deleteConversation).toHaveBeenCalledWith('b', { signal: controller.signal });
    expect(dispatchAndCommit).not.toHaveBeenCalled();
    const index = queryClient.getQueryData<{ pages: ConversationPage[] }>(conversationKeys.index)!;
    expect(index.pages[1]!.items.map((item) => item.id)).toEqual(['b']);
  });

  it('skips optimistic update when patch signal is already aborted and rolls back when aborted in flight', async () => {
    queryClient.setQueryData(conversationKeys.detail('a'), {
      id: 'a',
      title: 'Chat a',
      createTime: null,
      updateTime: null,
      messages: [],
    });

    const preAborted = new AbortController();
    preAborted.abort();
    vi.mocked(patchConversation).mockRejectedValueOnce(
      new DOMException('The operation was aborted.', 'AbortError'),
    );

    const { result } = renderHook(() => useConversationPatch(), { wrapper });

    await expect(
      act(async () => {
        await result.current.mutateAsync({
          id: 'a',
          patch: { title: 'Should not apply' },
          signal: preAborted.signal,
        });
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });

    expect(patchConversation).toHaveBeenCalledWith(
      'a',
      { title: 'Should not apply' },
      { signal: preAborted.signal },
    );
    expect(queryClient.getQueryData<{ title: string }>(conversationKeys.detail('a'))?.title).toBe(
      'Chat a',
    );

    const inFlight = new AbortController();
    vi.mocked(patchConversation).mockImplementationOnce(
      (_id, _patch, options) =>
        new Promise<void>((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted.', 'AbortError'));
          });
        }),
    );

    let pending!: Promise<void>;
    act(() => {
      pending = result.current.mutateAsync({
        id: 'a',
        patch: { title: 'Optimistic title', isStarred: true },
        signal: inFlight.signal,
      });
    });

    await waitFor(() => {
      expect(queryClient.getQueryData<{ title: string }>(conversationKeys.detail('a'))?.title).toBe(
        'Optimistic title',
      );
    });

    inFlight.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });

    await waitFor(() => {
      expect(queryClient.getQueryData<{ title: string }>(conversationKeys.detail('a'))?.title).toBe(
        'Chat a',
      );
      const index = queryClient.getQueryData<{ pages: ConversationPage[] }>(
        conversationKeys.index,
      )!;
      expect(index.pages[0]!.items[0]!.isStarred).toBe(false);
    });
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
