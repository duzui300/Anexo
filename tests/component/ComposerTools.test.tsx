import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ComposerTools } from '@/app/overlay/ComposerTools';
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

vi.mock('@/chatgpt/composer', () => ({
  getComposerText: () => mocks.text,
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
  useUiStore.setState({ optimizerOpen: false, optimizerInput: '' });
  const db = createDefaultDb(1000);
  db.settings.ai.enabled = true;
  db.settings.features.promptOptimizer = true;
  useDbStore.setState({ db, hydrated: true, error: null });
});

afterEach(() => {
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
