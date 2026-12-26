import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultDb } from '@/data/defaults';
import type { DbUpdateMeta } from '@/data/repository';
import type { AnexoDb, Theme } from '@/data/schema';
import type { ResolvedTheme } from '@/app/theme';
import { conversationQueryClient } from '@/features/conversations/query-client';
import { useDbStore } from '@/stores/db-store';
import { useSessionAiStore } from '@/stores/session-ai-store';
import { useSideChatStore } from '@/stores/sidechat-store';
import { useUiStore } from '@/stores/ui-store';

interface MockSurface {
  name: string;
  host: HTMLDivElement;
  root: HTMLDivElement;
  reactRoot: { render: ReturnType<typeof vi.fn>; unmount: ReturnType<typeof vi.fn> };
  destroy: ReturnType<typeof vi.fn>;
}

const mocks = vi.hoisted(() => ({
  runtimeListeners: new Set<(message: unknown) => void>(),
  addMessageListener: vi.fn(),
  removeMessageListener: vi.fn(),
  invalidateChatGptAccessToken: vi.fn(),
  getConversationId: vi.fn<() => string | null>(),
  fetchDbSnapshot: vi.fn<() => Promise<AnexoDb>>(),
  watchDbUpdates: vi.fn<(listener: (db: AnexoDb, meta?: DbUpdateMeta) => void) => () => void>(),
  hydratePendingFolderAssignment: vi.fn<() => Promise<void>>(),
  resetPendingFolderCache: vi.fn(),
  clearFollowupsCache: vi.fn(),
  applyTheme: vi.fn(),
  createSurface: vi.fn<(name: string) => MockSurface>(),
  resolveTheme: vi.fn<(theme: Theme) => ResolvedTheme>(),
  observeTheme: vi.fn<(theme: Theme, onChange: (resolved: ResolvedTheme) => void) => () => void>(),
  logDebug: vi.fn(),
  logError: vi.fn(),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      onMessage: {
        addListener: (fn: (message: unknown) => void) => {
          mocks.runtimeListeners.add(fn);
          mocks.addMessageListener(fn);
        },
        removeListener: (fn: (message: unknown) => void) => {
          mocks.runtimeListeners.delete(fn);
          mocks.removeMessageListener(fn);
        },
      },
    },
  },
}));

vi.mock('@/chatgpt/auth', () => ({
  invalidateChatGptAccessToken: () => mocks.invalidateChatGptAccessToken(),
}));

vi.mock('@/chatgpt/selectors', () => ({
  getConversationId: () => mocks.getConversationId(),
}));

vi.mock('@/data/repository', () => ({
  fetchDbSnapshot: () => mocks.fetchDbSnapshot(),
  watchDbUpdates: (listener: (db: AnexoDb, meta?: DbUpdateMeta) => void) =>
    mocks.watchDbUpdates(listener),
}));

vi.mock('@/app/sidebar/pending-folder', () => ({
  hydratePendingFolderAssignment: () => mocks.hydratePendingFolderAssignment(),
  resetPendingFolderCache: () => mocks.resetPendingFolderCache(),
}));

vi.mock('@/app/rail/FollowupsPanel', () => ({
  clearFollowupsCache: () => mocks.clearFollowupsCache(),
}));

vi.mock('@/app/surface-host', () => ({
  applyTheme: (surfaces: unknown, theme: ResolvedTheme) => mocks.applyTheme(surfaces, theme),
  createSurface: (name: string) => mocks.createSurface(name),
}));

vi.mock('@/app/theme', () => ({
  resolveTheme: (theme: Theme) => mocks.resolveTheme(theme),
  observeTheme: (theme: Theme, onChange: (resolved: ResolvedTheme) => void) =>
    mocks.observeTheme(theme, onChange),
}));

vi.mock('@/platform/logger', () => ({
  log: {
    debug: (...args: unknown[]) => mocks.logDebug(...args),
    error: (...args: unknown[]) => mocks.logError(...args),
    warn: vi.fn(),
  },
}));

