import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MinimapPanel } from '@/app/rail/MinimapPanel';
import { jumpToMessage, type JumpOutcome } from '@/app/rail/jump';
import { createDefaultDb } from '@/data/defaults';
import { setLocale } from '@/i18n';
import { useDbStore } from '@/stores/db-store';
import { useUiStore } from '@/stores/ui-store';
import type { ConversationMessage } from '@/types/chatgpt';
import {
  appendTranscriptTurn,
  createTranscriptScroller,
  resetUiStore,
} from '../helpers/test-harness';

const mocks = vi.hoisted(() => ({
  currentConversationId: 'minimap-conversation',
  messages: [] as ConversationMessage[],
}));

vi.mock('@/chatgpt/use-current-conversation', () => ({
  useCurrentConversationId: () => mocks.currentConversationId,
}));

vi.mock('@/features/conversations/hooks', () => ({
  useConversationDetail: () => ({
    data: {
      id: 'minimap-conversation',
      title: 'Conversation',
      messages: mocks.messages,
      createTime: null,
      updateTime: null,
    },
    isLoading: false,
    error: null,
  }),
}));

vi.mock('@/stores/actions', () => ({
  dispatchAndCommit: vi.fn(async () => {}),
  updateSettings: vi.fn(async () => {}),
}));

vi.mock('@/app/rail/jump', () => ({
  jumpToMessage: vi.fn(async (): Promise<JumpOutcome> => 'found'),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      id: 'test-extension',
      sendMessage: vi.fn(),
      getURL: vi.fn(() => 'chrome-extension://test-extension/'),
      onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    storage: {
      local: { get: vi.fn(), set: vi.fn(), remove: vi.fn() },
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    },
  },
}));

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  vi.mocked(jumpToMessage).mockReset().mockResolvedValue('found');
  setLocale('en');
  resetUiStore();
  mocks.currentConversationId = 'minimap-conversation';
  mocks.messages = [
    {
      id: 'message-with-id',
      role: 'assistant',
      text: 'Latest answer',
      createTime: null,
    },
  ];
  const db = createDefaultDb(1000);
  db.settings.ui.minimapDepth = 'all';
  db.bookmarks.b1 = {
    id: 'b1',
    conversationId: 'minimap-conversation',
    messageId: null,
    messageIndex: 0,
    role: 'assistant',
    preview: 'Latest answer',
    conversationTitle: 'Conversation',
    createdAt: 1000,
  };
  useDbStore.setState({ db, hydrated: true, error: null });
});

afterEach(() => {
  cleanup();
});

