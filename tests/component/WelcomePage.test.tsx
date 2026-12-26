import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultDb } from '@/data/defaults';
import type { AnexoDb } from '@/data/schema';
import { WelcomePage } from '@/features/welcome/WelcomePage';
import { setLocale } from '@/i18n';

const mocks = vi.hoisted(() => ({
  fetchDbSnapshot: vi.fn<() => Promise<AnexoDb>>(),
  dispatchDbCommand: vi.fn(),
  watchDb: vi.fn<(cb: (db: AnexoDb) => void) => () => void>(),
  openOptionsPage: vi.fn(async () => {}),
  tabsCreate: vi.fn(async (..._args: unknown[]) => ({ id: 1 })),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      openOptionsPage: () => mocks.openOptionsPage(),
    },
    tabs: {
      create: (...args: unknown[]) => mocks.tabsCreate(...args),
    },
  },
}));

vi.mock('@/data/repository', () => ({
  fetchDbSnapshot: () => mocks.fetchDbSnapshot(),
  dispatchDbCommand: (...args: unknown[]) => mocks.dispatchDbCommand(...args),
  watchDb: (cb: (db: AnexoDb) => void) => mocks.watchDb(cb),
}));

let watchDbCallback: ((db: AnexoDb) => void) | null = null;
let closeSpy: ReturnType<typeof vi.spyOn>;

function makeDb(locale = 'en', theme: AnexoDb['settings']['theme'] = 'system'): AnexoDb {
  const db = createDefaultDb(1_000);
  db.settings.locale = locale;
  db.settings.theme = theme;
  return db;
}

