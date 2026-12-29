import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BackupSummary } from '@/data/db-service';
import { createDefaultDb } from '@/data/defaults';
import { serializeDb } from '@/data/import-export';
import type { AnexoDb } from '@/data/schema';
import { OptionsPage } from '@/features/options/OptionsPage';
import type * as SecretsModule from '@/platform/secrets';
import type { ApiKeyStatus } from '@/platform/secrets';

const mocks = vi.hoisted(() => ({
  fetchDbSnapshot: vi.fn<() => Promise<AnexoDb>>(),
  dispatchDbCommand: vi.fn(),
  watchDb: vi.fn<(cb: (db: AnexoDb) => void) => () => void>(),
  fetchBackups: vi.fn<() => Promise<BackupSummary[]>>(),
  restoreDbBackup: vi.fn(),
  deleteDbBackup: vi.fn(),
  clearDbBackups: vi.fn(),
  downloadText: vi.fn(),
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

vi.mock('@/data/import-export', async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  return {
    ...original,
    downloadText: (...args: unknown[]) => mocks.downloadText(...args),
  };
});

vi.mock('@/data/repository', () => ({
  fetchDbSnapshot: () => mocks.fetchDbSnapshot(),
  dispatchDbCommand: (...args: unknown[]) => mocks.dispatchDbCommand(...args),
  watchDb: (cb: (db: AnexoDb) => void) => mocks.watchDb(cb),
  fetchBackups: () => mocks.fetchBackups(),
  restoreDbBackup: (...args: unknown[]) => mocks.restoreDbBackup(...args),
  deleteDbBackup: (...args: unknown[]) => mocks.deleteDbBackup(...args),
  clearDbBackups: () => mocks.clearDbBackups(),
}));

vi.mock('@/platform/permissions', () => ({
  getActiveOptionalHostOrigin: () => 'https://api.openai.com/*',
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

function makeJsonFile(name: string, content: string): File {
  const file = new File([content], name, { type: 'application/json' });
  Object.defineProperty(file, 'text', {
    configurable: true,
    value: async () => content,
  });
  return file;
}

let watchDbCallback: ((db: AnexoDb) => void) | null = null;

beforeEach(() => {
  vi.clearAllMocks();
  watchDbCallback = null;
  const initialDb = makeOpenAiDb();
  mocks.fetchDbSnapshot.mockResolvedValue(initialDb);
  mocks.watchDb.mockImplementation((cb) => {
    watchDbCallback = cb;
    return () => {};
  });
  mocks.fetchBackups.mockResolvedValue([]);
  mocks.restoreDbBackup.mockResolvedValue(createDefaultDb(3000));
  mocks.deleteDbBackup.mockResolvedValue(undefined);
  mocks.clearDbBackups.mockResolvedValue(undefined);
  mocks.listGrantedOptionalHostPermissions.mockResolvedValue([]);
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
      if (command.kind === 'db/reset') {
        const reset = createDefaultDb(4000);
        reset.settings.locale = 'en';
        return reset;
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
  mocks.request.mockResolvedValue({ latencyMs: 42, models: 1, reply: null });
});

describe('OptionsPage', () => {
  it('hides saved key on preset switch to Ollama and clears stale key and hint on save', async () => {
    render(<OptionsPage />);

    await screen.findByText(/Saved key ends in •••• 9999/);
    expect(screen.getByText('Configured')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear key' })).toBeInTheDocument();

    const presetSelect = screen.getByLabelText('Preset');
    fireEvent.change(presetSelect, { target: { value: 'ollama' } });

    expect(screen.queryByText(/Saved key ends in/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Clear key' })).not.toBeInTheDocument();
    expect(
      screen.getByText('Provider changed — no API key is saved for this host yet.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Model')).toHaveAttribute('placeholder', 'e.g. llama3.2');
    expect(screen.getByLabelText('Utility model')).toHaveAttribute(
      'placeholder',
      'e.g. llama3.2:3b',
    );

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
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    expect(screen.getByText('Configured')).toBeInTheDocument();
  });

  it('disables AI and clears stale key when switching to another HTTPS host with blank key input', async () => {
    render(<OptionsPage />);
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
    expect(await screen.findByText('Not configured')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      'Settings saved, but AI features stay off until you add: API key.',
    );
    expect(screen.queryByText('Saved')).not.toBeInTheDocument();
  });

  it('migrates the origin-bound key cleanly when changing storage mode without changing origin', async () => {
    render(<OptionsPage />);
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

    render(<OptionsPage />);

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
    expect(await screen.findByText('Not configured')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      'Settings saved, but AI features stay off until you add: API key.',
    );
    expect(screen.queryByText('Saved')).not.toBeInTheDocument();
  });

  it('saves a newly entered API key, tests provider connectivity, and clears the key', async () => {
    render(<OptionsPage />);
    await screen.findByText(/Saved key ends in •••• 9999/);

    const keyInput = screen.getByPlaceholderText('A key is saved — leave blank to keep it');
    fireEvent.change(keyInput, { target: { value: 'sk-fresh-1234' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(mocks.saveApiKey).toHaveBeenCalledWith(
        'sk-fresh-1234',
        'device',
        'https://api.openai.com/v1',
      );
    });
    expect(await screen.findByText('Saved')).toBeInTheDocument();

    // Test connection succeeds
    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));
    expect(await screen.findByText('Connected in 42 ms')).toBeInTheDocument();
    expect(mocks.request).toHaveBeenCalledWith({ type: 'ai:test' });

    // Test connection failure surfaces error
    mocks.request.mockRejectedValueOnce(new Error('401 Unauthorized'));
    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));
    expect(await screen.findByText('401 Unauthorized')).toBeInTheDocument();

    // Clear key reconciles permissions and flips readiness badge immediately
    fireEvent.click(screen.getByRole('button', { name: 'Clear key' }));
    await waitFor(() => {
      expect(mocks.clearApiKey).toHaveBeenCalledTimes(1);
      expect(mocks.reconcileOptionalHostPermissions).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText('Not configured')).toBeInTheDocument();
  });

  it('handles denied and errored host permission requests during save and test', async () => {
    render(<OptionsPage />);
    await screen.findByText(/Saved key ends in •••• 9999/);

    mocks.permissionsRequest.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/Host access was not granted/i)).toBeInTheDocument();
    expect(mocks.dispatchDbCommand).not.toHaveBeenCalled();

    mocks.permissionsRequest.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));
    await waitFor(() => {
      expect(screen.getAllByText(/Host access was not granted/i)).toHaveLength(2);
    });
    expect(mocks.request).not.toHaveBeenCalled();

    mocks.permissionsRequest.mockRejectedValueOnce(new Error('Invalid host pattern'));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Invalid host pattern')).toBeInTheDocument();
  });

  it('does not overwrite unsaved AI form edits when an unrelated watchDb event fires', async () => {
    render(<OptionsPage />);
    await screen.findByText(/Saved key ends in •••• 9999/);

    const modelInput = screen.getByLabelText('Model') as HTMLInputElement;
    fireEvent.change(modelInput, { target: { value: 'gpt-5-edited' } });
    expect(modelInput.value).toBe('gpt-5-edited');

    const unrelatedUpdate = makeOpenAiDb();
    unrelatedUpdate.revision = 99;
    unrelatedUpdate.settings.theme = 'dark';
    act(() => {
      watchDbCallback?.(unrelatedUpdate);
    });

    expect(modelInput.value).toBe('gpt-5-edited');
  });

  it('revokes individual and all granted optional host permissions', async () => {
    mocks.listGrantedOptionalHostPermissions.mockResolvedValue([
      'https://api.openai.com/*',
      'https://api.anthropic.com/*',
    ]);

    render(<OptionsPage />);
    await screen.findByText('https://api.anthropic.com/*');

    const revokeButtons = screen.getAllByRole('button', { name: 'Revoke' });
    fireEvent.click(revokeButtons[0]!);
    await waitFor(() => {
      expect(mocks.revokeOptionalHostPermissions).toHaveBeenCalledWith([
        'https://api.openai.com/*',
      ]);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Revoke all' }));
    await waitFor(() => {
      expect(mocks.revokeAllOptionalHostPermissions).toHaveBeenCalledTimes(1);
    });
  });

  it('supports data export, keyboard-safe file import, backup restore/delete/clear, and full reset', async () => {
    mocks.fetchBackups.mockResolvedValue([
      {
        key: 'anexo:backup:1700000000000',
        timestamp: 1_700_000_000_000,
        valid: true,
        folders: 2,
        bookmarks: 1,
        notes: 0,
        prompts: 3,
      },
    ]);

    const { container } = render(<OptionsPage />);
    await screen.findByText(/Saved key ends in •••• 9999/);

    // Hidden file input preserves tabIndex={-1}
    const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    expect(fileInput).toHaveAttribute('tabindex', '-1');

    // Export
    fireEvent.click(screen.getByRole('button', { name: 'Export data' }));
    expect(mocks.downloadText).toHaveBeenCalledTimes(1);

    // Import preview & merge confirm
    const incoming = createDefaultDb(5000);
    incoming.revision = 7;
    fireEvent.change(fileInput, {
      target: { files: [makeJsonFile('options-backup.json', serializeDb(incoming))] },
    });
    expect(await screen.findByText(/options-backup\.json/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Merge backup' }));
    await waitFor(() => {
      expect(mocks.dispatchDbCommand).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'db/merge' }),
      );
    });

    // Backup restore, delete, clear
    fireEvent.click(await screen.findByRole('button', { name: 'Restore' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => {
      expect(mocks.restoreDbBackup).toHaveBeenCalledWith('anexo:backup:1700000000000');
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => {
      expect(mocks.deleteDbBackup).toHaveBeenCalledWith('anexo:backup:1700000000000');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Clear all backups' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => {
      expect(mocks.clearDbBackups).toHaveBeenCalledTimes(1);
    });

    // Two-step workspace reset dispatches db/resetWorkspace
    fireEvent.click(screen.getByRole('button', { name: 'Clear workspace data' }));
    expect(screen.getByRole('note')).toHaveTextContent(/AI settings and API keys stay intact/i);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(mocks.dispatchDbCommand).not.toHaveBeenCalledWith({ kind: 'db/resetWorkspace' });

    fireEvent.click(screen.getByRole('button', { name: 'Clear workspace data' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => {
      expect(mocks.dispatchDbCommand).toHaveBeenCalledWith({ kind: 'db/resetWorkspace' });
    });

    // Two-step full reset dispatches db/reset
    fireEvent.click(screen.getByRole('button', { name: 'Clear all data' }));
    expect(screen.getByRole('alert')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => {
      expect(mocks.dispatchDbCommand).toHaveBeenCalledWith({ kind: 'db/reset' });
    });
  });

  it('shows Not configured and missing-field warning when saving with a blank model, then clears warning on edit', async () => {
    render(<OptionsPage />);
    await screen.findByText(/Saved key ends in •••• 9999/);
    expect(screen.getByText('Configured')).toBeInTheDocument();

    const modelInput = screen.getByLabelText('Model');
    expect(modelInput).toHaveAttribute('placeholder', 'e.g. gpt-5');
    fireEvent.change(modelInput, { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Not configured')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      'Settings saved, but AI features stay off until you add: Model.',
    );
    expect(screen.queryByText('Saved')).not.toBeInTheDocument();

    // Editing the model field clears the incomplete-save warning
    fireEvent.change(modelInput, { target: { value: 'gpt-5' } });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('updates preset-specific placeholders and saves utility model, reasoning, thinking budget, temperature, max tokens, and streaming', async () => {
    render(<OptionsPage />);
    await screen.findByText(/Saved key ends in •••• 9999/);

    // Switch to Anthropic preset and verify example placeholders
    fireEvent.change(screen.getByLabelText('Preset'), { target: { value: 'anthropic' } });
    expect(screen.getByLabelText('Model')).toHaveAttribute('placeholder', 'e.g. claude-sonnet-4-5');
    expect(screen.getByLabelText('Utility model')).toHaveAttribute(
      'placeholder',
      'e.g. claude-haiku-4-5',
    );

    // Switch back to OpenAI so existing bound key applies
    fireEvent.change(screen.getByLabelText('Preset'), { target: { value: 'openai' } });

    fireEvent.change(screen.getByLabelText('Utility model'), {
      target: { value: 'gpt-5-mini' },
    });
    fireEvent.change(screen.getByLabelText('Reasoning effort'), {
      target: { value: 'high' },
    });
    fireEvent.change(screen.getByLabelText(/^Thinking budget/), {
      target: { value: '4096' },
    });
    fireEvent.change(screen.getByLabelText('Temperature'), {
      target: { value: '0.7' },
    });
    fireEvent.change(screen.getByLabelText('Max output tokens'), {
      target: { value: '4096' },
    });
    fireEvent.click(screen.getByRole('switch', { name: 'Stream responses' }));

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(mocks.dispatchDbCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'settings/patch',
          patch: {
            ai: expect.objectContaining({
              utilityModel: 'gpt-5-mini',
              reasoningEffort: 'high',
              thinkingBudget: 4096,
              temperature: 0.7,
              maxOutputTokens: 4096,
              stream: false,
              enabled: true,
            }),
          },
        }),
      );
    });
  });

  it('shows import commit errors inline inside ImportPreviewDialog, clears on mode switch or retry, and leaves no stale page error on cancel', async () => {
    const { container } = render(<OptionsPage />);
    await screen.findByText(/Saved key ends in •••• 9999/);

    const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const incoming = createDefaultDb(5000);
    incoming.revision = 7;

    // 1. Pre-dialog parse error still routes to the page-level banner
    fireEvent.change(fileInput, {
      target: { files: [makeJsonFile('broken.json', '{bad-json')] },
    });
    expect(await screen.findByText('The selected file is not valid JSON')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // 2. Selecting a valid file clears page error and opens the preview dialog
    fireEvent.change(fileInput, {
      target: { files: [makeJsonFile('options-backup.json', serializeDb(incoming))] },
    });
    const dialog = await screen.findByRole('dialog');
    expect(screen.queryByText('The selected file is not valid JSON')).not.toBeInTheDocument();

    // Configure non-default merge options before failing commit
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep newest' }));
    const mergeSettingsCheckbox = within(dialog).getByRole('checkbox') as HTMLInputElement;
    fireEvent.click(mergeSettingsCheckbox);
    expect(mergeSettingsCheckbox.checked).toBe(true);

    // 3. Rejected db/merge keeps dialog open, shows inline alert, and does not duplicate on OptionsPage
    mocks.dispatchDbCommand.mockRejectedValueOnce(new Error('IndexedDB write failed'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Merge backup' }));

    const inlineAlert = await within(dialog).findByRole('alert');
    expect(inlineAlert).toHaveClass('ax-error');
    expect(inlineAlert).toHaveTextContent('IndexedDB write failed');
    expect(container.querySelectorAll('.ax-error')).toHaveLength(1);
    expect(mergeSettingsCheckbox.checked).toBe(true);

    // 4. Switching between Merge and Replace clears the inline error without closing the preview
    fireEvent.click(within(dialog).getByRole('button', { name: 'Replace all' }));
    expect(within(dialog).queryByText('IndexedDB write failed')).not.toBeInTheDocument();
    expect(within(dialog).getByText(/options-backup\.json/)).toBeInTheDocument();

    // 5. Rejected db/replace shows inline error, and canceling leaves no stale page error
    mocks.dispatchDbCommand.mockRejectedValueOnce(new Error('Replace quota exceeded'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Replace all data' }));
    expect(await within(dialog).findByText('Replace quota exceeded')).toBeInTheDocument();
    expect(container.querySelectorAll('.ax-error')).toHaveLength(1);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(container.querySelector('.ax-error')).toBeNull();

    // 6. Re-open, fail merge, then retry and verify error clears and dialog closes on success
    fireEvent.change(fileInput, {
      target: { files: [makeJsonFile('retry-backup.json', serializeDb(incoming))] },
    });
    const retryDialog = await screen.findByRole('dialog');
    fireEvent.click(within(retryDialog).getByRole('button', { name: 'Keep newest' }));
    const retryCheckbox = within(retryDialog).getByRole('checkbox') as HTMLInputElement;
    fireEvent.click(retryCheckbox);

    mocks.dispatchDbCommand.mockRejectedValueOnce(new Error('Transient write error'));
    fireEvent.click(within(retryDialog).getByRole('button', { name: 'Merge backup' }));
    expect(await within(retryDialog).findByText('Transient write error')).toBeInTheDocument();

    fireEvent.click(within(retryDialog).getByRole('button', { name: 'Merge backup' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(mocks.dispatchDbCommand).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: 'db/merge',
        options: { strategy: 'newest', mergeSettings: true },
      }),
    );
    expect(container.querySelector('.ax-error')).toBeNull();
  });
});
