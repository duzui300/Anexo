import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getComposer: vi.fn<() => HTMLElement | null>(),
}));

vi.mock('@/chatgpt/selectors', () => ({
  getComposer: () => mocks.getComposer(),
}));

import { getComposerText, setComposerText } from '@/chatgpt/composer';

describe('composer adapter', () => {
  const originalExecCommand = Object.getOwnPropertyDescriptor(document, 'execCommand');

  beforeEach(() => {
    mocks.getComposer.mockReset();
    document.body.innerHTML = '';
  });

  afterEach(() => {
    if (originalExecCommand) {
      Object.defineProperty(document, 'execCommand', originalExecCommand);
    } else {
      Reflect.deleteProperty(document, 'execCommand');
    }
    vi.restoreAllMocks();
    document.body.innerHTML = '';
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
});
