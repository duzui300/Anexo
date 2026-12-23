import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useInfiniteScrollSentinel } from '@/ui/use-infinite-scroll-sentinel';

interface MockObserverRecord {
  callback: IntersectionObserverCallback;
  options: IntersectionObserverInit | undefined;
  observed: Element[];
  disconnect: ReturnType<typeof vi.fn<() => void>>;
}

const records: MockObserverRecord[] = [];
const originalIntersectionObserver = globalThis.IntersectionObserver;

class MockIntersectionObserver implements IntersectionObserver {
  readonly root: Element | Document | null = null;
  readonly rootMargin: string;
  readonly thresholds: ReadonlyArray<number> = [];
  private readonly record: MockObserverRecord;

  constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
    this.rootMargin = options?.rootMargin ?? '';
    this.record = {
      callback,
      options,
      observed: [],
      disconnect: vi.fn(),
    };
    records.push(this.record);
  }

  observe(target: Element) {
    this.record.observed.push(target);
  }

  unobserve() {}

  disconnect() {
    this.record.disconnect();
  }

  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
}

function Harness({
  enabled,
  onLoadMore,
  rootMargin,
}: {
  enabled: boolean;
  onLoadMore: () => void;
  rootMargin?: string;
}) {
  const ref = useInfiniteScrollSentinel({ enabled, onLoadMore, rootMargin });
  return enabled ? <div ref={ref} data-testid="sentinel" /> : null;
}

beforeEach(() => {
  records.length = 0;
  globalThis.IntersectionObserver = MockIntersectionObserver;
});

afterEach(() => {
  cleanup();
  globalThis.IntersectionObserver = originalIntersectionObserver;
});

describe('useInfiniteScrollSentinel', () => {
  it('observes sentinel with default 240px rootMargin and fires onLoadMore on intersection', () => {
    const onLoadMore = vi.fn();
    const { getByTestId } = render(<Harness enabled onLoadMore={onLoadMore} />);

    expect(records).toHaveLength(1);
    expect(records[0]!.options).toEqual({ rootMargin: '240px' });
    expect(records[0]!.observed).toEqual([getByTestId('sentinel')]);

    records[0]!.callback(
      [{ isIntersecting: false } as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );
    expect(onLoadMore).not.toHaveBeenCalled();

    records[0]!.callback(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it('always invokes the latest onLoadMore callback without recreating the observer', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(<Harness enabled onLoadMore={first} />);

    rerender(<Harness enabled onLoadMore={second} />);
    expect(records).toHaveLength(1);

    records[0]!.callback(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('does not observe when disabled and disconnects when disabled or unmounted', () => {
    const onLoadMore = vi.fn();
    const { rerender, unmount } = render(<Harness enabled={false} onLoadMore={onLoadMore} />);
    expect(records).toHaveLength(0);

    rerender(<Harness enabled onLoadMore={onLoadMore} rootMargin="120px" />);
    expect(records).toHaveLength(1);
    expect(records[0]!.options).toEqual({ rootMargin: '120px' });

    rerender(<Harness enabled={false} onLoadMore={onLoadMore} rootMargin="120px" />);
    expect(records[0]!.disconnect).toHaveBeenCalledTimes(1);

    rerender(<Harness enabled onLoadMore={onLoadMore} />);
    expect(records).toHaveLength(2);
    unmount();
    expect(records[1]!.disconnect).toHaveBeenCalledTimes(1);
  });
});
