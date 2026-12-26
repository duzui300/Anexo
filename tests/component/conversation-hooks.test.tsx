import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyTurnActions } from '@/app/overlay/session-ai-executor';
import { ChatGptApiError } from '@/chatgpt/client';
import type { ConversationPage } from '@/chatgpt/conversations';
import {
  deleteConversation,
  getConversation,
  listConversationPage,
  listProjects,
  patchConversation,
  searchConversationPage,
} from '@/chatgpt/conversations';
import { createDefaultDb } from '@/data/defaults';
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
import { useBulkConversationActions } from '@/features/conversations/use-bulk-conversation-actions';
import { dispatchAndCommit } from '@/stores/actions';
import type { SessionAiTurn } from '@/stores/session-ai-store';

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
    expect(listConversationPage).toHaveBeenCalledWith(
      { offset: 0, limit: 40 },
      { signal: expect.any(AbortSignal) },
    );

    await act(async () => {
      await result.current.fetchNextPage();
    });

    await waitFor(() => {
      expect(result.current.data?.pages).toHaveLength(2);
    });
    expect(listConversationPage).toHaveBeenCalledWith(
      { offset: 2, limit: 40 },
      { signal: expect.any(AbortSignal) },
    );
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
    expect(searchConversationPage).toHaveBeenCalledWith('hello', null, {
      signal: expect.any(AbortSignal),
    });
    expect(result.current.hasNextPage).toBe(true);

    await act(async () => {
      await result.current.fetchNextPage();
    });

    await waitFor(() => {
      expect(result.current.data?.pages).toHaveLength(2);
    });
    expect(searchConversationPage).toHaveBeenCalledWith('hello', 'next-cursor', {
      signal: expect.any(AbortSignal),
    });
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

  it('narrows onMutate cancellation to index, searches, and target detail without canceling projects or unrelated details', async () => {
    const cancelSpy = vi.spyOn(queryClient, 'cancelQueries');
    const { result } = renderHook(() => useConversationPatch(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync({ id: 'a', patch: { isStarred: true } });
    });

    const canceledKeys = cancelSpy.mock.calls.map(([filters]) => filters?.queryKey);
    expect(canceledKeys).toEqual([
      conversationKeys.index,
      conversationKeys.searches,
      conversationKeys.detail('a'),
    ]);
    expect(canceledKeys).not.toContainEqual(conversationKeys.all);
    expect(canceledKeys).not.toContainEqual(conversationKeys.projects);
    expect(canceledKeys).not.toContainEqual(conversationKeys.detail('b'));
  });

  it('keeps open detail cache on archive and skips invalidateQueries for rename, star, unstar, and archive', async () => {
    queryClient.setQueryData(conversationKeys.detail('a'), {
      id: 'a',
      title: 'Chat a',
      createTime: null,
      updateTime: null,
      messages: [],
    });
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useConversationPatch(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync({ id: 'a', patch: { title: 'Renamed A' } });
      await result.current.mutateAsync({ id: 'a', patch: { isStarred: true } });
      await result.current.mutateAsync({ id: 'a', patch: { isStarred: false } });
      await result.current.mutateAsync({ id: 'a', patch: { isArchived: true } });
    });

    expect(invalidateSpy).not.toHaveBeenCalled();
    expect(queryClient.getQueryData<{ title: string }>(conversationKeys.detail('a'))?.title).toBe(
      'Renamed A',
    );
  });

  it('invalidates only index and searches on successful unarchive (isArchived: false) and not projects or details', async () => {
    queryClient.setQueryData(conversationKeys.projects, [{ id: 'g-1', name: 'Project 1' }]);
    queryClient.setQueryData(conversationKeys.detail('a'), {
      id: 'a',
      title: 'Chat a',
      createTime: null,
      updateTime: null,
      messages: [],
    });
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useConversationPatch(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync({ id: 'archived-1', patch: { isArchived: false } });
    });

    const invalidatedKeys = invalidateSpy.mock.calls.map(([filters]) => filters?.queryKey);
    expect(invalidatedKeys).toEqual([conversationKeys.index, conversationKeys.searches]);
    expect(invalidatedKeys).not.toContainEqual(conversationKeys.projects);
    expect(invalidatedKeys).not.toContainEqual(conversationKeys.detail('a'));
    expect(invalidatedKeys).not.toContainEqual(conversationKeys.detail('archived-1'));

    // Failed unarchive does not invalidate list caches
    invalidateSpy.mockClear();
    vi.mocked(patchConversation).mockRejectedValueOnce(new Error('unarchive failed'));
    await expect(
      act(async () => {
        await result.current.mutateAsync({ id: 'archived-2', patch: { isArchived: false } });
      }),
    ).rejects.toThrow('unarchive failed');
    expect(invalidateSpy).not.toHaveBeenCalled();
  });
});

