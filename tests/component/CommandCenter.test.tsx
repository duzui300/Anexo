import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { ChatGptApiError } from '@/chatgpt/client';
import { createDefaultDb } from '@/data/defaults';
import { serializeDb } from '@/data/import-export';
import { CommandCenter } from '@/features/command-center/CommandCenter';
import { setLocale } from '@/i18n';
import { useDbStore } from '@/stores/db-store';
import { resetUiStore, seedDbStore } from '../helpers/test-harness';

const mocks = vi.hoisted(() => ({
  updateSettings: vi.fn(async (_patch?: unknown) => {}),
  resetData: vi.fn(async () => {}),
  checkBackend: vi.fn(async (): Promise<{ ok: boolean; plan?: string }> => ({
    ok: true,
    plan: 'plus',
  })),
  downloadText: vi.fn(),
  dispatchDbCommand: vi.fn(async (_cmd?: unknown) => createDefaultDb(2_000)),
  fetchBackups: vi.fn(
    async () =>
      [] as Array<{
        key: string;
        timestamp: number;
        valid: boolean;
        folders: number;
        bookmarks: number;
        notes: number;
        prompts: number;
      }>,
  ),
  restoreDbBackup: vi.fn(async (_key?: string) => createDefaultDb(3_000)),
  deleteDbBackup: vi.fn(async (_key?: string) => {}),
  clearDbBackups: vi.fn(async () => {}),
  request: vi.fn(async (_msg?: unknown) => {}),
  getLocalBytesInUse: vi.fn(async (): Promise<number | null> => 2048),
  getConversationId: vi.fn((): string | null => 'conv-42'),
  probeCapabilities: vi.fn(() => ({
    composer: true,
    sendButton: true,
    sidebar: false,
  })),
}));

vi.mock('wxt/browser', async () => {
  const { createBrowserMock } = await import('../helpers/test-harness');
  return { browser: createBrowserMock('0.4.2') };
});

vi.mock('@/stores/actions', () => ({
  updateSettings: (patch: unknown) => mocks.updateSettings(patch),
  resetData: () => mocks.resetData(),
  dispatchAndCommit: vi.fn(async () => {}),
}));

vi.mock('@/chatgpt/conversations', () => ({
  checkBackend: () => mocks.checkBackend(),
}));

vi.mock('@/chatgpt/selectors', async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  return {
    ...original,
    getConversationId: () => mocks.getConversationId(),
    probeCapabilities: () => mocks.probeCapabilities(),
  };
});

vi.mock('@/data/import-export', async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  return {
    ...original,
    downloadText: (...args: unknown[]) => mocks.downloadText(...args),
  };
});

vi.mock('@/data/repository', () => ({
  dispatchDbCommand: (cmd: unknown) => mocks.dispatchDbCommand(cmd),
  fetchBackups: () => mocks.fetchBackups(),
  restoreDbBackup: (key: string) => mocks.restoreDbBackup(key),
  deleteDbBackup: (key: string) => mocks.deleteDbBackup(key),
  clearDbBackups: () => mocks.clearDbBackups(),
}));

vi.mock('@/platform/messaging', () => ({
  request: (msg: unknown) => mocks.request(msg),
}));

vi.mock('@/platform/storage', () => ({
  getLocalBytesInUse: () => mocks.getLocalBytesInUse(),
}));

function makeJsonFile(name: string, content: string): File {
  const file = new File([content], name, { type: 'application/json' });
  Object.defineProperty(file, 'text', {
    configurable: true,
    value: async () => content,
  });
  return file;
}

beforeEach(() => {
  setLocale('en');
  mocks.updateSettings.mockReset().mockResolvedValue(undefined);
  mocks.resetData.mockReset().mockResolvedValue(undefined);
  mocks.checkBackend.mockReset().mockResolvedValue({ ok: true, plan: 'plus' });
  mocks.downloadText.mockReset();
  mocks.dispatchDbCommand.mockReset().mockResolvedValue(createDefaultDb(2_000));
  mocks.fetchBackups.mockReset().mockResolvedValue([]);
  mocks.restoreDbBackup.mockReset().mockResolvedValue(createDefaultDb(3_000));
  mocks.deleteDbBackup.mockReset().mockResolvedValue(undefined);
  mocks.clearDbBackups.mockReset().mockResolvedValue(undefined);
  mocks.request.mockReset().mockResolvedValue(undefined);
  mocks.getLocalBytesInUse.mockReset().mockResolvedValue(2048);
  mocks.getConversationId.mockReset().mockReturnValue('conv-42');
  mocks.probeCapabilities.mockReset().mockReturnValue({
    composer: true,
    sendButton: true,
    sidebar: false,
  });
  vi.mocked(browser.runtime.getManifest).mockReturnValue({ version: '0.4.2' } as ReturnType<
    typeof browser.runtime.getManifest
  >);
  seedDbStore();
  resetUiStore();
});

afterEach(() => {
  cleanup();
  setLocale('en');
});

