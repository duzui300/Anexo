import { getComposer } from './selectors';

interface CapturedComposerSelection {
  composer: HTMLElement;
  startOffset: number;
  endOffset: number;
  range: Range | null;
  triggerLength: number;
}

const PROMPT_TRIGGER = '//';
const PROMPT_TRIGGER_PATTERN = /(?:^|\s)\/\/$/;
const BLOCK_TAGS = new Set([
  'P',
  'DIV',
  'LI',
  'BLOCKQUOTE',
  'PRE',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'TR',
]);

let capturedSelection: CapturedComposerSelection | null = null;

function isNodeInside(root: HTMLElement, node: Node): boolean {
  return node === root || root.contains(node);
}

function isRangeInside(root: HTMLElement, range: Range): boolean {
  return (
    range.startContainer.isConnected &&
    range.endContainer.isConnected &&
    isNodeInside(root, range.startContainer) &&
    isNodeInside(root, range.endContainer)
  );
}

function isElementFocused(element: HTMLElement): boolean {
  const active = document.activeElement;
  return active instanceof Node && isNodeInside(element, active);
}

function appendWithSeparator(existing: string, insertion: string): string {
  if (!existing) return insertion;
  if (!insertion) return existing;
  if (/\s$/.test(existing) || /^\s/.test(insertion)) return `${existing}${insertion}`;
  return `${existing}\n${insertion}`;
}

function writeTextareaValue(
  textarea: HTMLTextAreaElement,
  value: string,
  caretOffset?: number,
): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
  if (setter) setter.call(textarea, value);
  else textarea.value = value;
  if (caretOffset !== undefined) {
    textarea.setSelectionRange(caretOffset, caretOffset);
  }
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
  textarea.dispatchEvent(new Event('change', { bubbles: true }));
}

function collectEditableText(
  root: HTMLElement,
  stop?: { container: Node; offset: number },
): string {
  const parts: string[] = [];
  let stopped = false;

  const pushNewlineIfNeeded = () => {
    if (parts.length > 0 && !parts[parts.length - 1]!.endsWith('\n')) {
      parts.push('\n');
    }
  };

  const visit = (node: Node) => {
    if (stopped) return;

    if (stop && node === stop.container) {
      if (node.nodeType === Node.TEXT_NODE) {
        parts.push((node as Text).data.slice(0, stop.offset));
        stopped = true;
        return;
      }
      if (node.nodeType === Node.ELEMENT_NODE) {
        const element = node as HTMLElement;
        if (element !== root && BLOCK_TAGS.has(element.tagName)) {
          pushNewlineIfNeeded();
        }
        const limit = Math.min(stop.offset, element.childNodes.length);
        for (let index = 0; index < limit; index += 1) {
          visit(element.childNodes[index]!);
          if (stopped) break;
        }
        stopped = true;
        return;
      }
    }

    if (node.nodeType === Node.TEXT_NODE) {
      parts.push((node as Text).data);
      return;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return;

    const element = node as HTMLElement;
    if (element.tagName === 'BR') {
      parts.push('\n');
      return;
    }

    if (element !== root && BLOCK_TAGS.has(element.tagName)) {
      pushNewlineIfNeeded();
    }

    for (const child of Array.from(element.childNodes)) {
      visit(child);
      if (stopped) break;
    }
  };

  visit(root);
  return parts.join('');
}

function findTriggerRangeBeforePoint(
  root: HTMLElement,
  container: Node,
  offset: number,
  length: number,
): Range | null {
  if (container.nodeType === Node.TEXT_NODE && offset >= length) {
    const range = document.createRange();
    range.setStart(container, offset - length);
    range.setEnd(container, offset);
    return range;
  }

  const textSegments: { node: Text; available: number }[] = [];
  let reached = false;

  const walk = (node: Node) => {
    if (reached) return;
    if (node === container) {
      if (node.nodeType === Node.TEXT_NODE) {
        if (offset > 0) textSegments.push({ node: node as Text, available: offset });
        reached = true;
        return;
      }
      const limit = Math.min(offset, node.childNodes.length);
      for (let index = 0; index < limit; index += 1) {
        walk(node.childNodes[index]!);
        if (reached) break;
      }
      reached = true;
      return;
    }

    if (node.nodeType === Node.TEXT_NODE) {
      const textNode = node as Text;
      if (textNode.data.length > 0) {
        textSegments.push({ node: textNode, available: textNode.data.length });
      }
      return;
    }

    for (const child of Array.from(node.childNodes)) {
      walk(child);
      if (reached) break;
    }
  };

  walk(root);

  let remaining = length;
  for (let index = textSegments.length - 1; index >= 0; index -= 1) {
    const segment = textSegments[index]!;
    if (segment.available >= remaining) {
      const range = document.createRange();
      range.setStart(segment.node, segment.available - remaining);
      range.setEnd(container, offset);
      return range;
    }
    remaining -= segment.available;
  }

  return null;
}

function execInsertText(text: string): boolean {
  return (
    typeof document.execCommand === 'function' && document.execCommand('insertText', false, text)
  );
}

function insertAtEditableRange(composer: HTMLElement, range: Range, text: string): void {
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);

  if (execInsertText(text)) return;

  range.deleteContents();
  const textNode = document.createTextNode(text);
  range.insertNode(textNode);
  range.setStartAfter(textNode);
  range.collapse(true);
  selection?.removeAllRanges();
  selection?.addRange(range);
  composer.dispatchEvent(
    new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }),
  );
}

