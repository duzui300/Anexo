import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultDb } from '@/data/defaults';
import type { AnexoDb } from '@/data/schema';
import { useExtensionPageBootstrap } from '@/ui/use-extension-page-bootstrap';

const mocks = vi.hoisted(() => ({
  fetchDbSnapshot: vi.fn<() => Promise<AnexoDb>>(),
  watchDb: vi.fn<(cb: (db: AnexoDb) => void) => () => void>(),
  setLocale: vi.fn<(locale: string) => void>(),
  watchPageTheme: vi.fn<(theme?: string) => () => void>(),
}));

vi.mock('@/data/repository', () => ({
  fetchDbSnapshot: () => mocks.fetchDbSnapshot(),
  watchDb: (cb: (db: AnexoDb) => void) => mocks.watchDb(cb),
}));

vi.mock('@/i18n', () => ({
  setLocale: (locale: string) => mocks.setLocale(locale),
}));

vi.mock('@/ui/page-theme', () => ({
  watchPageTheme: (theme?: string) => mocks.watchPageTheme(theme),
}));

let watchCallback: ((db: AnexoDb) => void) | null = null;
let unsubscribeSpy: ReturnType<typeof vi.fn<() => void>>;
let stopThemeSpy: ReturnType<typeof vi.fn<() => void>>;

beforeEach(() => {
  vi.clearAllMocks();
  watchCallback = null;
  unsubscribeSpy = vi.fn<() => void>();
  stopThemeSpy = vi.fn<() => void>();
  mocks.watchDb.mockImplementation((cb) => {
    watchCallback = cb;
    return unsubscribeSpy;
  });
  mocks.watchPageTheme.mockImplementation(() => stopThemeSpy);
});

describe('useExtensionPageBootstrap', () => {
  it('hydrates initial snapshot, applies locale and theme, and invokes onSnapshot', async () => {
    const initial = createDefaultDb(1000);
    initial.settings.locale = 'zh-CN';
    initial.settings.theme = 'dark';
    mocks.fetchDbSnapshot.mockResolvedValue(initial);
    const onSnapshot = vi.fn();

    const { result } = renderHook(() => useExtensionPageBootstrap({ onSnapshot }));

    await waitFor(() => {
      expect(result.current.db).toEqual(initial);
    });
    expect(mocks.setLocale).toHaveBeenCalledWith('zh-CN');
    expect(mocks.watchPageTheme).toHaveBeenCalledWith('dark');
    expect(onSnapshot).toHaveBeenCalledWith(initial, expect.any(Function));
    expect(result.current.error).toBeNull();
  });

  it('applies live watchDb updates and cleans up subscriptions on unmount', async () => {
    const initial = createDefaultDb(1000);
    initial.settings.locale = 'en';
    initial.settings.theme = 'light';
    mocks.fetchDbSnapshot.mockResolvedValue(initial);
    const onDbChange = vi.fn();

    const { result, unmount } = renderHook(() => useExtensionPageBootstrap({ onDbChange }));
    await waitFor(() => {
      expect(result.current.db).toEqual(initial);
    });

    const updated = createDefaultDb(2000);
    updated.settings.locale = 'zh-CN';
    updated.settings.theme = 'dark';

    act(() => {
      watchCallback?.(updated);
    });

    expect(result.current.db).toEqual(updated);
    expect(mocks.setLocale).toHaveBeenLastCalledWith('zh-CN');
    expect(mocks.watchPageTheme).toHaveBeenLastCalledWith('dark');
    expect(onDbChange).toHaveBeenCalledWith(updated);

    unmount();
    expect(unsubscribeSpy).toHaveBeenCalledTimes(1);
    expect(stopThemeSpy).toHaveBeenCalled();

    // Events emitted after unmount must be ignored by the live guard
    const afterUnmount = createDefaultDb(3000);
    afterUnmount.settings.locale = 'en';
    act(() => {
      watchCallback?.(afterUnmount);
    });
    expect(onDbChange).toHaveBeenCalledTimes(1);
  });

  it('ignores late snapshot resolution after unmount', async () => {
    let resolveSnapshot!: (db: AnexoDb) => void;
    mocks.fetchDbSnapshot.mockReturnValue(
      new Promise<AnexoDb>((resolve) => {
        resolveSnapshot = resolve;
      }),
    );
    const onSnapshot = vi.fn();

    const { unmount } = renderHook(() => useExtensionPageBootstrap({ onSnapshot }));
    unmount();

    await act(async () => {
      resolveSnapshot(createDefaultDb(1000));
      await Promise.resolve();
    });

    expect(onSnapshot).not.toHaveBeenCalled();
    expect(mocks.setLocale).not.toHaveBeenCalled();
  });

  it('surfaces snapshot errors in hook state or via onError callback', async () => {
    mocks.fetchDbSnapshot.mockRejectedValueOnce(new Error('Storage offline'));

    const { result } = renderHook(() => useExtensionPageBootstrap());
    await waitFor(() => {
      expect(result.current.error).toBe('Storage offline');
    });

    mocks.fetchDbSnapshot.mockRejectedValueOnce('String failure');
    const onError = vi.fn();
    renderHook(() => useExtensionPageBootstrap({ onError }));
    await waitFor(() => {
      expect(onError).toHaveBeenCalledWith('String failure');
    });
  });
});
