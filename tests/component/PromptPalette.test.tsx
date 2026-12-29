import { useRef } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PromptPalette } from '@/app/overlay/PromptPalette';
import { useUiStore } from '@/stores/ui-store';
import { useDialogFocus } from '@/ui/use-dialog-focus';
import { makePrompt, resetUiStore, seedDbStore } from '../helpers/test-harness';

function BaseModal({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  useDialogFocus(dialogRef, onClose, triggerRef);

  return (
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Base modal">
      <button ref={triggerRef} type="button">
        Base action
      </button>
    </div>
  );
}

const mocks = vi.hoisted(() => ({
  insertComposerText: vi.fn((_text: string) => true),
  restoreComposerFocus: vi.fn(() => true),
  clearComposerSelection: vi.fn(),
  getComposer: vi.fn((): HTMLElement | null => null),
}));

vi.mock('@/chatgpt/composer', () => ({
  insertComposerText: (text: string) => mocks.insertComposerText(text),
  restoreComposerFocus: () => mocks.restoreComposerFocus(),
  clearComposerSelection: () => mocks.clearComposerSelection(),
}));

vi.mock('@/chatgpt/selectors', async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  return {
    ...original,
    getComposer: () => mocks.getComposer(),
  };
});

vi.mock('wxt/browser', async () => {
  const { createBrowserMock } = await import('../helpers/test-harness');
  return { browser: createBrowserMock() };
});

beforeEach(() => {
  mocks.insertComposerText.mockReset().mockReturnValue(true);
  mocks.restoreComposerFocus.mockReset().mockReturnValue(true);
  mocks.clearComposerSelection.mockReset();
  mocks.getComposer.mockReset().mockReturnValue(null);
  Element.prototype.scrollIntoView = vi.fn();
  seedDbStore();
  resetUiStore({ promptPaletteOpen: true });
});

afterEach(() => {
  cleanup();
});

