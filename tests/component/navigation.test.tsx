import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onLocationChange } from '@/chatgpt/navigation';

describe('navigation adapter', () => {
  let fakeHref: string;

  beforeEach(() => {
    vi.useFakeTimers();
    fakeHref = 'https://chatgpt.com/c/initial';
    vi.stubGlobal('location', {
      get href() {
        return fakeHref;
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('detects URL changes via popstate, wxt:locationchange, and the 300ms poll interval', () => {
    const handler = vi.fn();
    const dispose = onLocationChange(handler);

    // 1. popstate navigation
    fakeHref = 'https://chatgpt.com/c/after-popstate';
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0]?.[0].href).toBe('https://chatgpt.com/c/after-popstate');
    expect(handler.mock.calls[0]?.[1].href).toBe('https://chatgpt.com/c/initial');

    // 2. wxt:locationchange navigation
    fakeHref = 'https://chatgpt.com/c/after-wxt';
    window.dispatchEvent(new Event('wxt:locationchange'));
    expect(handler).toHaveBeenCalledTimes(2);
    expect(handler.mock.calls[1]?.[0].href).toBe('https://chatgpt.com/c/after-wxt');
    expect(handler.mock.calls[1]?.[1].href).toBe('https://chatgpt.com/c/after-popstate');

    // 3. 300ms poll interval catches pushState-style URL changes without events
    fakeHref = 'https://chatgpt.com/c/after-poll';
    vi.advanceTimersByTime(299);
    expect(handler).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(1);
    expect(handler).toHaveBeenCalledTimes(3);
    expect(handler.mock.calls[2]?.[0].href).toBe('https://chatgpt.com/c/after-poll');
    expect(handler.mock.calls[2]?.[1].href).toBe('https://chatgpt.com/c/after-wxt');

    dispose();
  });

  it('ignores identical URLs and invalid location.href parse errors', () => {
    const handler = vi.fn();
    const dispose = onLocationChange(handler);

    // Identical URL on events and timer ticks is a no-op.
    window.dispatchEvent(new PopStateEvent('popstate'));
    window.dispatchEvent(new Event('wxt:locationchange'));
    vi.advanceTimersByTime(900);
    expect(handler).not.toHaveBeenCalled();

    // Invalid URL throws inside new URL(...) and is swallowed cleanly.
    fakeHref = '://not-a-valid-url';
    expect(() => window.dispatchEvent(new PopStateEvent('popstate'))).not.toThrow();
    expect(() => vi.advanceTimersByTime(300)).not.toThrow();
    expect(handler).not.toHaveBeenCalled();

    // Valid navigation after an invalid href still compares against the last valid URL.
    fakeHref = 'https://chatgpt.com/c/recovered';
    vi.advanceTimersByTime(300);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0]?.[0].href).toBe('https://chatgpt.com/c/recovered');
    expect(handler.mock.calls[0]?.[1].href).toBe('https://chatgpt.com/c/initial');

    dispose();
  });

  it('removes listeners and clears the polling interval on cleanup', () => {
    const handler = vi.fn();
    const dispose = onLocationChange(handler);

    dispose();

    fakeHref = 'https://chatgpt.com/c/after-cleanup';
    window.dispatchEvent(new PopStateEvent('popstate'));
    window.dispatchEvent(new Event('wxt:locationchange'));
    vi.advanceTimersByTime(1_000);

    expect(handler).not.toHaveBeenCalled();
  });
});