function replaceEditableText(composer: HTMLElement, text: string): void {
  const selection = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(composer);
  selection?.removeAllRanges();
  selection?.addRange(range);

  if (execInsertText(text)) return;

  composer.textContent = text;
  composer.dispatchEvent(
    new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }),
  );
  const end = document.createRange();
  end.selectNodeContents(composer);
  end.collapse(false);
  selection?.removeAllRanges();
  selection?.addRange(end);
}

function appendToEditable(composer: HTMLElement, text: string): void {
  const existing = collectEditableText(composer) || getComposerText();
  const prefix = existing && text && !/\s$/.test(existing) && !/^\s/.test(text) ? '\n' : '';
  const toInsert = `${prefix}${text}`;

  const selection = window.getSelection();
  const endRange = document.createRange();
  endRange.selectNodeContents(composer);
  endRange.collapse(false);
  selection?.removeAllRanges();
  selection?.addRange(endRange);

  if (execInsertText(toInsert)) return;

  const textNode = document.createTextNode(toInsert);
  composer.appendChild(textNode);
  endRange.setStartAfter(textNode);
  endRange.collapse(true);
  selection?.removeAllRanges();
  selection?.addRange(endRange);
  composer.dispatchEvent(
    new InputEvent('input', { bubbles: true, inputType: 'insertText', data: toInsert }),
  );
}

export function getComposerText(): string {
  const composer = getComposer();
  if (!composer) return '';
  if (composer instanceof HTMLTextAreaElement) return composer.value;
  return composer.innerText ?? composer.textContent ?? '';
}

export function clearComposerSelection(): void {
  capturedSelection = null;
}

export function captureComposerSelection(composer?: HTMLElement | null): boolean {
  const target = composer ?? getComposer();
  if (!target) return false;
  if (!composer && !isElementFocused(target)) return false;

  if (target instanceof HTMLTextAreaElement) {
    const startOffset = target.selectionStart ?? target.value.length;
    const endOffset = target.selectionEnd ?? startOffset;
    capturedSelection = {
      composer: target,
      startOffset,
      endOffset,
      range: null,
      triggerLength: 0,
    };
    return true;
  }

  if (target.isContentEditable) {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return false;
    const range = selection.getRangeAt(0);
    if (!isRangeInside(target, range)) return false;
    const startOffset = collectEditableText(target, {
      container: range.startContainer,
      offset: range.startOffset,
    }).length;
    const endOffset = range.collapsed
      ? startOffset
      : collectEditableText(target, {
          container: range.endContainer,
          offset: range.endOffset,
        }).length;
    capturedSelection = {
      composer: target,
      startOffset,
      endOffset,
      range: range.cloneRange(),
      triggerLength: 0,
    };
    return true;
  }

  return false;
}