describe('PromptPalette', () => {
  it('renders nothing when closed', () => {
    resetUiStore({ promptPaletteOpen: false });
    const { container } = render(<PromptPalette />);
    expect(container.firstChild).toBeNull();
  });

  it('filters prompts, navigates with keyboard, and inserts a plain prompt into the composer', () => {
    const composer = document.createElement('div');
    Object.defineProperty(composer, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ top: 500, bottom: 560, height: 60, left: 0, right: 400, width: 400 }),
    });
    mocks.getComposer.mockReturnValue(composer);

    seedDbStore((db) => {
      db.prompts.p1 = makePrompt({
        id: 'p1',
        label: 'Code Review',
        content: 'Review this pull request for edge cases.',
        updatedAt: 2_000,
      });
      db.prompts.p2 = makePrompt({
        id: 'p2',
        label: 'Bug Triage',
        content: 'Summarize reproduction steps and root cause.',
        updatedAt: 1_000,
      });
    });

    render(<PromptPalette />);

    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(2);
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    expect(options[0]).toHaveTextContent('Code Review');

    const input = screen.getByRole('combobox', { name: 'Search prompts…' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');

    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(screen.getAllByRole('option')[0]).toHaveAttribute('aria-selected', 'true');

    // Filter by content substring
    fireEvent.change(input, { target: { value: 'reproduction' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(screen.getByRole('option')).toHaveTextContent('Bug Triage');

    // Press Enter to insert into composer and close palette
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(mocks.insertComposerText).toHaveBeenCalledWith(
      'Summarize reproduction steps and root cause.',
    );
    expect(useUiStore.getState().promptPaletteOpen).toBe(false);
  });

  it('opens the variable form for templated prompts, supports Escape back, and submits rendered text', () => {
    seedDbStore((db) => {
      db.prompts.pVar = makePrompt({
        id: 'pVar',
        label: 'Release Notes',
        content: 'Write release notes for {{product:Anexo}} version {{version}}.',
        updatedAt: 3_000,
      });
    });

    render(<PromptPalette />);

    fireEvent.click(screen.getByRole('option'));
    expect(screen.getByText('Fill in template variables')).toBeInTheDocument();

    const productInput = screen.getByLabelText('product') as HTMLInputElement;
    const versionInput = screen.getByLabelText('version') as HTMLInputElement;
    expect(productInput.value).toBe('Anexo');
    expect(versionInput.value).toBe('');

    // First Escape goes back to search list without closing palette
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByText('Fill in template variables')).toBeNull();
    expect(useUiStore.getState().promptPaletteOpen).toBe(true);

    // Re-open variable form, fill values, and submit
    fireEvent.click(screen.getByRole('option'));
    fireEvent.change(screen.getByLabelText('version'), { target: { value: '0.5.0' } });
    expect(screen.getByText('Write release notes for Anexo version 0.5.0.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Insert' }));
    expect(mocks.insertComposerText).toHaveBeenCalledWith(
      'Write release notes for Anexo version 0.5.0.',
    );
    expect(useUiStore.getState().promptPaletteOpen).toBe(false);
  });

  it('handles disabled prompt library, empty state button, and Escape/backdrop closing', () => {
    seedDbStore((db) => {
      db.settings.features.promptLibrary = false;
    });

    const { rerender } = render(<PromptPalette />);
    expect(
      screen.getByText('Prompt library is turned off in the Command Center features.'),
    ).toBeInTheDocument();

    // Enable feature with no prompts -> shows Open Command Center button
    act(() => {
      seedDbStore((db) => {
        db.settings.features.promptLibrary = true;
      });
    });
    rerender(<PromptPalette />);

    fireEvent.click(screen.getByRole('button', { name: 'Open Command Center' }));
    expect(useUiStore.getState().promptPaletteOpen).toBe(false);
    expect(useUiStore.getState().commandCenterOpen).toBe(true);
    expect(useUiStore.getState().commandCenterSection).toBe('library');

    // Reopen and close with Escape
    act(() => {
      resetUiStore({ promptPaletteOpen: true });
    });
    rerender(<PromptPalette />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(useUiStore.getState().promptPaletteOpen).toBe(false);
    expect(mocks.restoreComposerFocus).toHaveBeenCalledTimes(1);
  });

  it('dismisses on direct backdrop mouseDown but stays open when a drag selection ends on the backdrop', () => {
    seedDbStore((db) => {
      db.prompts.pVar = makePrompt({
        id: 'pVar',
        label: 'Release Notes',
        content: 'Write release notes for {{product:Anexo}} version {{version}}.',
        updatedAt: 3_000,
      });
    });

    const { container } = render(<PromptPalette />);
    const backdrop = container.querySelector('.ax-prompt-backdrop') as HTMLElement;
    const searchInput = screen.getByRole('combobox', { name: 'Search prompts…' });

    // Dragging selection from the search input onto the backdrop keeps the palette open
    fireEvent.mouseDown(searchInput);
    fireEvent.click(backdrop);
    expect(mocks.clearComposerSelection).not.toHaveBeenCalled();
    expect(useUiStore.getState().promptPaletteOpen).toBe(true);

    // Dragging selection from PromptVariableForm onto the backdrop keeps the palette open and preserves values
    fireEvent.click(screen.getByRole('option', { name: /Release Notes/ }));
    const versionInput = screen.getByLabelText('version') as HTMLInputElement;
    fireEvent.change(versionInput, { target: { value: '1.2.3' } });

    fireEvent.mouseDown(versionInput);
    fireEvent.click(backdrop);
    expect(mocks.clearComposerSelection).not.toHaveBeenCalled();
    expect(useUiStore.getState().promptPaletteOpen).toBe(true);
    expect(versionInput.value).toBe('1.2.3');

    // Direct pointer press on the backdrop clears composer selection and closes the palette
    fireEvent.mouseDown(backdrop);
    expect(mocks.clearComposerSelection).toHaveBeenCalledTimes(1);
    expect(useUiStore.getState().promptPaletteOpen).toBe(false);
  });

  it('tracks active option with scrollIntoView across 12+ prompts using ArrowDown, ArrowUp, Home, and End', () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;

    seedDbStore((db) => {
      for (let i = 1; i <= 12; i += 1) {
        db.prompts[`p${i}`] = makePrompt({
          id: `p${i}`,
          label: `Prompt ${i}`,
          content: `Body for prompt ${i}`,
          updatedAt: 10_000 - i * 10,
        });
      }
    });

    render(<PromptPalette />);
    const input = screen.getByRole('combobox', { name: 'Search prompts…' });
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(12);
    expect(input).toHaveAttribute('aria-controls', 'ax-prompt-palette-list');
    expect(input).toHaveAttribute('aria-activedescendant', 'ax-prompt-palette-item-p1');

    scrollIntoView.mockClear();
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(input).toHaveAttribute('aria-activedescendant', 'ax-prompt-palette-item-p2');
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
    expect(scrollIntoView.mock.instances[0]).toBe(options[1]);

    scrollIntoView.mockClear();
    fireEvent.keyDown(input, { key: 'End' });
    expect(input).toHaveAttribute('aria-activedescendant', 'ax-prompt-palette-item-p12');
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
    expect(scrollIntoView.mock.instances[0]).toBe(options[11]);

    scrollIntoView.mockClear();
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(input).toHaveAttribute('aria-activedescendant', 'ax-prompt-palette-item-p11');
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
    expect(scrollIntoView.mock.instances[0]).toBe(options[10]);

    scrollIntoView.mockClear();
    fireEvent.keyDown(input, { key: 'Home' });
    expect(input).toHaveAttribute('aria-activedescendant', 'ax-prompt-palette-item-p1');
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
    expect(scrollIntoView.mock.instances[0]).toBe(options[0]);
  });

  it('ranks prompts with rankByQuery so prefix and word-start matches beat scattered fuzzy matches', () => {
    seedDbStore((db) => {
      db.prompts.scattered = makePrompt({
        id: 'scattered',
        label: 'Carefully rewrite documentation',
        content: 'Make docs concise.',
        updatedAt: 5_000,
      });
      db.prompts.wordStart = makePrompt({
        id: 'wordStart',
        label: 'Quick cr checklist',
        content: 'Run checklist.',
        updatedAt: 3_000,
      });
      db.prompts.prefix = makePrompt({
        id: 'prefix',
        label: 'CR: Security',
        content: 'Audit security.',
        updatedAt: 1_000,
      });
    });

    render(<PromptPalette />);
    const input = screen.getByRole('combobox', { name: 'Search prompts…' });

    // Empty query preserves updatedAt recency order
    expect(screen.getAllByRole('option').map((el) => el.id)).toEqual([
      'ax-prompt-palette-item-scattered',
      'ax-prompt-palette-item-wordStart',
      'ax-prompt-palette-item-prefix',
    ]);

    // Fuzzy query "cr": prefix ("CR: Security") > word-start ("Quick cr checklist") > scattered ("Carefully rewrite")
    fireEvent.change(input, { target: { value: 'cr' } });
    expect(screen.getAllByRole('option').map((el) => el.id)).toEqual([
      'ax-prompt-palette-item-prefix',
      'ax-prompt-palette-item-wordStart',
      'ax-prompt-palette-item-scattered',
    ]);
  });

  it('renders multiline textareas, preserves newlines in preview and composer, and shows no-composer notice without clearing values', () => {
    seedDbStore((db) => {
      db.prompts.review = makePrompt({
        id: 'review',
        label: 'Review diff',
        content: 'Review {{language:TypeScript}}:\n\n{{code}}',
        updatedAt: 4_000,
      });
    });

    render(<PromptPalette />);
    fireEvent.click(screen.getByRole('option', { name: /Review diff/ }));

    const languageInput = screen.getByLabelText('language') as HTMLInputElement;
    const codeTextarea = screen.getByLabelText('code') as HTMLTextAreaElement;
    expect(languageInput.tagName).toBe('INPUT');
    expect(codeTextarea.tagName).toBe('TEXTAREA');

    const multilineCode = 'function add(a: number, b: number) {\n  return a + b;\n}';
    fireEvent.change(codeTextarea, { target: { value: multilineCode } });

    const previewEl = document.querySelector('.ax-prompt-var-form__preview') as HTMLElement;
    expect(previewEl.style.whiteSpace).toBe('pre-wrap');
    expect(previewEl.textContent).toBe(`Review TypeScript:\n\n${multilineCode}`);

    // When no composer is available, show notice and keep entered values intact
    mocks.insertComposerText.mockReturnValueOnce(false);
    fireEvent.keyDown(codeTextarea, { key: 'Enter', ctrlKey: true });

    expect(screen.getByRole('alert')).toHaveTextContent('Open a chat before inserting a prompt.');
    expect(codeTextarea.value).toBe(multilineCode);
    expect(useUiStore.getState().promptPaletteOpen).toBe(true);

    // Retry once composer is available
    mocks.insertComposerText.mockReturnValueOnce(true);
    fireEvent.click(screen.getByRole('button', { name: 'Insert' }));

    expect(mocks.insertComposerText).toHaveBeenLastCalledWith(
      `Review TypeScript:\n\n${multilineCode}`,
    );
    expect(useUiStore.getState().promptPaletteOpen).toBe(false);
  });

  it('focuses search input on open, traps Tab in search and variable views, and restores focus on close', async () => {
    const trigger = document.createElement('button');
    trigger.textContent = 'Open prompt palette';
    document.body.appendChild(trigger);
    trigger.focus();

    seedDbStore((db) => {
      db.prompts.pVar = makePrompt({
        id: 'pVar',
        label: 'Release Notes',
        content: 'Write release notes for {{product:Anexo}} version {{version}}.',
        updatedAt: 3_000,
      });
    });

    render(<PromptPalette />);

    const searchInput = screen.getByRole('combobox', { name: 'Search prompts…' });
    expect(document.activeElement).toBe(searchInput);

    // Shift+Tab and Tab stay on the search input instead of focusing tabIndex={-1} option buttons
    const optionButton = screen.getByRole('option', { name: /Release Notes/ });
    expect(optionButton).toHaveAttribute('tabindex', '-1');

    const shiftTab = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(shiftTab);
    expect(shiftTab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(searchInput);

    const tab = new KeyboardEvent('keydown', {
      key: 'Tab',
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(searchInput);

    // Enter variable-form view and verify Tab wrap-around across form controls
    fireEvent.click(screen.getByRole('option', { name: /Release Notes/ }));
    const backButtons = screen.getAllByRole('button', { name: 'Back' });
    const firstBackButton = backButtons[0]!;
    const lastBackButton = backButtons[backButtons.length - 1]!;

    firstBackButton.focus();
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(lastBackButton);

    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(firstBackButton);

    // First Escape steps back to search view and refocuses the search input
    fireEvent.keyDown(window, { key: 'Escape' });
    const restoredSearchInput = screen.getByRole('combobox', { name: 'Search prompts…' });
    await waitFor(() => expect(document.activeElement).toBe(restoredSearchInput));
    expect(useUiStore.getState().promptPaletteOpen).toBe(true);

    // Second Escape closes the palette and restores prior focus
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useUiStore.getState().promptPaletteOpen).toBe(false);
    expect(document.activeElement).toBe(trigger);

    trigger.remove();
  });

  it('skips focus restoration when transitioning to CommandCenter from empty state', () => {
    const trigger = document.createElement('button');
    trigger.textContent = 'Open prompt palette';
    document.body.appendChild(trigger);
    trigger.focus();

    render(<PromptPalette />);

    const searchInput = screen.getByRole('combobox', { name: 'Search prompts…' });
    const openLibraryButton = screen.getByRole('button', { name: 'Open Command Center' });

    // Tab wraps between search input and empty-state button
    searchInput.focus();
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(openLibraryButton);
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(searchInput);

    fireEvent.click(openLibraryButton);
    expect(useUiStore.getState().promptPaletteOpen).toBe(false);
    expect(useUiStore.getState().commandCenterOpen).toBe(true);
    expect(document.activeElement).not.toBe(trigger);

    trigger.remove();
  });

  it('closes only PromptPalette on Escape when stacked above another useDialogFocus modal and restores focus to it', () => {
    const closeBase = vi.fn();

    render(
      <>
        <BaseModal onClose={closeBase} />
        <PromptPalette />
      </>,
    );

    const baseButton = screen.getByRole('button', { name: 'Base action' });
    expect(document.activeElement).toBe(screen.getByRole('combobox', { name: 'Search prompts…' }));

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useUiStore.getState().promptPaletteOpen).toBe(false);
    expect(closeBase).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(baseButton);

    // Next Escape dismisses the underlying modal
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(closeBase).toHaveBeenCalledTimes(1);
  });
});
