import { useRef } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AI_REQUEST_LIMITS, AiSemanticRequestSchema } from '@/ai/types';
import { OptimizerDialog } from '@/app/overlay/OptimizerDialog';
import { useUiStore } from '@/stores/ui-store';
import { useDialogFocus } from '@/ui/use-dialog-focus';
import { resetUiStore } from '../helpers/test-harness';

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

interface MockStreamState {
  status: 'idle' | 'streaming' | 'done' | 'error';
  text: string;
  error: { code?: string; message: string } | null;
  start: ReturnType<typeof vi.fn>;
  cancel: ReturnType<typeof vi.fn>;
  reset: ReturnType<typeof vi.fn>;
}

const mocks = vi.hoisted(() => {
  const stream: MockStreamState = {
    status: 'idle',
    text: '',
    error: null,
    start: vi.fn(),
    cancel: vi.fn(),
    reset: vi.fn(),
  };
  return {
    stream,
    getComposerText: vi.fn(() => 'Fallback composer prompt'),
    setComposerText: vi.fn((_text: string) => true),
    getConversationContextForChat: vi.fn(async (_budget?: number) => 'Recent chat context'),
    request: vi.fn(async (_msg?: unknown) => {}),
  };
});

vi.mock('@/ai/use-ai-stream', () => ({
  useAiStream: () => mocks.stream,
}));

vi.mock('@/chatgpt/composer', () => ({
  getComposerText: () => mocks.getComposerText(),
  setComposerText: (text: string) => mocks.setComposerText(text),
}));

vi.mock('@/chatgpt/context', () => ({
  getConversationContextForChat: (budget: number) => mocks.getConversationContextForChat(budget),
}));

vi.mock('@/platform/messaging', () => ({
  request: (msg: unknown) => mocks.request(msg),
  openOptionsPage: () => {
    void Promise.resolve(mocks.request({ type: 'ui:openOptions' })).catch(() => {});
  },
}));

vi.mock('wxt/browser', async () => {
  const { createBrowserMock } = await import('../helpers/test-harness');
  return { browser: createBrowserMock() };
});

beforeEach(() => {
  mocks.stream.status = 'idle';
  mocks.stream.text = '';
  mocks.stream.error = null;
  mocks.stream.start.mockReset();
  mocks.stream.cancel.mockReset();
  mocks.stream.reset.mockReset();
  mocks.getComposerText.mockReset().mockReturnValue('Fallback composer prompt');
  mocks.setComposerText.mockReset().mockReturnValue(true);
  mocks.getConversationContextForChat.mockReset().mockResolvedValue('Recent chat context');
  mocks.request.mockReset().mockResolvedValue(undefined);
  resetUiStore({ optimizerOpen: true, optimizerInput: 'Make this clearer' });
});

afterEach(() => {
  cleanup();
});

