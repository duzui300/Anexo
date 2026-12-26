import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useActiveTurn, type ActiveTurnItem } from '@/app/rail/use-active-turn';

const mocks = vi.hoisted(() => ({
  scroller: null as HTMLElement | null,
}));

vi.mock('@/chatgpt/selectors', async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  return {
    ...original,
    findThreadScrollContainer: () => mocks.scroller,
  };
});

interface MockIOInstance {
  callback: IntersectionObserverCallback;
  options?: IntersectionObserverInit;
  observed: Set<Element>;
  observe: ReturnType<typeof vi.fn>;
  unobserve: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  trigger: (entries: Partial<IntersectionObserverEntry>[]) => void;
}

interface MockMOInstance {
  callback: MutationCallback;
  target: Node | null;
  observe: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  trigger: () => void;
}

const ioInstances: MockIOInstance[] = [];
const moInstances: MockMOInstance[] = [];

class FakeIntersectionObserver {
  callback: IntersectionObserverCallback;
  options?: IntersectionObserverInit;
  observed = new Set<Element>();
  observe = vi.fn((el: Element) => {
    this.observed.add(el);
  });
  unobserve = vi.fn((el: Element) => {
    this.observed.delete(el);
  });
  disconnect = vi.fn(() => {
    this.observed.clear();
  });

  constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
    this.callback = callback;
    this.options = options;
    ioInstances.push(this);
  }

  trigger(entries: Partial<IntersectionObserverEntry>[]) {
    this.callback(entries as IntersectionObserverEntry[], this as unknown as IntersectionObserver);
  }
}

class FakeMutationObserver {
  callback: MutationCallback;
  target: Node | null = null;
  observe = vi.fn((target: Node) => {
    this.target = target;
  });
  disconnect = vi.fn();

  constructor(callback: MutationCallback) {
    this.callback = callback;
    moInstances.push(this);
  }

  trigger() {
    this.callback([], this as unknown as MutationObserver);
  }
}

function makeRect(top: number, height: number, width = 600): DOMRect {
  return {
    x: 0,
    y: top,
    top,
    bottom: top + height,
    left: 0,
    right: width,
    width,
    height,
    toJSON: () => ({}),
  };
}

function makeScroller(height = 1000): HTMLElement {
  const scroller = document.createElement('div');
  scroller.getBoundingClientRect = () => makeRect(0, height);
  document.body.append(scroller);
  return scroller;
}

function appendMessageNode(
  scroller: HTMLElement,
  id: string,
  rect: DOMRect | null = makeRect(0, 0, 0),
): HTMLElement {
  const node = document.createElement('div');
  node.dataset.messageId = id;
  if (rect) {
    node.getBoundingClientRect = () => rect;
  }
  scroller.append(node);
  return node;
}

const originalIO = globalThis.IntersectionObserver;
const originalMO = globalThis.MutationObserver;
const originalRAF = globalThis.requestAnimationFrame;
const originalCAF = globalThis.cancelAnimationFrame;

let rafCallbacks: Map<number, FrameRequestCallback>;
let nextRafId = 1;

function installFakeRaf() {
  rafCallbacks = new Map();
  nextRafId = 1;
  globalThis.requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => {
    const id = nextRafId++;
    rafCallbacks.set(id, cb);
    return id;
  });
  globalThis.cancelAnimationFrame = vi.fn((id: number) => {
    rafCallbacks.delete(id);
  });
}

function flushRaf() {
  const pending = Array.from(rafCallbacks.entries());
  rafCallbacks.clear();
  for (const [, cb] of pending) {
    cb(performance.now());
  }
}

const TURNS: ActiveTurnItem[] = [
  { index: 0, message: { id: 'm0' } },
  { index: 1, message: { id: 'm1' } },
  { index: 2, message: { id: 'm2' } },
];

