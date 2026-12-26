import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationSummary } from '@/types/chatgpt';
import { useConversationFeed } from '@/features/conversations/use-conversation-feed';

function summary(id: string, title: string, updateTime = 100): ConversationSummary {
  return {
    id,
    title,
    createTime: 1,
    updateTime,
    isArchived: false,
    isStarred: false,
    gizmoId: null,
  };
}

const mocks = vi.hoisted(() => ({
  indexState: {
    data: undefined as
      { pages: { items: ConversationSummary[]; total: number | null }[] } | undefined,
    isPending: false,
    error: null as unknown,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
  },
  searchState: {
    data: undefined as
      { pages: { items: ConversationSummary[]; total: number | null }[] } | undefined,
    isPending: false,
    error: null as unknown,
    hasNextPage: false,
    isFetchingNextPage: false,
    isFetching: false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
  },
  indexEnabledCalls: [] as boolean[],
  searchQueryCalls: [] as string[],
}));

vi.mock('@/features/conversations/hooks', () => ({
  conversationItems: (data: { pages?: { items?: ConversationSummary[] }[] } | undefined) =>
    data?.pages?.flatMap((page) => page.items ?? []) ?? [],
  useConversationIndex: (enabled: boolean) => {
    mocks.indexEnabledCalls.push(enabled);
    return mocks.indexState;
  },
  useConversationSearch: (query: string) => {
    mocks.searchQueryCalls.push(query);
    return mocks.searchState;
  },
}));

beforeEach(() => {
  vi.useFakeTimers();
  mocks.indexEnabledCalls = [];
  mocks.searchQueryCalls = [];
  mocks.indexState = {
    data: {
      pages: [
        {
          items: [summary('c1', 'Alpha planning', 300), summary('c2', 'Beta notes', 200)],
          total: 2,
        },
      ],
    },
    isPending: false,
    error: null,
    hasNextPage: true,
    isFetchingNextPage: false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
  };
  mocks.searchState = {
    data: {
      pages: [
        {
          items: [summary('c3', 'Content match', 250)],
          total: 1,
        },
      ],
    },
    isPending: false,
    error: null,
    hasNextPage: false,
    isFetchingNextPage: false,
    isFetching: false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
  };
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useConversationFeed', () => {
  it('tracks pending state and filters locally immediately in immediate mode before merging settled search results', () => {
    const { result, rerender } = renderHook(
      ({ query }: { query: string }) =>
        useConversationFeed({ query, enabled: true, debounceMode: 'immediate' }),
      { initialProps: { query: '' } },
    );

    expect(result.current.pending).toBe(false);
    expect(result.current.sourceItems.map((c) => c.id)).toEqual(['c1', 'c2']);
    expect(result.current.total).toBe(2);

    rerender({ query: '  alpha ' });
    expect(result.current.immediateQuery).toBe('alpha');
    expect(result.current.debouncedQuery).toBe('');
    expect(result.current.pending).toBe(true);
    expect(result.current.loading).toBe(true);
    expect(result.current.sourceItems.map((c) => c.id)).toEqual(['c1']);

    act(() => {
      vi.advanceTimersByTime(220);
    });

    expect(result.current.debouncedQuery).toBe('alpha');
    expect(result.current.pending).toBe(false);
    expect(result.current.loading).toBe(false);
    expect(result.current.sourceItems.map((c) => c.id)).toEqual(['c3', 'c1']);
    expect(result.current.searchTotal).toBe(1);
  });

  it('does not track pending state in settled mode and gates queries when disabled', () => {
    const { result, rerender } = renderHook(
      ({ query, enabled }: { query: string; enabled: boolean }) =>
        useConversationFeed({ query, enabled, debounceMode: 'settled' }),
      { initialProps: { query: '', enabled: false } },
    );

    expect(mocks.indexEnabledCalls.at(-1)).toBe(false);
    expect(mocks.searchQueryCalls.at(-1)).toBe('');

    rerender({ query: 'beta', enabled: true });
    expect(result.current.pending).toBe(false);
    expect(result.current.loading).toBe(false);
    expect(result.current.sourceItems.map((c) => c.id)).toEqual(['c1', 'c2']);

    act(() => {
      vi.advanceTimersByTime(220);
    });

    expect(mocks.searchQueryCalls.at(-1)).toBe('beta');
    expect(result.current.debouncedQuery).toBe('beta');
    expect(result.current.sourceItems.map((c) => c.id)).toEqual(['c3', 'c2']);
  });

  it('switches loading, error, pagination, loadMore, and retry between index and server search', () => {
    const indexError = new Error('index failed');
    const searchError = new Error('search failed');
    mocks.indexState.error = indexError;
    mocks.indexState.hasNextPage = true;
    mocks.searchState.error = searchError;
    mocks.searchState.hasNextPage = true;
    mocks.searchState.isFetching = true;

    const { result, rerender } = renderHook(
      ({ query }: { query: string }) =>
        useConversationFeed({ query, enabled: true, debounceMode: 'immediate' }),
      { initialProps: { query: '' } },
    );

    expect(result.current.error).toBe(indexError);
    expect(result.current.isSearching).toBe(false);
    result.current.loadMore();
    result.current.retry();
    expect(mocks.indexState.fetchNextPage).toHaveBeenCalledTimes(1);
    expect(mocks.indexState.refetch).toHaveBeenCalledTimes(1);

    rerender({ query: 'notes' });
    act(() => {
      vi.advanceTimersByTime(220);
    });

    expect(result.current.error).toBe(searchError);
    expect(result.current.isSearching).toBe(true);
    result.current.loadMore();
    result.current.retry();
    expect(mocks.searchState.fetchNextPage).toHaveBeenCalledTimes(1);
    expect(mocks.searchState.refetch).toHaveBeenCalledTimes(1);
  });

  it('uses the newest loaded page total and never reports less than loaded items', () => {
    const { result, rerender } = renderHook(
      ({ query }: { query: string }) =>
        useConversationFeed({ query, enabled: true, debounceMode: 'immediate' }),
      { initialProps: { query: '' } },
    );

    // A stale first-page total is replaced once a later page reports the real total.
    mocks.indexState.data = {
      pages: [
        { items: [summary('c1', 'Alpha')], total: 41 },
        { items: [summary('c2', 'Beta')], total: 236 },
      ],
    };
    rerender({ query: '' });
    expect(result.current.total).toBe(236);

    // Even if every page reports a total smaller than the loaded set, the count tracks loaded items.
    mocks.indexState.data = {
      pages: [
        { items: [summary('c1', 'Alpha')], total: 1 },
        { items: [summary('c2', 'Beta')], total: 1 },
      ],
    };
    rerender({ query: '' });
    expect(result.current.total).toBe(2);

    // Null totals stay null rather than inventing a total.
    mocks.indexState.data = {
      pages: [{ items: [summary('c1', 'Alpha')], total: null }],
    };
    rerender({ query: '' });
    expect(result.current.total).toBeNull();

    // Search totals follow the same rule: newest non-null total, clamped to loaded search items.
    mocks.searchState.data = {
      pages: [
        { items: [summary('c3', 'Gamma')], total: 10 },
        { items: [summary('c4', 'Delta')], total: null },
      ],
    };
    rerender({ query: 'gamma' });
    act(() => {
      vi.advanceTimersByTime(220);
    });
    expect(result.current.searchTotal).toBe(10);
  });
});
