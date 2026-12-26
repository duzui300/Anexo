import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultDb } from '@/data/defaults';
import type { AnexoDb } from '@/data/schema';
import { PopupPage } from '@/features/popup/PopupPage';
import { setLocale } from '@/i18n';

const mocks = vi.hoisted(() => ({
  fetchDbSnapshot: vi.fn<() => Promise<AnexoDb>>(),
  dispatchDbCommand: vi.fn(),
  watchDb: vi.fn<(cb: (db: AnexoDb) => void) => () => void>(),
  openOptionsPage: vi.fn(async () => {}),
  tabsCreate: vi.fn(async (..._args: unknown[]) => ({ id: 99 })),
  tabsQuery: vi.fn(async (..._args: unknown[]): Promise<Array<{ id?: number }>> => [{ id: 12 }]),
  tabsSendMessage: vi.fn(async (..._args: unknown[]) => ({ ok: true })),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      getManifest: () => ({ version: '0.6.0' }),
      openOptionsPage: () => mocks.openOptionsPage(),
    },
    tabs: {
      create: (...args: unknown[]) => mocks.tabsCreate(...args),
      query: (...args: unknown[]) => mocks.tabsQuery(...args),
      sendMessage: (...args: unknown[]) => mocks.tabsSendMessage(...args),
    },
  },
}));

vi.mock('@/data/repository', () => ({
  fetchDbSnapshot: () => mocks.fetchDbSnapshot(),
  dispatchDbCommand: (...args: unknown[]) => mocks.dispatchDbCommand(...args),
  watchDb: (cb: (db: AnexoDb) => void) => mocks.watchDb(cb),
}));

let closeSpy: ReturnType<typeof vi.spyOn>;

function makeDb(mutate?: (db: AnexoDb) => void): AnexoDb {
  const db = createDefaultDb(1_000);
  db.settings.locale = 'en';
  mutate?.(db);
  return db;
}

