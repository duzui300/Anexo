import { useRef } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PromptVariableDialog } from '@/app/overlay/PromptVariableDialog';
import { CommandCenter } from '@/features/command-center/CommandCenter';
import { useUiStore } from '@/stores/ui-store';
import { useDialogFocus } from '@/ui/use-dialog-focus';
import { makePrompt, resetUiStore, seedDbStore } from '../helpers/test-harness';

const mocks = vi.hoisted(() => ({
  insertComposerText: vi.fn((_text: string) => true),
}));

vi.mock('@/chatgpt/composer', () => ({
  insertComposerText: (text: string) => mocks.insertComposerText(text),
}));

beforeEach(() => {
  mocks.insertComposerText.mockReset().mockReturnValue(true);
  seedDbStore();
  resetUiStore();
  useUiStore.setState({ commandCenterSuppressFocusRestore: false });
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

  it('closes CommandCenter and keeps focus on the composer on submit, then restores normal close focus after reopen', () => {
    const prompt = makePrompt({
      id: 'p4',
      label: 'Explain concept',
      content: 'Explain {{topic}} clearly.',
    });

    function OverlayHarness() {
      const commandCenterOpen = useUiStore((state) => state.commandCenterOpen);
      const closeCommandCenter = useUiStore((state) => state.closeCommandCenter);
      return (
        <>
          <button type="button" onClick={() => useUiStore.getState().openCommandCenter('library')}>
            Open Command Center
          </button>
          <textarea aria-label="ChatGPT composer" />
          {commandCenterOpen ? <CommandCenter onClose={closeCommandCenter} /> : null}
          <PromptVariableDialog />
        </>
      );
    }

    render(<OverlayHarness />);

    const trigger = screen.getByRole('button', { name: 'Open Command Center' });
    const composer = screen.getByRole('textbox', { name: 'ChatGPT composer' });

    mocks.insertComposerText.mockImplementation(() => {
      composer.focus();
      return true;
    });

    trigger.focus();
    fireEvent.click(trigger);
    expect(useUiStore.getState().commandCenterOpen).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(useUiStore.getState().commandCenterOpen).toBe(false);
    expect(document.activeElement).toBe(trigger);

    fireEvent.click(trigger);
    expect(useUiStore.getState().commandCenterOpen).toBe(true);

    act(() => {
      useUiStore.setState({ pendingPrompt: prompt });
    });
    const topicInput = screen.getByLabelText('topic') as HTMLInputElement;
    expect(document.activeElement).toBe(topicInput);

    fireEvent.change(topicInput, { target: { value: 'memoization' } });
    fireEvent.click(screen.getByRole('button', { name: 'Insert' }));

    expect(mocks.insertComposerText).toHaveBeenCalledWith('Explain memoization clearly.');
    expect(useUiStore.getState().pendingPrompt).toBeNull();
    expect(useUiStore.getState().commandCenterOpen).toBe(false);
    expect(document.activeElement).toBe(composer);

    // Reopening CommandCenter resets focus-restore suppression so normal Escape restores focus.
    trigger.focus();
    fireEvent.click(trigger);
    expect(useUiStore.getState().commandCenterOpen).toBe(true);
    expect(useUiStore.getState().commandCenterSuppressFocusRestore).toBe(false);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useUiStore.getState().commandCenterOpen).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it('skips focus restoration on submit when opened while CommandCenter is closed', () => {
    const prompt = makePrompt({
      id: 'p5',
      label: 'Quick prompt',
      content: 'Draft {{artifact}}.',
    });

    function StandaloneHarness() {
      return (
        <>
          <button type="button">Palette Trigger</button>
          <textarea aria-label="ChatGPT composer" />
          <PromptVariableDialog />
        </>
      );
    }

    render(<StandaloneHarness />);
    const trigger = screen.getByRole('button', { name: 'Palette Trigger' });
    const composer = screen.getByRole('textbox', { name: 'ChatGPT composer' });

    mocks.insertComposerText.mockImplementation(() => {
      composer.focus();
      return true;
    });

    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    act(() => {
      useUiStore.setState({ pendingPrompt: prompt });
    });
    const artifactInput = screen.getByLabelText('artifact') as HTMLInputElement;
    expect(document.activeElement).toBe(artifactInput);

    fireEvent.change(artifactInput, { target: { value: 'RFC' } });
    fireEvent.click(screen.getByRole('button', { name: 'Insert' }));

    expect(mocks.insertComposerText).toHaveBeenCalledWith('Draft RFC.');
    expect(useUiStore.getState().pendingPrompt).toBeNull();
    expect(useUiStore.getState().commandCenterOpen).toBe(false);
    expect(document.activeElement).toBe(composer);
  });

  it('keeps both CommandCenter and PromptVariableDialog open with values preserved when composer is missing', () => {
    const prompt = makePrompt({
      id: 'p6',
      label: 'Missing composer prompt',
      content: 'Analyze {{subject}}.',
    });

    function OverlayHarness() {
      const commandCenterOpen = useUiStore((state) => state.commandCenterOpen);
      const closeCommandCenter = useUiStore((state) => state.closeCommandCenter);
      return (
        <>
          {commandCenterOpen ? <CommandCenter onClose={closeCommandCenter} /> : null}
          <PromptVariableDialog />
        </>
      );
    }

    useUiStore.getState().openCommandCenter('library');
    render(<OverlayHarness />);
    act(() => {
      useUiStore.setState({ pendingPrompt: prompt });
    });

    const subjectInput = screen.getByLabelText('subject') as HTMLInputElement;
    fireEvent.change(subjectInput, { target: { value: 'latency' } });

    mocks.insertComposerText.mockReturnValueOnce(false);
    fireEvent.click(screen.getByRole('button', { name: 'Insert' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Open a chat before inserting a prompt.');
    expect(subjectInput.value).toBe('latency');
    expect(useUiStore.getState().pendingPrompt).not.toBeNull();
    expect(useUiStore.getState().commandCenterOpen).toBe(true);
  });

  it('keeps CommandCenter open and restores focus on Cancel', () => {
    const onCloseUnderlying = vi.fn();
    const prompt = makePrompt({
      id: 'p7',
      label: 'Cancel prompt',
      content: 'Review {{item}}.',
    });

    const { rerender } = render(<UnderlyingModal onClose={onCloseUnderlying} />);
    const trigger = screen.getByRole('button', { name: 'Underlying Trigger' });
    expect(document.activeElement).toBe(trigger);

    useUiStore.setState({ commandCenterOpen: true, pendingPrompt: prompt });
    rerender(
      <>
        <UnderlyingModal onClose={onCloseUnderlying} />
        <PromptVariableDialog />
      </>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(useUiStore.getState().pendingPrompt).toBeNull();
    expect(useUiStore.getState().commandCenterOpen).toBe(true);
    expect(onCloseUnderlying).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);
  });
});
