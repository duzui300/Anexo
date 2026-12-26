import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getComposer: vi.fn<() => HTMLElement | null>(),
}));

vi.mock('@/chatgpt/selectors', () => ({
  getComposer: () => mocks.getComposer(),
}));

import {
  captureComposerSelection,
  capturePromptTrigger,
  clearComposerSelection,
  getComposerText,
  insertComposerText,
  restoreComposerFocus,
  setComposerText,
} from '@/chatgpt/composer';

describe('composer adapter', () => {
  const originalExecCommand = Object.getOwnPropertyDescriptor(document, 'execCommand');

  beforeEach(() => {
    mocks.getComposer.mockReset();
    clearComposerSelection();
    document.body.innerHTML = '';
    window.getSelection()?.removeAllRanges();
  });

  afterEach(() => {
    clearComposerSelection();
    if (originalExecCommand) {
      Object.defineProperty(document, 'execCommand', originalExecCommand);
    } else {
      Reflect.deleteProperty(document, 'execCommand');
    }
    vi.restoreAllMocks();
    document.body.innerHTML = '';
    window.getSelection()?.removeAllRanges();
  });

  describe('getComposerText', () => {
    it('returns an empty string when no composer is present', () => {
      mocks.getComposer.mockReturnValue(null);
      expect(getComposerText()).toBe('');
    });

    it('reads value from an HTMLTextAreaElement', () => {
      const textarea = document.createElement('textarea');
      textarea.value = 'Draft prompt';
      document.body.appendChild(textarea);
      mocks.getComposer.mockReturnValue(textarea);

      expect(getComposerText()).toBe('Draft prompt');
    });

    it('reads innerText first and falls back to textContent or empty string on non-textarea composers', () => {
      const div = document.createElement('div');
      document.body.appendChild(div);
      mocks.getComposer.mockReturnValue(div);

      Object.defineProperty(div, 'innerText', { value: 'From innerText', configurable: true });
      div.textContent = 'From textContent';
      expect(getComposerText()).toBe('From innerText');

      Object.defineProperty(div, 'innerText', { value: undefined, configurable: true });
      expect(getComposerText()).toBe('From textContent');

      Object.defineProperty(div, 'textContent', { value: null, configurable: true });
      expect(getComposerText()).toBe('');
    });
  });

  describe('setComposerText', () => {
    it('returns false when no composer is present', () => {
      mocks.getComposer.mockReturnValue(null);
      expect(setComposerText('hello')).toBe(false);
    });

    it('updates HTMLTextAreaElement via native value setter and dispatches bubbling input and change events', () => {
      const textarea = document.createElement('textarea');
      document.body.appendChild(textarea);
      mocks.getComposer.mockReturnValue(textarea);

      const focusSpy = vi.spyOn(textarea, 'focus');
      const events: string[] = [];
      document.body.addEventListener('input', () => events.push('input'));
      document.body.addEventListener('change', () => events.push('change'));

      expect(setComposerText('Updated value')).toBe(true);
      expect(focusSpy).toHaveBeenCalledTimes(1);
      expect(textarea.value).toBe('Updated value');
      expect(events).toEqual(['input', 'change']);
    });

    it('falls back to direct value assignment when HTMLTextAreaElement value setter descriptor is missing', () => {
      const textarea = document.createElement('textarea');
      document.body.appendChild(textarea);
      mocks.getComposer.mockReturnValue(textarea);

      const originalGetOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;
      vi.spyOn(Object, 'getOwnPropertyDescriptor').mockImplementation((obj, prop) => {
        if (obj === HTMLTextAreaElement.prototype && prop === 'value') return undefined;
        return originalGetOwnPropertyDescriptor(obj, prop);
      });

      expect(setComposerText('Fallback textarea value')).toBe(true);
      expect(textarea.value).toBe('Fallback textarea value');
    });

    it('uses document.execCommand when available and succeeds on contenteditable composers', () => {
      const editable = document.createElement('div');
      editable.textContent = 'Initial';
      Object.defineProperty(editable, 'isContentEditable', { value: true, configurable: true });
      document.body.appendChild(editable);
      mocks.getComposer.mockReturnValue(editable);

      const execCommand = vi.fn().mockReturnValue(true);
      Object.defineProperty(document, 'execCommand', {
        value: execCommand,
        configurable: true,
        writable: true,
      });

      const inputHandler = vi.fn();
      editable.addEventListener('input', inputHandler);

      expect(setComposerText('Inserted via execCommand')).toBe(true);
      expect(execCommand).toHaveBeenCalledWith('insertText', false, 'Inserted via execCommand');
      expect(inputHandler).not.toHaveBeenCalled();
    });

    it('falls back to textContent and InputEvent when execCommand returns false or is unavailable', () => {
      const editable = document.createElement('div');
      editable.textContent = 'Old text';
      Object.defineProperty(editable, 'isContentEditable', { value: true, configurable: true });
      document.body.appendChild(editable);
      mocks.getComposer.mockReturnValue(editable);

      const execCommand = vi.fn().mockReturnValue(false);
      Object.defineProperty(document, 'execCommand', {
        value: execCommand,
        configurable: true,
        writable: true,
      });

      const capturedEvents: InputEvent[] = [];
      document.body.addEventListener('input', (event) => {
        capturedEvents.push(event as InputEvent);
      });

      expect(setComposerText('Fallback text')).toBe(true);
      expect(execCommand).toHaveBeenCalledWith('insertText', false, 'Fallback text');
      expect(editable.textContent).toBe('Fallback text');
      expect(capturedEvents).toHaveLength(1);
      expect(capturedEvents[0]?.inputType).toBe('insertText');
      expect(capturedEvents[0]?.data).toBe('Fallback text');

      // Also verify when document.execCommand is not a function.
      Object.defineProperty(document, 'execCommand', {
        value: undefined,
        configurable: true,
        writable: true,
      });

      expect(setComposerText('No execCommand')).toBe(true);
      expect(editable.textContent).toBe('No execCommand');
      expect(capturedEvents).toHaveLength(2);
    });

    it('focuses and returns false for non-editable, non-textarea elements', () => {
      const plain = document.createElement('div');
      Object.defineProperty(plain, 'isContentEditable', { value: false, configurable: true });
      document.body.appendChild(plain);
      mocks.getComposer.mockReturnValue(plain);

      const focusSpy = vi.spyOn(plain, 'focus');

      expect(setComposerText('Ignored')).toBe(false);
      expect(focusSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('capturePromptTrigger and insertComposerText', () => {
    it('replaces only the mid-draft // trigger in a textarea and preserves surrounding text', () => {
      const textarea = document.createElement('textarea');
      textarea.value = 'Before // after';
      document.body.appendChild(textarea);
      mocks.getComposer.mockReturnValue(textarea);

      textarea.focus();
      textarea.setSelectionRange('Before //'.length, 'Before //'.length);
      expect(capturePromptTrigger(textarea)).toBe(true);

      // Simulate focus moving to a modal input
      const other = document.createElement('input');
      document.body.appendChild(other);
      other.focus();

      expect(insertComposerText('PROMPT')).toBe(true);
      expect(textarea.value).toBe('Before PROMPT after');
      expect(textarea.selectionStart).toBe('Before PROMPT'.length);
      expect(textarea.selectionEnd).toBe('Before PROMPT'.length);
    });

    it('triggers // at start of textarea or after newline, and rejects URLs and non-collapsed selections', () => {
      const textarea = document.createElement('textarea');
      document.body.appendChild(textarea);
      mocks.getComposer.mockReturnValue(textarea);

      // Start of composer
      textarea.value = '//';
      textarea.setSelectionRange(2, 2);
      expect(capturePromptTrigger(textarea)).toBe(true);
      expect(insertComposerText('Hello')).toBe(true);
      expect(textarea.value).toBe('Hello');

      // After newline
      textarea.value = 'Line 1\n//';
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
      expect(capturePromptTrigger(textarea)).toBe(true);
      expect(insertComposerText('Line 2')).toBe(true);
      expect(textarea.value).toBe('Line 1\nLine 2');

      // URL protocol exclusion
      textarea.value = 'Visit https://';
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
      expect(capturePromptTrigger(textarea)).toBe(false);

      // Triple slash exclusion
      textarea.value = '///';
      textarea.setSelectionRange(3, 3);
      expect(capturePromptTrigger(textarea)).toBe(false);

      // Non-collapsed selection exclusion
      textarea.value = ' //';
      textarea.setSelectionRange(1, 3);
      expect(capturePromptTrigger(textarea)).toBe(false);
    });

    it('appends cleanly with a separator when no selection is available on a textarea', () => {
      const textarea = document.createElement('textarea');
      textarea.value = 'Existing draft';
      document.body.appendChild(textarea);
      mocks.getComposer.mockReturnValue(textarea);

      expect(insertComposerText('Appended prompt')).toBe(true);
      expect(textarea.value).toBe('Existing draft\nAppended prompt');

      // Does not add duplicate separator when trailing whitespace exists
      textarea.value = 'Existing draft ';
      textarea.blur();
      expect(insertComposerText('Inline prompt')).toBe(true);
      expect(textarea.value).toBe('Existing draft Inline prompt');

      // Inserts directly when empty
      textarea.value = '';
      textarea.blur();
      expect(insertComposerText('Fresh prompt')).toBe(true);
      expect(textarea.value).toBe('Fresh prompt');
    });

    it('inserts at captured or live selection in a textarea without erasing surrounding text', () => {
      const textarea = document.createElement('textarea');
      textarea.value = 'Hello world';
      document.body.appendChild(textarea);
      mocks.getComposer.mockReturnValue(textarea);

      // Captured selection
      textarea.focus();
      textarea.setSelectionRange(5, 5);
      expect(captureComposerSelection()).toBe(true);
      textarea.blur();

      expect(insertComposerText(' brave')).toBe(true);
      expect(textarea.value).toBe('Hello brave world');

      // Live focused selection without prior capture
      textarea.focus();
      textarea.setSelectionRange(6, 11);
      expect(insertComposerText('new')).toBe(true);
      expect(textarea.value).toBe('Hello new world');
    });

    it('replaces mid-draft // in nested contenteditable children via fallback when execCommand is unavailable', () => {
      const editable = document.createElement('div');
      Object.defineProperty(editable, 'isContentEditable', { value: true, configurable: true });
      const paragraph = document.createElement('p');
      const textNode = document.createTextNode('Draft // end');
      paragraph.appendChild(textNode);
      editable.appendChild(paragraph);
      document.body.appendChild(editable);
      mocks.getComposer.mockReturnValue(editable);

      Object.defineProperty(document, 'execCommand', {
        value: vi.fn().mockReturnValue(false),
        configurable: true,
        writable: true,
      });

      const range = document.createRange();
      range.setStart(textNode, 'Draft //'.length);
      range.collapse(true);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);

      expect(capturePromptTrigger(editable)).toBe(true);
      expect(insertComposerText('INSERTED')).toBe(true);
      expect(editable.textContent).toBe('Draft INSERTED end');
    });

    it('detects // at the start of a new paragraph in contenteditable and excludes URLs', () => {
      const editable = document.createElement('div');
      Object.defineProperty(editable, 'isContentEditable', { value: true, configurable: true });
      const p1 = document.createElement('p');
      p1.textContent = 'First line';
      const p2 = document.createElement('p');
      const p2Text = document.createTextNode('//');
      p2.appendChild(p2Text);
      editable.appendChild(p1);
      editable.appendChild(p2);
      document.body.appendChild(editable);
      mocks.getComposer.mockReturnValue(editable);

      Object.defineProperty(document, 'execCommand', {
        value: vi.fn().mockReturnValue(false),
        configurable: true,
        writable: true,
      });

      const range = document.createRange();
      range.setStart(p2Text, 2);
      range.collapse(true);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);

      expect(capturePromptTrigger(editable)).toBe(true);
      expect(insertComposerText('Second line')).toBe(true);
      expect(p1.textContent).toBe('First line');
      expect(p2.textContent).toBe('Second line');

      // URL exclusion in contenteditable
      const p3 = document.createElement('p');
      const urlText = document.createTextNode('https://');
      p3.appendChild(urlText);
      editable.appendChild(p3);
      const urlRange = document.createRange();
      urlRange.setStart(urlText, urlText.data.length);
      urlRange.collapse(true);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(urlRange);

      expect(capturePromptTrigger(editable)).toBe(false);
    });

    it('falls back to logical offset replacement when a captured contenteditable Range is detached', () => {
      const editable = document.createElement('div');
      Object.defineProperty(editable, 'isContentEditable', { value: true, configurable: true });
      const oldP = document.createElement('p');
      const oldText = document.createTextNode('Hello // world');
      oldP.appendChild(oldText);
      editable.appendChild(oldP);
      document.body.appendChild(editable);
      mocks.getComposer.mockReturnValue(editable);

      Object.defineProperty(document, 'execCommand', {
        value: vi.fn().mockReturnValue(false),
        configurable: true,
        writable: true,
      });

      const range = document.createRange();
      range.setStart(oldText, 'Hello //'.length);
      range.collapse(true);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);

      expect(capturePromptTrigger(editable)).toBe(true);

      // Simulate ProseMirror re-rendering the child <p> node so the captured Range is detached
      editable.innerHTML = '<p>Hello // world</p>';

      expect(insertComposerText('PROMPT')).toBe(true);
      expect(editable.textContent).toBe('Hello PROMPT world');
    });

    it('appends cleanly to contenteditable when no selection is available', () => {
      const editable = document.createElement('div');
      Object.defineProperty(editable, 'isContentEditable', { value: true, configurable: true });
      editable.innerHTML = '<p>Existing draft</p>';
      document.body.appendChild(editable);
      mocks.getComposer.mockReturnValue(editable);

      Object.defineProperty(document, 'execCommand', {
        value: vi.fn().mockReturnValue(false),
        configurable: true,
        writable: true,
      });

      expect(insertComposerText('Appended prompt')).toBe(true);
      expect(editable.textContent).toBe('Existing draft\nAppended prompt');
    });

    it('uses execCommand when available for contenteditable insertion', () => {
      const editable = document.createElement('div');
      Object.defineProperty(editable, 'isContentEditable', { value: true, configurable: true });
      const textNode = document.createTextNode('Hello //');
      editable.appendChild(textNode);
      document.body.appendChild(editable);
      mocks.getComposer.mockReturnValue(editable);

      const execCommand = vi.fn().mockReturnValue(true);
      Object.defineProperty(document, 'execCommand', {
        value: execCommand,
        configurable: true,
        writable: true,
      });

      const range = document.createRange();
      range.setStart(textNode, textNode.data.length);
      range.collapse(true);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);

      expect(capturePromptTrigger(editable)).toBe(true);
      expect(insertComposerText('World')).toBe(true);
      expect(execCommand).toHaveBeenCalledWith('insertText', false, 'World');
    });

    it('returns false when no composer or non-editable element is present', () => {
      mocks.getComposer.mockReturnValue(null);
      expect(insertComposerText('hello')).toBe(false);
      expect(capturePromptTrigger()).toBe(false);
      expect(captureComposerSelection()).toBe(false);
      expect(restoreComposerFocus()).toBe(false);

      const plain = document.createElement('div');
      Object.defineProperty(plain, 'isContentEditable', { value: false, configurable: true });
      document.body.appendChild(plain);
      mocks.getComposer.mockReturnValue(plain);
      expect(insertComposerText('hello')).toBe(false);
    });
  });

  describe('restoreComposerFocus', () => {
    it('focuses textarea and restores caret after captured // without deleting draft text', () => {
      const textarea = document.createElement('textarea');
      textarea.value = 'Draft // tail';
      document.body.appendChild(textarea);
      mocks.getComposer.mockReturnValue(textarea);

      textarea.focus();
      textarea.setSelectionRange('Draft //'.length, 'Draft //'.length);
      expect(capturePromptTrigger(textarea)).toBe(true);

      const other = document.createElement('input');
      document.body.appendChild(other);
      other.focus();

      const focusSpy = vi.spyOn(textarea, 'focus');
      expect(restoreComposerFocus()).toBe(true);
      expect(focusSpy).toHaveBeenCalledTimes(1);
      expect(textarea.value).toBe('Draft // tail');
      expect(textarea.selectionStart).toBe('Draft //'.length);
      expect(textarea.selectionEnd).toBe('Draft //'.length);
    });

    it('focuses contenteditable and restores collapsed caret without deleting draft text', () => {
      const editable = document.createElement('div');
      Object.defineProperty(editable, 'isContentEditable', { value: true, configurable: true });
      const textNode = document.createTextNode('Draft // tail');
      editable.appendChild(textNode);
      document.body.appendChild(editable);
      mocks.getComposer.mockReturnValue(editable);

      const range = document.createRange();
      range.setStart(textNode, 'Draft //'.length);
      range.collapse(true);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);

      expect(capturePromptTrigger(editable)).toBe(true);
      window.getSelection()?.removeAllRanges();

      const focusSpy = vi.spyOn(editable, 'focus');
      expect(restoreComposerFocus()).toBe(true);
      expect(focusSpy).toHaveBeenCalledTimes(1);
      expect(editable.textContent).toBe('Draft // tail');
      const restored = window.getSelection()?.getRangeAt(0);
      expect(restored?.collapsed).toBe(true);
      expect(restored?.startContainer).toBe(textNode);
      expect(restored?.startOffset).toBe('Draft //'.length);
    });
  });
});
