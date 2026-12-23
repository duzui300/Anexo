import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultDb } from '@/data/defaults';
import type { AnexoDb } from '@/data/schema';
import type * as SecretsModule from '@/platform/secrets';
import type { ApiKeyStatus } from '@/platform/secrets';

const mocks = vi.hoisted(() => ({
  fetchDbSnapshot: vi.fn(),
  dispatchDbCommand: vi.fn(),
  watchDb: vi.fn((..._args: unknown[]) => () => {}),
  fetchBackups: vi.fn(async () => []),
  listGrantedOptionalHostPermissions: vi.fn(async () => []),
  reconcileOptionalHostPermissions: vi.fn(async (..._args: unknown[]) => {}),
  getApiKey: vi.fn(),
  getApiKeyStatus: vi.fn(),
  saveApiKey: vi.fn(async (..._args: unknown[]) => {}),
  clearApiKey: vi.fn(async (..._args: unknown[]) => {}),
  request: vi.fn(async (..._args: unknown[]) => ({ latencyMs: 10, models: 1, reply: null })),
  permissionsRequest: vi.fn(async (..._args: unknown[]) => true),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      getManifest: () => ({ version: '0.5.0' }),
    },
    permissions: {
      request: (...args: unknown[]) => mocks.permissionsRequest(...args),
      onAdded: { addListener: vi.fn(), removeListener: vi.fn() },
      onRemoved: { addListener: vi.fn(), removeListener: vi.fn() },
    },
  },
}));

vi.mock('@/data/repository', () => ({
  fetchDbSnapshot: () => mocks.fetchDbSnapshot(),
  dispatchDbCommand: (...args: unknown[]) => mocks.dispatchDbCommand(...args),
  watchDb: (...args: unknown[]) => mocks.watchDb(...args),
  fetchBackups: () => mocks.fetchBackups(),
  restoreDbBackup: vi.fn(),
  deleteDbBackup: vi.fn(),
  clearDbBackups: vi.fn(),
}));

vi.mock('@/platform/permissions', () => ({
  getActiveOptionalHostOrigin: () => null,
  listGrantedOptionalHostPermissions: () => mocks.listGrantedOptionalHostPermissions(),
  reconcileOptionalHostPermissions: (...args: unknown[]) =>
    mocks.reconcileOptionalHostPermissions(...args),
  revokeOptionalHostPermissions: vi.fn(async () => {}),
  revokeAllOptionalHostPermissions: vi.fn(async () => {}),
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

import { Options } from '@/entrypoints/options/main';

function makeOpenAiDb(): AnexoDb {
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

beforeEach(() => {
  vi.clearAllMocks();
  const initialDb = makeOpenAiDb();
  mocks.fetchDbSnapshot.mockResolvedValue(initialDb);
  mocks.dispatchDbCommand.mockImplementation(
    async (command: { kind: string; patch?: { ai?: Partial<AnexoDb['settings']['ai']> } }) => {
      if (command.kind === 'settings/patch' && command.patch?.ai) {
        return {
          ...initialDb,
          settings: {
            ...initialDb.settings,
            ai: {
              ...initialDb.settings.ai,
              ...command.patch.ai,
            },
          },
        };
      }
      return initialDb;
    },
  );
  mocks.getApiKeyStatus.mockResolvedValue({
    state: 'bound',
    origin: 'https://api.openai.com',
  } satisfies ApiKeyStatus);
  mocks.getApiKey.mockResolvedValue('sk-openai-9999');
  mocks.permissionsRequest.mockResolvedValue(true);
});

describe('Options origin-bound API key transitions', () => {
  it('hides saved key on preset switch to Ollama and clears stale key and hint on save', async () => {
    render(<Options />);

    await screen.findByText(/Saved key ends in •••• 9999/);
    expect(screen.getByRole('button', { name: 'Clear key' })).toBeInTheDocument();

    const presetSelect = screen.getByLabelText('Preset');
    fireEvent.change(presetSelect, { target: { value: 'ollama' } });

    expect(screen.queryByText(/Saved key ends in/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Clear key' })).not.toBeInTheDocument();
    expect(
      screen.getByText('Provider changed — no API key is saved for this host yet.'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(mocks.clearApiKey).toHaveBeenCalledTimes(1);
    });
    expect(mocks.dispatchDbCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'settings/patch',
        patch: {
          ai: expect.objectContaining({
            preset: 'ollama',
            baseUrl: 'http://localhost:11434/v1',
            enabled: true,
            keyHint: null,
          }),
        },
      }),
    );
  });

  it('disables AI and clears stale key when switching to another HTTPS host with blank key input', async () => {
    render(<Options />);
    await screen.findByText(/Saved key ends in •••• 9999/);

    const baseUrlInput = screen.getByLabelText('Base URL');
    fireEvent.change(baseUrlInput, { target: { value: 'https://openrouter.ai/api/v1' } });

    expect(screen.queryByText(/Saved key ends in/)).not.toBeInTheDocument();
    expect(
      screen.getByText('Provider changed — no API key is saved for this host yet.'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(mocks.clearApiKey).toHaveBeenCalledTimes(1);
    });
    expect(mocks.dispatchDbCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'settings/patch',
        patch: {
          ai: expect.objectContaining({
            baseUrl: 'https://openrouter.ai/api/v1',
            enabled: false,
            keyHint: null,
          }),
        },
      }),
    );
  });

  it('migrates the origin-bound key cleanly when changing storage mode without changing origin', async () => {
    render(<Options />);
    await screen.findByText(/Saved key ends in •••• 9999/);

    const storageSelect = screen.getByLabelText('Key storage');
    fireEvent.change(storageSelect, { target: { value: 'session' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(mocks.getApiKey).toHaveBeenCalledWith('device', 'https://api.openai.com/v1');
      expect(mocks.saveApiKey).toHaveBeenCalledWith(
        'sk-openai-9999',
        'session',
        'https://api.openai.com/v1',
      );
    });
    expect(mocks.clearApiKey).not.toHaveBeenCalled();
    expect(mocks.dispatchDbCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'settings/patch',
        patch: {
          ai: expect.objectContaining({
            keyStorage: 'session',
            enabled: true,
            keyHint: '9999',
          }),
        },
      }),
    );
  });

  it('prompts the user to re-enter a legacy unbound key and clears it when saving blank', async () => {
    mocks.getApiKeyStatus.mockResolvedValue({
      state: 'legacy',
      origin: null,
    } satisfies ApiKeyStatus);
    mocks.getApiKey.mockResolvedValue(null);

    render(<Options />);

    await screen.findByText(/missing provider binding/i);
    expect(screen.getByRole('button', { name: 'Clear key' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(mocks.clearApiKey).toHaveBeenCalledTimes(1);
    });
    expect(mocks.dispatchDbCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'settings/patch',
        patch: {
          ai: expect.objectContaining({
            enabled: false,
            keyHint: null,
          }),
        },
      }),
    );
  });
});