describe('WelcomePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    watchDbCallback = null;
    setLocale('en');
    closeSpy = vi.spyOn(window, 'close').mockImplementation(() => {});

    const initialDb = makeDb('en');
    mocks.fetchDbSnapshot.mockResolvedValue(initialDb);
    mocks.watchDb.mockImplementation((cb) => {
      watchDbCallback = cb;
      return () => {};
    });
    mocks.dispatchDbCommand.mockImplementation(
      async (command: { kind: string; patch?: { locale?: string } }) => {
        if (command.kind === 'settings/patch' && command.patch?.locale) {
          return makeDb(command.patch.locale, 'dark');
        }
        return initialDb;
      },
    );
  });

  afterEach(() => {
    cleanup();
    closeSpy.mockRestore();
  });

  it('syncs locale from bootstrap snapshot and live watchDb updates', async () => {
    mocks.fetchDbSnapshot.mockResolvedValueOnce(makeDb('zh-CN'));

    render(<WelcomePage />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '简体中文' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    });
    expect(screen.getByRole('button', { name: 'English' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    act(() => {
      watchDbCallback?.(makeDb('en'));
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'English' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    });
  });

  it('navigates across all 3 steps via Next, Back, and sidebar step links', async () => {
    render(<WelcomePage />);
    await waitFor(() => {
      expect(mocks.fetchDbSnapshot).toHaveBeenCalledTimes(1);
    });

    // Step 1 (index 0)
    expect(screen.getByRole('heading', { name: 'Language' })).toBeInTheDocument();
    expect(screen.getByText('1 of 3')).toBeInTheDocument();
    const backBtn = screen.getByRole('button', { name: 'Back' });
    expect(backBtn).toBeDisabled();

    // Advance to Step 2 via Next
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(
      screen.getByRole('heading', { name: 'Everything stays on this device' }),
    ).toBeInTheDocument();
    expect(screen.getByText('2 of 3')).toBeInTheDocument();
    expect(backBtn).not.toBeDisabled();

    // Advance to Step 3 via Next
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('heading', { name: 'Bring your own AI key' })).toBeInTheDocument();
    expect(screen.getByText('3 of 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start using Anexo' })).toBeInTheDocument();

    // Go back to Step 2 via Back
    fireEvent.click(backBtn);
    expect(screen.getByText('2 of 3')).toBeInTheDocument();

    // Jump directly to Step 3 and Step 1 via STEP_KEYS sidebar links
    fireEvent.click(screen.getByRole('button', { name: /AI provider/i }));
    expect(screen.getByText('3 of 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /AI provider/i }).closest('li')).toHaveAttribute(
      'aria-current',
      'step',
    );

    fireEvent.click(screen.getByRole('button', { name: /01.*Language/i }));
    expect(screen.getByText('1 of 3')).toBeInTheDocument();
  });

  it('switches locale and patches settings, and surfaces patch errors', async () => {
    render(<WelcomePage />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'English' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    });

    fireEvent.click(screen.getByRole('button', { name: 'Auto (follow browser)' }));

    await waitFor(() => {
      expect(mocks.dispatchDbCommand).toHaveBeenCalledWith({
        kind: 'settings/patch',
        patch: { locale: 'auto' },
      });
    });
    expect(screen.getByRole('button', { name: 'Auto (follow browser)' })).toHaveAttribute(
      'data-active',
      'true',
    );

    // Rejected settings/patch with Error instance
    mocks.dispatchDbCommand.mockRejectedValueOnce(new Error('Storage write failed'));
    fireEvent.click(screen.getByRole('button', { name: '简体中文' }));
    expect(await screen.findByText('Storage write failed')).toBeInTheDocument();

    // Rejected settings/patch with non-Error value
    mocks.dispatchDbCommand.mockRejectedValueOnce('Quota exceeded');
    fireEvent.click(screen.getByRole('button', { name: 'English' }));
    expect(await screen.findByText('Quota exceeded')).toBeInTheDocument();
  });

  it('opens the options page from step 3 AI settings button', async () => {
    render(<WelcomePage />);
    await waitFor(() => {
      expect(mocks.fetchDbSnapshot).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole('button', { name: /AI provider/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Open AI settings' }));

    expect(mocks.openOptionsPage).toHaveBeenCalledTimes(1);
  });

  it('completes onboarding via Finish with saving disabled state, flags/patch, tabs.create, and window.close', async () => {
    let resolveFlags!: (db: AnexoDb) => void;
    mocks.dispatchDbCommand.mockImplementationOnce(
      () =>
        new Promise<AnexoDb>((resolve) => {
          resolveFlags = resolve;
        }),
    );

    render(<WelcomePage />);
    await waitFor(() => {
      expect(mocks.fetchDbSnapshot).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole('button', { name: /AI provider/i }));
    const finishBtn = screen.getByRole('button', { name: 'Start using Anexo' });
    fireEvent.click(finishBtn);

    expect(finishBtn).toBeDisabled();
    expect(mocks.dispatchDbCommand).toHaveBeenCalledWith({
      kind: 'flags/patch',
      patch: {
        welcomeSeen: true,
        onboardingSeenAt: expect.any(Number),
      },
    });

    await act(async () => {
      resolveFlags(makeDb('en'));
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(mocks.tabsCreate).toHaveBeenCalledWith({ url: 'https://chatgpt.com/' });
      expect(closeSpy).toHaveBeenCalledTimes(1);
    });
  });

  it('completes onboarding via Skip guide and re-enables button on finish errors', async () => {
    render(<WelcomePage />);
    await waitFor(() => {
      expect(mocks.fetchDbSnapshot).toHaveBeenCalledTimes(1);
    });

    // Rejected finish with Error re-enables primary button and shows error
    mocks.dispatchDbCommand.mockRejectedValueOnce(new Error('Flag save failed'));
    fireEvent.click(screen.getByRole('button', { name: 'Skip guide' }));
    expect(await screen.findByText('Flag save failed')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).not.toBeDisabled();

    // Rejected finish with non-Error string
    mocks.dispatchDbCommand.mockRejectedValueOnce('Tab open denied');
    fireEvent.click(screen.getByRole('button', { name: 'Skip guide' }));
    expect(await screen.findByText('Tab open denied')).toBeInTheDocument();

    // Successful Skip flow
    fireEvent.click(screen.getByRole('button', { name: 'Skip guide' }));
    await waitFor(() => {
      expect(mocks.tabsCreate).toHaveBeenCalledWith({ url: 'https://chatgpt.com/' });
      expect(closeSpy).toHaveBeenCalledTimes(1);
    });
  });
});
