import { useMemo } from 'react';
import { mergeConversationSummaries } from '@/domain/conversation-list';
import type { ConversationSummary } from '@/types/chatgpt';
import { conversationItems, useConversationIndex, useConversationSearch } from './hooks';
import { useDebouncedValue } from './use-debounced-value';

export type ConversationFeedDebounceMode = 'immediate' | 'settled';

export interface UseConversationFeedOptions {
  query: string;
  enabled?: boolean;
  debounceMs?: number;
  debounceMode?: ConversationFeedDebounceMode;
}

export interface ConversationFeedResult {
  items: ConversationSummary[];
  sourceItems: ConversationSummary[];
  total: number | null;
  searchTotal: number | null;
  immediateQuery: string;
  debouncedQuery: string;
  pending: boolean;
  loading: boolean;
  isSearching: boolean;
  error: unknown;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  loadMore: () => void;
  retry: () => void;
}

export function useConversationFeed({
  query,
  enabled = true,
  debounceMs = 220,
  debounceMode = 'settled',
}: UseConversationFeedOptions): ConversationFeedResult {
  const immediateQuery = query.trim();
  const debouncedQuery = useDebouncedValue(immediateQuery, debounceMs);

  const index = useConversationIndex(enabled);
  const items = useMemo(() => conversationItems(index.data), [index.data]);
  const total = index.data?.pages[0]?.total ?? null;

  const serverSearch = useConversationSearch(enabled ? debouncedQuery : '');
  const searchItems = useMemo(() => conversationItems(serverSearch.data), [serverSearch.data]);
  const searchTotal = serverSearch.data?.pages[0]?.total ?? null;

  const pending = debounceMode === 'immediate' ? immediateQuery !== debouncedQuery : false;
  const needle = (pending ? immediateQuery : debouncedQuery).toLowerCase();

  const localMatches = useMemo(() => {
    if (!needle) return items;
    return items.filter((conversation) => conversation.title.toLowerCase().includes(needle));
  }, [items, needle]);

  const sourceItems = useMemo(() => {
    if (!needle) return items;
    // While the debounce settles in immediate mode, show local title matches
    // immediately. Once settled, server results can match message content, so
    // keep them without title-filtering.
    if (pending) return localMatches;
    return mergeConversationSummaries(searchItems, localMatches);
  }, [items, localMatches, needle, pending, searchItems]);

  const hasSettledQuery = debouncedQuery.length > 0;
  const loading = pending || (hasSettledQuery ? serverSearch.isPending : index.isPending);
  const error = hasSettledQuery ? serverSearch.error : index.error;
  const hasNextPage = hasSettledQuery ? serverSearch.hasNextPage : index.hasNextPage;
  const isFetchingNextPage = hasSettledQuery
    ? serverSearch.isFetchingNextPage
    : index.isFetchingNextPage;
  const isSearching = serverSearch.isFetching && hasSettledQuery;

  const loadMore = () => {
    if (hasSettledQuery) void serverSearch.fetchNextPage();
    else void index.fetchNextPage();
  };

  const retry = () => {
    if (hasSettledQuery) void serverSearch.refetch();
    else void index.refetch();
  };

  return {
    items,
    sourceItems,
    total,
    searchTotal,
    immediateQuery,
    debouncedQuery,
    pending,
    loading,
    isSearching,
    error,
    hasNextPage,
    isFetchingNextPage,
    loadMore,
    retry,
  };
}