describe('PopupPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setLocale('en');
    closeSpy = vi.spyOn(window, 'close').mockImplementation(() => {});

    const initialDb = makeDb();
    mocks.fetchDbSnapshot.mockResolvedValue(initialDb);
    mocks.watchDb.mockReturnValue(() => {});
    mocks.tabsQuery.mockResolvedValue([{ id: 12 }]);
    mocks.tabsSendMessage.mockResolvedValue({ ok: true });
    mocks.dispatchDbCommand.mockImplementation(
      async (command: {
        kind: string;
        patch?: { features?: Partial<AnexoDb['settings']['features']> };
      }) => {
        if (command.kind === 'settings/patch' && command.patch?.features) {
          return makeDb((db) => {
            db.settings.features = {
              ...db.settings.features,
              ...command.patch!.features,
            };
          });
        }
        return initialDb;
      },
    );
  });

  afterEach(() => {
    cleanup();
    closeSpy.mockRestore();
  });

  it('renders loading state before snapshot resolves and footer version', async () => {
    let resolveDb!: (db: AnexoDb) => void;
    mocks.fetchDbSnapshot.mockImplementationOnce(
      () =>
        new Promise<AnexoDb>((resolve) => {
          resolveDb = resolve;
        }),
    );

    render(<PopupPage />);

    expect(screen.getByText('Loading…')).toBeInTheDocument();
    expect(screen.getByText('v0.6.0')).toBeInTheDocument();
    expect(screen.getByText('No account. No telemetry.')).toBeInTheDocument();

    await act(async () => {
      resolveDb(makeDb());
      await Promise.resolve();
    });

    expect(await screen.findByText('Quick access')).toBeInTheDocument();
    expect(screen.queryByText('Loading…')).not.toBeInTheDocument();
  });

  it('displays error banner when bootstrap snapshot fails', async () => {
    mocks.fetchDbSnapshot.mockRejectedValueOnce(new Error('DB unavailable'));

    render(<PopupPage />);

    expect(await screen.findByText('DB unavailable')).toBeInTheDocument();
  });

  it('opens options page from header settings button and opens ChatGPT from primary CTA', async () => {
    render(<PopupPage />);
    await screen.findByText('Quick access');

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(mocks.openOptionsPage).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Open ChatGPT' }));
    await waitFor(() => {
      expect(mocks.tabsCreate).toHaveBeenCalledWith({ url: 'https://chatgpt.com/' });
      expect(closeSpy).toHaveBeenCalledTimes(1);
    });
  });

  it('dispatches settings/patch for sidebar, rightRail, and timestamps toggles and handles errors', async () => {
    render(<PopupPage />);
    await screen.findByText('Quick access');

    fireEvent.click(screen.getByRole('switch', { name: 'Conversation organizer' }));
    await waitFor(() => {
      expect(mocks.dispatchDbCommand).toHaveBeenCalledWith({
        kind: 'settings/patch',
        patch: { features: { sidebar: false } },
      });
    });

    fireEvent.click(screen.getByRole('switch', { name: 'Right panel' }));
    await waitFor(() => {
      expect(mocks.dispatchDbCommand).toHaveBeenCalledWith({
        kind: 'settings/patch',
        patch: { features: { rightRail: false } },
      });
    });

    fireEvent.click(screen.getByRole('switch', { name: 'Message timestamps' }));
    await waitFor(() => {
      expect(mocks.dispatchDbCommand).toHaveBeenCalledWith({
        kind: 'settings/patch',
        patch: { features: { timestamps: false } },
      });
    });

    // Error instance rejection
    mocks.dispatchDbCommand.mockRejectedValueOnce(new Error('Patch failed'));
    fireEvent.click(screen.getByRole('switch', { name: 'Conversation organizer' }));
    expect(await screen.findByText('Patch failed')).toBeInTheDocument();

    // Non-Error rejection
    mocks.dispatchDbCommand.mockRejectedValueOnce('Storage locked');
    fireEvent.click(screen.getByRole('switch', { name: 'Right panel' }));
    expect(await screen.findByText('Storage locked')).toBeInTheDocument();
  });

  it('messages active tab for Command Center and falls back to openChat on missing tab or error', async () => {
    render(<PopupPage />);
    await screen.findByText('Quick access');

    const ccBtn = screen.getByRole('button', { name: 'Command Center' });

    // Happy path: active tab responds to message
    fireEvent.click(ccBtn);
    await waitFor(() => {
      expect(mocks.tabsQuery).toHaveBeenCalledWith({ active: true, currentWindow: true });
      expect(mocks.tabsSendMessage).toHaveBeenCalledWith(12, { type: 'ui:openCommandCenter' });
      expect(closeSpy).toHaveBeenCalledTimes(1);
    });
    expect(mocks.tabsCreate).not.toHaveBeenCalled();

    // Fallback 1: sendMessage throws (non-ChatGPT tab)
    mocks.tabsSendMessage.mockRejectedValueOnce(new Error('Receiving end does not exist'));
    fireEvent.click(ccBtn);
    await waitFor(() => {
      expect(mocks.tabsCreate).toHaveBeenCalledWith({ url: 'https://chatgpt.com/' });
      expect(closeSpy).toHaveBeenCalledTimes(2);
    });

    // Fallback 2: no active tab with id
    mocks.tabsQuery.mockResolvedValueOnce([]);
    fireEvent.click(ccBtn);
    await waitFor(() => {
      expect(mocks.tabsCreate).toHaveBeenCalledTimes(2);
      expect(closeSpy).toHaveBeenCalledTimes(3);
    });
  });

  it('renders AI status badge for enabled with model, enabled without model, and disabled', async () => {
    // 1. Disabled
    mocks.fetchDbSnapshot.mockResolvedValueOnce(
      makeDb((db) => {
        db.settings.ai.enabled = false;
        db.settings.ai.model = '';
      }),
    );
    const { unmount } = render(<PopupPage />);
    expect(await screen.findByText('Not configured')).toBeInTheDocument();
    unmount();

    // 2. Enabled with model
    mocks.fetchDbSnapshot.mockResolvedValueOnce(
      makeDb((db) => {
        db.settings.ai.enabled = true;
        db.settings.ai.model = 'gpt-5';
      }),
    );
    const second = render(<PopupPage />);
    const modelBadge = await screen.findByText('gpt-5');
    expect(modelBadge).toHaveAttribute('title', 'gpt-5');
    second.unmount();

    // 3. Enabled without model
    mocks.fetchDbSnapshot.mockResolvedValueOnce(
      makeDb((db) => {
        db.settings.ai.enabled = true;
        db.settings.ai.model = '';
      }),
    );
    render(<PopupPage />);
    const configuredBadge = await screen.findByText('Configured');
    expect(configuredBadge).not.toHaveAttribute('title');
  });
});
