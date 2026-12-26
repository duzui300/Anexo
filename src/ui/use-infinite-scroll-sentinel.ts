import { useEffect, useRef, type RefObject } from 'react';

export interface UseInfiniteScrollSentinelOptions {
  enabled: boolean;
  onLoadMore: () => void;
  busy?: boolean;
  triggerKey?: unknown;
  rootMargin?: string;
}

export function useInfiniteScrollSentinel<T extends Element = HTMLDivElement>({
  enabled,
  onLoadMore,
  busy = false,
  triggerKey,
  rootMargin = '240px',
}: UseInfiniteScrollSentinelOptions): RefObject<T | null> {
  const sentinelRef = useRef<T | null>(null);
  const onLoadMoreRef = useRef(onLoadMore);
  const busyRef = useRef(busy);
  const isIntersectingRef = useRef(false);

  onLoadMoreRef.current = onLoadMore;
  busyRef.current = busy;

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !enabled || typeof IntersectionObserver === 'undefined') {
      isIntersectingRef.current = false;
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const intersecting = entries.some((entry) => entry.isIntersecting);
        isIntersectingRef.current = intersecting;
        if (intersecting && !busyRef.current) onLoadMoreRef.current();
      },
      { rootMargin },
    );
    observer.observe(node);
    return () => {
      isIntersectingRef.current = false;
      observer.disconnect();
    };
  }, [enabled, rootMargin]);

  useEffect(() => {
    if (!enabled || busy || !isIntersectingRef.current) return;
    onLoadMoreRef.current();
  }, [enabled, busy, triggerKey]);

  return sentinelRef;
}
