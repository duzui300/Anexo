import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultDb } from '@/data/defaults';
import type { AnexoDb } from '@/data/schema';
import { SAVED_BANNER_DURATION_MS, useAiSettingsForm } from '@/features/options/useAiSettingsForm';
import type * as SecretsModule from '@/platform/secrets';
import type { ApiKeyStatus } from '@/platform/secrets';

const mocks = vi.hoisted(() => ({
  dispatchDbCommand: vi.fn(),
  listGrantedOptionalHostPermissions: vi.fn<() => Promise<string[]>>(),
  reconcileOptionalHostPermissions: vi.fn(async (..._args: unknown[]) => {}),
  revokeOptionalHostPermissions: vi.fn(async (..._args: unknown[]) => {}),
  revokeAllOptionalHostPermissions: vi.fn(async () => {}),
  getApiKey: vi.fn(),
  getApiKeyStatus: vi.fn(),
  saveApiKey: vi.fn(async (..._args: unknown[]) => {}),
  clearApiKey: vi.fn(async (..._args: unknown[]) => {}),
  request: vi.fn(async (..._args: unknown[]) => ({ latencyMs: 42, models: 1, reply: null })),
  permissionsRequest: vi.fn(async (..._args: unknown[]) => true),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    permissions: {
      request: (...args: unknown[]) => mocks.permissionsRequest(...args),
      onAdded: { addListener: vi.fn(), removeListener: vi.fn() },
      onRemoved: { addListener: vi.fn(), removeListener: vi.fn() },
    },
  },
}));

vi.mock('@/data/repository', () => ({
  dispatchDbCommand: (...args: unknown[]) => mocks.dispatchDbCommand(...args),
}));

vi.mock('@/platform/permissions', () => ({
  listGrantedOptionalHostPermissions: () => mocks.listGrantedOptionalHostPermissions(),
  reconcileOptionalHostPermissions: (...args: unknown[]) =>
    mocks.reconcileOptionalHostPermissions(...args),
  revokeOptionalHostPermissions: (...args: unknown[]) =>
    mocks.revokeOptionalHostPermissions(...args),
  revokeAllOptionalHostPermissions: () => mocks.revokeAllOptionalHostPermissions(),
}));

vi.mock('@/platform/messaging', () => ({
  request: (...args: unknown[]) => mocks.request(...args),
}));

vi.mock('@/platform/secrets', async () => {
  const actual = await vi.importActual<typeof SecretsModule>('@/platform/secrets');
  return {
    ...actual,
    getApiKey: (...args: unknown[]) => mocks.getApiKey(...args),
    getApiKeyStatus: (...args: unknown[]) => mocks.getApiKeyStatus(...args),
    saveApiKey: (...args: unknown[]) => mocks.saveApiKey(...args),
    clearApiKey: (...args: unknown[]) => mocks.clearApiKey(...args),
  };
});

function makeConfiguredDb(): AnexoDb {
  const db = createDefaultDb(1000);
  db.settings.locale = 'en';
  db.settings.ai = {
    ...db.settings.ai,
    enabled: true,
    preset: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-5',
    keyStorage: 'device',
    keyHint: '9999',
  };
  return db;
}

describe('useAiSettingsForm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    const initialDb = makeConfiguredDb();
    mocks.listGrantedOptionalHostPermissions.mockResolvedValue([]);
    mocks.getApiKeyStatus.mockResolvedValue({
      state: 'bound',
      origin: 'https://api.openai.com',
    } satisfies ApiKeyStatus);
    mocks.getApiKey.mockResolvedValue('sk-openai-9999');
    mocks.permissionsRequest.mockResolvedValue(true);
    mocks.dispatchDbCommand.mockImplementation(
      async (command: { kind: string; patch?: { ai?: Partial<AnexoDb['settings']['ai']> } }) => ({
        ...initialDb,
        settings: {
          ...initialDb.settings,
          ai: {
            ...initialDb.settings.ai,
            ...command.patch?.ai,
          },
        },
      }),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('clears the saved banner after 1800 ms and resets the timer on re-save', async () => {
    const db = makeConfiguredDb();
    const setDb = vi.fn();
    const setError = vi.fn();

    const { result } = renderHook(() => useAiSettingsForm({ db, setDb, setError }));

    await act(async () => {
      await result.current.hydrateFromSnapshot(db, () => true);
    });

    await act(async () => {
      await result.current.onSave();
    });
    expect(result.current.saveStatus).toEqual({ kind: 'saved' });

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(result.current.saveStatus).toEqual({ kind: 'saved' });

    // Re-saving resets the 1800 ms timeout instead of letting the first timer clear it at +800 ms.
    await act(async () => {
      await result.current.onSave();
    });
    expect(result.current.saveStatus).toEqual({ kind: 'saved' });

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(result.current.saveStatus).toEqual({ kind: 'saved' });

    act(() => {
      vi.advanceTimersByTime(SAVED_BANNER_DURATION_MS - 1000);
    });
    expect(result.current.saveStatus).toEqual({ kind: 'idle' });
  });

  it('clears pending saved-banner timeout on unmount without leaking timers', async () => {
    const db = makeConfiguredDb();
    const setDb = vi.fn();
    const setError = vi.fn();
    const clearTimeoutSpy = vi.spyOn(window, 'clearTimeout');

    const { result, unmount } = renderHook(() => useAiSettingsForm({ db, setDb, setError }));

    await act(async () => {
      await result.current.hydrateFromSnapshot(db, () => true);
    });

    await act(async () => {
      await result.current.onSave();
    });
    expect(result.current.saveStatus).toEqual({ kind: 'saved' });

    unmount();
    expect(clearTimeoutSpy).toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(SAVED_BANNER_DURATION_MS * 2);
    });
    clearTimeoutSpy.mockRestore();
  });

  it('clears saveStatus and timer when editing form or key input, and handles save/clear errors', async () => {
    const db = makeConfiguredDb();
    const setDb = vi.fn();
    const setError = vi.fn();

    const { result } = renderHook(() => useAiSettingsForm({ db, setDb, setError }));

    await act(async () => {
      await result.current.hydrateFromSnapshot(db, () => true);
    });

    await act(async () => {
      await result.current.onSave();
    });
    expect(result.current.saveStatus).toEqual({ kind: 'saved' });

    act(() => {
      result.current.onKeyInputChange('sk-typing');
    });
    expect(result.current.saveStatus).toEqual({ kind: 'idle' });

    mocks.dispatchDbCommand.mockRejectedValueOnce(new Error('Storage full'));
    await act(async () => {
      await result.current.onTest();
    });
    expect(setError).toHaveBeenCalledWith('Storage full');
    expect(mocks.request).not.toHaveBeenCalled();

    mocks.clearApiKey.mockRejectedValueOnce(new Error('Clear failed'));
    await act(async () => {
      await result.current.onClearKey();
    });
    expect(setError).toHaveBeenCalledWith('Clear failed');
  });
});