beforeEach(() => {
  vi.useFakeTimers();
  ioInstances.length = 0;
  moInstances.length = 0;
  mocks.scroller = null;
  document.body.innerHTML = '';
  globalThis.IntersectionObserver =
    FakeIntersectionObserver as unknown as typeof IntersectionObserver;
  globalThis.MutationObserver = FakeMutationObserver as unknown as typeof MutationObserver;
  installFakeRaf();
});

afterEach(() => {
  vi.useRealTimers();
  globalThis.IntersectionObserver = originalIO;
  globalThis.MutationObserver = originalMO;
  globalThis.requestAnimationFrame = originalRAF;
  globalThis.cancelAnimationFrame = originalCAF;
  document.body.innerHTML = '';
});

describe('useActiveTurn', () => {
  it('picks primary turn using band distance, top distance, and ratio tie-breakers, and skips out-of-bounds or disconnected nodes', () => {
    // Scroller height 1000 => upper reading bandTop = 200
    const scroller = makeScroller(1000);
    mocks.scroller = scroller;
    const n0 = appendMessageNode(scroller, 'm0', makeRect(-200, 100)); // out-of-bounds above root (bottom = -100 <= 0)
    const n1 = appendMessageNode(scroller, 'm1', makeRect(100, 300)); // spans band 200 (bandDist=0, topDist=100)
    const n2 = appendMessageNode(scroller, 'm2', makeRect(180, 120)); // spans band 200 (bandDist=0, topDist=20) -> wins topDist

    const { result } = renderHook(() => useActiveTurn('conv-1', TURNS));
    expect(ioInstances).toHaveLength(1);
    const io = ioInstances[0]!;
    expect(io.observe).toHaveBeenCalledTimes(3);

    // Out-of-bounds node alone produces null (activeTurnIndex remains null)
    act(() => {
      io.trigger([{ target: n0, isIntersecting: true, intersectionRatio: 0.5 }]);
      flushRaf();
    });
    expect(result.current.activeTurnIndex).toBeNull();

    // n1 and n2 both span bandTop (200); n2 has closer topDistance (20 vs 100)
    act(() => {
      io.trigger([
        { target: n1, isIntersecting: true, intersectionRatio: 0.8 },
        { target: n2, isIntersecting: true, intersectionRatio: 0.5 },
      ]);
      flushRaf();
    });
    expect(result.current.activeTurnIndex).toBe(2);

    // Ratio tie-breaker: make n1 and n2 have identical top (150) so bandDist=0 and topDist=50,
    // but n1 has higher visible ratio (height 200 fully visible => ratio 1) than n2 (height 2000 => ratio 0.425)
    n1.getBoundingClientRect = () => makeRect(150, 200);
    n2.getBoundingClientRect = () => makeRect(150, 2000);
    act(() => {
      scroller.dispatchEvent(new Event('scroll'));
      flushRaf();
    });
    expect(result.current.activeTurnIndex).toBe(1);

    // Remove n1 from intersecting => n2 becomes active
    act(() => {
      io.trigger([{ target: n1, isIntersecting: false, intersectionRatio: 0 }]);
      flushRaf();
    });
    expect(result.current.activeTurnIndex).toBe(2);

    // Disconnect n2 while still in intersecting map => ignored on next scroll
    n2.remove();
    act(() => {
      scroller.dispatchEvent(new Event('scroll'));
      flushRaf();
    });
    expect(result.current.activeTurnIndex).toBe(2);
  });

  it('falls back to entry.boundingClientRect, entry.rootBounds, and entry.intersectionRatio when live rects are unmeasured', () => {
    const scroller = document.createElement('div');
    scroller.getBoundingClientRect = () => makeRect(0, 0, 0); // unmeasured scroller
    document.body.append(scroller);
    mocks.scroller = scroller;

    const n0 = appendMessageNode(scroller, 'm0', makeRect(0, 0, 0)); // unmeasured element
    const n1 = appendMessageNode(scroller, 'm1', makeRect(0, 0, 0));

    const { result } = renderHook(() => useActiveTurn('conv-unmeasured', TURNS.slice(0, 2)));
    const io = ioInstances[0]!;

    act(() => {
      io.trigger([
        {
          target: n0,
          isIntersecting: true,
          boundingClientRect: makeRect(500, 100),
          rootBounds: makeRect(0, 1000),
          intersectionRatio: 0.4,
        },
        {
          target: n1,
          isIntersecting: true,
          boundingClientRect: makeRect(190, 100),
          rootBounds: makeRect(0, 1000),
          intersectionRatio: 0.9,
        },
      ]);
      flushRaf();
    });

    expect(result.current.activeTurnIndex).toBe(1);
  });

  it('manages notifyJumpStart, notifyJumpEnd settle timers, superseded jumps, and not_found restore', () => {
    const scroller = makeScroller(1000);
    mocks.scroller = scroller;
    const n0 = appendMessageNode(scroller, 'm0', makeRect(150, 200));
    const n1 = appendMessageNode(scroller, 'm1', makeRect(400, 200));

    const { result } = renderHook(() => useActiveTurn('conv-jump', TURNS.slice(0, 2)));
    const io = ioInstances[0]!;

    // Establish initial active turn = 0
    act(() => {
      io.trigger([{ target: n0, isIntersecting: true, intersectionRatio: 1 }]);
      flushRaf();
    });
    expect(result.current.activeTurnIndex).toBe(0);

    // Start jump to turn 1; observer updates while jumping are suppressed
    act(() => {
      result.current.notifyJumpStart(1);
    });
    expect(result.current.activeTurnIndex).toBe(1);
    expect(result.current.isJumpingRef.current).toBe(true);

    act(() => {
      io.trigger([{ target: n1, isIntersecting: true, intersectionRatio: 1 }]);
      flushRaf();
    });
    expect(result.current.activeTurnIndex).toBe(1);

    // Superseded jump leaves isJumpingRef true
    act(() => {
      result.current.notifyJumpEnd('superseded');
    });
    expect(result.current.isJumpingRef.current).toBe(true);

    // Found jump settles after 450ms
    act(() => {
      result.current.notifyJumpEnd('found');
    });
    expect(result.current.isJumpingRef.current).toBe(true);
    act(() => {
      vi.advanceTimersByTime(449);
    });
    expect(result.current.isJumpingRef.current).toBe(true);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.isJumpingRef.current).toBe(false);

    // Jump again and end with not_found -> restores via recomputeActiveTurnRef (turn 0)
    act(() => {
      result.current.notifyJumpStart(2);
    });
    expect(result.current.activeTurnIndex).toBe(2);
    act(() => {
      result.current.notifyJumpEnd('not_found');
    });
    expect(result.current.isJumpingRef.current).toBe(false);
    expect(result.current.activeTurnIndex).toBe(0);

    // If intersecting is empty, not_found restores preJumpActiveTurnRef
    act(() => {
      io.trigger([
        { target: n0, isIntersecting: false, intersectionRatio: 0 },
        { target: n1, isIntersecting: false, intersectionRatio: 0 },
      ]);
      flushRaf();
      result.current.notifyJumpStart(2);
      result.current.notifyJumpEnd('not_found');
    });
    expect(result.current.activeTurnIndex).toBe(0);
  });

  it('coalesces MutationObserver frames and unobserves removed message nodes', () => {
    const scroller = makeScroller(1000);
    mocks.scroller = scroller;
    const n0 = appendMessageNode(scroller, 'm0', makeRect(100, 200));

    renderHook(() => useActiveTurn('conv-mut', TURNS));
    const io = ioInstances[0]!;
    const scrollerMo = moInstances.find((m) => m.target === scroller)!;
    expect(scrollerMo).toBeDefined();
    expect(io.observe).toHaveBeenCalledWith(n0);

    // Remove n0 and add n1, firing multiple mutations before rAF flushes (frame coalescing)
    n0.remove();
    const n1 = appendMessageNode(scroller, 'm1', makeRect(150, 200));
    const rafCallsBefore = vi.mocked(globalThis.requestAnimationFrame).mock.calls.length;

    act(() => {
      scrollerMo.trigger();
      scrollerMo.trigger();
      scrollerMo.trigger();
    });
    expect(vi.mocked(globalThis.requestAnimationFrame).mock.calls.length).toBe(rafCallsBefore + 1);

    act(() => {
      flushRaf();
    });
    expect(io.unobserve).toHaveBeenCalledWith(n0);
    expect(io.observe).toHaveBeenCalledWith(n1);
  });

  it('handles missing scroll container initially, reconciles via body MutationObserver, and resets on conversationId change', () => {
    mocks.scroller = null;

    const { result, rerender } = renderHook(
      ({ id, turns }: { id: string | null; turns: readonly ActiveTurnItem[] }) =>
        useActiveTurn(id, turns),
      { initialProps: { id: 'conv-a', turns: TURNS } },
    );
    expect(ioInstances).toHaveLength(0);

    const bodyMo = moInstances.find((m) => m.target === document.body)!;
    expect(bodyMo).toBeDefined();

    // Scroller appears later; multiple body mutations coalesce into one reconcileScroller frame
    const scroller = makeScroller(1000);
    const n0 = appendMessageNode(scroller, 'm0', makeRect(150, 200));
    mocks.scroller = scroller;

    act(() => {
      bodyMo.trigger();
      bodyMo.trigger();
      flushRaf();
    });
    expect(ioInstances).toHaveLength(1);

    act(() => {
      ioInstances[0]!.trigger([{ target: n0, isIntersecting: true, intersectionRatio: 1 }]);
      flushRaf();
    });
    expect(result.current.activeTurnIndex).toBe(0);

    // Changing conversationId resets activeTurnIndex to null and clears settle timers
    act(() => {
      result.current.notifyJumpStart(2);
      result.current.notifyJumpEnd('found');
    });
    rerender({ id: 'conv-b', turns: TURNS });
    expect(result.current.activeTurnIndex).toBeNull();
    expect(result.current.isJumpingRef.current).toBe(false);
  });

  it('degrades gracefully when IntersectionObserver is missing, turns are empty, or requestAnimationFrame falls back to setTimeout', () => {
    // Missing IntersectionObserver
    // @ts-expect-error testing runtime fallback when IntersectionObserver is unavailable
    globalThis.IntersectionObserver = undefined;
    const { result: noIoResult, unmount: unmountNoIo } = renderHook(() =>
      useActiveTurn('conv-no-io', TURNS),
    );
    expect(noIoResult.current.activeTurnIndex).toBeNull();
    unmountNoIo();

    // Restore IO, test empty turns and empty message ids
    globalThis.IntersectionObserver =
      FakeIntersectionObserver as unknown as typeof IntersectionObserver;
    const emptyHook = renderHook(() =>
      useActiveTurn('conv-empty', [{ index: 0, message: { id: '' } }]),
    );
    expect(ioInstances).toHaveLength(0);
    emptyHook.unmount();

    // Fallback from requestAnimationFrame to window.setTimeout
    // @ts-expect-error testing setTimeout fallback when rAF is undefined
    globalThis.requestAnimationFrame = undefined;
    const scroller = makeScroller(1000);
    const n0 = appendMessageNode(scroller, 'm0', makeRect(150, 200));
    mocks.scroller = scroller;

    const { result, unmount } = renderHook(() => useActiveTurn('conv-timeout', TURNS.slice(0, 1)));
    const io = ioInstances[ioInstances.length - 1]!;

    act(() => {
      io.trigger([{ target: n0, isIntersecting: true, intersectionRatio: 1 }]);
      vi.advanceTimersByTime(0);
    });
    expect(result.current.activeTurnIndex).toBe(0);

    // Queue a timeout frame then unmount to verify clearTimeout cleanup
    act(() => {
      scroller.dispatchEvent(new Event('scroll'));
    });
    unmount();
    expect(io.disconnect).toHaveBeenCalled();
  });
});
