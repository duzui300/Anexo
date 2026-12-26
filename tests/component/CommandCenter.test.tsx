import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { ChatGptApiError } from '@/chatgpt/client';
import { createDefaultDb } from '@/data/defaults';
import { CommandCenter } from '@/features/command-center/CommandCenter';
import { setLocale } from '@/i18n';
import { useDbStore } from '@/stores/db-store';
import { resetUiStore, seedDbStore } from '../helpers/test-harness';

const mocks = vi.hoisted(() => ({
  updateSettings: vi.fn(async (_patch?: unknown) => {}),
  checkBackend: vi.fn(async (): Promise<{ ok: boolean; plan?: string }> => ({
    ok: true,
    plan: 'plus',
  })),
  downloadText: vi.fn(),
  fetchBackups: vi.fn(async () => []),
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
  fetchBackups: () => mocks.fetchBackups(),
}));

vi.mock('@/platform/messaging', () => ({
  request: (msg: unknown) => mocks.request(msg),
  openOptionsPage: () => {
    void Promise.resolve(mocks.request({ type: 'ui:openOptions' })).catch(() => {});
  },
}));

vi.mock('@/platform/storage', () => ({
  getLocalBytesInUse: () => mocks.getLocalBytesInUse(),
}));

beforeEach(() => {
  setLocale('en');
  mocks.updateSettings.mockReset().mockResolvedValue(undefined);
  mocks.checkBackend.mockReset().mockResolvedValue({ ok: true, plan: 'plus' });
  mocks.downloadText.mockReset();
  mocks.fetchBackups.mockReset().mockResolvedValue([]);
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

  it('renders a read-only data card with JSON export, storage usage, and Options link without backup fetches or destructive controls', async () => {
    const onClose = vi.fn();
    const { container } = render(<CommandCenter onClose={onClose} />);

    expect(await screen.findByText('2.0 KB')).toBeInTheDocument();
    expect(mocks.fetchBackups).not.toHaveBeenCalled();

    // No destructive controls or file import input in CommandCenter
    expect(screen.queryByRole('button', { name: 'Import data' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear workspace data' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear all data' })).toBeNull();
    expect(container.querySelector('input[type="file"]')).toBeNull();

    // Export database JSON
    fireEvent.click(screen.getByRole('button', { name: 'Export data' }));
    expect(mocks.downloadText).toHaveBeenCalledTimes(1);
    const [fileName, payload] = mocks.downloadText.mock.calls[0] as [string, string];
    expect(fileName).toMatch(/^anexo-backup-.*\.json$/);
    expect(JSON.parse(payload)).toMatchObject({ schemaVersion: 1 });

    // Open Options page for import, backups, and reset
    fireEvent.click(screen.getByRole('button', { name: 'Manage data in Options' }));
    expect(mocks.request).toHaveBeenCalledWith({ type: 'ui:openOptions' });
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

  it('shows sidebar dependency hint on Bulk actions when sidebar is off without resetting saved toggle values', async () => {
    const db = createDefaultDb(1000);
    db.settings.features.sidebar = false;
    db.settings.features.bulk = true;
    db.settings.features.export = true;
    useDbStore.setState({ db, hydrated: true, error: null });

    const { rerender } = render(<CommandCenter onClose={vi.fn()} />);
    await screen.findByText('2.0 KB');

    expect(screen.getByRole('switch', { name: 'Conversation organizer' })).toHaveAttribute(
      'aria-checked',
      'false',
    );
    expect(screen.getByRole('switch', { name: 'Bulk actions' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(screen.getByRole('switch', { name: 'Export' })).toHaveAttribute('aria-checked', 'true');
    expect(
      screen.getAllByText('Inactive while the conversation organizer is turned off.'),
    ).toHaveLength(1);

    // Turning sidebar back on clears the hint
    const nextDb = createDefaultDb(2000);
    nextDb.settings.features.sidebar = true;
    nextDb.settings.features.bulk = true;
    act(() => {
      useDbStore.setState({ db: nextDb, hydrated: true, error: null });
    });
    rerender(<CommandCenter onClose={vi.fn()} />);
    expect(
      screen.queryByText('Inactive while the conversation organizer is turned off.'),
    ).toBeNull();
  });
});
