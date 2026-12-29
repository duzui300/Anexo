import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PromptPalette } from '@/app/overlay/PromptPalette';
import { PromptVariableDialog } from '@/app/overlay/PromptVariableDialog';
import { applyCommand, type DbCommand } from '@/data/commands';
import { createDefaultDb } from '@/data/defaults';
import { PROMPT_PACKS, packSource } from '@/domain/prompt-packs';
import { CommandCenter } from '@/features/command-center/CommandCenter';
import { PromptLibrary } from '@/features/command-center/PromptLibrary';
import { useDbStore } from '@/stores/db-store';
import { useUiStore } from '@/stores/ui-store';

const mocks = vi.hoisted(() => ({
  dispatch: vi.fn(async (command: unknown) => command),
  insertComposerText: vi.fn((_text: string) => true),
  restoreComposerFocus: vi.fn(() => true),
  clearComposerSelection: vi.fn(),
  downloadText: vi.fn(),
  request: vi.fn(async (_payload: unknown) => ({})),
  startAiRequest: vi.fn(),
  cancelAiRequest: vi.fn(),
  aiCallbacks: null as {
    onDelta?: (delta: string) => void;
    onDone?: (full: string) => void;
    onError?: (code: string, message: string) => void;
  } | null,
}));

vi.mock('@/stores/actions', () => ({
  dispatchAndCommit: (command: unknown) => mocks.dispatch(command),
}));

vi.mock('@/chatgpt/composer', () => ({
  insertComposerText: (text: string) => mocks.insertComposerText(text),
  restoreComposerFocus: () => mocks.restoreComposerFocus(),
  clearComposerSelection: () => mocks.clearComposerSelection(),
}));

vi.mock('@/data/import-export', () => ({
  downloadText: (filename: string, text: string) => mocks.downloadText(filename, text),
}));

vi.mock('@/platform/messaging', () => ({
  request: (payload: unknown) => mocks.request(payload),
  openOptionsPage: () => {
    void Promise.resolve(mocks.request({ type: 'ui:openOptions' })).catch(() => {});
  },
}));

