// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDebouncedObserver } from '../../src/chatgpt/observers';

const observers: FakeMutationObserver[] = [];

class FakeMutationObserver {
  callback: () => void;
  observe = vi.fn();
  disconnect = vi.fn();

  constructor(callback: () => void) {
    this.callback = callback;
    observers.push(this);
  }
}

function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => (hidden ? 'hidden' : 'visible'),
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  observers.length = 0;
  vi.stubGlobal('MutationObserver', FakeMutationObserver);
  setHidden(false);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (document as unknown as { hidden?: unknown }).hidden;
  delete (document as unknown as { visibilityState?: unknown }).visibilityState;
});

describe('createDebouncedObserver', () => {
  it('pauses scheduling while hidden and runs on the next visible tick', () => {
    setHidden(true);
    const callback = vi.fn();
    const handle = createDebouncedObserver(document.body, callback, { debounceMs: 250 });
    handle.start();

    vi.advanceTimersByTime(5_000);
    expect(callback).not.toHaveBeenCalled();

    observers[0]!.callback();
    vi.advanceTimersByTime(5_000);
    expect(callback).not.toHaveBeenCalled();

    setHidden(false);
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(249);
    expect(callback).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(callback).toHaveBeenCalledTimes(1);
    handle.stop();
  });

  it('pauses an already scheduled callback when the document becomes hidden', () => {
    const callback = vi.fn();
    const handle = createDebouncedObserver(document.body, callback, { debounceMs: 250 });
    handle.start();
    vi.advanceTimersByTime(100);
    observers[0]!.callback();

    setHidden(true);
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(5_000);
    expect(callback).not.toHaveBeenCalled();

    setHidden(false);
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(250);
    expect(callback).toHaveBeenCalledTimes(1);
    handle.stop();
  });
});