vi.mock('@/app/overlay/App', () => ({ OverlayApp: () => null }));
vi.mock('@/app/rail/App', () => ({ RailApp: () => null }));
vi.mock('@/app/sidebar/App', () => ({ SidebarApp: () => null }));
vi.mock('@/app/turn-decorations', () => ({ TurnDecorations: () => null }));
vi.mock('@/app/live-turn-watcher', () => ({ LiveTurnWatcher: () => null }));

import { boot } from '@/app/lifecycle';

function makeDb(
  overrides: {
    revision?: number;
    locale?: 'en' | 'zh-CN';
    theme?: Theme;
    sidebar?: boolean;
    rightRail?: boolean;
  } = {},
): AnexoDb {
  const base = createDefaultDb();
  return {
    ...base,
    revision: overrides.revision ?? base.revision,
    settings: {
      ...base.settings,
      locale: overrides.locale ?? base.settings.locale,
      theme: overrides.theme ?? base.settings.theme,
      features: {
        ...base.settings.features,
        sidebar: overrides.sidebar ?? base.settings.features.sidebar,
        rightRail: overrides.rightRail ?? base.settings.features.rightRail,
      },
    },
  };
}

function makeSurface(name: string): MockSurface {
  const host = document.createElement('div');
  host.id = `anexo-${name}-host`;
  const root = document.createElement('div');
  return {
    name,
    host,
    root,
    reactRoot: { render: vi.fn(), unmount: vi.fn() },
    destroy: vi.fn(() => host.remove()),
  };
}