vi.mock('@/ai/transport', () => ({
  startAiRequest: (
    req: unknown,
    callbacks: {
      onDelta?: (delta: string) => void;
      onDone?: (full: string) => void;
      onError?: (code: string, message: string) => void;
    },
  ) => {
    mocks.startAiRequest(req);
    mocks.aiCallbacks = callbacks;
    return { cancel: mocks.cancelAiRequest };
  },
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
  mocks.dispatch.mockReset().mockImplementation(async (command: unknown) => command);
  mocks.insertComposerText.mockReset().mockReturnValue(true);
  mocks.restoreComposerFocus.mockReset().mockReturnValue(true);
  mocks.clearComposerSelection.mockReset();
  mocks.downloadText.mockReset();
  mocks.request.mockReset().mockResolvedValue({});
  mocks.startAiRequest.mockReset();
  mocks.cancelAiRequest.mockReset();
  mocks.aiCallbacks = null;
  const db = createDefaultDb(1000);
  useDbStore.setState({ db, hydrated: true, error: null });
  useUiStore.setState({
    commandCenterOpen: false,
    commandCenterSection: 'general',
    commandCenterSuppressFocusRestore: false,
    promptDraft: null,
    promptPaletteOpen: false,
    pendingPrompt: null,
  });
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

  it('requires two-step confirmation and removes an installed pack and only its unmodified prompts atomically', async () => {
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

    // First click opens confirmation without dispatching
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(mocks.dispatch).not.toHaveBeenCalled();
    expect(
      screen.getByText('Remove unedited prompts from this pack? Prompts you edited stay saved.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeInTheDocument();

    // Cancel aborts removal
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(mocks.dispatch).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull();

    // Second flow confirms removal
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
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

  it('preserves user-edited pack prompts on save and detaches legacy edited pack prompts on pack removal', async () => {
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
    db.prompts.pack_unedited = {
      id: 'pack_unedited',
      label: targetPack.prompts[0]!.label,
      content: targetPack.prompts[0]!.content,
      source,
      sourceMessageId: null,
      createdAt: 1000,
      updatedAt: 1000,
    };
    db.prompts.pack_to_edit = {
      id: 'pack_to_edit',
      label: targetPack.prompts[1]!.label,
      content: targetPack.prompts[1]!.content,
      source,
      sourceMessageId: null,
      createdAt: 1000,
      updatedAt: 2000,
    };
    db.prompts.pack_legacy_edited = {
      id: 'pack_legacy_edited',
      label: 'Legacy customized prompt',
      content: 'Edited before pack detachment existed.',
      source,
      sourceMessageId: null,
      createdAt: 1000,
      updatedAt: 3000,
    };
    useDbStore.setState({ db, hydrated: true, error: null });

    mocks.dispatch.mockImplementation(async (command: unknown) => {
      const next = applyCommand(useDbStore.getState().db, command as DbCommand);
      useDbStore.setState({ db: next });
      return next;
    });

    render(<PromptLibrary />);

    // Edit pack_to_edit and save -> detaches to manual immediately
    const editRow = screen.getByText(targetPack.prompts[1]!.label).closest('.ax-prompt-row')!;
    fireEvent.click(within(editRow as HTMLElement).getByRole('button', { name: 'Edit prompt' }));
    const nameInput = screen.getByPlaceholderText('e.g. Code review') as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: 'My edited pack prompt' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await Promise.resolve();
    });
    expect(useDbStore.getState().db.prompts.pack_to_edit?.source).toBe('manual');

    // Open legacy edited prompt in the editor so we can verify it stays open after pack removal
    const legacyRow = screen.getByText('Legacy customized prompt').closest('.ax-prompt-row')!;
    fireEvent.click(within(legacyRow as HTMLElement).getByRole('button', { name: 'Edit prompt' }));
    expect(nameInput.value).toBe('Legacy customized prompt');

    // Confirm removing the pack
    const packRow = screen.getByText(targetPack.name).closest('.ax-prompt-row') as HTMLElement;
    fireEvent.click(within(packRow).getByRole('button', { name: 'Remove' }));
    await act(async () => {
      fireEvent.click(within(packRow).getByRole('button', { name: 'Confirm' }));
      await Promise.resolve();
    });

    const batchCommand = mocks.dispatch.mock.calls.at(-1)?.[0] as DbCommand;
    expect(batchCommand).toEqual({
      kind: 'batch',
      commands: [
        { kind: 'pack/remove', id: `pack_${targetPack.slug}` },
        {
          kind: 'prompt/update',
          id: 'pack_legacy_edited',
          patch: { source: 'manual' },
        },
        { kind: 'prompt/remove', id: 'pack_unedited' },
      ],
    });

    const updatedDb = useDbStore.getState().db;
    expect(updatedDb.installedPacks[`pack_${targetPack.slug}`]).toBeUndefined();
    expect(updatedDb.prompts.pack_unedited).toBeUndefined();
    expect(updatedDb.prompts.pack_to_edit?.source).toBe('manual');
    expect(updatedDb.prompts.pack_legacy_edited?.source).toBe('manual');
    // Active editor for preserved legacy prompt stays open
    expect(nameInput.value).toBe('Legacy customized prompt');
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

    expect(mocks.insertComposerText).toHaveBeenCalledWith('Summarize the discussion.');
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

    expect(mocks.insertComposerText).not.toHaveBeenCalled();
    expect(screen.getByText('Fill in template variables')).toBeInTheDocument();

    const languageInput = screen.getByLabelText('language') as HTMLInputElement;
    const topicInput = screen.getByLabelText('topic') as HTMLInputElement;
    expect(languageInput.value).toBe('TypeScript');
    expect(topicInput.value).toBe('');

    fireEvent.change(topicInput, { target: { value: 'error handling' } });
    fireEvent.click(screen.getByRole('button', { name: 'Insert' }));

    expect(mocks.insertComposerText).toHaveBeenCalledWith(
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

    expect(mocks.insertComposerText).toHaveBeenCalledWith('Summarize the key decisions.');
    expect(useUiStore.getState().pendingPrompt).toBeNull();
  });

  it('shows inline no-composer notice when direct insertion fails', () => {
    mocks.insertComposerText.mockReturnValue(false);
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
    expect(mocks.insertComposerText).not.toHaveBeenCalled();
    expect(useUiStore.getState().pendingPrompt?.id).toBe('review');

    const languageInput = screen.getByLabelText('language') as HTMLInputElement;
    const codeTextarea = screen.getByLabelText('code') as HTMLTextAreaElement;
    expect(languageInput.tagName).toBe('INPUT');
    expect(languageInput.value).toBe('TypeScript');
    expect(codeTextarea.tagName).toBe('TEXTAREA');

    const snippet = 'const a = 1;\nconst b = 2;';
    fireEvent.change(codeTextarea, { target: { value: snippet } });
    fireEvent.keyDown(codeTextarea, { key: 'Enter', ctrlKey: true });

    expect(mocks.insertComposerText).toHaveBeenCalledWith(
      'Review the following TypeScript change for correctness, edge cases, and maintainability. List concrete issues by severity and suggest minimal fixes:\n\nconst a = 1;\nconst b = 2;',
    );
    expect(useUiStore.getState().pendingPrompt).toBeNull();
  });

  it('closes CommandCenter and keeps focus on the composer on variable submit, while Escape and Cancel keep CommandCenter open and restore focus', () => {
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

    function CommandCenterHarness() {
      const commandCenterOpen = useUiStore((state) => state.commandCenterOpen);
      const closeCommandCenter = useUiStore((state) => state.closeCommandCenter);
      return (
        <>
          <button type="button" onClick={() => useUiStore.getState().openCommandCenter('library')}>
            Launcher
          </button>
          <textarea aria-label="ChatGPT composer" />
          {commandCenterOpen ? <CommandCenter onClose={closeCommandCenter} /> : null}
          <PromptVariableDialog />
        </>
      );
    }

    render(<CommandCenterHarness />);
    const launcher = screen.getByRole('button', { name: 'Launcher' });
    const composer = screen.getByRole('textbox', { name: 'ChatGPT composer' });

    mocks.insertComposerText.mockImplementation(() => {
      composer.focus();
      return true;
    });

    launcher.focus();
    fireEvent.click(launcher);
    expect(useUiStore.getState().commandCenterOpen).toBe(true);

    const reviewRow = screen.getByText(reviewDiff.label).closest('.ax-prompt-row') as HTMLElement;
    const insertButton = within(reviewRow).getByRole('button', { name: 'Insert' });

    // Escape closes only PromptVariableDialog and restores focus to Insert
    insertButton.focus();
    fireEvent.click(insertButton);
    expect(useUiStore.getState().pendingPrompt?.id).toBe('review');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useUiStore.getState().pendingPrompt).toBeNull();
    expect(useUiStore.getState().commandCenterOpen).toBe(true);
    expect(document.activeElement).toBe(insertButton);

    // Cancel also closes only PromptVariableDialog and restores focus to Insert
    fireEvent.click(insertButton);
    expect(useUiStore.getState().pendingPrompt?.id).toBe('review');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(useUiStore.getState().pendingPrompt).toBeNull();
    expect(useUiStore.getState().commandCenterOpen).toBe(true);
    expect(document.activeElement).toBe(insertButton);

    // Submit closes both PromptVariableDialog and CommandCenter and leaves focus on composer
    fireEvent.click(insertButton);
    const codeTextarea = screen.getByLabelText('code') as HTMLTextAreaElement;
    fireEvent.change(codeTextarea, { target: { value: 'return 42;' } });
    const modal = screen.getByRole('dialog', { name: reviewDiff.label });
    fireEvent.click(within(modal).getByRole('button', { name: 'Insert' }));

    expect(mocks.insertComposerText).toHaveBeenCalledWith(
      'Review the following TypeScript change for correctness, edge cases, and maintainability. List concrete issues by severity and suggest minimal fixes:\n\nreturn 42;',
    );
    expect(useUiStore.getState().pendingPrompt).toBeNull();
    expect(useUiStore.getState().commandCenterOpen).toBe(false);
    expect(document.activeElement).toBe(composer);
  });
});

describe('PromptLibrary search, CRUD, two-step delete, draft handoff, and export', () => {
  it('filters prompts by label or content and shows empty state when nothing matches', () => {
    const db = createDefaultDb(1000);
    db.prompts.p1 = {
      id: 'p1',
      label: 'SQL helper',
      content: 'Optimize this Postgres query.',
      source: 'manual',
      sourceMessageId: null,
      createdAt: 1000,
      updatedAt: 2000,
    };
    db.prompts.p2 = {
      id: 'p2',
      label: 'Release notes',
      content: 'Draft changelog bullets for stakeholders.',
      source: 'manual',
      sourceMessageId: null,
      createdAt: 1000,
      updatedAt: 3000,
    };
    useDbStore.setState({ db, hydrated: true, error: null });

    render(<PromptLibrary />);
    const search = screen.getByRole('textbox', { name: 'Search prompts…' });

    fireEvent.change(search, { target: { value: 'postgres' } });
    expect(screen.getByText('SQL helper')).toBeInTheDocument();
    expect(screen.queryByText('Release notes')).toBeNull();

    fireEvent.change(search, { target: { value: 'release' } });
    expect(screen.getByText('Release notes')).toBeInTheDocument();
    expect(screen.queryByText('SQL helper')).toBeNull();

    fireEvent.change(search, { target: { value: 'nonexistent' } });
    expect(screen.getByText('No prompts yet. Add one above.')).toBeInTheDocument();
  });

  it('creates, edits, cancels edit, and deletes prompts via two-step confirmation', async () => {
    mocks.dispatch.mockImplementation(async (command: unknown) => {
      const next = applyCommand(useDbStore.getState().db, command as DbCommand);
      useDbStore.setState({ db: next });
      return next;
    });

    render(<PromptLibrary />);

    const nameInput = screen.getByPlaceholderText('e.g. Code review') as HTMLInputElement;
    const contentInput = screen.getByPlaceholderText(
      'Write the prompt. Use {{variable}} placeholders if you like.',
    ) as HTMLTextAreaElement;

    fireEvent.change(nameInput, { target: { value: '  Bug triage  ' } });
    fireEvent.change(contentInput, { target: { value: '  Summarize the root cause.  ' } });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add prompt' }));
      await Promise.resolve();
    });

    expect(screen.getByText('Bug triage')).toBeInTheDocument();
    expect(nameInput.value).toBe('');
    expect(contentInput.value).toBe('');

    // Edit flow + cancel
    fireEvent.click(screen.getByRole('button', { name: 'Edit prompt' }));
    expect(screen.getByRole('heading', { name: 'Edit prompt' })).toBeInTheDocument();
    expect(nameInput.value).toBe('Bug triage');
    expect(contentInput.value).toBe('Summarize the root cause.');

    fireEvent.change(nameInput, { target: { value: 'Bug triage v2' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await Promise.resolve();
    });
    expect(screen.getByText('Bug triage v2')).toBeInTheDocument();

    // Open edit again and cancel via Cancel button
    fireEvent.click(screen.getByRole('button', { name: 'Edit prompt' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(nameInput.value).toBe('');

    // Two-step delete: first click shows Confirm + Cancel, Cancel aborts
    fireEvent.click(screen.getByRole('button', { name: 'Edit prompt' }));
    const promptRow = screen.getByText('Bug triage v2').closest('.ax-prompt-row') as HTMLElement;
    const deleteBtn = within(promptRow).getByRole('button', { name: 'Delete' });
    expect(deleteBtn).toHaveAttribute('title', 'Delete');
    fireEvent.click(deleteBtn);

    const confirmBtn = screen.getByRole('button', { name: 'Confirm' });
    expect(confirmBtn).not.toHaveAttribute('aria-label');
    const cancelDeleteBtns = screen.getAllByRole('button', { name: 'Cancel' });
    fireEvent.click(cancelDeleteBtns[cancelDeleteBtns.length - 1]!);
    expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull();

    // Confirm delete removes prompt and resets edit form since it was being edited
    fireEvent.click(within(promptRow).getByRole('button', { name: 'Delete' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
      await Promise.resolve();
    });
    expect(confirmBtn).not.toBeInTheDocument();
    expect(screen.queryByText('Bug triage v2')).toBeNull();
    expect(nameInput.value).toBe('');
  });

  it('populates form from promptDraft, exports JSON, and surfaces dispatch errors', async () => {
    const db = createDefaultDb(1000);
    db.prompts.p1 = {
      id: 'p1',
      label: 'Export me',
      content: 'Prompt body',
      source: 'manual',
      sourceMessageId: null,
      createdAt: 1000,
      updatedAt: 1000,
    };
    useDbStore.setState({ db, hydrated: true, error: null });
    useUiStore.setState({
      promptDraft: { label: 'From selection', content: 'Drafted prompt content' },
    });

    render(<PromptLibrary />);

    const nameInput = screen.getByPlaceholderText('e.g. Code review') as HTMLInputElement;
    const contentInput = screen.getByPlaceholderText(
      'Write the prompt. Use {{variable}} placeholders if you like.',
    ) as HTMLTextAreaElement;
    expect(nameInput.value).toBe('From selection');
    expect(contentInput.value).toBe('Drafted prompt content');
    expect(useUiStore.getState().promptDraft).toBeNull();

    // Export JSON
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    expect(mocks.downloadText).toHaveBeenCalledTimes(1);
    const [filename, serialized] = mocks.downloadText.mock.calls[0] as [string, string];
    expect(filename).toBe('anexo-prompts.json');
    const parsed = JSON.parse(serialized) as {
      version: number;
      prompts: { label: string; content: string }[];
    };
    expect(parsed.version).toBe(1);
    expect(parsed.prompts).toEqual([{ label: 'Export me', content: 'Prompt body' }]);

    // Dispatch failure on save displays error message
    mocks.dispatch.mockRejectedValueOnce(new Error('Storage quota exceeded'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add prompt' }));
      await Promise.resolve();
    });
    expect(screen.getByText('Storage quota exceeded')).toBeInTheDocument();
  });

  it('sets tabIndex={-1} on the hidden import file input so keyboard Tab skips it', () => {
    const { container } = render(<PromptLibrary />);
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement | null;
    expect(fileInput).not.toBeNull();
    expect(fileInput).toHaveAttribute('tabindex', '-1');
    expect(fileInput!.tabIndex).toBe(-1);
  });
});

describe('PromptLibrary AI optimization and error/notice actions', () => {
  it('shows setup notice and Open AI settings action when AI is disabled', () => {
    const db = createDefaultDb(1000);
    db.settings.ai.enabled = false;
    useDbStore.setState({ db, hydrated: true, error: null });

    render(<PromptLibrary />);

    const contentInput = screen.getByPlaceholderText(
      'Write the prompt. Use {{variable}} placeholders if you like.',
    );
    fireEvent.change(contentInput, { target: { value: 'make this better' } });
    fireEvent.click(screen.getByRole('button', { name: 'AI optimize' }));

    expect(
      screen.getByText('Configure an AI provider in Options to use AI optimization.'),
    ).toBeInTheDocument();
    expect(mocks.startAiRequest).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Open AI settings' }));
    expect(mocks.request).toHaveBeenCalledWith({ type: 'ui:openOptions' });
  });

  it('optimizes draft via AI stream, handles empty response, and shows Open AI settings for config errors', async () => {
    const db = createDefaultDb(1000);
    db.settings.ai.enabled = true;
    useDbStore.setState({ db, hydrated: true, error: null });

    render(<PromptLibrary />);

    const contentInput = screen.getByPlaceholderText(
      'Write the prompt. Use {{variable}} placeholders if you like.',
    ) as HTMLTextAreaElement;
    fireEvent.change(contentInput, { target: { value: 'summarize code' } });

    fireEvent.click(screen.getByRole('button', { name: 'AI optimize' }));
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Optimizing…' })).toBeDisabled();
    expect(contentInput).toHaveAttribute('readonly');

    // Successful AI response updates textarea and shows notice
    await act(async () => {
      mocks.aiCallbacks?.onDone?.('<enhanced>Summarize this code with concrete risks.</enhanced>');
    });
    expect(contentInput.value).toBe('Summarize this code with concrete risks.');
    expect(
      screen.getByText('AI optimized the draft. Review it before saving.'),
    ).toBeInTheDocument();

    // Empty AI response shows error
    fireEvent.click(screen.getByRole('button', { name: 'AI optimize' }));
    await act(async () => {
      mocks.aiCallbacks?.onDone?.('   ');
    });
    expect(screen.getByText('The AI returned an empty draft. Try again.')).toBeInTheDocument();

    // Error with not_configured shows Open AI settings button
    fireEvent.click(screen.getByRole('button', { name: 'AI optimize' }));
    await act(async () => {
      mocks.aiCallbacks?.onError?.('not_configured', 'Missing API key');
    });
    expect(screen.getByText('Missing API key')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open AI settings' }));
    expect(mocks.request).toHaveBeenCalledWith({ type: 'ui:openOptions' });

    // Error with non-settings code hides Open AI settings button
    fireEvent.click(screen.getByRole('button', { name: 'AI optimize' }));
    await act(async () => {
      mocks.aiCallbacks?.onError?.('rate_limited', 'Too many requests');
    });
    expect(screen.getByText('Too many requests')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open AI settings' })).toBeNull();
  });

  it('stops an in-flight AI optimization in create mode without losing unsaved edits', () => {
    const db = createDefaultDb(1000);
    db.settings.ai.enabled = true;
    useDbStore.setState({ db, hydrated: true, error: null });

    render(<PromptLibrary />);

    const nameInput = screen.getByPlaceholderText('e.g. Code review') as HTMLInputElement;
    const contentInput = screen.getByPlaceholderText(
      'Write the prompt. Use {{variable}} placeholders if you like.',
    ) as HTMLTextAreaElement;

    fireEvent.change(nameInput, { target: { value: 'Draft label' } });
    fireEvent.change(contentInput, { target: { value: 'Unsaved draft body' } });
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'AI optimize' }));
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Optimizing…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add prompt' })).toBeDisabled();
    expect(contentInput).toHaveAttribute('readonly');

    const stopBtn = screen.getByRole('button', { name: 'Stop' });
    expect(stopBtn).toBeEnabled();
    expect(stopBtn).toHaveClass('ax-btn', 'ax-btn--danger');

    fireEvent.click(stopBtn);
    expect(mocks.cancelAiRequest).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
    expect(screen.getByRole('button', { name: 'AI optimize' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Add prompt' })).toBeEnabled();
    expect(contentInput).not.toHaveAttribute('readonly');
    expect(nameInput.value).toBe('Draft label');
    expect(contentInput.value).toBe('Unsaved draft body');

    // Stop remains available if promptOptimizer setting flips off mid-request
    fireEvent.click(screen.getByRole('button', { name: 'AI optimize' }));
    expect(contentInput).toHaveAttribute('readonly');

    act(() => {
      const nextDb = structuredClone(useDbStore.getState().db);
      nextDb.settings.features.promptOptimizer = false;
      useDbStore.setState({ db: nextDb });
    });

    expect(screen.queryByRole('button', { name: 'Optimizing…' })).toBeNull();
    const stopAfterToggle = screen.getByRole('button', { name: 'Stop' });
    expect(stopAfterToggle).toBeEnabled();

    fireEvent.click(stopAfterToggle);
    expect(mocks.cancelAiRequest).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
    expect(contentInput).not.toHaveAttribute('readonly');
    expect(nameInput.value).toBe('Draft label');
    expect(contentInput.value).toBe('Unsaved draft body');
  });

  it('stops an in-flight AI optimization in edit mode while preserving unsaved edits and edit mode', () => {
    const db = createDefaultDb(1000);
    db.settings.ai.enabled = true;
    db.prompts.p1 = {
      id: 'p1',
      label: 'Original title',
      content: 'Original body',
      source: 'manual',
      sourceMessageId: null,
      createdAt: 1000,
      updatedAt: 1000,
    };
    useDbStore.setState({ db, hydrated: true, error: null });

    render(<PromptLibrary />);

    fireEvent.click(screen.getByRole('button', { name: 'Edit prompt' }));
    expect(screen.getByRole('heading', { name: 'Edit prompt' })).toBeInTheDocument();

    const nameInput = screen.getByPlaceholderText('e.g. Code review') as HTMLInputElement;
    const contentInput = screen.getByPlaceholderText(
      'Write the prompt. Use {{variable}} placeholders if you like.',
    ) as HTMLTextAreaElement;

    fireEvent.change(nameInput, { target: { value: 'Updated title' } });
    fireEvent.change(contentInput, { target: { value: 'Updated unsaved body' } });

    fireEvent.click(screen.getByRole('button', { name: 'AI optimize' }));
    expect(mocks.startAiRequest).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Optimizing…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(contentInput).toHaveAttribute('readonly');

    const stopBtn = screen.getByRole('button', { name: 'Stop' });
    expect(stopBtn).toBeEnabled();

    fireEvent.click(stopBtn);
    expect(mocks.cancelAiRequest).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
    expect(contentInput).not.toHaveAttribute('readonly');
    expect(nameInput.value).toBe('Updated title');
    expect(contentInput.value).toBe('Updated unsaved body');
    expect(screen.getByRole('heading', { name: 'Edit prompt' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
  });
});

describe('PromptLibrary error handling, import trigger, and insert timer cleanup', () => {
  it('surfaces errors when installing or removing a starter pack fails', async () => {
    const targetPack = PROMPT_PACKS[0]!;
    mocks.dispatch.mockRejectedValueOnce(new Error('Install pack failed'));

    render(<PromptLibrary />);

    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: 'Install' })[0]!);
      await Promise.resolve();
    });
    expect(screen.getByText('Install pack failed')).toBeInTheDocument();

    // Mark pack installed so Remove button appears, then reject removal
    const db = createDefaultDb(1000);
    db.installedPacks[`pack_${targetPack.slug}`] = {
      id: `pack_${targetPack.slug}`,
      name: targetPack.name,
      slug: targetPack.slug,
      version: targetPack.version,
      installedAt: 1000,
    };
    act(() => {
      useDbStore.setState({ db, hydrated: true, error: null });
    });

    mocks.dispatch.mockRejectedValueOnce(new Error('Remove pack failed'));
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
      await Promise.resolve();
    });
    expect(screen.getByText('Remove pack failed')).toBeInTheDocument();
  });

  it('resets edit form and delete confirmation when removing a pack containing that prompt', async () => {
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
    useDbStore.setState({ db, hydrated: true, error: null });

    mocks.dispatch.mockImplementationOnce(async (command: unknown) => {
      const next = applyCommand(useDbStore.getState().db, command as DbCommand);
      useDbStore.setState({ db: next });
      return next;
    });

    render(<PromptLibrary />);

    // Enter edit mode and open delete confirmation for pack_p1
    fireEvent.click(screen.getByRole('button', { name: 'Edit prompt' }));
    const promptRow = screen.getByText(targetPack.prompts[0]!.label).closest('.ax-prompt-row')!;
    const rowButtons = Array.from(promptRow.querySelectorAll('button'));
    fireEvent.click(rowButtons[rowButtons.length - 1]!);
    expect(
      within(promptRow as HTMLElement).getByRole('button', { name: 'Confirm' }),
    ).toBeInTheDocument();

    // Removing the pack clears both edit form and confirmation state
    const packRow = screen.getByText(targetPack.name).closest('.ax-prompt-row') as HTMLElement;
    fireEvent.click(within(packRow).getByRole('button', { name: 'Remove' }));
    await act(async () => {
      fireEvent.click(within(packRow).getByRole('button', { name: 'Confirm' }));
      await Promise.resolve();
    });
    expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull();
    expect((screen.getByPlaceholderText('e.g. Code review') as HTMLInputElement).value).toBe('');
  });

  it('surfaces errors when deleting a prompt fails', async () => {
    const db = createDefaultDb(1000);
    db.prompts.p1 = {
      id: 'p1',
      label: 'Delete me',
      content: 'Prompt content',
      source: 'manual',
      sourceMessageId: null,
      createdAt: 1000,
      updatedAt: 1000,
    };
    useDbStore.setState({ db, hydrated: true, error: null });

    render(<PromptLibrary />);

    const promptRow = screen.getByText('Delete me').closest('.ax-prompt-row')!;
    const rowButtons = Array.from(promptRow.querySelectorAll('button'));
    fireEvent.click(rowButtons[rowButtons.length - 1]!);

    mocks.dispatch.mockRejectedValueOnce(new Error('Delete failed'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
      await Promise.resolve();
    });
    expect(screen.getByText('Delete failed')).toBeInTheDocument();
  });

  it('triggers the hidden file input when clicking the Import button', () => {
    const { container } = render(<PromptLibrary />);
    const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const clickSpy = vi.spyOn(fileInput, 'click').mockImplementation(() => {});

    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    expect(clickSpy).toHaveBeenCalledTimes(1);
    clickSpy.mockRestore();
  });

  it('clears the insertedId timer on repeat inserts and on component unmount', () => {
    vi.useFakeTimers();
    try {
      const clearTimeoutSpy = vi.spyOn(window, 'clearTimeout');
      const db = createDefaultDb(1000);
      db.prompts.p1 = {
        id: 'p1',
        label: 'Quick insert',
        content: 'Insert this text.',
        source: 'manual',
        sourceMessageId: null,
        createdAt: 1000,
        updatedAt: 1000,
      };
      useDbStore.setState({ db, hydrated: true, error: null });

      const { unmount } = render(<PromptLibrary />);

      // First insert schedules timer and shows Inserted
      fireEvent.click(screen.getByRole('button', { name: 'Insert' }));
      expect(screen.getByRole('button', { name: 'Inserted' })).toBeInTheDocument();

      // Repeat insert before 1,800 ms clears the prior timer
      act(() => {
        vi.advanceTimersByTime(1_000);
      });
      fireEvent.click(screen.getByRole('button', { name: 'Inserted' }));
      expect(clearTimeoutSpy).toHaveBeenCalledTimes(1);

      // Still Inserted 1,000 ms later because the timer was reset
      act(() => {
        vi.advanceTimersByTime(1_000);
      });
      expect(screen.getByRole('button', { name: 'Inserted' })).toBeInTheDocument();

      // Resets to Insert after the full 1,800 ms elapses
      act(() => {
        vi.advanceTimersByTime(800);
      });
      expect(screen.getByRole('button', { name: 'Insert' })).toBeInTheDocument();

      // Inserting again and unmounting clears the pending timer
      fireEvent.click(screen.getByRole('button', { name: 'Insert' }));
      expect(screen.getByRole('button', { name: 'Inserted' })).toBeInTheDocument();
      const clearsBeforeUnmount = clearTimeoutSpy.mock.calls.length;
      unmount();
      expect(clearTimeoutSpy.mock.calls.length).toBe(clearsBeforeUnmount + 1);
      clearTimeoutSpy.mockRestore();
    } finally {
      vi.useRealTimers();
    }
  });
});
