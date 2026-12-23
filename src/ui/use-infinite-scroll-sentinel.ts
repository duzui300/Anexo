import { useEffect, useRef, type RefObject } from 'react';

export interface UseInfiniteScrollSentinelOptions {
  enabled: boolean;
  onLoadMore: () => void;
  rootMargin?: string;
}

export function useInfiniteScrollSentinel<T extends Element = HTMLDivElement>({
  enabled,
  onLoadMore,
  rootMargin = '240px',
}: UseInfiniteScrollSentinelOptions): RefObject<T | null> {
  const sentinelRef = useRef<T | null>(null);
  const onLoadMoreRef = useRef(onLoadMore);
  onLoadMoreRef.current = onLoadMore;

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !enabled) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) onLoadMoreRef.current();
      },
      { rootMargin },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [enabled, rootMargin]);

  return sentinelRef;
}
