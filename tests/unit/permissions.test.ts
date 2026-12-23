import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiSettings } from '@/data/schema';

const mocks = vi.hoisted(() => ({
  getAll: vi.fn<() => Promise<{ origins?: string[] }>>(),
  remove: vi.fn<(perms: { origins?: string[] }) => Promise<boolean>>(),
  getManifest: vi.fn<() => { host_permissions?: string[] }>(),
  logWarn: vi.fn(),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    permissions: {
      getAll: () => mocks.getAll(),
      remove: (perms: { origins?: string[] }) => mocks.remove(perms),
    },
    runtime: {
      getManifest: () => mocks.getManifest(),
    },
  },
}));

vi.mock('@/platform/logger', () => ({
  log: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: (...args: unknown[]) => mocks.logWarn(...args),
    error: vi.fn(),
  },
}));

import {
  getActiveOptionalHostOrigin,
  getExpectedOptionalHostOrigins,
  getRequiredHostOrigins,
  listGrantedOptionalHostPermissions,
  reconcileOptionalHostPermissions,
  revokeAllOptionalHostPermissions,
  revokeOptionalHostPermissions,
} from '@/platform/permissions';

function makeAi(
  overrides: Partial<AiSettings> = {},
): Pick<AiSettings, 'enabled' | 'baseUrl' | 'preset'> {
  return {
    enabled: false,
    preset: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    ...overrides,
  };
}

beforeEach(() => {
  mocks.getAll.mockReset();
  mocks.remove.mockReset();
  mocks.getManifest.mockReset();
  mocks.logWarn.mockReset();
  mocks.getManifest.mockReturnValue({
    host_permissions: ['https://chatgpt.com/*', 'https://chat.openai.com/*'],
  });
  mocks.getAll.mockResolvedValue({ origins: [] });
  mocks.remove.mockResolvedValue(true);
});

describe('required host origin filtering', () => {
  it('excludes required ChatGPT origins from granted optional host permissions', async () => {
    mocks.getAll.mockResolvedValue({
      origins: [
        'https://chatgpt.com/*',
        'https://chat.openai.com/*',
        'https://api.anthropic.com/*',
        'https://api.openai.com/*',
      ],
    });

    const origins = await listGrantedOptionalHostPermissions();

    expect(origins).toEqual(['https://api.anthropic.com/*', 'https://api.openai.com/*']);
  });

  it('excludes E2E http://127.0.0.1/* when listed in manifest host_permissions', async () => {
    mocks.getManifest.mockReturnValue({
      host_permissions: [
        'https://chatgpt.com/*',
        'https://chat.openai.com/*',
        'http://127.0.0.1/*',
      ],
    });
    mocks.getAll.mockResolvedValue({
      origins: [
        'https://chatgpt.com/*',
        'https://chat.openai.com/*',
        'http://127.0.0.1/*',
        'https://api.openai.com/*',
      ],
    });

    expect(getRequiredHostOrigins().has('http://127.0.0.1/*')).toBe(true);
    expect(await listGrantedOptionalHostPermissions()).toEqual(['https://api.openai.com/*']);
  });

  it('never attempts to revoke required manifest host permissions', async () => {
    mocks.getManifest.mockReturnValue({
      host_permissions: [
        'https://chatgpt.com/*',
        'https://chat.openai.com/*',
        'http://127.0.0.1/*',
      ],
    });

    const removed = await revokeOptionalHostPermissions([
      'https://chatgpt.com/*',
      'https://chat.openai.com/*',
      'http://127.0.0.1/*',
    ]);

    expect(removed).toEqual([]);
    expect(mocks.remove).not.toHaveBeenCalled();
  });
});

