import { useRef } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandPalette, CommandPaletteShortcut } from '@/app/overlay/CommandPalette';
import { PromptVariableDialog } from '@/app/overlay/PromptVariableDialog';
import { createDefaultDb } from '@/data/defaults';
import { useDbStore } from '@/stores/db-store';
import { useUiStore } from '@/stores/ui-store';
import type { ConversationSummary } from '@/types/chatgpt';
import { useDialogFocus } from '@/ui/use-dialog-focus';
import { resetUiStore } from '../helpers/test-harness';

const mocks = vi.hoisted(() => ({
  insertComposerText: vi.fn((_text: string) => true),
  captureComposerSelection: vi.fn(() => true),
  currentConversationId: null as string | null,
  indexItems: [] as ConversationSummary[],
  serverItems: [] as ConversationSummary[],
  serverFetching: false,
  request: vi.fn(async (_payload: unknown) => ({})),
  updateSettings: vi.fn(async (_patch: unknown) => {}),
  getConversation: vi.fn(),
  downloadText: vi.fn(),
  printConversationAsPdf: vi.fn(),
}));

vi.mock('@/chatgpt/composer', () => ({
  insertComposerText: (text: string) => mocks.insertComposerText(text),
  captureComposerSelection: () => mocks.captureComposerSelection(),
}));

vi.mock('@/chatgpt/use-current-conversation', () => ({
  useCurrentConversationId: () => mocks.currentConversationId,
}));

vi.mock('@/platform/messaging', () => ({
  request: (payload: unknown) => mocks.request(payload),
  openOptionsPage: () => {
    void Promise.resolve(mocks.request({ type: 'ui:openOptions' })).catch(() => {});
  },
}));

vi.mock('@/stores/actions', () => ({
  updateSettings: (patch: unknown) => mocks.updateSettings(patch),
}));

vi.mock('@/chatgpt/conversations', () => ({
  getConversation: (...args: unknown[]) => mocks.getConversation(...args),
}));

vi.mock('@/data/import-export', () => ({
  downloadText: (...args: unknown[]) => mocks.downloadText(...args),
}));

vi.mock('@/domain/export-conversation', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    printConversationAsPdf: (...args: unknown[]) => mocks.printConversationAsPdf(...args),
  };
});

vi.mock('@/features/conversations/hooks', () => ({
  conversationItems: (data: { pages?: { items?: ConversationSummary[] }[] } | undefined) =>
    data?.pages?.flatMap((page) => page.items ?? []) ?? [],
  useConversationIndex: () => ({
    data: { pages: [{ items: mocks.indexItems }] },
    isPending: false,
    isFetching: false,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: vi.fn(),
  }),
  useConversationSearch: (query: string) => ({
    data: query ? { pages: [{ items: mocks.serverItems }] } : undefined,
    isPending: false,
    isFetching: mocks.serverFetching,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: vi.fn(),
  }),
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
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    },
  },
}));

const originalLocation = window.location;
const assignMock = vi.fn();
const writeTextMock = vi.fn(async () => {});

beforeEach(() => {
  mocks.insertComposerText.mockReset().mockReturnValue(true);
  mocks.captureComposerSelection.mockReset().mockReturnValue(true);
  mocks.currentConversationId = null;
  mocks.indexItems = [];
  mocks.serverItems = [];
  mocks.serverFetching = false;
  mocks.request.mockReset().mockResolvedValue({});
  mocks.updateSettings.mockReset().mockResolvedValue(undefined);
  mocks.getConversation.mockReset();
  mocks.downloadText.mockReset();
  mocks.printConversationAsPdf.mockReset().mockResolvedValue(true);
  assignMock.mockReset();
  writeTextMock.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...originalLocation, origin: 'https://chatgpt.com', assign: assignMock },
  });
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: writeTextMock },
  });
  Element.prototype.scrollIntoView = vi.fn();
  resetUiStore();
  const db = createDefaultDb(1000);
  db.prompts.p1 = {
    id: 'p1',
    label: 'Disabled prompt',
    content: 'Should stay hidden while the prompt library is off.',
    source: 'manual',
    sourceMessageId: null,
    createdAt: 1,
    updatedAt: 1,
  };
  db.folders.f1 = {
    id: 'f1',
    name: 'Work folder',
    color: null,
    parentId: null,
    order: 100,
    createdAt: 1,
    updatedAt: 1,
  };
  db.settings.features.promptLibrary = false;
  useDbStore.setState({ db, hydrated: true, error: null });
});

afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: originalLocation,
  });
  cleanup();
});

function UnderlyingModal({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useDialogFocus(dialogRef, onClose, closeRef);
  return (
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Underlying modal">
      <button ref={closeRef} type="button">
        Underlying Close
      </button>
      <button type="button">Underlying Secondary</button>
    </div>
  );
}

describe('CommandPalette feature gating', () => {
  it('hides registered prompts when the prompt library setting is off', () => {
    render(<CommandPalette />);

    expect(screen.queryByText('Disabled prompt')).toBeNull();
  });

  it('hides organizer, board, and all folder entries when features.sidebar is false', () => {
    const db = useDbStore.getState().db;
    db.settings.features.sidebar = false;
    useDbStore.setState({ db: { ...db } });

    render(<CommandPalette />);

    expect(screen.queryByText('Open organizer')).toBeNull();
    expect(screen.queryByText('Board view')).toBeNull();
    expect(screen.queryByText('All chats')).toBeNull();
    expect(screen.queryByText('Unfiled')).toBeNull();
    expect(screen.queryByText('Work folder')).toBeNull();
  });

  it('hides all rail tab actions when features.rightRail is false and respects child toggles when true', () => {
    const db = useDbStore.getState().db;
    db.settings.features.rightRail = false;
    useDbStore.setState({ db: { ...db } });

    const { rerender } = render(<CommandPalette />);

    expect(screen.queryByText('Minimap')).toBeNull();
    expect(screen.queryByText('Bookmarks')).toBeNull();
    expect(screen.queryByText('Notes')).toBeNull();
    expect(screen.queryByText('Side Chat')).toBeNull();
    expect(screen.queryByText('Follow-ups')).toBeNull();

    const nextDb = createDefaultDb(2000);
    nextDb.settings.features.rightRail = true;
    nextDb.settings.features.minimap = false;
    nextDb.settings.features.bookmarks = true;
    nextDb.settings.features.notes = false;
    nextDb.settings.features.followUps = 'off';
    act(() => {
      useDbStore.setState({ db: nextDb });
    });

    rerender(<CommandPalette />);

    expect(screen.queryByText('Minimap')).toBeNull();
    expect(screen.getByText('Bookmarks')).toBeInTheDocument();
    expect(screen.queryByText('Notes')).toBeNull();
    expect(screen.getByText('Side Chat')).toBeInTheDocument();
    expect(screen.queryByText('Follow-ups')).toBeNull();
  });
});

describe('CommandPalette stacked modal coordination', () => {
  it('keeps Tab inside Quick Switch and closes only Quick Switch on Escape over an underlying modal', () => {
    const onCloseUnderlying = vi.fn();
    useUiStore.setState({ commandCenterOpen: true, paletteOpen: true });

    const { rerender } = render(
      <>
        <UnderlyingModal onClose={onCloseUnderlying} />
        <CommandPalette />
      </>,
    );

    const input = screen.getByRole('combobox');
    const underlyingClose = screen.getByRole('button', { name: 'Underlying Close' });
    expect(document.activeElement).toBe(input);

    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(input);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useUiStore.getState().paletteOpen).toBe(false);
    expect(onCloseUnderlying).not.toHaveBeenCalled();

    rerender(<UnderlyingModal onClose={onCloseUnderlying} />);
    expect(document.activeElement).toBe(underlyingClose);
  });

  it('hands off templated prompts to PromptVariableDialog without stealing focus and inserts multiline text', () => {
    const db = createDefaultDb(1000);
    db.settings.features.promptLibrary = true;
    db.prompts.diag = {
      id: 'diag',
      label: 'Diagnose error',
      content: 'Diagnose this {{language:TypeScript}} failure:\n\n{{error}}',
      source: 'manual',
      sourceMessageId: null,
      createdAt: 1,
      updatedAt: 1,
    };
    useDbStore.setState({ db, hydrated: true, error: null });
    useUiStore.setState({ paletteOpen: true, pendingPrompt: null });

    const { rerender } = render(
      <>
        <CommandPalette />
        <PromptVariableDialog />
      </>,
    );

    const search = screen.getByRole('combobox');
    fireEvent.change(search, { target: { value: 'Diagnose error' } });
    fireEvent.click(screen.getByRole('option', { name: /Diagnose error/ }));

    expect(mocks.insertComposerText).not.toHaveBeenCalled();
    expect(useUiStore.getState().paletteOpen).toBe(false);
    expect(useUiStore.getState().pendingPrompt?.id).toBe('diag');

    rerender(<PromptVariableDialog />);

    const languageInput = screen.getByLabelText('language') as HTMLInputElement;
    const errorTextarea = screen.getByLabelText('error') as HTMLTextAreaElement;
    expect(document.activeElement).toBe(languageInput);
    expect(errorTextarea.tagName).toBe('TEXTAREA');

    fireEvent.change(errorTextarea, { target: { value: 'TypeError: boom\n  at app.ts:12' } });
    fireEvent.keyDown(errorTextarea, { key: 'Enter', metaKey: true });

    expect(mocks.insertComposerText).toHaveBeenCalledWith(
      'Diagnose this TypeScript failure:\n\nTypeError: boom\n  at app.ts:12',
    );
    expect(useUiStore.getState().pendingPrompt).toBeNull();
  });

  it('inserts plain prompts directly from CommandPalette without opening the variable modal', () => {
    const db = createDefaultDb(1000);
    db.settings.features.promptLibrary = true;
    db.prompts.plain = {
      id: 'plain',
      label: 'Plain greeting',
      content: 'Hello from Quick Switch.',
      source: 'manual',
      sourceMessageId: null,
      createdAt: 1,
      updatedAt: 1,
    };
    useDbStore.setState({ db, hydrated: true, error: null });
    useUiStore.setState({ paletteOpen: true, pendingPrompt: null });

    render(<CommandPalette />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Plain greeting' } });
    fireEvent.click(screen.getByRole('option', { name: /Plain greeting/ }));

    expect(mocks.insertComposerText).toHaveBeenCalledWith('Hello from Quick Switch.');
    expect(useUiStore.getState().pendingPrompt).toBeNull();
    expect(useUiStore.getState().paletteOpen).toBe(false);
  });

  it('shows no-composer notice and stays open when prompt insertion fails', () => {
    mocks.insertComposerText.mockReturnValue(false);
    const db = createDefaultDb(1000);
    db.settings.features.promptLibrary = true;
    db.prompts.plain = {
      id: 'plain',
      label: 'Plain greeting',
      content: 'Hello from Quick Switch.',
      source: 'manual',
      sourceMessageId: null,
      createdAt: 1,
      updatedAt: 1,
    };
    useDbStore.setState({ db, hydrated: true, error: null });
    useUiStore.setState({ paletteOpen: true });

    render(<CommandPalette />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Plain greeting' } });
    fireEvent.click(screen.getByRole('option', { name: /Plain greeting/ }));

    expect(screen.getByText('Open a chat before inserting a prompt.')).toBeInTheDocument();
    expect(useUiStore.getState().paletteOpen).toBe(true);
  });
});

describe('CommandPalette actions, chats, folders, and keyboard navigation', () => {
  it('dispatches core actions, rail tabs, options, new chat, and copy link', () => {
    mocks.currentConversationId = 'conv-42';
    const db = createDefaultDb(1000);
    db.settings.features.promptLibrary = true;
    useDbStore.setState({ db, hydrated: true, error: null });
    useUiStore.setState({ paletteOpen: true });

    render(<CommandPalette />);

    fireEvent.click(screen.getByRole('option', { name: 'Open conversation organizer' }));
    expect(useUiStore.getState().organizerRequest?.folderId).toBe('all');

    fireEvent.click(screen.getByRole('option', { name: 'Open session board' }));
    expect(useUiStore.getState().boardOpen).toBe(true);

    fireEvent.click(screen.getByRole('option', { name: 'Control Center' }));
    expect(useUiStore.getState().commandCenterOpen).toBe(true);

    fireEvent.click(screen.getByRole('option', { name: 'Library' }));
    expect(useUiStore.getState().commandCenterSection).toBe('library');

    fireEvent.click(screen.getByRole('option', { name: 'Open AI settings' }));
    expect(mocks.request).toHaveBeenCalledWith({ type: 'ui:openOptions' });

    fireEvent.click(screen.getByRole('option', { name: 'Start a new chat' }));
    expect(assignMock).toHaveBeenCalledWith('/');

    fireEvent.click(screen.getByRole('option', { name: 'Bookmarks' }));
    expect(mocks.updateSettings).toHaveBeenCalledWith({
      ui: { railTab: 'bookmarks', railOpen: true },
    });

    fireEvent.click(screen.getByRole('option', { name: 'Copy current conversation link' }));
    expect(writeTextMock).toHaveBeenCalledWith('https://chatgpt.com/c/conv-42');
  });

  it('merges local and server chat results after debounce and skips navigation for active chat', () => {
    vi.useFakeTimers();
    mocks.currentConversationId = 'c-current';
    mocks.indexItems = [
      {
        id: 'c-current',
        title: 'Alpha current chat',
        createTime: 1,
        updateTime: 100,
        isArchived: false,
        isStarred: true,
        gizmoId: null,
      },
      {
        id: 'c-local',
        title: 'Alpha local notes',
        createTime: 1,
        updateTime: 90,
        isArchived: false,
        isStarred: false,
        gizmoId: null,
      },
    ];
    mocks.serverItems = [
      {
        id: 'c-server',
        title: 'Body-matched server chat',
        createTime: 1,
        updateTime: 120,
        isArchived: false,
        isStarred: true,
        gizmoId: null,
      },
    ];
    mocks.serverFetching = true;

    render(<CommandPalette />);

    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'Alpha' } });

    expect(screen.getByRole('option', { name: /Alpha local notes/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Body-matched server chat/ })).toBeNull();

    act(() => {
      vi.advanceTimersByTime(250);
    });

    expect(screen.getByText('Searching…')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Body-matched server chat/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Alpha current chat/ })).toHaveTextContent('★');

    fireEvent.click(screen.getByRole('option', { name: /Alpha current chat/ }));
    expect(assignMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('option', { name: /Body-matched server chat/ }));
    expect(assignMock).toHaveBeenCalledWith('/c/c-server');
  });

  it('refuses to copy or navigate when a conversation ID is unsafe and keeps palette open with a notice', () => {
    mocks.currentConversationId = '../auth/logout';
    mocks.indexItems = [
      {
        id: '/api/auth/session',
        title: 'Crafted chat entry',
        createTime: 1,
        updateTime: 100,
        isArchived: false,
        isStarred: false,
        gizmoId: null,
      },
    ];
    useUiStore.setState({ paletteOpen: true });

    render(<CommandPalette />);

    fireEvent.click(screen.getByRole('option', { name: 'Copy current conversation link' }));
    expect(writeTextMock).not.toHaveBeenCalled();
    expect(useUiStore.getState().paletteOpen).toBe(true);
    expect(screen.getByText(/Invalid conversation ID/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('option', { name: /Crafted chat entry/ }));
    expect(assignMock).not.toHaveBeenCalled();
    expect(useUiStore.getState().paletteOpen).toBe(true);
    expect(screen.getByText(/Invalid conversation ID/)).toBeInTheDocument();
  });

  it('resolves nested folder paths and dispatches folder organizer requests', () => {
    const db = createDefaultDb(1000);
    db.folders.root = {
      id: 'root',
      name: 'Engineering',
      color: null,
      parentId: null,
      order: 100,
      createdAt: 1,
      updatedAt: 1,
    };
    db.folders.child = {
      id: 'child',
      name: 'Frontend',
      color: null,
      parentId: 'root',
      order: 200,
      createdAt: 1,
      updatedAt: 1,
    };
    db.folders.leaf = {
      id: 'leaf',
      name: 'Accessibility',
      color: null,
      parentId: 'child',
      order: 300,
      createdAt: 1,
      updatedAt: 1,
    };
    useDbStore.setState({ db, hydrated: true, error: null });

    render(<CommandPalette />);

    const leafOption = screen.getByRole('option', { name: /Accessibility/ });
    expect(leafOption).toHaveTextContent('Engineering / Frontend');

    fireEvent.click(leafOption);
    expect(useUiStore.getState().organizerRequest?.folderId).toBe('leaf');

    fireEvent.click(screen.getByRole('option', { name: 'All chats' }));
    expect(useUiStore.getState().organizerRequest?.folderId).toBe('all');

    fireEvent.click(screen.getByRole('option', { name: 'Unfiled' }));
    expect(useUiStore.getState().organizerRequest?.folderId).toBe('unfiled');
  });

  it('supports ArrowDown, ArrowUp, Home, End, Tab, Enter, Escape, hover, empty state, and backdrop close', () => {
    useUiStore.setState({ paletteOpen: true });
    const { container } = render(<CommandPalette />);

    const input = screen.getByRole('combobox');
    const options = screen.getAllByRole('option');
    expect(options[0]).toHaveAttribute('aria-selected', 'true');

    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(options[1]).toHaveAttribute('aria-selected', 'true');

    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(options[0]).toHaveAttribute('aria-selected', 'true');

    fireEvent.keyDown(input, { key: 'End' });
    expect(options[options.length - 1]).toHaveAttribute('aria-selected', 'true');

    fireEvent.keyDown(input, { key: 'Home' });
    expect(options[0]).toHaveAttribute('aria-selected', 'true');

    fireEvent.mouseEnter(options[2]!);
    expect(options[2]).toHaveAttribute('aria-selected', 'true');

    const tabEvent = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    input.dispatchEvent(tabEvent);
    expect(tabEvent.defaultPrevented).toBe(true);

    fireEvent.keyDown(input, { key: 'Enter' });
    expect(useUiStore.getState().paletteOpen).toBe(false);

    useUiStore.setState({ paletteOpen: true });
    fireEvent.change(input, { target: { value: 'zzzz-no-match-anywhere' } });
    expect(screen.getByText('Nothing matches your search.')).toBeInTheDocument();

    fireEvent.keyDown(input, { key: 'Escape' });
    expect(useUiStore.getState().paletteOpen).toBe(false);

    useUiStore.setState({ paletteOpen: true });
    const backdrop = container.querySelector('.ax-palette-backdrop')!;
    fireEvent.mouseDown(backdrop);
    expect(useUiStore.getState().paletteOpen).toBe(false);
  });

  it('keeps focus on the search combobox on Shift+Tab and Tab and preserves arrow-key navigation', () => {
    useUiStore.setState({ paletteOpen: true });
    render(<CommandPalette />);

    const input = screen.getByRole('combobox');
    const options = screen.getAllByRole('option');
    expect(options.length).toBeGreaterThan(1);
    expect(document.activeElement).toBe(input);

    const shiftTab = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(shiftTab);
    expect(shiftTab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(input);

    const tab = new KeyboardEvent('keydown', {
      key: 'Tab',
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(input);

    // Arrow-key navigation continues working without refocusing the search input
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(options[1]).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
  });
});

describe('CommandPaletteShortcut', () => {
  it('opens the palette on Ctrl+Shift+K and Meta+Shift+K and ignores other key combinations', () => {
    render(<CommandPaletteShortcut />);
    expect(useUiStore.getState().paletteOpen).toBe(false);

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(useUiStore.getState().paletteOpen).toBe(false);

    fireEvent.keyDown(window, { key: 'x', ctrlKey: true, shiftKey: true });
    expect(useUiStore.getState().paletteOpen).toBe(false);

    fireEvent.keyDown(window, { key: 'K', ctrlKey: true, shiftKey: true, repeat: true });
    expect(useUiStore.getState().paletteOpen).toBe(false);

    fireEvent.keyDown(window, { key: 'K', ctrlKey: true, shiftKey: true });
    expect(useUiStore.getState().paletteOpen).toBe(true);
    expect(mocks.captureComposerSelection).toHaveBeenCalledTimes(1);

    useUiStore.setState({ paletteOpen: false });
    fireEvent.keyDown(window, { key: 'k', metaKey: true, shiftKey: true });
    expect(useUiStore.getState().paletteOpen).toBe(true);
    expect(mocks.captureComposerSelection).toHaveBeenCalledTimes(2);
  });
});

describe('CommandPalette active conversation export commands', () => {
  const detail = {
    id: 'conv-42',
    title: 'Active chat',
    createTime: 1,
    updateTime: 2,
    messages: [{ id: 'm1', role: 'user' as const, text: 'Hello export', createTime: 1 }],
  };

  it('lists and executes Markdown, HTML, and PDF exports even when features.sidebar is false', async () => {
    mocks.currentConversationId = 'conv-42';
    mocks.getConversation.mockResolvedValue(detail);
    mocks.printConversationAsPdf.mockResolvedValue(true);

    const db = createDefaultDb(1000);
    db.settings.features.sidebar = false;
    db.settings.features.export = true;
    useDbStore.setState({ db, hydrated: true, error: null });

    // Markdown export
    useUiStore.setState({ paletteOpen: true });
    const { unmount: unmountMd } = render(<CommandPalette />);
    fireEvent.click(screen.getByRole('option', { name: 'Export as Markdown' }));
    await waitFor(() => {
      expect(mocks.downloadText).toHaveBeenCalledWith(
        expect.stringMatching(/\.md$/),
        expect.stringContaining('Hello export'),
        'text/markdown;charset=utf-8',
      );
      expect(useUiStore.getState().paletteOpen).toBe(false);
    });
    unmountMd();

    // HTML export
    useUiStore.setState({ paletteOpen: true });
    const { unmount: unmountHtml } = render(<CommandPalette />);
    fireEvent.click(screen.getByRole('option', { name: 'Export as HTML' }));
    await waitFor(() => {
      expect(mocks.downloadText).toHaveBeenLastCalledWith(
        expect.stringMatching(/\.html$/),
        expect.stringContaining('Hello export'),
        'text/html;charset=utf-8',
      );
      expect(useUiStore.getState().paletteOpen).toBe(false);
    });
    unmountHtml();

    // PDF export
    useUiStore.setState({ paletteOpen: true });
    render(<CommandPalette />);
    fireEvent.click(screen.getByRole('option', { name: 'Export as PDF' }));
    await waitFor(() => {
      expect(mocks.printConversationAsPdf).toHaveBeenCalledWith(detail);
      expect(useUiStore.getState().paletteOpen).toBe(false);
    });
  });

  it('keeps palette open while exporting, prevents duplicate exports, and shows error notice on failure', async () => {
    mocks.currentConversationId = 'conv-42';
    let resolveFetch!: (value: typeof detail | null) => void;
    mocks.getConversation.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const db = createDefaultDb(1000);
    db.settings.features.sidebar = false;
    db.settings.features.export = true;
    useDbStore.setState({ db, hydrated: true, error: null });
    useUiStore.setState({ paletteOpen: true });

    render(<CommandPalette />);

    const mdOption = screen.getByRole('option', { name: 'Export as Markdown' });
    fireEvent.click(mdOption);
    fireEvent.click(mdOption);

    expect(mocks.getConversation).toHaveBeenCalledTimes(1);
    expect(useUiStore.getState().paletteOpen).toBe(true);
    expect(screen.getByText('Exporting…')).toBeInTheDocument();

    // Simulate failed conversation load (null detail)
    await act(async () => {
      resolveFetch(null);
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(screen.getByText('Could not export this conversation.')).toBeInTheDocument();
    });
    expect(useUiStore.getState().paletteOpen).toBe(true);

    // Simulate PDF print failure
    mocks.getConversation.mockResolvedValueOnce(detail);
    mocks.printConversationAsPdf.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByRole('option', { name: 'Export as PDF' }));
    await waitFor(() => {
      expect(screen.getByText('Could not export this conversation.')).toBeInTheDocument();
    });
    expect(useUiStore.getState().paletteOpen).toBe(true);
  });

  it('omits export commands when features.export is false or no conversation is active', () => {
    const db = createDefaultDb(1000);
    db.settings.features.export = false;
    useDbStore.setState({ db, hydrated: true, error: null });
    mocks.currentConversationId = 'conv-42';

    const { rerender } = render(<CommandPalette />);
    expect(screen.queryByRole('option', { name: 'Export as Markdown' })).toBeNull();
    expect(screen.queryByRole('option', { name: 'Export as HTML' })).toBeNull();
    expect(screen.queryByRole('option', { name: 'Export as PDF' })).toBeNull();

    const nextDb = createDefaultDb(2000);
    nextDb.settings.features.export = true;
    act(() => {
      useDbStore.setState({ db: nextDb, hydrated: true, error: null });
    });
    mocks.currentConversationId = null;

    rerender(<CommandPalette />);
    expect(screen.queryByRole('option', { name: 'Export as Markdown' })).toBeNull();
    expect(screen.queryByRole('option', { name: 'Export as HTML' })).toBeNull();
    expect(screen.queryByRole('option', { name: 'Export as PDF' })).toBeNull();
  });
});