export function capturePromptTrigger(composer?: HTMLElement | null): boolean {
  const target = composer ?? getComposer();
  if (!target) return false;

  if (target instanceof HTMLTextAreaElement) {
    const start = target.selectionStart ?? target.value.length;
    const end = target.selectionEnd ?? start;
    if (start !== end) return false;
    const before = target.value.slice(0, end);
    if (!PROMPT_TRIGGER_PATTERN.test(before)) return false;
    capturedSelection = {
      composer: target,
      startOffset: end - PROMPT_TRIGGER.length,
      endOffset: end,
      range: null,
      triggerLength: PROMPT_TRIGGER.length,
    };
    return true;
  }

  if (target.isContentEditable) {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return false;
    const range = selection.getRangeAt(0);
    if (!range.collapsed || !isNodeInside(target, range.startContainer)) return false;
    const before = collectEditableText(target, {
      container: range.startContainer,
      offset: range.startOffset,
    });
    if (!PROMPT_TRIGGER_PATTERN.test(before)) return false;
    const triggerRange = findTriggerRangeBeforePoint(
      target,
      range.startContainer,
      range.startOffset,
      PROMPT_TRIGGER.length,
    );
    capturedSelection = {
      composer: target,
      startOffset: before.length - PROMPT_TRIGGER.length,
      endOffset: before.length,
      range: triggerRange,
      triggerLength: PROMPT_TRIGGER.length,
    };
    return true;
  }

  return false;
}

export function restoreComposerFocus(): boolean {
  const composer = getComposer();
  const captured =
    capturedSelection && capturedSelection.composer === composer ? capturedSelection : null;
  capturedSelection = null;
  if (!composer) return false;

  composer.focus();

  if (captured) {
    if (composer instanceof HTMLTextAreaElement) {
      const caret = Math.max(0, Math.min(captured.endOffset, composer.value.length));
      composer.setSelectionRange(caret, caret);
    } else if (
      composer.isContentEditable &&
      captured.range &&
      isRangeInside(composer, captured.range)
    ) {
      const caretRange = captured.range.cloneRange();
      caretRange.collapse(false);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(caretRange);
    }
  }

  return true;
}

export function insertComposerText(text: string): boolean {
  const composer = getComposer();
  if (!composer) return false;

  const captured =
    capturedSelection && capturedSelection.composer === composer ? capturedSelection : null;
  const wasFocused = isElementFocused(composer);
  capturedSelection = null;

  composer.focus();

  if (composer instanceof HTMLTextAreaElement) {
    const value = composer.value;
    if (captured) {
      const start = Math.max(0, Math.min(captured.startOffset, value.length));
      const end = Math.max(start, Math.min(captured.endOffset, value.length));
      if (captured.triggerLength === 0 || value.slice(start, end) === PROMPT_TRIGGER) {
        const next = `${value.slice(0, start)}${text}${value.slice(end)}`;
        writeTextareaValue(composer, next, start + text.length);
        return true;
      }
    } else if (wasFocused) {
      const start = composer.selectionStart ?? value.length;
      const end = composer.selectionEnd ?? start;
      const next = `${value.slice(0, start)}${text}${value.slice(end)}`;
      writeTextareaValue(composer, next, start + text.length);
      return true;
    }

    const next = appendWithSeparator(value, text);
    writeTextareaValue(composer, next, next.length);
    return true;
  }

  if (composer.isContentEditable) {
    if (captured) {
      if (
        captured.range &&
        isRangeInside(composer, captured.range) &&
        (captured.triggerLength === 0 || captured.range.toString() === PROMPT_TRIGGER)
      ) {
        insertAtEditableRange(composer, captured.range.cloneRange(), text);
        return true;
      }

      const currentText = collectEditableText(composer);
      const start = captured.startOffset;
      const end = captured.endOffset;
      if (
        start >= 0 &&
        end >= start &&
        end <= currentText.length &&
        (captured.triggerLength === 0 || currentText.slice(start, end) === PROMPT_TRIGGER)
      ) {
        const nextText = `${currentText.slice(0, start)}${text}${currentText.slice(end)}`;
        replaceEditableText(composer, nextText);
        return true;
      }

      appendToEditable(composer, text);
      return true;
    }

    if (wasFocused) {
      const selection = window.getSelection();
      const liveRange = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
      if (liveRange && isRangeInside(composer, liveRange)) {
        insertAtEditableRange(composer, liveRange.cloneRange(), text);
        return true;
      }
    }

    appendToEditable(composer, text);
    return true;
  }

  return false;
}

export function setComposerText(text: string): boolean {
  const composer = getComposer();
  if (!composer) return false;

  capturedSelection = null;
  composer.focus();

  if (composer instanceof HTMLTextAreaElement) {
    writeTextareaValue(composer, text);
    return true;
  }

  if (composer.isContentEditable) {
    replaceEditableText(composer, text);
    return true;
  }

  return false;
}