describe('query cancellation AbortSignal forwarding', () => {
  it('aborts in-flight listConversationPage, searchConversationPage, and listProjects requests on cancelQueries', async () => {
    queryClient.clear();
    let indexSignal: AbortSignal | undefined;
    let searchSignal: AbortSignal | undefined;
    let projectsSignal: AbortSignal | undefined;

    vi.mocked(listConversationPage).mockImplementationOnce(
      (_options, requestOptions) =>
        new Promise<ConversationPage>((_resolve, reject) => {
          indexSignal = requestOptions?.signal;
          indexSignal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted.', 'AbortError'));
          });
        }),
    );
    vi.mocked(searchConversationPage).mockImplementationOnce(
      (_query, _cursor, options) =>
        new Promise<ConversationPage>((_resolve, reject) => {
          searchSignal = options?.signal;
          searchSignal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted.', 'AbortError'));
          });
        }),
    );
    vi.mocked(listProjects).mockImplementationOnce(
      (options) =>
        new Promise((_resolve, reject) => {
          projectsSignal = options?.signal;
          projectsSignal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted.', 'AbortError'));
          });
        }),
    );

    renderHook(
      () => ({
        index: useConversationIndex(true),
        search: useConversationSearch('hello'),
        projects: useProjects(true),
      }),
      { wrapper },
    );

    await waitFor(() => {
      expect(indexSignal).toBeInstanceOf(AbortSignal);
      expect(searchSignal).toBeInstanceOf(AbortSignal);
      expect(projectsSignal).toBeInstanceOf(AbortSignal);
    });
    expect(indexSignal?.aborted).toBe(false);
    expect(searchSignal?.aborted).toBe(false);
    expect(projectsSignal?.aborted).toBe(false);

    await act(async () => {
      await queryClient.cancelQueries({ queryKey: conversationKeys.index });
      await queryClient.cancelQueries({ queryKey: conversationKeys.searches });
      await queryClient.cancelQueries({ queryKey: conversationKeys.projects });
    });

    expect(indexSignal?.aborted).toBe(true);
    expect(searchSignal?.aborted).toBe(true);
    expect(projectsSignal?.aborted).toBe(true);
    expect(queryClient.getQueryData(conversationKeys.projects)).toBeUndefined();
  });
});

