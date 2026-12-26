import { useCallback, useEffect, useRef, useState } from 'react';

export const DEFAULT_MAX_AUTO_PAGES_PER_BURST = 5;

export interface UseBoundedAutoPaginationOptions {
  enabled: boolean;
  hasFilter: boolean;
  matchCount: number;
  loadedCount: number;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  loading: boolean;
  error: unknown;
  resetKey: string;
  onLoadMore: () => void;
  onRetry: () => void;
  maxPagesPerBurst?: number;
  minMatches?: number;
}

export interface BoundedAutoPaginationResult {
  sentinelEnabled: boolean;
  autoPaused: boolean;
  autoPagesLoaded: number;
  onSentinelLoadMore: () => void;
  loadMoreManual: () => void;
  retryManual: () => void;
}

export function useBoundedAutoPagination({
  enabled,
  hasFilter,
  matchCount,
  loadedCount,
  hasNextPage,
  isFetchingNextPage,
  loading,
  error,
  resetKey,
  onLoadMore,
  onRetry,
  maxPagesPerBurst = DEFAULT_MAX_AUTO_PAGES_PER_BURST,
  minMatches = 1,
}: UseBoundedAutoPaginationOptions): BoundedAutoPaginationResult {
  const [burst, setBurst] = useState<{ key: string; pages: number }>({ key: resetKey, pages: 0 });
  const autoPagesLoaded = burst.key === resetKey ? burst.pages : 0;

  const awaitingFetchRef = useRef(false);
  const prevResetKeyRef = useRef(resetKey);
  const prevLoadedCountRef = useRef(loadedCount);
  const prevFetchingRef = useRef(isFetchingNextPage);

  if (prevResetKeyRef.current !== resetKey) {
    prevResetKeyRef.current = resetKey;
    awaitingFetchRef.current = false;
  }
  if (
    loadedCount !== prevLoadedCountRef.current ||
    (prevFetchingRef.current && !isFetchingNextPage) ||
    Boolean(error)
  ) {
    awaitingFetchRef.current = false;
  }
  prevLoadedCountRef.current = loadedCount;
  prevFetchingRef.current = isFetchingNextPage;

  const hasError = Boolean(error);
  const autoPaused = hasNextPage && !hasError && autoPagesLoaded >= maxPagesPerBurst;
  const sentinelEnabled =
    enabled && hasNextPage && !loading && !hasError && autoPagesLoaded < maxPagesPerBurst;

  const onLoadMoreRef = useRef(onLoadMore);
  const onRetryRef = useRef(onRetry);
  onLoadMoreRef.current = onLoadMore;
  onRetryRef.current = onRetry;

  const requestAutoLoad = useCallback(() => {
    if (
      !enabled ||
      !hasNextPage ||
      loading ||
      isFetchingNextPage ||
      hasError ||
      autoPagesLoaded >= maxPagesPerBurst ||
      awaitingFetchRef.current
    ) {
      return;
    }
    awaitingFetchRef.current = true;
    setBurst((current) => ({
      key: resetKey,
      pages: (current.key === resetKey ? current.pages : 0) + 1,
    }));
    onLoadMoreRef.current();
  }, [
    autoPagesLoaded,
    enabled,
    hasError,
    hasNextPage,
    isFetchingNextPage,
    loading,
    maxPagesPerBurst,
    resetKey,
  ]);

  useEffect(() => {
    if (!hasFilter || matchCount >= minMatches) return;
    requestAutoLoad();
  }, [hasFilter, matchCount, minMatches, loadedCount, requestAutoLoad]);

  const loadMoreManual = useCallback(() => {
    if (!hasNextPage || isFetchingNextPage) return;
    awaitingFetchRef.current = true;
    setBurst({ key: resetKey, pages: 0 });
    onLoadMoreRef.current();
  }, [hasNextPage, isFetchingNextPage, resetKey]);

  const retryManual = useCallback(() => {
    awaitingFetchRef.current = false;
    setBurst({ key: resetKey, pages: 0 });
    onRetryRef.current();
  }, [resetKey]);

  return {
    sentinelEnabled,
    autoPaused,
    autoPagesLoaded,
    onSentinelLoadMore: requestAutoLoad,
    loadMoreManual,
    retryManual,
  };
}