describe('app lifecycle boot and teardown', () => {
  let cleanups: Array<() => void> = [];
  let createdSurfaces: MockSurface[] = [];
  let watchDbListener: ((db: AnexoDb, meta?: DbUpdateMeta) => void) | undefined;
  let watchDbUnsubscribe: ReturnType<typeof vi.fn<() => void>>;
  let themeCallbacks: Array<(resolved: ResolvedTheme) => void> = [];
  let themeDisposers: Array<ReturnType<typeof vi.fn<() => void>>> = [];

  beforeEach(() => {
    cleanups = [];
    createdSurfaces = [];
    watchDbListener = undefined;
    watchDbUnsubscribe = vi.fn<() => void>();
    themeCallbacks = [];
    themeDisposers = [];

    mocks.runtimeListeners.clear();
    mocks.addMessageListener.mockReset();
    mocks.removeMessageListener.mockReset();
    mocks.invalidateChatGptAccessToken.mockReset();
    mocks.getConversationId.mockReset().mockReturnValue('conv-123');
    mocks.fetchDbSnapshot.mockReset().mockResolvedValue(makeDb({ revision: 1 }));
    mocks.hydratePendingFolderAssignment.mockReset().mockResolvedValue(undefined);
    mocks.resetPendingFolderCache.mockReset();
    mocks.clearFollowupsCache.mockReset();
    mocks.watchDbUpdates.mockReset().mockImplementation((listener) => {
      watchDbListener = listener;
      return watchDbUnsubscribe;
    });
    mocks.applyTheme.mockReset();
    mocks.createSurface.mockReset().mockImplementation((name) => {
      const surface = makeSurface(name);
      createdSurfaces.push(surface);
      return surface;
    });
    mocks.resolveTheme
      .mockReset()
      .mockImplementation((theme) => (theme === 'dark' ? 'dark' : 'light'));
    mocks.observeTheme.mockReset().mockImplementation((_theme, onChange) => {
      themeCallbacks.push(onChange);
      const dispose = vi.fn<() => void>();
      themeDisposers.push(dispose);
      return dispose;
    });
    mocks.logDebug.mockReset();
    mocks.logError.mockReset();

    useDbStore.setState({ db: createDefaultDb(), hydrated: false, error: null });
    useSessionAiStore.getState().clear();
    useSideChatStore.getState().clear();
    useUiStore.setState({
      commandCenterOpen: false,
      commandCenterSection: 'general',
      boardOpen: false,
      paletteOpen: false,
    });
    conversationQueryClient.clear();

    for (const id of ['anexo-sidebar-host', 'anexo-rail-host', 'anexo-overlay-host']) {
      document.getElementById(id)?.remove();
    }
  });

  afterEach(() => {
    for (const fn of cleanups) fn();
    cleanups = [];
    conversationQueryClient.clear();
    for (const id of ['anexo-sidebar-host', 'anexo-rail-host', 'anexo-overlay-host']) {
      document.getElementById(id)?.remove();
    }
  });

  function registerBootCleanup() {
    return {
      onInvalidated: (cb: () => void) => {
        cleanups.push(cb);
      },
    };
  }

  it('waits for deferred document.body creation, removes stale hosts, and ignores duplicate boot calls', async () => {
    // Pre-create stale hosts that should be removed on boot.
    for (const id of ['anexo-sidebar-host', 'anexo-rail-host', 'anexo-overlay-host']) {
      const stale = document.createElement('div');
      stale.id = id;
      stale.dataset.stale = 'true';
      document.documentElement.appendChild(stale);
    }

    const savedBody = document.body;
    savedBody.remove();
    expect(document.body).toBeNull();

    const bootPromise = boot(registerBootCleanup());

    // Duplicate boot while the first boot is already in flight must be ignored.
    await boot(registerBootCleanup());

    // Append a non-body element first to exercise the early return inside MutationObserver.
    const placeholder = document.createElement('div');
    document.documentElement.appendChild(placeholder);
    await Promise.resolve();
    expect(createdSurfaces).toHaveLength(0);

    // Re-attach body so waitForBody resolves.
    document.documentElement.appendChild(savedBody);
    await bootPromise;
    placeholder.remove();

    expect(createdSurfaces).toHaveLength(3);
    for (const id of ['anexo-sidebar-host', 'anexo-rail-host', 'anexo-overlay-host']) {
      const el = document.getElementById(id);
      expect(el).not.toBeNull();
      expect(el?.dataset.stale).toBeUndefined();
    }

    // Duplicate boot after completion is also ignored.
    await boot(registerBootCleanup());
    expect(mocks.createSurface).toHaveBeenCalledTimes(3);
  });

  it('applies watchDb updates with revision guards and skips stale snapshots', async () => {
    let resolveSnapshot!: (db: AnexoDb) => void;
    mocks.fetchDbSnapshot.mockReturnValueOnce(
      new Promise<AnexoDb>((resolve) => {
        resolveSnapshot = resolve;
      }),
    );

    const bootPromise = boot(registerBootCleanup());

    // Wait until watchDb is registered.
    await vi.waitFor(() => {
      expect(watchDbListener).toBeTypeOf('function');
    });

    // Deliver a newer revision via watchDb before fetchDbSnapshot finishes.
    const liveDb = makeDb({ revision: 5, locale: 'zh-CN' });
    watchDbListener?.(liveDb);
    expect(useDbStore.getState().db.revision).toBe(5);
    expect(createdSurfaces[0]?.root.lang).toBe('zh-CN');

    // Older watchDb revision must be ignored.
    watchDbListener?.(makeDb({ revision: 2, locale: 'en' }));
    expect(useDbStore.getState().db.revision).toBe(5);
    expect(createdSurfaces[0]?.root.lang).toBe('zh-CN');

    // Stale fetchDbSnapshot (revision 3 < 5) must not overwrite newer state.
    resolveSnapshot(makeDb({ revision: 3, locale: 'en' }));
    await bootPromise;

    expect(useDbStore.getState().db.revision).toBe(5);
    expect(createdSurfaces[0]?.root.lang).toBe('zh-CN');
  });

  it('records Error and non-Error hydration failures without aborting boot', async () => {
    mocks.fetchDbSnapshot.mockRejectedValueOnce(new Error('Background offline'));
    await boot(registerBootCleanup());

    expect(useDbStore.getState().error).toBe('Background offline');
    expect(mocks.logError).toHaveBeenCalledWith(
      'Failed to hydrate Anexo data',
      'Background offline',
    );

    // Clean up and verify non-Error rejection path.
    for (const fn of cleanups) fn();
    cleanups = [];

    mocks.fetchDbSnapshot.mockRejectedValueOnce('plain-string-failure');
    await boot(registerBootCleanup());

    expect(useDbStore.getState().error).toBe('plain-string-failure');
    expect(mocks.logError).toHaveBeenCalledWith(
      'Failed to hydrate Anexo data',
      'plain-string-failure',
    );
  });

  it('re-subscribes theme observer on theme change and toggles surface visibility on feature changes', async () => {
    mocks.fetchDbSnapshot.mockResolvedValueOnce(
      makeDb({ revision: 1, theme: 'system', sidebar: false, rightRail: true }),
    );

    await boot(registerBootCleanup());

    const [sidebar, rail] = createdSurfaces;
    expect(sidebar?.host.style.display).toBe('none');
    expect(rail?.host.style.display).toBe('');
    expect(mocks.applyTheme).toHaveBeenCalledWith(expect.any(Array), 'light');
    expect(mocks.observeTheme).toHaveBeenCalledTimes(1);

    // Initial theme observer callback invokes applyTheme.
    themeCallbacks[0]?.('dark');
    expect(mocks.applyTheme).toHaveBeenLastCalledWith(expect.any(Array), 'dark');

    // Changing only feature flags updates display without re-subscribing observeTheme.
    useDbStore
      .getState()
      .setDb(makeDb({ revision: 2, theme: 'system', sidebar: true, rightRail: false }));
    expect(sidebar?.host.style.display).toBe('');
    expect(rail?.host.style.display).toBe('none');
    expect(mocks.observeTheme).toHaveBeenCalledTimes(1);
    expect(themeDisposers[0]).not.toHaveBeenCalled();

    // Changing theme disposes the old observer, subscribes a new one, and applies resolved theme.
    useDbStore
      .getState()
      .setDb(makeDb({ revision: 3, theme: 'dark', sidebar: true, rightRail: false }));
    expect(themeDisposers[0]).toHaveBeenCalledTimes(1);
    expect(mocks.observeTheme).toHaveBeenCalledTimes(2);
    expect(mocks.applyTheme).toHaveBeenLastCalledWith(expect.any(Array), 'dark');

    // New observer callback also invokes applyTheme.
    themeCallbacks[1]?.('light');
    expect(mocks.applyTheme).toHaveBeenLastCalledWith(expect.any(Array), 'light');
  });

  it('handles ui:openCommandCenter and ui:openPalette runtime messages and ignores invalid messages', async () => {
    await boot(registerBootCleanup());

    const [listener] = [...mocks.runtimeListeners];
    expect(listener).toBeTypeOf('function');

    // Non-object and unknown messages are ignored.
    listener?.(null);
    listener?.('not-an-object');
    listener?.({ type: 'unknown:message' });
    expect(useUiStore.getState().commandCenterOpen).toBe(false);
    expect(useUiStore.getState().paletteOpen).toBe(false);

    listener?.({ type: 'ui:openCommandCenter' });
    expect(useUiStore.getState().commandCenterOpen).toBe(true);

    listener?.({ type: 'ui:openPalette' });
    expect(useUiStore.getState().paletteOpen).toBe(true);
  });

  it('invalidates token on persisted pagehide, cleans up on non-persisted pagehide, and keeps cleanup idempotent', async () => {
    let onInvalidatedCb: (() => void) | undefined;
    await boot({
      onInvalidated: (cb) => {
        onInvalidatedCb = cb;
      },
    });

    conversationQueryClient.setQueryData(['k'], 'v');

    // Persisted pagehide only invalidates token.
    const persistedEvent = new Event('pagehide');
    Object.defineProperty(persistedEvent, 'persisted', { value: true });
    window.dispatchEvent(persistedEvent);

    expect(mocks.invalidateChatGptAccessToken).toHaveBeenCalledTimes(1);
    expect(watchDbUnsubscribe).not.toHaveBeenCalled();
    expect(conversationQueryClient.getQueryData(['k'])).toBe('v');

    // Non-persisted pagehide triggers full cleanup.
    const nonPersistedEvent = new Event('pagehide');
    Object.defineProperty(nonPersistedEvent, 'persisted', { value: false });
    window.dispatchEvent(nonPersistedEvent);

    expect(mocks.invalidateChatGptAccessToken).toHaveBeenCalledTimes(3);
    expect(watchDbUnsubscribe).toHaveBeenCalledTimes(1);
    expect(themeDisposers[0]).toHaveBeenCalledTimes(1);
    expect(mocks.removeMessageListener).toHaveBeenCalledTimes(1);
    expect(conversationQueryClient.getQueryData(['k'])).toBeUndefined();
    for (const surface of createdSurfaces) {
      expect(surface.destroy).toHaveBeenCalledTimes(1);
    }

    // Calling cleanup again via onInvalidated is a no-op.
    onInvalidatedCb?.();
    expect(watchDbUnsubscribe).toHaveBeenCalledTimes(1);
    expect(mocks.removeMessageListener).toHaveBeenCalledTimes(1);
  });

  it('resets booted flag and logs error if boot throws, allowing a retry to succeed', async () => {
    const boom = new Error('Surface creation failed');
    mocks.createSurface.mockImplementationOnce(() => {
      throw boom;
    });

    await boot(registerBootCleanup());

    expect(mocks.logError).toHaveBeenCalledWith('Anexo failed to boot', boom);

    // Because booted was reset in catch, a subsequent boot succeeds.
    await boot(registerBootCleanup());
    expect(createdSurfaces).toHaveLength(3);
    expect(mocks.logDebug).toHaveBeenCalledWith('Anexo booted', { conversationId: 'conv-123' });
  });

  it('purges transient tab state on db/reset broadcast without destroying surfaces and preserves it on resetWorkspace', async () => {
    await boot(registerBootCleanup());

    useSessionAiStore.getState().appendTurn({ id: 't1', role: 'user', content: 'Private turn' });
    useSideChatStore.getState().add({ role: 'user', content: 'Private sidechat' });
    conversationQueryClient.setQueryData(['conversations'], ['c1']);

    // Workspace reset preserves AI stores, query cache, and bearer token.
    watchDbListener?.(makeDb({ revision: 2 }), { reason: 'resetWorkspace' });
    expect(useSessionAiStore.getState().messages).toHaveLength(1);
    expect(useSideChatStore.getState().messages).toHaveLength(1);
    expect(conversationQueryClient.getQueryCache().getAll()).toHaveLength(1);
    expect(mocks.invalidateChatGptAccessToken).not.toHaveBeenCalled();
    expect(mocks.clearFollowupsCache).not.toHaveBeenCalled();
    expect(mocks.resetPendingFolderCache).not.toHaveBeenCalled();

    // Full reset clears all transient tab state without destroying Shadow DOM hosts.
    watchDbListener?.(makeDb({ revision: 3 }), { reason: 'reset' });
    expect(useSessionAiStore.getState().messages).toEqual([]);
    expect(useSideChatStore.getState().messages).toEqual([]);
    expect(conversationQueryClient.getQueryCache().getAll()).toEqual([]);
    expect(mocks.invalidateChatGptAccessToken).toHaveBeenCalledTimes(1);
    expect(mocks.clearFollowupsCache).toHaveBeenCalledTimes(1);
    expect(mocks.resetPendingFolderCache).toHaveBeenCalledTimes(1);
    for (const surface of createdSurfaces) {
      expect(surface.destroy).not.toHaveBeenCalled();
    }
  });

  it('clears AI stores, follow-ups cache, and pending folder cache during cleanup', async () => {
    let onInvalidatedCb: (() => void) | undefined;
    await boot({
      onInvalidated: (cb) => {
        onInvalidatedCb = cb;
      },
    });

    useSessionAiStore.getState().appendTurn({ id: 't1', role: 'user', content: 'Session turn' });
    useSideChatStore.getState().add({ role: 'assistant', content: 'Sidechat reply' });
    conversationQueryClient.setQueryData(['conv'], 'cached');

    onInvalidatedCb?.();

    expect(useSessionAiStore.getState().messages).toEqual([]);
    expect(useSideChatStore.getState().messages).toEqual([]);
    expect(conversationQueryClient.getQueryCache().getAll()).toEqual([]);
    expect(mocks.invalidateChatGptAccessToken).toHaveBeenCalledTimes(1);
    expect(mocks.clearFollowupsCache).toHaveBeenCalledTimes(1);
    expect(mocks.resetPendingFolderCache).toHaveBeenCalledTimes(1);

    // Calling cleanup again is idempotent.
    onInvalidatedCb?.();
    expect(mocks.clearFollowupsCache).toHaveBeenCalledTimes(1);
    expect(mocks.resetPendingFolderCache).toHaveBeenCalledTimes(1);
  });
});