describe('expected optional host origins', () => {
  it('returns the normalized origin for an enabled remote provider', () => {
    const ai = makeAi({ enabled: true, preset: 'openai', baseUrl: 'https://api.openai.com/v1' });
    expect(getActiveOptionalHostOrigin(ai)).toBe('https://api.openai.com/*');
    expect(getExpectedOptionalHostOrigins(ai)).toEqual(['https://api.openai.com/*']);
  });

  it('returns an empty list when AI is disabled or baseUrl is invalid', () => {
    expect(getExpectedOptionalHostOrigins(makeAi({ enabled: false }))).toEqual([]);
    expect(getExpectedOptionalHostOrigins(makeAi({ enabled: true, baseUrl: '' }))).toEqual([]);
    expect(
      getExpectedOptionalHostOrigins(makeAi({ enabled: true, baseUrl: 'http://example.com/v1' })),
    ).toEqual([]);
  });

  it('preserves local provider origins when an enabled local provider is saved without an API key', () => {
    const ollama = makeAi({
      enabled: true,
      preset: 'ollama',
      baseUrl: 'http://localhost:11434/v1',
    });
    const lmstudio = makeAi({
      enabled: true,
      preset: 'lmstudio',
      baseUrl: 'http://127.0.0.1:1234/v1',
    });

    expect(getExpectedOptionalHostOrigins(ollama)).toEqual(['http://localhost/*']);
    expect(getExpectedOptionalHostOrigins(lmstudio)).toEqual(['http://127.0.0.1/*']);
  });
});

describe('reconcileOptionalHostPermissions', () => {
  it('revokes stale provider origin when switching providers and keeps the active origin', async () => {
    mocks.getAll.mockResolvedValue({
      origins: [
        'https://chatgpt.com/*',
        'https://chat.openai.com/*',
        'https://api.openai.com/*',
        'https://api.anthropic.com/*',
      ],
    });

    const removed = await reconcileOptionalHostPermissions(
      makeAi({ enabled: true, preset: 'anthropic', baseUrl: 'https://api.anthropic.com/v1' }),
    );

    expect(removed).toEqual(['https://api.openai.com/*']);
    expect(mocks.remove).toHaveBeenCalledTimes(1);
    expect(mocks.remove).toHaveBeenCalledWith({ origins: ['https://api.openai.com/*'] });
  });

  it('keeps local provider origin and revokes previous remote provider origin', async () => {
    mocks.getAll.mockResolvedValue({
      origins: ['https://chatgpt.com/*', 'https://api.openai.com/*', 'http://localhost/*'],
    });

    const removed = await reconcileOptionalHostPermissions(
      makeAi({ enabled: true, preset: 'ollama', baseUrl: 'http://localhost:11434/v1' }),
    );

    expect(removed).toEqual(['https://api.openai.com/*']);
    expect(mocks.remove).toHaveBeenCalledWith({ origins: ['https://api.openai.com/*'] });
  });

  it('revokes all optional origins when AI is disabled (key cleared) or on revokeAll', async () => {
    mocks.getAll.mockResolvedValue({
      origins: [
        'https://chatgpt.com/*',
        'https://chat.openai.com/*',
        'https://api.openai.com/*',
        'https://openrouter.ai/*',
      ],
    });

    const removed = await reconcileOptionalHostPermissions(makeAi({ enabled: false }));
    expect(removed).toEqual(['https://api.openai.com/*', 'https://openrouter.ai/*']);
    expect(mocks.remove).toHaveBeenCalledWith({
      origins: ['https://api.openai.com/*', 'https://openrouter.ai/*'],
    });

    mocks.remove.mockClear();
    const removedAll = await revokeAllOptionalHostPermissions();
    expect(removedAll).toEqual(['https://api.openai.com/*', 'https://openrouter.ai/*']);
    expect(mocks.remove).toHaveBeenCalledWith({
      origins: ['https://api.openai.com/*', 'https://openrouter.ai/*'],
    });
  });

  it('handles permission API failures non-fatally and logs a warning', async () => {
    mocks.getAll.mockRejectedValueOnce(new Error('Permissions API unavailable'));
    expect(await listGrantedOptionalHostPermissions()).toEqual([]);
    expect(mocks.logWarn).toHaveBeenCalled();

    mocks.logWarn.mockClear();
    mocks.getAll.mockResolvedValueOnce({ origins: ['https://api.openai.com/*'] });
    mocks.remove.mockRejectedValueOnce(new Error('Cannot remove origin'));

    expect(await revokeAllOptionalHostPermissions()).toEqual([]);
    expect(mocks.logWarn).toHaveBeenCalled();
  });
});