describe('MinimapPanel bookmark state', () => {
  it('marks a message bookmarked when the bookmark was stored without a message id', () => {
    render(<MinimapPanel />);

    expect(screen.getByRole('button', { name: 'Remove bookmark' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Bookmark message' })).toBeNull();
  });
});

describe('MinimapPanel grouped tool steps', () => {
  beforeEach(() => {
    mocks.messages = [
      { id: 'u1', role: 'user', text: 'Compare Q4 pricing tiers', createTime: 1 },
      {
        id: 'call-1',
        role: 'assistant',
        recipient: 'web.search',
        text: 'search("Q4 competitor pricing")',
        createTime: 2,
      },
      {
        id: 'out-1',
        role: 'tool',
        toolName: 'python',
        text: 'margin_model.py calculation',
        createTime: 3,
      },
      {
        id: 'a1',
        role: 'assistant',
        recipient: 'all',
        text: 'Here is the tier comparison and updated margin model.',
        createTime: 4,
      },
      { id: 'u2', role: 'user', text: 'Summarize the key risks', createTime: 5 },
      { id: 'a2', role: 'assistant', text: 'Three launch risks stand out.', createTime: 6 },
    ];
  });

  it('groups tool steps under the assistant turn, expands inline without jumping, and filters by Tools', () => {
    const { container } = render(<MinimapPanel />);

    expect(container.querySelectorAll('.ax-outline-row')).toHaveLength(4);

    const pill = screen.getByRole('button', { name: /Show tool steps: 2 tool steps/i });
    expect(pill).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(/margin_model\.py calculation/i)).toBeNull();

    fireEvent.click(pill);
    expect(pill).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(/margin_model\.py calculation/i)).toBeInTheDocument();
    expect(jumpToMessage).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Here is the tier comparison/i }));
    expect(jumpToMessage).toHaveBeenCalledWith({
      messageId: 'a1',
      index: 1,
      total: 4,
      preview: 'Here is the tier comparison and updated margin model.',
      role: 'assistant',
    });

    const toolsFilter = screen.getByRole('button', { name: 'Tools' });
    fireEvent.click(toolsFilter);
    expect(toolsFilter).toHaveAttribute('aria-pressed', 'true');
    expect(container.querySelectorAll('.ax-outline-row')).toHaveLength(1);
    expect(screen.getByText(/Here is the tier comparison/i)).toBeInTheDocument();
  });

  it('strips Markdown markers into previewText and keeps anchorText null when adding a note from a minimap row', () => {
    mocks.messages = [
      {
        id: 'md-1',
        role: 'assistant',
        text: '## **Summary**\nUse `foo()` and see [docs](https://example.com).',
        createTime: 1,
      },
    ];
    useUiStore.setState({ noteTarget: null });

    render(<MinimapPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Add note' }));

    expect(useUiStore.getState().noteTarget?.anchorText).toBeNull();
    expect(useUiStore.getState().noteTarget?.previewText).toBe('Summary\nUse foo() and see docs.');
  });

  it('bounds very large malformed messages quickly into previewText when adding a note from a minimap row', () => {
    const hugeMalformed = `## **Long Report**\n${'item '.repeat(500)}${'[a'.repeat(25_000)}`;
    mocks.messages = [
      {
        id: 'md-huge',
        role: 'assistant',
        text: hugeMalformed,
        createTime: 1,
      },
    ];
    useUiStore.setState({ noteTarget: null });

    const start = performance.now();
    render(<MinimapPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Add note' }));
    const elapsedMs = performance.now() - start;

    const noteTarget = useUiStore.getState().noteTarget;
    expect(elapsedMs).toBeLessThan(250);
    expect(noteTarget?.anchorText).toBeNull();
    expect(noteTarget?.previewText).toMatch(/^Long Report\nitem /);
    expect(noteTarget?.previewText?.length).toBe(300);
  });
});

interface MockObserverRecord {
  callback: IntersectionObserverCallback;
  options?: IntersectionObserverInit;
  observed: Set<Element>;
  disconnect: ReturnType<typeof vi.fn<() => void>>;
  observe: ReturnType<typeof vi.fn<(target: Element) => void>>;
  unobserve: ReturnType<typeof vi.fn<(target: Element) => void>>;
  trigger: (
    entries: Array<{
      target: Element;
      isIntersecting: boolean;
      top: number;
      bottom: number;
      ratio?: number;
      rootTop?: number;
      rootHeight?: number;
    }>,
  ) => void;
}

function installIntersectionObserverMock(): MockObserverRecord[] {
  const instances: MockObserverRecord[] = [];

  class MockIntersectionObserver implements IntersectionObserver {
    readonly root: Element | Document | null;
    readonly rootMargin = '0px';
    readonly thresholds = [0, 0.1, 0.25, 0.5, 0.75, 1];
    private readonly record: MockObserverRecord;

    constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
      this.root = options?.root ?? null;
      const observed = new Set<Element>();
      const observe = vi.fn((el: Element) => {
        observed.add(el);
      });
      const unobserve = vi.fn((el: Element) => {
        observed.delete(el);
      });
      const disconnect = vi.fn(() => {
        observed.clear();
      });

      this.record = {
        callback,
        options,
        observed,
        observe,
        unobserve,
        disconnect,
        trigger: (items) => {
          const entries = items.map((item) => {
            const rootTop = item.rootTop ?? 0;
            const rootHeight = item.rootHeight ?? 500;
            return {
              target: item.target,
              isIntersecting: item.isIntersecting,
              intersectionRatio: item.ratio ?? (item.isIntersecting ? 0.6 : 0),
              boundingClientRect: {
                top: item.top,
                bottom: item.bottom,
                height: Math.max(0, item.bottom - item.top),
                left: 0,
                right: 600,
                width: 600,
                x: 0,
                y: item.top,
                toJSON: () => ({}),
              } as DOMRectReadOnly,
              rootBounds: {
                top: rootTop,
                bottom: rootTop + rootHeight,
                height: rootHeight,
                left: 0,
                right: 600,
                width: 600,
                x: 0,
                y: rootTop,
                toJSON: () => ({}),
              } as DOMRectReadOnly,
              intersectionRect: {} as DOMRectReadOnly,
              time: 0,
            } as IntersectionObserverEntry;
          });
          callback(entries, this);
        },
      };
      instances.push(this.record);
    }

    observe(target: Element): void {
      this.record.observe(target);
    }

    unobserve(target: Element): void {
      this.record.unobserve(target);
    }

    disconnect(): void {
      this.record.disconnect();
    }

    takeRecords(): IntersectionObserverEntry[] {
      return [];
    }
  }

  vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
  return instances;
}

