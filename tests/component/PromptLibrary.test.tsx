import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PromptLibrary } from '@/features/command-center/PromptLibrary';
import { createDefaultDb } from '@/data/defaults';
import { useDbStore } from '@/stores/db-store';
import { useUiStore } from '@/stores/ui-store';

const mocks = vi.hoisted(() => ({
  dispatch: vi.fn(async (command: unknown) => command),
}));

vi.mock('@/stores/actions', () => ({
  dispatchAndCommit: (command: unknown) => mocks.dispatch(command),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      id: 'test-extension',
      sendMessage: vi.fn(),
      getURL: vi.fn(() => 'chrome-extension://test-extension/'),
      onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    storage: {
      local: { get: vi.fn(), set: vi.fn(), remove: vi.fn() },
      session: { get: vi.fn(), set: vi.fn(), remove: vi.fn() },
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    },
  },
}));

beforeEach(() => {
  mocks.dispatch.mockClear();
  const db = createDefaultDb(1000);
  useDbStore.setState({ db, hydrated: true, error: null });
  useUiStore.setState({ promptDraft: null });
});

afterEach(() => {
  cleanup();
});

describe('PromptLibrary feature gate', () => {
  it('shows only the disabled message when the feature is off', () => {
    const db = createDefaultDb(1000);
    db.settings.features.promptLibrary = false;
    useDbStore.setState({ db, hydrated: true, error: null });

    const { container } = render(<PromptLibrary />);

    expect(
      screen.getByText('Prompt library is turned off in the Command Center features.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add prompt' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Import' })).toBeNull();
    expect(screen.queryByPlaceholderText('e.g. Code review')).toBeNull();
    expect(container.querySelector('.ax-prompt-list')).toBeNull();
  });
});

describe('PromptLibrary import validation', () => {
  it('imports valid rows and reports malformed rows it skipped', async () => {
    const { container } = render(<PromptLibrary />);
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const payload = JSON.stringify([
      { label: 'Valid', content: 'Valid content' },
      { label: 'Broken', content: 42 },
    ]);
    const file = new File([payload], 'prompts.json', { type: 'application/json' });
    Object.defineProperty(file, 'text', { value: async () => payload });

    await act(async () => {
      fireEvent.change(input, { target: { files: [file] } });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText('Imported 1 prompts. Skipped invalid rows: 1.')).toBeInTheDocument();
    expect(mocks.dispatch).toHaveBeenCalledTimes(1);
    expect(mocks.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'prompt/add',
        prompt: expect.objectContaining({ label: 'Valid', content: 'Valid content' }),
      }),
    );
  });

  it('rejects the file when every row is malformed', async () => {
    const { container } = render(<PromptLibrary />);
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const payload = JSON.stringify([{ label: 'Broken', content: 42 }]);
    const file = new File([payload], 'prompts.json', { type: 'application/json' });
    Object.defineProperty(file, 'text', { value: async () => payload });

    await act(async () => {
      fireEvent.change(input, { target: { files: [file] } });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText('Could not import prompts.')).toBeInTheDocument();
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });
});