describe('OptimizerDialog', () => {
  it('renders nothing when closed', () => {
    resetUiStore({ optimizerOpen: false });
    const { container } = render(<OptimizerDialog />);
    expect(container.firstChild).toBeNull();
  });

  it('starts streaming on open, strips tags while streaming, extracts enhanced prompt when done, and inserts on Use', async () => {
    mocks.stream.status = 'streaming';
    mocks.stream.text = '<enhanced>Refined prompt in progress';

    const { rerender } = render(<OptimizerDialog />);

    await waitFor(() => {
      expect(mocks.getConversationContextForChat).toHaveBeenCalledWith(4_000);
      expect(mocks.stream.start).toHaveBeenCalledWith({
        kind: 'optimizer',
        input: 'Make this clearer',
        context: 'Recent chat context',
      });
    });

    // While streaming, <enhanced> tags are stripped and Use prompt is disabled
    expect(screen.getByText('Refined prompt in progress')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Use prompt' })).toBeDisabled();

    // When done, extractEnhanced extracts content inside <enhanced>...</enhanced>
    mocks.stream.status = 'done';
    mocks.stream.text =
      'Preamble\n<enhanced>Explain retry backoff with concrete examples.</enhanced>';
    rerender(<OptimizerDialog />);

    expect(screen.getByText('Explain retry backoff with concrete examples.')).toBeInTheDocument();
    const useButton = screen.getByRole('button', { name: 'Use prompt' });
    expect(useButton).toBeEnabled();

    fireEvent.click(useButton);
    expect(mocks.setComposerText).toHaveBeenCalledWith(
      'Explain retry backoff with concrete examples.',
    );
    expect(useUiStore.getState().optimizerOpen).toBe(false);
  });

  it('falls back to composer text when initial input is empty and regenerates after editing', async () => {
    resetUiStore({ optimizerOpen: true, optimizerInput: '   ' });
    mocks.stream.status = 'done';
    mocks.stream.text = '<enhanced>Polished</enhanced>';

    render(<OptimizerDialog />);

    await waitFor(() => {
      expect(mocks.stream.start).toHaveBeenCalledWith({
        kind: 'optimizer',
        input: 'Fallback composer prompt',
        context: 'Recent chat context',
      });
    });

    const textarea = screen.getByRole('textbox');
    fireEvent.change(textarea, { target: { value: 'Updated draft prompt' } });
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }));

    await waitFor(() => {
      expect(mocks.stream.start).toHaveBeenLastCalledWith({
        kind: 'optimizer',
        input: 'Updated draft prompt',
        context: 'Recent chat context',
      });
    });
  });

  it('cancels the stream and closes on Escape or close button click', async () => {
    const { rerender } = render(<OptimizerDialog />);
    await waitFor(() => expect(mocks.stream.start).toHaveBeenCalled());

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(mocks.stream.cancel).toHaveBeenCalledTimes(1);
    expect(useUiStore.getState().optimizerOpen).toBe(false);

    // Reopen and close via X button
    mocks.stream.cancel.mockClear();
    act(() => {
      resetUiStore({ optimizerOpen: true, optimizerInput: 'Another prompt' });
    });
    rerender(<OptimizerDialog />);
    await waitFor(() => expect(mocks.stream.start).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(mocks.stream.cancel).toHaveBeenCalledTimes(1);
    expect(useUiStore.getState().optimizerOpen).toBe(false);
  });

  it('dismisses on direct backdrop mouseDown but stays open when a drag selection ends on the backdrop', async () => {
    mocks.stream.status = 'streaming';
    mocks.stream.text = '<enhanced>Streaming enhanced output';

    const { container } = render(<OptimizerDialog />);
    await waitFor(() => expect(mocks.stream.start).toHaveBeenCalled());

    const backdrop = container.querySelector('.ax-optimizer-backdrop') as HTMLElement;
    const textarea = screen.getByRole('textbox');
    const output = screen.getByText('Streaming enhanced output');

    // Dragging selection from inner textarea onto the backdrop dispatches mouseDown inside + click on backdrop
    fireEvent.mouseDown(textarea);
    fireEvent.click(backdrop);
    expect(mocks.stream.cancel).not.toHaveBeenCalled();
    expect(useUiStore.getState().optimizerOpen).toBe(true);

    // Dragging selection from inner output <pre> onto the backdrop also keeps the dialog open
    fireEvent.mouseDown(output);
    fireEvent.click(backdrop);
    expect(mocks.stream.cancel).not.toHaveBeenCalled();
    expect(useUiStore.getState().optimizerOpen).toBe(true);

    // Direct pointer press on the backdrop cancels the stream and closes the dialog
    fireEvent.mouseDown(backdrop);
    expect(mocks.stream.cancel).toHaveBeenCalledTimes(1);
    expect(useUiStore.getState().optimizerOpen).toBe(false);
  });

  it('renders error banner and Open AI settings button for configuration errors', async () => {
    mocks.stream.status = 'error';
    mocks.stream.error = {
      code: 'not_configured',
      message: 'Configure an AI provider first.',
    };

    render(<OptimizerDialog />);
    await waitFor(() => expect(mocks.stream.start).toHaveBeenCalled());

    expect(screen.getByText('Configure an AI provider first.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open AI settings' }));
    expect(mocks.request).toHaveBeenCalledWith({ type: 'ui:openOptions' });
  });

  it('clips oversized composer prompt and high-count context so the emitted payload passes AiSemanticRequestSchema', async () => {
    mocks.getConversationContextForChat.mockResolvedValueOnce(
      Array.from({ length: 25 }, (_, index) => ({
        role: index % 2 === 0 ? ('user' as const) : ('assistant' as const),
        content: `msg-${index}`,
      })) as unknown as string,
    );
    resetUiStore({
      optimizerOpen: true,
      optimizerInput: 'p'.repeat(AI_REQUEST_LIMITS.optimizer.maxInputChars + 5_000),
    });

    render(<OptimizerDialog />);
    await waitFor(() => expect(mocks.stream.start).toHaveBeenCalled());

    const payload = mocks.stream.start.mock.calls[0]?.[0];
    const parsed = AiSemanticRequestSchema.safeParse(payload);
    expect(parsed.success).toBe(true);
    if (parsed.success && parsed.data.kind === 'optimizer') {
      expect(parsed.data.input.length).toBe(AI_REQUEST_LIMITS.optimizer.maxInputChars);
      expect(parsed.data.context).toHaveLength(AI_REQUEST_LIMITS.optimizer.maxContextMessages);
    }
  });

  it('focuses the prompt textarea on open, traps Tab and Shift+Tab inside the dialog, and restores focus on close', async () => {
    const trigger = document.createElement('button');
    trigger.textContent = 'Open optimizer';
    document.body.appendChild(trigger);
    trigger.focus();

    mocks.stream.status = 'done';
    mocks.stream.text = '<enhanced>Polished prompt</enhanced>';

    render(<OptimizerDialog />);
    await waitFor(() => expect(mocks.stream.start).toHaveBeenCalled());

    const closeButton = screen.getByRole('button', { name: 'Close' });
    const textarea = screen.getByRole('textbox');
    const useButton = screen.getByRole('button', { name: 'Use prompt' });

    expect(document.activeElement).toBe(textarea);

    // Shift+Tab from first focusable element wraps to last
    closeButton.focus();
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(useButton);

    // Tab from last focusable element wraps to first
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(closeButton);

    // Closing restores prior focus
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useUiStore.getState().optimizerOpen).toBe(false);
    expect(document.activeElement).toBe(trigger);

    trigger.remove();
  });

  it('closes only OptimizerDialog on Escape when stacked above another useDialogFocus modal and restores focus to it', async () => {
    const closeBase = vi.fn();

    render(
      <>
        <BaseModal onClose={closeBase} />
        <OptimizerDialog />
      </>,
    );
    await waitFor(() => expect(mocks.stream.start).toHaveBeenCalled());

    const baseButton = screen.getByRole('button', { name: 'Base action' });
    expect(document.activeElement).toBe(screen.getByRole('textbox'));

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(mocks.stream.cancel).toHaveBeenCalledTimes(1);
    expect(useUiStore.getState().optimizerOpen).toBe(false);
    expect(closeBase).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(baseButton);

    // Next Escape dismisses the underlying modal
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(closeBase).toHaveBeenCalledTimes(1);
  });

  it('retains focus in the ChatGPT composer after clicking Use prompt', async () => {
    const trigger = document.createElement('button');
    trigger.textContent = 'Optimize chip';
    const composer = document.createElement('textarea');
    document.body.append(trigger, composer);
    trigger.focus();

    mocks.stream.status = 'done';
    mocks.stream.text = '<enhanced>Polished composer prompt</enhanced>';
    mocks.setComposerText.mockImplementation(() => {
      composer.focus();
      return true;
    });

    render(<OptimizerDialog />);
    await waitFor(() => expect(mocks.stream.start).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: 'Use prompt' }));

    expect(mocks.setComposerText).toHaveBeenCalledWith('Polished composer prompt');
    expect(useUiStore.getState().optimizerOpen).toBe(false);
    expect(document.activeElement).toBe(composer);

    trigger.remove();
    composer.remove();
  });

  it('restores prior focus when clicking Cancel', async () => {
    const trigger = document.createElement('button');
    trigger.textContent = 'Optimize chip';
    document.body.appendChild(trigger);
    trigger.focus();

    mocks.stream.status = 'done';
    mocks.stream.text = '<enhanced>Polished prompt</enhanced>';

    render(<OptimizerDialog />);
    await waitFor(() => expect(mocks.stream.start).toHaveBeenCalled());
    expect(document.activeElement).toBe(screen.getByRole('textbox'));

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(mocks.stream.cancel).toHaveBeenCalledTimes(1);
    expect(useUiStore.getState().optimizerOpen).toBe(false);
    expect(document.activeElement).toBe(trigger);

    trigger.remove();
  });

  it('shows a role="alert" notice when setComposerText returns false and clears it on regenerate or successful retry', async () => {
    const trigger = document.createElement('button');
    trigger.textContent = 'Optimize chip';
    const composer = document.createElement('textarea');
    document.body.append(trigger, composer);
    trigger.focus();

    mocks.stream.status = 'done';
    mocks.stream.text = '<enhanced>Prompt ready to insert</enhanced>';
    mocks.setComposerText.mockReturnValue(false);

    render(<OptimizerDialog />);
    await waitFor(() => expect(mocks.stream.start).toHaveBeenCalled());

    const useButton = screen.getByRole('button', { name: 'Use prompt' });
    fireEvent.click(useButton);

    expect(useUiStore.getState().optimizerOpen).toBe(true);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Open a chat before inserting a prompt.');
    expect(screen.queryByRole('button', { name: 'Open AI settings' })).not.toBeInTheDocument();

    // Clicking Regenerate clears the missing-composer notice
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await waitFor(() => expect(mocks.stream.start).toHaveBeenCalledTimes(2));

    // Trigger notice again, then succeed on retry after composer mounts
    fireEvent.click(screen.getByRole('button', { name: 'Use prompt' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Open a chat before inserting a prompt.');

    mocks.setComposerText.mockImplementation(() => {
      composer.focus();
      return true;
    });

    fireEvent.click(screen.getByRole('button', { name: 'Use prompt' }));
    expect(useUiStore.getState().optimizerOpen).toBe(false);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(composer);

    trigger.remove();
    composer.remove();
  });
});
