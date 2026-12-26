import { useRef } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PromptVariableDialog } from '@/app/overlay/PromptVariableDialog';
import { useUiStore } from '@/stores/ui-store';
import { useDialogFocus } from '@/ui/use-dialog-focus';
import { makePrompt, resetUiStore } from '../helpers/test-harness';

const mocks = vi.hoisted(() => ({
  insertComposerText: vi.fn((_text: string) => true),
}));

vi.mock('@/chatgpt/composer', () => ({
  insertComposerText: (text: string) => mocks.insertComposerText(text),
}));

beforeEach(() => {
  mocks.insertComposerText.mockReset().mockReturnValue(true);
  resetUiStore();
});

afterEach(() => {
  cleanup();
});

function UnderlyingModal({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  useDialogFocus(dialogRef, onClose, triggerRef);
  return (
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Underlying Command Center">
      <button ref={triggerRef} type="button">
        Underlying Trigger
      </button>
    </div>
  );
}

describe('PromptVariableDialog', () => {
  it('renders nothing when no pendingPrompt is set', () => {
    const { container } = render(<PromptVariableDialog />);
    expect(container.firstChild).toBeNull();
  });

  it('closes only the variable modal on Escape over an underlying modal and restores focus', () => {
    const onCloseUnderlying = vi.fn();
    const prompt = makePrompt({
      id: 'p1',
      label: 'Review diff',
      content: 'Review {{language:TypeScript}}:\n\n{{code}}',
    });

    const { rerender } = render(<UnderlyingModal onClose={onCloseUnderlying} />);
    const trigger = screen.getByRole('button', { name: 'Underlying Trigger' });
    expect(document.activeElement).toBe(trigger);

    useUiStore.setState({ pendingPrompt: prompt });
    rerender(
      <>
        <UnderlyingModal onClose={onCloseUnderlying} />
        <PromptVariableDialog />
      </>,
    );

    const languageInput = screen.getByLabelText('language') as HTMLInputElement;
    expect(document.activeElement).toBe(languageInput);

    fireEvent.keyDown(window, { key: 'Escape' });

    expect(useUiStore.getState().pendingPrompt).toBeNull();
    expect(onCloseUnderlying).not.toHaveBeenCalled();

    rerender(
      <>
        <UnderlyingModal onClose={onCloseUnderlying} />
        <PromptVariableDialog />
      </>,
    );
    expect(document.activeElement).toBe(trigger);
  });

  it('submits on Enter from single-line input and preserves values when composer is missing', () => {
    const prompt = makePrompt({
      id: 'p2',
      label: 'Explain concept',
      content: 'Explain {{topic}} at a {{level:intermediate}} level.',
    });
    useUiStore.setState({ pendingPrompt: prompt });

    render(<PromptVariableDialog />);

    const topicInput = screen.getByLabelText('topic') as HTMLInputElement;
    const levelInput = screen.getByLabelText('level') as HTMLInputElement;
    expect(levelInput.value).toBe('intermediate');

    fireEvent.change(topicInput, { target: { value: 'closures' } });

    mocks.insertComposerText.mockReturnValueOnce(false);
    fireEvent.submit(topicInput.closest('form')!);

    expect(screen.getByRole('alert')).toHaveTextContent('Open a chat before inserting a prompt.');
    expect(topicInput.value).toBe('closures');
    expect(levelInput.value).toBe('intermediate');
    expect(useUiStore.getState().pendingPrompt).not.toBeNull();

    mocks.insertComposerText.mockReturnValueOnce(true);
    fireEvent.submit(topicInput.closest('form')!);

    expect(mocks.insertComposerText).toHaveBeenLastCalledWith(
      'Explain closures at a intermediate level.',
    );
    expect(useUiStore.getState().pendingPrompt).toBeNull();
  });

  it('renders multiline block variables with textarea and preserves newlines in preview and composer', () => {
    const prompt = makePrompt({
      id: 'p3',
      label: 'Executive summary',
      content: 'Summarize these notes:\n\n{{notes}}',
    });
    useUiStore.setState({ pendingPrompt: prompt });

    render(<PromptVariableDialog />);

    const notesTextarea = screen.getByLabelText('notes') as HTMLTextAreaElement;
    expect(notesTextarea.tagName).toBe('TEXTAREA');

    const multilineNotes = '- Decision A\n- Decision B\n  - Follow-up';
    fireEvent.change(notesTextarea, { target: { value: multilineNotes } });

    const previewEl = document.querySelector('.ax-prompt-var-form__preview') as HTMLElement;
    expect(previewEl.style.whiteSpace).toBe('pre-wrap');
    expect(previewEl.textContent).toBe(`Summarize these notes:\n\n${multilineNotes}`);

    fireEvent.keyDown(notesTextarea, { key: 'Enter', ctrlKey: true });

    expect(mocks.insertComposerText).toHaveBeenCalledWith(
      `Summarize these notes:\n\n${multilineNotes}`,
    );
    expect(useUiStore.getState().pendingPrompt).toBeNull();
  });
});
