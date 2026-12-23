import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PromptPalette } from '@/app/overlay/PromptPalette';
import { PromptVariableDialog } from '@/app/overlay/PromptVariableDialog';
import { applyCommand, type DbCommand } from '@/data/commands';
import { createDefaultDb } from '@/data/defaults';
import { PROMPT_PACKS, packSource } from '@/domain/prompt-packs';
import { PromptLibrary } from '@/features/command-center/PromptLibrary';
import { useDbStore } from '@/stores/db-store';
import { useUiStore } from '@/stores/ui-store';

const mocks = vi.hoisted(() => ({
  dispatch: vi.fn(async (command: unknown) => command),
  setComposerText: vi.fn((_text: string) => true),
}));

vi.mock('@/stores/actions', () => ({
  dispatchAndCommit: (command: unknown) => mocks.dispatch(command),
}));

vi.mock('@/chatgpt/composer', () => ({
  setComposerText: (text: string) => mocks.setComposerText(text),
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
  mocks.setComposerText.mockClear();
  mocks.setComposerText.mockReturnValue(true);
  const db = createDefaultDb(1000);
  useDbStore.setState({ db, hydrated: true, error: null });
  useUiStore.setState({ promptDraft: null, promptPaletteOpen: false, pendingPrompt: null });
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

describe('PromptLibrary starter packs', () => {
  it('lists all built-in starter packs with Install buttons', () => {
    render(<PromptLibrary />);

    expect(screen.getByText('Starter packs')).toBeInTheDocument();
    for (const pack of PROMPT_PACKS) {
      expect(screen.getByText(pack.name)).toBeInTheDocument();
    }
    expect(screen.getAllByRole('button', { name: 'Install' })).toHaveLength(PROMPT_PACKS.length);
  });

  it('installs a pack with a single atomic batch command containing pack/install and prompt/add', async () => {
    const targetPack = PROMPT_PACKS[0]!;
    mocks.dispatch.mockImplementationOnce(async (command: unknown) => {
      const next = applyCommand(useDbStore.getState().db, command as DbCommand);
      useDbStore.setState({ db: next });
      return next;
    });

    render(<PromptLibrary />);

    const installButtons = screen.getAllByRole('button', { name: 'Install' });
    await act(async () => {
      fireEvent.click(installButtons[0]!);
      await Promise.resolve();
    });

    expect(mocks.dispatch).toHaveBeenCalledTimes(1);
    const dispatched = mocks.dispatch.mock.calls[0]?.[0] as DbCommand;
    expect(dispatched.kind).toBe('batch');
    if (dispatched.kind !== 'batch') throw new Error('Expected batch command');

    expect(dispatched.commands).toHaveLength(1 + targetPack.prompts.length);
    expect(dispatched.commands[0]).toEqual(
      expect.objectContaining({
        kind: 'pack/install',
        pack: expect.objectContaining({
          slug: targetPack.slug,
          name: targetPack.name,
          version: targetPack.version,
        }),
      }),
    );

    const expectedSource = packSource(targetPack.slug);
    for (let i = 0; i < targetPack.prompts.length; i += 1) {
      expect(dispatched.commands[i + 1]).toEqual(
        expect.objectContaining({
          kind: 'prompt/add',
          prompt: expect.objectContaining({
            label: targetPack.prompts[i]!.label,
            content: targetPack.prompts[i]!.content,
            source: expectedSource,
          }),
        }),
      );
    }

    const updatedDb = useDbStore.getState().db;
    expect(Object.values(updatedDb.installedPacks).map((p) => p.slug)).toContain(targetPack.slug);
    expect(
      Object.values(updatedDb.prompts).filter((p) => p.source === expectedSource),
    ).toHaveLength(targetPack.prompts.length);
    expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument();
  });

  it('removes an installed pack and only its prompts atomically', async () => {
    const targetPack = PROMPT_PACKS[0]!;
    const source = packSource(targetPack.slug);
    const db = createDefaultDb(1000);
    db.installedPacks[`pack_${targetPack.slug}`] = {
      id: `pack_${targetPack.slug}`,
      name: targetPack.name,
      slug: targetPack.slug,
      version: targetPack.version,
      installedAt: 1000,
    };
    db.prompts.pack_p1 = {
      id: 'pack_p1',
      label: targetPack.prompts[0]!.label,
      content: targetPack.prompts[0]!.content,
      source,
      sourceMessageId: null,
      createdAt: 1000,
      updatedAt: 1000,
    };
    db.prompts.manual_p1 = {
      id: 'manual_p1',
      label: 'My custom prompt',
      content: 'Keep this manual prompt.',
      source: 'manual',
      sourceMessageId: null,
      createdAt: 1000,
      updatedAt: 1000,
    };
    useDbStore.setState({ db, hydrated: true, error: null });

    mocks.dispatch.mockImplementationOnce(async (command: unknown) => {
      const next = applyCommand(useDbStore.getState().db, command as DbCommand);
      useDbStore.setState({ db: next });
      return next;
    });

    render(<PromptLibrary />);

    const removeButton = screen.getByRole('button', { name: 'Remove' });
    await act(async () => {
      fireEvent.click(removeButton);
      await Promise.resolve();
    });

    expect(mocks.dispatch).toHaveBeenCalledTimes(1);
    const dispatched = mocks.dispatch.mock.calls[0]?.[0] as DbCommand;
    expect(dispatched).toEqual({
      kind: 'batch',
      commands: [
        { kind: 'pack/remove', id: `pack_${targetPack.slug}` },
        { kind: 'prompt/remove', id: 'pack_p1' },
      ],
    });

    const updatedDb = useDbStore.getState().db;
    expect(updatedDb.installedPacks[`pack_${targetPack.slug}`]).toBeUndefined();
    expect(updatedDb.prompts.pack_p1).toBeUndefined();
    expect(updatedDb.prompts.manual_p1).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
  });
});

describe('PromptPalette template variables', () => {
  it('inserts prompts without variables immediately on click', () => {
    const db = createDefaultDb(1000);
    db.prompts.plain = {
      id: 'plain',
      label: 'Plain prompt',
      content: 'Summarize the discussion.',
      source: 'manual',
      sourceMessageId: null,
      createdAt: 1000,
      updatedAt: 1000,
    };
    useDbStore.setState({ db, hydrated: true, error: null });
    useUiStore.setState({ promptPaletteOpen: true });

    render(<PromptPalette />);
    fireEvent.click(screen.getByRole('option', { name: /Plain prompt/ }));

    expect(mocks.setComposerText).toHaveBeenCalledWith('Summarize the discussion.');
    expect(useUiStore.getState().promptPaletteOpen).toBe(false);
  });

  it('opens inline variable fill view with defaults and inserts rendered text on submit', () => {
    const db = createDefaultDb(1000);
    db.prompts.tpl = {
      id: 'tpl',
      label: 'Code review',
      content: 'Review this {{language:TypeScript}} code for {{topic}} ({{language}}).',
      source: 'manual',
      sourceMessageId: null,
      createdAt: 1000,
      updatedAt: 1000,
    };
    useDbStore.setState({ db, hydrated: true, error: null });
    useUiStore.setState({ promptPaletteOpen: true });

    render(<PromptPalette />);
    fireEvent.click(screen.getByRole('option', { name: /Code review/ }));

    expect(mocks.setComposerText).not.toHaveBeenCalled();
    expect(screen.getByText('Fill in template variables')).toBeInTheDocument();

    const languageInput = screen.getByLabelText('language') as HTMLInputElement;
    const topicInput = screen.getByLabelText('topic') as HTMLInputElement;
    expect(languageInput.value).toBe('TypeScript');
    expect(topicInput.value).toBe('');

    fireEvent.change(topicInput, { target: { value: 'error handling' } });
    fireEvent.click(screen.getByRole('button', { name: 'Insert' }));

    expect(mocks.setComposerText).toHaveBeenCalledWith(
      'Review this TypeScript code for error handling (TypeScript).',
    );
    expect(useUiStore.getState().promptPaletteOpen).toBe(false);
  });
});

describe('PromptLibrary insertion and variable-fill modal handoff', () => {
  it('inserts plain prompts directly without opening the variable modal', () => {
    const db = createDefaultDb(1000);
    db.prompts.plain = {
      id: 'plain',
      label: 'Plain summary',
      content: 'Summarize the key decisions.',
      source: 'manual',
      sourceMessageId: null,
      createdAt: 1000,
      updatedAt: 1000,
    };
    useDbStore.setState({ db, hydrated: true, error: null });

    render(<PromptLibrary />);
    fireEvent.click(screen.getByRole('button', { name: 'Insert' }));

    expect(mocks.setComposerText).toHaveBeenCalledWith('Summarize the key decisions.');
    expect(useUiStore.getState().pendingPrompt).toBeNull();
  });

  it('shows inline no-composer notice when direct insertion fails', () => {
    mocks.setComposerText.mockReturnValue(false);
    const db = createDefaultDb(1000);
    db.prompts.plain = {
      id: 'plain',
      label: 'Plain summary',
      content: 'Summarize the key decisions.',
      source: 'manual',
      sourceMessageId: null,
      createdAt: 1000,
      updatedAt: 1000,
    };
    useDbStore.setState({ db, hydrated: true, error: null });

    render(<PromptLibrary />);
    fireEvent.click(screen.getByRole('button', { name: 'Insert' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Open a chat before inserting a prompt.');
  });

  it('opens the variable-fill modal for templated prompts and inserts multiline rendered text', () => {
    const db = createDefaultDb(1000);
    const reviewDiff = PROMPT_PACKS[0]!.prompts[0]!;
    db.prompts.review = {
      id: 'review',
      label: reviewDiff.label,
      content: reviewDiff.content,
      source: packSource(PROMPT_PACKS[0]!.slug),
      sourceMessageId: null,
      createdAt: 1000,
      updatedAt: 1000,
    };
    useDbStore.setState({ db, hydrated: true, error: null });

    render(
      <>
        <PromptLibrary />
        <PromptVariableDialog />
      </>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Insert' }));
    expect(mocks.setComposerText).not.toHaveBeenCalled();
    expect(useUiStore.getState().pendingPrompt?.id).toBe('review');

    const languageInput = screen.getByLabelText('language') as HTMLInputElement;
    const codeTextarea = screen.getByLabelText('code') as HTMLTextAreaElement;
    expect(languageInput.tagName).toBe('INPUT');
    expect(languageInput.value).toBe('TypeScript');
    expect(codeTextarea.tagName).toBe('TEXTAREA');

    const snippet = 'const a = 1;\nconst b = 2;';
    fireEvent.change(codeTextarea, { target: { value: snippet } });
    fireEvent.keyDown(codeTextarea, { key: 'Enter', ctrlKey: true });

    expect(mocks.setComposerText).toHaveBeenCalledWith(
      'Review the following TypeScript change for correctness, edge cases, and maintainability. List concrete issues by severity and suggest minimal fixes:\n\nconst a = 1;\nconst b = 2;',
    );
    expect(useUiStore.getState().pendingPrompt).toBeNull();
  });
});