describe('MinimapPanel automatic viewport tracking and hover-pause', () => {
  let observers: MockObserverRecord[];
  let scroller: HTMLDivElement;
  let elA1: HTMLElement;
  let elA2: HTMLElement;
  let scrollIntoViewMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '';
    scrollIntoViewMock = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewMock as unknown as (
      arg?: boolean | ScrollIntoViewOptions,
    ) => void;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) =>
      window.setTimeout(() => cb(0), 16),
    );
    vi.stubGlobal('cancelAnimationFrame', (id: number) => window.clearTimeout(id));
    observers = installIntersectionObserverMock();

    mocks.messages = [
      { id: 'u1', role: 'user', text: 'First prompt', createTime: 1 },
      { id: 'a1', role: 'assistant', text: 'First answer', createTime: 2 },
      { id: 'u2', role: 'user', text: 'Second prompt', createTime: 3 },
      { id: 'a2', role: 'assistant', text: 'Second answer', createTime: 4 },
    ];

    scroller = createTranscriptScroller({ clientHeight: 500, scrollHeight: 2000 });
    elA1 = appendTranscriptTurn(scroller, {
      turnKey: 'u1',
      selectionMessageId: 'a1',
      html: '<p>First answer</p>',
    }).messageEl;
    elA2 = appendTranscriptTurn(scroller, {
      turnKey: 'u2',
      selectionMessageId: 'a2',
      html: '<p>Second answer</p>',
    }).messageEl;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('highlights the active visible turn and scrolls the active row into view', () => {
    const { container } = render(<MinimapPanel />);
    expect(observers).toHaveLength(1);
    const observer = observers[0]!;
    expect(observer.observed.has(elA1)).toBe(true);
    expect(observer.observed.has(elA2)).toBe(true);

    act(() => {
      observer.trigger([
        { target: elA1, isIntersecting: true, top: 20, bottom: 260 },
        { target: elA2, isIntersecting: true, top: 280, bottom: 520 },
      ]);
      vi.advanceTimersByTime(16);
    });

    const rows = container.querySelectorAll<HTMLElement>('.ax-outline-row');
    expect(rows[1]).toHaveAttribute('data-active', 'true');
    expect(rows[1]).toHaveAttribute('aria-current', 'location');
    expect(rows[3]).not.toHaveAttribute('data-active');
    expect(scrollIntoViewMock).toHaveBeenCalledWith({ block: 'nearest', behavior: 'smooth' });
  });

  it('uses instant scroll when prefers-reduced-motion: reduce is active', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({
        matches: true,
        media: '(prefers-reduced-motion: reduce)',
      })),
    );

    render(<MinimapPanel />);
    const observer = observers[0]!;

    act(() => {
      observer.trigger([{ target: elA2, isIntersecting: true, top: 40, bottom: 300 }]);
      vi.advanceTimersByTime(16);
    });

    expect(scrollIntoViewMock).toHaveBeenCalledWith({ block: 'nearest', behavior: 'auto' });
  });

  it('pauses auto-scrolling while hovering, focusing, or manually scrolling the outline', () => {
    const { container } = render(<MinimapPanel />);
    const observer = observers[0]!;
    const outline = container.querySelector<HTMLElement>('.ax-outline')!;

    // Hover pauses auto-scroll while still updating active highlight.
    fireEvent.mouseEnter(outline);
    act(() => {
      observer.trigger([{ target: elA1, isIntersecting: true, top: 40, bottom: 220 }]);
      vi.advanceTimersByTime(16);
    });
    expect(container.querySelectorAll('.ax-outline-row')[1]).toHaveAttribute('data-active', 'true');
    expect(scrollIntoViewMock).not.toHaveBeenCalled();

    // Leaving hover allows subsequent active turn changes to auto-scroll.
    fireEvent.mouseLeave(outline);
    act(() => {
      observer.trigger([
        { target: elA1, isIntersecting: false, top: -300, bottom: -50 },
        { target: elA2, isIntersecting: true, top: 30, bottom: 260 },
      ]);
      vi.advanceTimersByTime(16);
    });
    expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);

    // Manual wheel input pauses auto-scroll during cooldown.
    scrollIntoViewMock.mockClear();
    fireEvent.wheel(outline);
    act(() => {
      observer.trigger([
        { target: elA2, isIntersecting: false, top: 600, bottom: 800 },
        { target: elA1, isIntersecting: true, top: 40, bottom: 220 },
      ]);
      vi.advanceTimersByTime(16);
    });
    expect(scrollIntoViewMock).not.toHaveBeenCalled();

    // Focus inside outline also pauses auto-scroll.
    vi.advanceTimersByTime(2_000);
    const firstMainBtn = container.querySelector<HTMLElement>('.ax-outline-row__main')!;
    fireEvent.focus(firstMainBtn);
    act(() => {
      observer.trigger([
        { target: elA1, isIntersecting: false, top: -200, bottom: -10 },
        { target: elA2, isIntersecting: true, top: 50, bottom: 250 },
      ]);
      vi.advanceTimersByTime(16);
    });
    expect(scrollIntoViewMock).not.toHaveBeenCalled();
  });

  it('highlights the nearest preceding visible turn when the active turn is hidden by Prompts filter', () => {
    const db = createDefaultDb(1000);
    db.settings.ui.minimapDepth = 'prompts';
    useDbStore.setState({ db, hydrated: true, error: null });

    const { container } = render(<MinimapPanel />);
    const observer = observers[0]!;

    act(() => {
      observer.trigger([{ target: elA2, isIntersecting: true, top: 50, bottom: 300 }]);
      vi.advanceTimersByTime(16);
    });

    // Only user prompts (u1, u2) are rendered; active turn a2 (index 3) falls back to u2 (index 2).
    const rows = container.querySelectorAll<HTMLElement>('.ax-outline-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]).not.toHaveAttribute('data-active');
    expect(rows[1]).toHaveAttribute('data-active', 'true');
    expect(rows[1]).toHaveAttribute('aria-current', 'location');
  });

  it('marks a clicked row active immediately and suppresses intermediate observer updates while jumping', async () => {
    let resolveJump!: (value: JumpOutcome) => void;
    vi.mocked(jumpToMessage).mockImplementationOnce(
      () =>
        new Promise<JumpOutcome>((resolve) => {
          resolveJump = resolve;
        }),
    );

    const { container } = render(<MinimapPanel />);
    const observer = observers[0]!;
    const rows = container.querySelectorAll<HTMLElement>('.ax-outline-row');

    fireEvent.click(screen.getByRole('button', { name: /Second answer/i }));
    expect(rows[3]).toHaveAttribute('data-active', 'true');
    expect(rows[3]).toHaveAttribute('aria-current', 'location');

    // Intermediate observer callback while jump is in flight must not flicker active row.
    act(() => {
      observer.trigger([{ target: elA1, isIntersecting: true, top: 40, bottom: 220 }]);
      vi.advanceTimersByTime(16);
    });
    expect(rows[3]).toHaveAttribute('data-active', 'true');
    expect(rows[1]).not.toHaveAttribute('data-active');

    await act(async () => {
      resolveJump('found');
      await Promise.resolve();
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });

    // After settle window, observer updates resume normally.
    act(() => {
      observer.trigger([{ target: elA1, isIntersecting: true, top: 40, bottom: 220 }]);
      vi.advanceTimersByTime(16);
    });
    expect(rows[1]).toHaveAttribute('data-active', 'true');
  });

  it('disconnects observers on unmount and resets active turn when conversationId changes', () => {
    const { container, rerender, unmount } = render(<MinimapPanel />);
    const firstObserver = observers[0]!;

    act(() => {
      firstObserver.trigger([{ target: elA1, isIntersecting: true, top: 40, bottom: 220 }]);
      vi.advanceTimersByTime(16);
    });
    expect(container.querySelectorAll('.ax-outline-row')[1]).toHaveAttribute('data-active', 'true');

    // Switch conversation -> previous observer disconnects and active highlight resets.
    mocks.currentConversationId = 'other-conversation';
    rerender(<MinimapPanel />);
    expect(firstObserver.disconnect).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.ax-outline-row[data-active="true"]')).toBeNull();

    const secondObserver = observers[1]!;
    unmount();
    expect(secondObserver.disconnect).toHaveBeenCalledTimes(1);
  });

  it('uses live getBoundingClientRect geometry on scroll instead of stale IntersectionObserverEntry rects', () => {
    const makeRect = (top: number, bottom: number): DOMRect =>
      ({
        top,
        bottom,
        height: Math.max(0, bottom - top),
        left: 0,
        right: 600,
        width: 600,
        x: 0,
        y: top,
        toJSON: () => ({}),
      }) as DOMRect;

    let rectA1 = makeRect(20, 220);
    let rectA2 = makeRect(240, 440);
    vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(makeRect(0, 500));
    vi.spyOn(elA1, 'getBoundingClientRect').mockImplementation(() => rectA1);
    vi.spyOn(elA2, 'getBoundingClientRect').mockImplementation(() => rectA2);

    const { container } = render(<MinimapPanel />);
    const observer = observers[0]!;

    // Both turns intersect with initial rects: a1 spans the upper reading band (y=100).
    act(() => {
      observer.trigger([
        { target: elA1, isIntersecting: true, top: 20, bottom: 220, ratio: 1 },
        { target: elA2, isIntersecting: true, top: 240, bottom: 440, ratio: 1 },
      ]);
      vi.advanceTimersByTime(16);
    });
    expect(container.querySelectorAll('.ax-outline-row')[1]).toHaveAttribute('data-active', 'true');

    // User scrolls smoothly without crossing an IntersectionObserver threshold:
    // live rects move so a2 now spans y=100 while IO entry rects remain stale.
    rectA1 = makeRect(-160, 40);
    rectA2 = makeRect(60, 260);
    act(() => {
      scroller.dispatchEvent(new Event('scroll'));
      vi.advanceTimersByTime(16);
    });

    const rows = container.querySelectorAll<HTMLElement>('.ax-outline-row');
    expect(rows[3]).toHaveAttribute('data-active', 'true');
    expect(rows[1]).not.toHaveAttribute('data-active');
  });

  it('rebinds observers automatically when the thread scroll container mounts late or is replaced', async () => {
    document.body.innerHTML = '';
    const { container } = render(<MinimapPanel />);
    expect(observers).toHaveLength(0);

    // Late mount of first scroller.
    const firstScroller = createTranscriptScroller({ clientHeight: 500, scrollHeight: 2000 });
    const firstMsg = appendTranscriptTurn(firstScroller, {
      turnKey: 'u1',
      selectionMessageId: 'a1',
      html: '<p>First answer</p>',
    }).messageEl;

    await act(async () => {
      await Promise.resolve();
      vi.advanceTimersByTime(16);
    });
    expect(observers).toHaveLength(1);
    const firstObserver = observers[0]!;
    expect(firstObserver.observed.has(firstMsg)).toBe(true);

    act(() => {
      firstObserver.trigger([{ target: firstMsg, isIntersecting: true, top: 40, bottom: 220 }]);
      vi.advanceTimersByTime(16);
    });
    expect(container.querySelectorAll('.ax-outline-row')[1]).toHaveAttribute('data-active', 'true');

    // SPA navigation swaps out the scroller DOM node.
    firstScroller.remove();
    const secondScroller = createTranscriptScroller({ clientHeight: 500, scrollHeight: 2000 });
    const secondMsg = appendTranscriptTurn(secondScroller, {
      turnKey: 'u2',
      selectionMessageId: 'a2',
      html: '<p>Second answer</p>',
    }).messageEl;

    await act(async () => {
      await Promise.resolve();
      vi.advanceTimersByTime(16);
    });
    expect(firstObserver.disconnect).toHaveBeenCalledTimes(1);
    expect(observers).toHaveLength(2);
    const secondObserver = observers[1]!;
    expect(secondObserver.observed.has(secondMsg)).toBe(true);

    act(() => {
      secondObserver.trigger([{ target: secondMsg, isIntersecting: true, top: 40, bottom: 220 }]);
      vi.advanceTimersByTime(16);
    });
    expect(container.querySelectorAll('.ax-outline-row')[3]).toHaveAttribute('data-active', 'true');
  });

  it('pauses auto-follow when the user scrolls .ax-rail__body while ignoring programmatic scroll guard', () => {
    const { container } = render(
      <div className="ax-rail__body">
        <MinimapPanel />
      </div>,
    );
    const railBody = container.querySelector<HTMLElement>('.ax-rail__body')!;
    const observer = observers[0]!;

    // Trigger an initial auto-follow scrollIntoView (starts PROGRAMMATIC_SCROLL_GUARD_MS).
    act(() => {
      observer.trigger([{ target: elA1, isIntersecting: true, top: 40, bottom: 220 }]);
      vi.advanceTimersByTime(16);
    });
    expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);

    // Scroll fired immediately during programmatic guard must NOT activate manual cooldown.
    fireEvent.scroll(railBody);
    scrollIntoViewMock.mockClear();
    act(() => {
      observer.trigger([
        { target: elA1, isIntersecting: false, top: -300, bottom: -50 },
        { target: elA2, isIntersecting: true, top: 40, bottom: 220 },
      ]);
      vi.advanceTimersByTime(16);
    });
    expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);

    // After the programmatic guard elapses, a user scrollbar drag on .ax-rail__body activates cooldown.
    scrollIntoViewMock.mockClear();
    vi.advanceTimersByTime(500);
    fireEvent.scroll(railBody);
    act(() => {
      observer.trigger([
        { target: elA2, isIntersecting: false, top: 600, bottom: 800 },
        { target: elA1, isIntersecting: true, top: 40, bottom: 220 },
      ]);
      vi.advanceTimersByTime(16);
    });
    expect(scrollIntoViewMock).not.toHaveBeenCalled();

    // After cooldown expires, auto-follow resumes.
    vi.advanceTimersByTime(1_600);
    act(() => {
      observer.trigger([
        { target: elA1, isIntersecting: false, top: -300, bottom: -50 },
        { target: elA2, isIntersecting: true, top: 40, bottom: 220 },
      ]);
      vi.advanceTimersByTime(16);
    });
    expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
  });

  it('rolls back active row highlight and renders localized error banner on failed jump', async () => {
    vi.mocked(jumpToMessage).mockResolvedValueOnce('not_found');

    const { container } = render(<MinimapPanel />);
    const observer = observers[0]!;
    const rows = container.querySelectorAll<HTMLElement>('.ax-outline-row');

    // Viewport is currently on a1 (index 1).
    act(() => {
      observer.trigger([{ target: elA1, isIntersecting: true, top: 40, bottom: 220 }]);
      vi.advanceTimersByTime(16);
    });
    expect(rows[1]).toHaveAttribute('data-active', 'true');

    // Click unreachable a2 (index 3) -> optimistically highlights a2, then rolls back to a1 on failure.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Second answer/i }));
      await Promise.resolve();
    });

    expect(rows[3]).not.toHaveAttribute('data-active');
    expect(rows[3]).not.toHaveAttribute('aria-current');
    expect(rows[1]).toHaveAttribute('data-active', 'true');
    expect(rows[1]).toHaveAttribute('aria-current', 'location');
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Could not locate that message in this conversation.',
    );

    // Verify Simplified Chinese locale message as well.
    setLocale('zh-CN');
    vi.mocked(jumpToMessage).mockResolvedValueOnce('not_found');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Second answer/i }));
      await Promise.resolve();
    });
    expect(screen.getByRole('alert')).toHaveTextContent('无法在当前会话中定位到该消息。');
  });

  it('suppresses error and preserves newer active highlight when an earlier jump is superseded', async () => {
    let resolveFirst!: (value: JumpOutcome) => void;
    let resolveSecond!: (value: JumpOutcome) => void;
    vi.mocked(jumpToMessage)
      .mockImplementationOnce(
        () =>
          new Promise<JumpOutcome>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<JumpOutcome>((resolve) => {
            resolveSecond = resolve;
          }),
      );

    const { container } = render(<MinimapPanel />);
    const rows = container.querySelectorAll<HTMLElement>('.ax-outline-row');

    fireEvent.click(screen.getByRole('button', { name: /First answer/i }));
    fireEvent.click(screen.getByRole('button', { name: /Second answer/i }));

    await act(async () => {
      resolveFirst('superseded');
      await Promise.resolve();
    });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(rows[3]).toHaveAttribute('data-active', 'true');

    await act(async () => {
      resolveSecond('found');
      await Promise.resolve();
    });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(rows[3]).toHaveAttribute('data-active', 'true');
  });

  it('degrades gracefully when thread scroll container or IntersectionObserver is unavailable', () => {
    document.body.innerHTML = '';
    expect(() => render(<MinimapPanel />)).not.toThrow();
    cleanup();

    vi.stubGlobal('IntersectionObserver', undefined);
    expect(() => render(<MinimapPanel />)).not.toThrow();
  });
});
