import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { observeTheme, resolveTheme } from '@/app/theme';
import { applyPageTheme, watchPageTheme } from '@/ui/page-theme';

interface MockMediaQueryList {
  matches: boolean;
  media: string;
  addEventListener: ReturnType<typeof vi.fn>;
  removeEventListener: ReturnType<typeof vi.fn>;
  triggerChange: (nextMatches: boolean) => void;
}

function createMatchMediaStub(initialMatches: boolean): {
  mql: MockMediaQueryList;
  matchMedia: ReturnType<typeof vi.fn>;
} {
  const listeners = new Set<() => void>();
  const mql: MockMediaQueryList = {
    matches: initialMatches,
    media: '(prefers-color-scheme: dark)',
    addEventListener: vi.fn((event: string, listener: () => void) => {
      if (event === 'change') listeners.add(listener);
    }),
    removeEventListener: vi.fn((event: string, listener: () => void) => {
      if (event === 'change') listeners.delete(listener);
    }),
    triggerChange(nextMatches: boolean) {
      mql.matches = nextMatches;
      for (const listener of [...listeners]) listener();
    },
  };
  const matchMedia = vi.fn(() => mql);
  return { mql, matchMedia };
}

function resetRootAttributes() {
  const root = document.documentElement;
  root.className = '';
  root.removeAttribute('data-theme');
  root.removeAttribute('data-ax-theme');
}

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
}

describe('theme and page-theme adapters', () => {
  beforeEach(() => {
    resetRootAttributes();
  });

  afterEach(() => {
    resetRootAttributes();
    vi.unstubAllGlobals();
  });

  describe('resolveTheme', () => {
    it('returns explicit light and dark themes regardless of DOM or matchMedia state', () => {
      document.documentElement.classList.add('dark');
      expect(resolveTheme('light')).toBe('light');

      document.documentElement.classList.remove('dark');
      document.documentElement.classList.add('light');
      expect(resolveTheme('dark')).toBe('dark');
    });

    it('resolves system theme from documentElement classList and data-theme attributes', () => {
      document.documentElement.classList.add('dark');
      expect(resolveTheme('system')).toBe('dark');

      resetRootAttributes();
      document.documentElement.dataset.theme = 'dark';
      expect(resolveTheme('system')).toBe('dark');

      resetRootAttributes();
      document.documentElement.classList.add('light');
      const { matchMedia } = createMatchMediaStub(true);
      vi.stubGlobal('matchMedia', matchMedia);
      expect(resolveTheme('system')).toBe('light');

      resetRootAttributes();
      document.documentElement.setAttribute('data-theme', 'light');
      expect(resolveTheme('system')).toBe('light');
    });

    it('falls back to matchMedia dark preference and defaults to light otherwise', () => {
      const darkStub = createMatchMediaStub(true);
      vi.stubGlobal('matchMedia', darkStub.matchMedia);
      expect(resolveTheme('system')).toBe('dark');
      expect(darkStub.matchMedia).toHaveBeenCalledWith('(prefers-color-scheme: dark)');

      const lightStub = createMatchMediaStub(false);
      vi.stubGlobal('matchMedia', lightStub.matchMedia);
      expect(resolveTheme('system')).toBe('light');

      vi.stubGlobal('matchMedia', undefined);
      expect(resolveTheme('system')).toBe('light');
    });
  });

  describe('observeTheme', () => {
    it('emits on MutationObserver attribute changes, deduplicates identical values, and cleans up', async () => {
      const { mql, matchMedia } = createMatchMediaStub(false);
      vi.stubGlobal('matchMedia', matchMedia);

      const onChange = vi.fn();
      const dispose = observeTheme('system', onChange);

      // No-op mutation (still resolves to light) should be deduplicated.
      document.documentElement.classList.add('unrelated');
      await flushMicrotasks();
      expect(onChange).not.toHaveBeenCalled();

      // Switch to dark via class -> emits 'dark'.
      document.documentElement.classList.add('dark');
      await flushMicrotasks();
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenLastCalledWith('dark');

      // Setting data-theme="dark" while already dark -> deduplicated.
      document.documentElement.setAttribute('data-theme', 'dark');
      await flushMicrotasks();
      expect(onChange).toHaveBeenCalledTimes(1);

      // Switch back to light via removing class and setting data-theme="light".
      document.documentElement.classList.remove('dark');
      document.documentElement.setAttribute('data-theme', 'light');
      await flushMicrotasks();
      expect(onChange).toHaveBeenCalledTimes(2);
      expect(onChange).toHaveBeenLastCalledWith('light');

      // Remove root hints and trigger matchMedia change to dark -> emits 'dark'.
      document.documentElement.removeAttribute('data-theme');
      await flushMicrotasks();
      mql.triggerChange(true);
      expect(onChange).toHaveBeenCalledTimes(3);
      expect(onChange).toHaveBeenLastCalledWith('dark');

      // Dispose disconnects MutationObserver and removes matchMedia listener.
      dispose();
      expect(mql.removeEventListener).toHaveBeenCalledWith('change', expect.any(Function));

      mql.triggerChange(false);
      document.documentElement.classList.add('light');
      await flushMicrotasks();
      expect(onChange).toHaveBeenCalledTimes(3);
    });

    it('handles missing matchMedia gracefully', async () => {
      vi.stubGlobal('matchMedia', undefined);

      const onChange = vi.fn();
      const dispose = observeTheme('system', onChange);

      document.documentElement.classList.add('dark');
      await flushMicrotasks();
      expect(onChange).toHaveBeenCalledWith('dark');

      expect(() => dispose()).not.toThrow();
    });
  });

  describe('page-theme adapter', () => {
    it('applyPageTheme sets documentElement.dataset.axTheme with default system or explicit theme', () => {
      const { matchMedia } = createMatchMediaStub(true);
      vi.stubGlobal('matchMedia', matchMedia);

      applyPageTheme();
      expect(document.documentElement.dataset.axTheme).toBe('dark');

      applyPageTheme('light');
      expect(document.documentElement.dataset.axTheme).toBe('light');
    });

    it('watchPageTheme applies initial theme, updates dataset.axTheme on changes, and stops after dispose', async () => {
      const { mql, matchMedia } = createMatchMediaStub(false);
      vi.stubGlobal('matchMedia', matchMedia);

      const dispose = watchPageTheme();
      expect(document.documentElement.dataset.axTheme).toBe('light');

      mql.triggerChange(true);
      expect(document.documentElement.dataset.axTheme).toBe('dark');

      document.documentElement.classList.add('light');
      await flushMicrotasks();
      expect(document.documentElement.dataset.axTheme).toBe('light');

      dispose();
      document.documentElement.classList.remove('light');
      await flushMicrotasks();
      expect(document.documentElement.dataset.axTheme).toBe('light');
    });
  });
});
