import { useRef } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandPalette } from '@/app/overlay/CommandPalette';
import { PromptVariableDialog } from '@/app/overlay/PromptVariableDialog';
import { createDefaultDb } from '@/data/defaults';
import { useDbStore } from '@/stores/db-store';
import { useUiStore } from '@/stores/ui-store';
import { useDialogFocus } from '@/ui/use-dialog-focus';
import { resetUiStore } from '../helpers/test-harness';

const composerMocks = vi.hoisted(() => ({
  setComposerText: vi.fn((_text: string) => true),
}));

vi.mock('@/chatgpt/composer', () => ({
  setComposerText: (text: string) => composerMocks.setComposerText(text),
}));

vi.mock('@/features/conversations/hooks', () => ({
  conversationItems: () => [],
  useConversationIndex: () => ({
    data: undefined,
    isPending: false,
    isFetching: false,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: vi.fn(),
  }),
  useConversationSearch: () => ({
    data: undefined,
    isPending: false,
    isFetching: false,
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

beforeEach(() => {
  composerMocks.setComposerText.mockReset().mockReturnValue(true);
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

    expect(composerMocks.setComposerText).not.toHaveBeenCalled();
    expect(useUiStore.getState().paletteOpen).toBe(false);
    expect(useUiStore.getState().pendingPrompt?.id).toBe('diag');

    rerender(<PromptVariableDialog />);

    const languageInput = screen.getByLabelText('language') as HTMLInputElement;
    const errorTextarea = screen.getByLabelText('error') as HTMLTextAreaElement;
    expect(document.activeElement).toBe(languageInput);
    expect(errorTextarea.tagName).toBe('TEXTAREA');

    fireEvent.change(errorTextarea, { target: { value: 'TypeError: boom\n  at app.ts:12' } });
    fireEvent.keyDown(errorTextarea, { key: 'Enter', metaKey: true });

    expect(composerMocks.setComposerText).toHaveBeenCalledWith(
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

    expect(composerMocks.setComposerText).toHaveBeenCalledWith('Hello from Quick Switch.');
    expect(useUiStore.getState().pendingPrompt).toBeNull();
    expect(useUiStore.getState().paletteOpen).toBe(false);
  });
});