describe('CommandCenter', () => {
  it('patches settings toggles, theme, language, follow-ups, and surfaces patch errors', async () => {
    const onClose = vi.fn();
    render(<CommandCenter onClose={onClose} />);

    expect(await screen.findByText('2.0 KB')).toBeInTheDocument();

    // Toggle sidebar feature switch
    fireEvent.click(screen.getByRole('switch', { name: 'Conversation organizer' }));
    await waitFor(() => {
      expect(mocks.updateSettings).toHaveBeenCalledWith({ features: { sidebar: false } });
    });

    // Toggle bookmarks switch
    fireEvent.click(screen.getByRole('switch', { name: 'Bookmarks' }));
    await waitFor(() => {
      expect(mocks.updateSettings).toHaveBeenCalledWith({ features: { bookmarks: false } });
    });

    // Change theme via segmented control
    fireEvent.click(screen.getByRole('button', { name: 'Dark' }));
    await waitFor(() => {
      expect(mocks.updateSettings).toHaveBeenCalledWith({ theme: 'dark' });
    });

    // Change follow-ups mode
    fireEvent.change(screen.getByRole('combobox', { name: 'Follow-up suggestions' }), {
      target: { value: 'ai' },
    });
    await waitFor(() => {
      expect(mocks.updateSettings).toHaveBeenCalledWith({ features: { followUps: 'ai' } });
    });

    // Change language select
    fireEvent.change(screen.getByRole('combobox', { name: 'Language' }), {
      target: { value: 'en' },
    });
    await waitFor(() => {
      expect(mocks.updateSettings).toHaveBeenCalledWith({ locale: 'en' });
    });

    // Open AI options
    fireEvent.click(screen.getByRole('button', { name: 'Open AI settings' }));
    expect(mocks.request).toHaveBeenCalledWith({ type: 'ui:openOptions' });

    // Surface error banner if updateSettings rejects
    mocks.updateSettings.mockRejectedValueOnce(new Error('Storage quota exceeded'));
    fireEvent.click(screen.getByRole('switch', { name: 'Notes' }));
    expect(await screen.findByText('Storage quota exceeded')).toBeInTheDocument();
  });

  it('exports database JSON, shows error banner on invalid import, and confirms valid import', async () => {
    const onClose = vi.fn();
    const { container } = render(<CommandCenter onClose={onClose} />);

    // Export database JSON
    fireEvent.click(screen.getByRole('button', { name: 'Export data' }));
    expect(mocks.downloadText).toHaveBeenCalledTimes(1);
    const [fileName, payload] = mocks.downloadText.mock.calls[0] as [string, string];
    expect(fileName).toMatch(/^anexo-backup-.*\.json$/);
    expect(JSON.parse(payload)).toMatchObject({ schemaVersion: 1 });

    // Invalid JSON import shows error banner
    const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(fileInput, {
      target: { files: [makeJsonFile('broken.json', '{not-valid-json')] },
    });
    expect(await screen.findByText('The selected file is not valid JSON')).toBeInTheDocument();

    // Valid JSON import opens ImportPreviewDialog; Escape cancels preview without closing CommandCenter
    const incoming = createDefaultDb(5_000);
    incoming.revision = 10;
    fireEvent.change(fileInput, {
      target: { files: [makeJsonFile('backup.json', serializeDb(incoming))] },
    });
    expect(await screen.findByText(/backup\.json/)).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByText(/backup\.json/)).toBeNull();
    });
    expect(onClose).not.toHaveBeenCalled();

    // Re-open preview and confirm Merge
    fireEvent.change(fileInput, {
      target: { files: [makeJsonFile('backup.json', serializeDb(incoming))] },
    });
    expect(await screen.findByText(/backup\.json/)).toBeInTheDocument();

    const mergedDb = createDefaultDb(6_000);
    mergedDb.revision = 12;
    mocks.dispatchDbCommand.mockResolvedValueOnce(mergedDb);

    fireEvent.click(screen.getByRole('button', { name: 'Merge backup' }));
    await waitFor(() => {
      expect(mocks.dispatchDbCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'db/merge',
        }),
      );
      expect(useDbStore.getState().db.revision).toBe(12);
    });
  });

  it('requires two-step confirmation for workspace reset and supports backup restore, delete, and clear all', async () => {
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
    const restored = createDefaultDb(9_000);
    restored.revision = 9;
    mocks.restoreDbBackup.mockResolvedValueOnce(restored);

    render(<CommandCenter onClose={vi.fn()} />);

    // Explains workspace reset keeps AI settings/keys and directs to Options for full reset
    expect(
      screen.getByText(/keeping your AI provider settings and API keys.*Options page/i),
    ).toBeInTheDocument();

    // First click opens confirmation with note; Cancel aborts
    fireEvent.click(screen.getByRole('button', { name: 'Clear workspace data' }));
    expect(screen.getByRole('note')).toHaveTextContent(/AI settings and API keys stay intact/i);
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(mocks.resetData).not.toHaveBeenCalled();

    // Second flow confirms workspace reset
    fireEvent.click(screen.getByRole('button', { name: 'Clear workspace data' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => {
      expect(mocks.resetData).toHaveBeenCalledTimes(1);
    });

    // Backup list restore (two-step confirm inside BackupList)
    const restoreBtn = await screen.findByRole('button', { name: 'Restore' });
    fireEvent.click(restoreBtn);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => {
      expect(mocks.restoreDbBackup).toHaveBeenCalledWith('anexo:backup:1700000000000');
      expect(useDbStore.getState().db.revision).toBe(9);
    });

    // Backup list per-item delete (two-step confirm)
    const deleteBtn = await screen.findByRole('button', { name: 'Delete' });
    fireEvent.click(deleteBtn);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => {
      expect(mocks.deleteDbBackup).toHaveBeenCalledWith('anexo:backup:1700000000000');
    });

    // Backup list clear all (two-step confirm)
    mocks.fetchBackups.mockResolvedValueOnce([]);
    fireEvent.click(screen.getByRole('button', { name: 'Clear all backups' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => {
      expect(mocks.clearDbBackups).toHaveBeenCalledTimes(1);
    });
  });

  it('renders About diagnostics and handles backend connection check outcomes', async () => {
    const onClose = vi.fn();
    render(<CommandCenter onClose={onClose} />);

    fireEvent.click(screen.getByRole('button', { name: 'About' }));
    expect(screen.getByText('0.4.2')).toBeInTheDocument();
    expect(screen.getByText('conv-42')).toBeInTheDocument();
    expect(screen.getByText('composer: ✓')).toBeInTheDocument();
    expect(screen.getByText('sidebar: —')).toBeInTheDocument();

    // 1) ok with plan
    fireEvent.click(screen.getByRole('button', { name: 'Check connection' }));
    expect(await screen.findByText('ok · plus')).toBeInTheDocument();

    // 2) 401 unauthorized
    mocks.checkBackend.mockRejectedValueOnce(new ChatGptApiError(401, 'Unauthorized'));
    fireEvent.click(screen.getByRole('button', { name: 'Check connection' }));
    expect(await screen.findByText('Sign in to ChatGPT')).toBeInTheDocument();

    // 3) generic connection error
    mocks.checkBackend.mockRejectedValueOnce(new Error('Network down'));
    fireEvent.click(screen.getByRole('button', { name: 'Check connection' }));
    expect(await screen.findByText('Connection failed')).toBeInTheDocument();

    // Close via close button
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('switches to the Library section and closes on backdrop mousedown', async () => {
    const onClose = vi.fn();
    const { container } = render(<CommandCenter onClose={onClose} />);
    await screen.findByText('2.0 KB');

    fireEvent.click(screen.getByRole('button', { name: 'Library' }));
    expect(screen.getByRole('button', { name: 'Library' })).toHaveAttribute('data-active', 'true');

    const backdrop = container.querySelector<HTMLElement>('.ax-backdrop')!;
    fireEvent.mouseDown(backdrop);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('reflects inactive rail-hosted tools when rightRail is off without resetting saved toggle values', async () => {
    const db = createDefaultDb(1000);
    db.settings.features.rightRail = false;
    db.settings.features.minimap = true;
    db.settings.features.notes = true;
    db.settings.features.followUps = 'heuristic';
    useDbStore.setState({ db, hydrated: true, error: null });

    render(<CommandCenter onClose={vi.fn()} />);
    await screen.findByText('2.0 KB');

    expect(screen.getByRole('switch', { name: 'Right panel' })).toHaveAttribute(
      'aria-checked',
      'false',
    );
    expect(screen.getByRole('switch', { name: 'Minimap' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('switch', { name: 'Notes' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('combobox', { name: 'Follow-up suggestions' })).toHaveValue(
      'heuristic',
    );
    expect(screen.getAllByText('Inactive while the right panel is turned off.')).toHaveLength(3);
  });

  it('keeps ImportPreviewDialog open on Escape while an import is running inside CommandCenter', async () => {
    const onClose = vi.fn();
    let resolveMerge!: (value: ReturnType<typeof createDefaultDb>) => void;
    mocks.dispatchDbCommand.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveMerge = resolve;
        }),
    );

    const { container } = render(<CommandCenter onClose={onClose} />);
    await screen.findByText('2.0 KB');

    const incoming = createDefaultDb(5_000);
    const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(fileInput, {
      target: { files: [makeJsonFile('busy-backup.json', serializeDb(incoming))] },
    });
    expect(await screen.findByText(/busy-backup\.json/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Merge backup' }));
    expect(screen.getByRole('button', { name: 'Importing…' })).toBeDisabled();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByText(/busy-backup\.json/)).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    const nextDb = createDefaultDb(6_000);
    nextDb.revision = 15;
    resolveMerge(nextDb);
    await waitFor(() => {
      expect(screen.queryByText(/busy-backup\.json/)).toBeNull();
    });
    expect(onClose).not.toHaveBeenCalled();
  });
});
