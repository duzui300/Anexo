import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ComposerTools } from '@/app/overlay/ComposerTools';
import { clearComposerSelection } from '@/chatgpt/composer';
import { createDefaultDb } from '@/data/defaults';
import { useDbStore } from '@/stores/db-store';
import { useUiStore } from '@/stores/ui-store';

const mocks = vi.hoisted(() => ({
  composer: null as HTMLElement | null,
  text: '',
}));

vi.mock('@/chatgpt/selectors', () => ({
  getComposer: () => mocks.composer,
}));

vi.mock('@/chatgpt/composer', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    getComposerText: () => mocks.text,
  };
});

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
  mocks.text = 'Draft prompt';
  mocks.composer = document.createElement('div');
  mocks.composer.contentEditable = 'true';
  mocks.composer.getBoundingClientRect = () =>
    ({
      top: 100,
      left: 50,
      width: 500,
      height: 80,
      right: 550,
      bottom: 180,
      x: 50,
      y: 100,
      toJSON: () => ({}),
    }) as DOMRect;
  document.body.appendChild(mocks.composer);
  useUiStore.setState({ optimizerOpen: false, optimizerInput: '', promptPaletteOpen: false });
  clearComposerSelection();
  window.getSelection()?.removeAllRanges();
  const db = createDefaultDb(1000);
  db.settings.ai.enabled = true;
  db.settings.features.promptOptimizer = true;
  useDbStore.setState({ db, hydrated: true, error: null });
});

afterEach(() => {
  clearComposerSelection();
  window.getSelection()?.removeAllRanges();
  cleanup();
  document.body.innerHTML = '';
});

describe('ComposerTools optimizer shortcut', () => {
  it('ignores Ctrl/Cmd+Shift+E when focus is outside the composer', () => {
    render(<ComposerTools />);
    const outside = document.createElement('input');
    document.body.appendChild(outside);

    fireEvent.keyDown(outside, { key: 'e', ctrlKey: true, shiftKey: true });

    expect(useUiStore.getState().optimizerOpen).toBe(false);
  });

  it('opens the optimizer when the composer is the shortcut target', () => {
    render(<ComposerTools />);

    fireEvent.keyDown(mocks.composer!, { key: 'e', ctrlKey: true, shiftKey: true });

    expect(useUiStore.getState().optimizerOpen).toBe(true);
    expect(useUiStore.getState().optimizerInput).toBe('Draft prompt');
  });
});

describe('ComposerTools // prompt trigger', () => {
  it('opens PromptPalette on mid-draft // in a textarea composer and ignores URL protocols', () => {
    const textarea = document.createElement('textarea');
    document.body.appendChild(textarea);
    mocks.composer = textarea;

    render(<ComposerTools />);

    // Typing https:// should NOT trigger
    textarea.value = 'Check https://';
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    fireEvent.input(textarea);
    expect(useUiStore.getState().promptPaletteOpen).toBe(false);

    // Typing // after whitespace mid-draft SHOULD trigger
    textarea.value = 'Existing draft //';
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    fireEvent.input(textarea);
    expect(useUiStore.getState().promptPaletteOpen).toBe(true);
  });

  it('opens PromptPalette on mid-draft // inside a nested contenteditable child node', () => {
    const editable = document.createElement('div');
    Object.defineProperty(editable, 'isContentEditable', { value: true, configurable: true });
    const paragraph = document.createElement('p');
    const textNode = document.createTextNode('Existing draft // tail');
    paragraph.appendChild(textNode);
    editable.appendChild(paragraph);
    document.body.appendChild(editable);
    mocks.composer = editable;

    render(<ComposerTools />);

    const range = document.createRange();
    range.setStart(textNode, 'Existing draft //'.length);
    range.collapse(true);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);

    fireEvent.input(paragraph);
    expect(useUiStore.getState().promptPaletteOpen).toBe(true);
  });

  it('ignores // during IME composition', () => {
    const textarea = document.createElement('textarea');
    document.body.appendChild(textarea);
    mocks.composer = textarea;

    render(<ComposerTools />);

    textarea.value = 'Draft //';
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);

    fireEvent.compositionStart(textarea);
    fireEvent.input(textarea);
    expect(useUiStore.getState().promptPaletteOpen).toBe(false);

    fireEvent.compositionEnd(textarea);
    const composingEvent = new InputEvent('input', { bubbles: true, isComposing: true });
    textarea.dispatchEvent(composingEvent);
    expect(useUiStore.getState().promptPaletteOpen).toBe(false);

    fireEvent.input(textarea);
    expect(useUiStore.getState().promptPaletteOpen).toBe(true);
  });
});