describe('bulk actions and AI plans in-place cache updates without redundant GET refetches', () => {
  it('runs a 5-item bulk star, unstar, and archive with active observers, 5 PATCHes each, and 0 invalidations or GET refetches', async () => {
    const ids = ['c1', 'c2', 'c3', 'c4', 'c5'];
    queryClient.clear();
    vi.mocked(listConversationPage).mockResolvedValue(page(0, ids, 5));
    vi.mocked(searchConversationPage).mockResolvedValue(page(0, ids, 5));
    vi.mocked(listProjects).mockResolvedValue([{ id: 'g-1', name: 'Launch' }]);
    vi.mocked(getConversation).mockResolvedValue({
      id: 'c1',
      title: 'Chat c1',
      createTime: null,
      updateTime: null,
      messages: [],
    });

    const { result } = renderHook(
      () => {
        const index = useConversationIndex(true);
        const search = useConversationSearch('chat');
        const projects = useProjects(true);
        const detail = useConversationDetail('c1', true);
        const patch = useConversationPatch();
        const bulk = useBulkConversationActions({
          enabled: true,
          exitOnComplete: false,
          patchConversation: (input) => patch.mutateAsync(input),
          deleteConversation: vi.fn(async () => {}),
        });
        return { index, search, projects, detail, bulk };
      },
      { wrapper },
    );

    await waitFor(() => {
      expect(result.current.index.isSuccess).toBe(true);
      expect(result.current.search.isSuccess).toBe(true);
      expect(result.current.projects.isSuccess).toBe(true);
      expect(result.current.detail.isSuccess).toBe(true);
    });

    // Clear initial mount GET counts
    vi.mocked(listConversationPage).mockClear();
    vi.mocked(searchConversationPage).mockClear();
    vi.mocked(listProjects).mockClear();
    vi.mocked(getConversation).mockClear();
    vi.mocked(patchConversation).mockClear();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    // 5-item bulk star
    act(() => {
      result.current.bulk.toggleSelectMode();
      for (const id of ids) result.current.bulk.toggleSelected(id, true);
    });
    act(() => {
      result.current.bulk.bulkStar(true);
    });
    await waitFor(() => {
      expect(result.current.bulk.bulkBusy).toBe(false);
      expect(patchConversation).toHaveBeenCalledTimes(5);
    });
    expect(invalidateSpy).not.toHaveBeenCalled();
    expect(listConversationPage).not.toHaveBeenCalled();
    expect(searchConversationPage).not.toHaveBeenCalled();
    expect(listProjects).not.toHaveBeenCalled();
    expect(getConversation).not.toHaveBeenCalled();
    expect(
      result.current.index.data?.pages[0]?.items.every((item) => item.isStarred === true),
    ).toBe(true);

    // 5-item bulk unstar
    vi.mocked(patchConversation).mockClear();
    act(() => {
      for (const id of ids) result.current.bulk.toggleSelected(id, true);
    });
    act(() => {
      result.current.bulk.bulkStar(false);
    });
    await waitFor(() => {
      expect(result.current.bulk.bulkBusy).toBe(false);
      expect(patchConversation).toHaveBeenCalledTimes(5);
    });
    expect(invalidateSpy).not.toHaveBeenCalled();
    expect(listConversationPage).not.toHaveBeenCalled();
    expect(searchConversationPage).not.toHaveBeenCalled();
    expect(listProjects).not.toHaveBeenCalled();
    expect(getConversation).not.toHaveBeenCalled();
    expect(
      result.current.index.data?.pages[0]?.items.every((item) => item.isStarred === false),
    ).toBe(true);

    // 5-item bulk archive
    vi.mocked(patchConversation).mockClear();
    act(() => {
      for (const id of ids) result.current.bulk.toggleSelected(id, true);
    });
    act(() => {
      result.current.bulk.bulkArchive();
    });
    await waitFor(() => {
      expect(result.current.bulk.bulkBusy).toBe(false);
      expect(patchConversation).toHaveBeenCalledTimes(5);
    });
    expect(invalidateSpy).not.toHaveBeenCalled();
    expect(listConversationPage).not.toHaveBeenCalled();
    expect(searchConversationPage).not.toHaveBeenCalled();
    expect(listProjects).not.toHaveBeenCalled();
    expect(getConversation).not.toHaveBeenCalled();
    expect(result.current.index.data?.pages[0]?.items).toEqual([]);
    expect(result.current.detail.data?.id).toBe('c1');
  });

  it('runs a 5-item Session AI plan (rename, star, archive) with 5 PATCHes and 0 invalidations or GET refetches', async () => {
    const ids = ['c1', 'c2', 'c3', 'c4', 'c5'];
    queryClient.clear();
    const initialPage = page(0, ids, 5);
    vi.mocked(listConversationPage).mockResolvedValue(initialPage);
    vi.mocked(searchConversationPage).mockResolvedValue(initialPage);
    vi.mocked(listProjects).mockResolvedValue([{ id: 'g-1', name: 'Launch' }]);
    vi.mocked(getConversation).mockResolvedValue({
      id: 'c1',
      title: 'Chat c1',
      createTime: null,
      updateTime: null,
      messages: [],
    });

    const { result } = renderHook(
      () => ({
        index: useConversationIndex(true),
        search: useConversationSearch('chat'),
        projects: useProjects(true),
        detail: useConversationDetail('c1', true),
        patch: useConversationPatch(),
      }),
      { wrapper },
    );

    await waitFor(() => {
      expect(result.current.index.isSuccess).toBe(true);
      expect(result.current.search.isSuccess).toBe(true);
      expect(result.current.projects.isSuccess).toBe(true);
      expect(result.current.detail.isSuccess).toBe(true);
    });

    vi.mocked(listConversationPage).mockClear();
    vi.mocked(searchConversationPage).mockClear();
    vi.mocked(listProjects).mockClear();
    vi.mocked(getConversation).mockClear();
    vi.mocked(patchConversation).mockClear();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    const db = createDefaultDb(1000);
    const turn: SessionAiTurn = {
      id: 'turn-1',
      role: 'assistant',
      content: 'Plan ready',
      actions: [
        { type: 'rename_conversation', conversationId: 'c1', title: 'Renamed c1' },
        { type: 'star_conversations', conversationIds: ['c2', 'c3'], starred: true },
        { type: 'archive_conversations', conversationIds: ['c4', 'c5'], archived: true },
      ],
    };

    const outcome = await act(async () =>
      applyTurnActions(
        {
          turn,
          checked: { 0: true, 1: true, 2: true },
          confirmDeleteTurn: null,
          conversations: initialPage.items,
        },
        {
          getDb: () => db,
          dispatch: vi.fn(async () => db),
          onPatchConversation: async (id, patchBody) => {
            await result.current.patch.mutateAsync({ id, patch: patchBody });
          },
          onDeleteConversation: vi.fn(async () => {}),
        },
      ),
    );

    expect(outcome.status).toBe('applied');
    expect(patchConversation).toHaveBeenCalledTimes(5);
    expect(invalidateSpy).not.toHaveBeenCalled();
    expect(listConversationPage).not.toHaveBeenCalled();
    expect(searchConversationPage).not.toHaveBeenCalled();
    expect(listProjects).not.toHaveBeenCalled();
    expect(getConversation).not.toHaveBeenCalled();

    await waitFor(() => {
      const updatedItems = result.current.index.data?.pages[0]?.items ?? [];
      expect(updatedItems.map((item) => item.id)).toEqual(['c1', 'c2', 'c3']);
      expect(updatedItems[0]?.title).toBe('Renamed c1');
      expect(updatedItems[1]?.isStarred).toBe(true);
      expect(updatedItems[2]?.isStarred).toBe(true);
      expect(result.current.detail.data?.title).toBe('Renamed c1');
    });
  });

  it('rolls back failed item cache update and preserves HTTP 429 pause and resume in a bulk run', async () => {
    const ids = ['c1', 'c2', 'c3'];
    queryClient.setQueryData(conversationKeys.index, {
      pages: [page(0, ids, 3)],
      pageParams: [0],
    });
    queryClient.setQueryData(conversationKeys.search('hello'), {
      pages: [page(0, ids, 3)],
      pageParams: [0],
    });

    let rateLimitC2 = true;
    vi.mocked(patchConversation).mockImplementation(async (id) => {
      if (id === 'c2' && rateLimitC2) {
        rateLimitC2 = false;
        throw new ChatGptApiError(429, 'Too Many Requests');
      }
    });

    const { result } = renderHook(
      () => {
        const patch = useConversationPatch();
        const bulk = useBulkConversationActions({
          enabled: true,
          exitOnComplete: false,
          patchConversation: (input) => patch.mutateAsync(input),
          deleteConversation: vi.fn(async () => {}),
        });
        return { bulk };
      },
      { wrapper },
    );

    act(() => {
      result.current.bulk.toggleSelectMode();
      for (const id of ids) result.current.bulk.toggleSelected(id, true);
    });
    act(() => {
      result.current.bulk.bulkStar(true);
    });

    await waitFor(() => {
      expect(result.current.bulk.bulkProgress?.status).toBe('paused');
      expect(result.current.bulk.bulkProgress?.pausedReason).toBe('rate_limit');
    });

    // c1 succeeded and stays starred; c2 failed with 429 and rolled back to unstarred
    const pausedIndex = queryClient.getQueryData<{ pages: ConversationPage[] }>(
      conversationKeys.index,
    )!;
    expect(pausedIndex.pages[0]!.items.map((item) => [item.id, item.isStarred])).toEqual([
      ['c1', true],
      ['c2', false],
      ['c3', false],
    ]);

    act(() => {
      result.current.bulk.resumeBulk();
    });

    await waitFor(() => {
      expect(result.current.bulk.bulkProgress).toBeNull();
      expect(result.current.bulk.bulkBusy).toBe(false);
    });

    const finalIndex = queryClient.getQueryData<{ pages: ConversationPage[] }>(
      conversationKeys.index,
    )!;
    expect(finalIndex.pages[0]!.items.map((item) => [item.id, item.isStarred])).toEqual([
      ['c1', true],
      ['c2', true],
      ['c3', true],
    ]);
  });
});
