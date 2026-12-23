import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationPage } from '@/chatgpt/conversations';
import {
  deleteConversation,
  getConversation,
  listConversationPage,
  listProjects,
  patchConversation,
  searchConversationPage,
} from '@/chatgpt/conversations';
import {
  conversationItems,
  useConversationDelete,
  useConversationDetail,
  useConversationIndex,
  useConversationPatch,
  useConversationSearch,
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

describe('useConversationIndex pagination', () => {
  it('paginates using total when total is known and stops once all items are loaded', async () => {
    queryClient.clear();
    vi.mocked(listConversationPage)
      .mockResolvedValueOnce(page(0, ['c1', 'c2'], 3))
      .mockResolvedValueOnce(page(2, ['c3'], 3));

    const { result } = renderHook(() => useConversationIndex(true), { wrapper });

    await waitFor(() => {
      expect(result.current.data?.pages).toHaveLength(1);
    });
    expect(result.current.hasNextPage).toBe(true);
    expect(listConversationPage).toHaveBeenCalledWith({ offset: 0, limit: 40 });

    await act(async () => {
      await result.current.fetchNextPage();
    });

    await waitFor(() => {
      expect(result.current.data?.pages).toHaveLength(2);
    });
    expect(listConversationPage).toHaveBeenCalledWith({ offset: 2, limit: 40 });
    expect(result.current.hasNextPage).toBe(false);
  });

  it('paginates using limit when total is null and stops on a short or empty page', async () => {
    queryClient.clear();
    const fullPage: ConversationPage = {
      items: [
        {
          id: 'c1',
          title: 'Chat c1',
          createTime: null,
          updateTime: null,
          isArchived: false,
          isStarred: false,
          gizmoId: null,
        },
        {
          id: 'c2',
          title: 'Chat c2',
          createTime: null,
          updateTime: null,
          isArchived: false,
          isStarred: false,
          gizmoId: null,
        },
      ],
      total: null,
      offset: 0,
      limit: 2,
      cursor: null,
    };
    const shortPage: ConversationPage = {
      items: [
        {
          id: 'c3',
          title: 'Chat c3',
          createTime: null,
          updateTime: null,
          isArchived: false,
          isStarred: false,
          gizmoId: null,
        },
      ],
      total: null,
      offset: 2,
      limit: 2,
      cursor: null,
    };
    vi.mocked(listConversationPage)
      .mockResolvedValueOnce(fullPage)
      .mockResolvedValueOnce(shortPage);

    const { result } = renderHook(() => useConversationIndex(true), { wrapper });

    await waitFor(() => {
      expect(result.current.data?.pages).toHaveLength(1);
    });
    expect(result.current.hasNextPage).toBe(true);

    await act(async () => {
      await result.current.fetchNextPage();
    });

    await waitFor(() => {
      expect(result.current.data?.pages).toHaveLength(2);
    });
    expect(result.current.hasNextPage).toBe(false);
  });

  it('stops pagination immediately when an empty page is returned and respects enabled=false', async () => {
    queryClient.clear();
    const disabled = renderHook(() => useConversationIndex(false), { wrapper });
    expect(listConversationPage).not.toHaveBeenCalled();
    disabled.unmount();

    vi.mocked(listConversationPage).mockResolvedValueOnce(page(0, [], 10));
    const { result } = renderHook(() => useConversationIndex(true), { wrapper });

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(result.current.hasNextPage).toBe(false);
  });
});

describe('useConversationDetail and useConversationSearch', () => {
  it('stays disabled when id is null or enabled is false', () => {
    renderHook(() => useConversationDetail(null, true), { wrapper });
    renderHook(() => useConversationDetail('a', false), { wrapper });
    expect(getConversation).not.toHaveBeenCalled();
  });

  it('trims query, skips whitespace-only searches, and paginates by cursor', async () => {
    queryClient.clear();
    const empty = renderHook(() => useConversationSearch('   '), { wrapper });
    expect(searchConversationPage).not.toHaveBeenCalled();
    empty.unmount();

    vi.mocked(searchConversationPage)
      .mockResolvedValueOnce({ ...page(0, ['s1'], 2), cursor: 'next-cursor' })
      .mockResolvedValueOnce({ ...page(1, ['s2'], 2), cursor: null });

    const { result } = renderHook(() => useConversationSearch('  hello  '), { wrapper });

    await waitFor(() => {
      expect(result.current.data?.pages).toHaveLength(1);
    });
    expect(searchConversationPage).toHaveBeenCalledWith('hello', null);
    expect(result.current.hasNextPage).toBe(true);

    await act(async () => {
      await result.current.fetchNextPage();
    });

    await waitFor(() => {
      expect(result.current.data?.pages).toHaveLength(2);
    });
    expect(searchConversationPage).toHaveBeenCalledWith('hello', 'next-cursor');
    expect(result.current.hasNextPage).toBe(false);
  });
});

describe('conversationItems deduplication', () => {
  it('returns an empty array for undefined data and deduplicates repeated IDs across pages', () => {
    expect(conversationItems(undefined)).toEqual([]);

    const first = page(0, ['a', 'b'], 3);
    first.items[0]!.title = 'First A';
    const second = page(2, ['b', 'c'], 3);
    second.items[0]!.title = 'Duplicate B';

    const items = conversationItems({ pages: [first, second], pageParams: [0, 2] });
    expect(items.map((item) => [item.id, item.title])).toEqual([
      ['a', 'First A'],
      ['b', 'Chat b'],
      ['c', 'Chat c'],
    ]);
  });
});

describe('useConversationPatch optimistic updates, detail sync, and rollback', () => {
  it('optimistically patches title, isStarred, and gizmoId across index, search, and detail caches', async () => {
    queryClient.setQueryData(conversationKeys.detail('a'), {
      id: 'a',
      title: 'Chat a',
      createTime: null,
      updateTime: null,
      messages: [],
    });

    const { result } = renderHook(() => useConversationPatch(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync({
        id: 'a',
        patch: { title: 'Renamed A', isStarred: true, gizmoId: 'g-1' },
      });
    });

    expect(patchConversation).toHaveBeenCalledWith('a', {
      title: 'Renamed A',
      isStarred: true,
      gizmoId: 'g-1',
    });

    const index = queryClient.getQueryData<{ pages: ConversationPage[] }>(conversationKeys.index)!;
    const search = queryClient.getQueryData<{ pages: ConversationPage[] }>(
      conversationKeys.search('hello'),
    )!;
    expect(index.pages[0]!.items[0]).toMatchObject({
      id: 'a',
      title: 'Renamed A',
      isStarred: true,
      gizmoId: 'g-1',
    });
    expect(index.pages[1]!.items[0]).toMatchObject({
      id: 'b',
      title: 'Chat b',
      isStarred: false,
      gizmoId: null,
    });
    expect(search.pages[0]!.items[0]).toMatchObject({
      id: 'a',
      title: 'Renamed A',
      isStarred: true,
      gizmoId: 'g-1',
    });
    expect(queryClient.getQueryData<{ title: string }>(conversationKeys.detail('a'))?.title).toBe(
      'Renamed A',
    );
  });

  it('removes conversation and decrements totals on isVisible: false', async () => {
    const { result } = renderHook(() => useConversationPatch(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync({ id: 'a', patch: { isVisible: false } });
    });

    const index = queryClient.getQueryData<{ pages: ConversationPage[] }>(conversationKeys.index)!;
    expect(index.pages[0]!.items).toEqual([]);
    expect(index.pages.map((p) => p.total)).toEqual([2, 2]);
  });

  it('rolls back index, search, and detail caches when patchConversation fails', async () => {
    queryClient.setQueryData(conversationKeys.detail('a'), {
      id: 'a',
      title: 'Original A',
      createTime: null,
      updateTime: null,
      messages: [],
    });
    vi.mocked(patchConversation).mockRejectedValueOnce(new Error('network down'));

    const { result } = renderHook(() => useConversationPatch(), { wrapper });

    await expect(
      act(async () => {
        await result.current.mutateAsync({
          id: 'a',
          patch: { title: 'Failed Title', isStarred: true, gizmoId: 'g-2' },
        });
      }),
    ).rejects.toThrow('network down');

    await waitFor(() => {
      const index = queryClient.getQueryData<{ pages: ConversationPage[] }>(
        conversationKeys.index,
      )!;
      const search = queryClient.getQueryData<{ pages: ConversationPage[] }>(
        conversationKeys.search('hello'),
      )!;
      expect(index.pages[0]!.items[0]).toMatchObject({
        title: 'Chat a',
        isStarred: false,
        gizmoId: null,
      });
      expect(search.pages[0]!.items[0]).toMatchObject({
        title: 'Chat a',
        isStarred: false,
        gizmoId: null,
      });
      expect(queryClient.getQueryData<{ title: string }>(conversationKeys.detail('a'))?.title).toBe(
        'Original A',
      );
    });
  });
});
