import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AI_REQUEST_LIMITS, AiSemanticRequestSchema } from '@/ai/types';
import { OptimizerDialog } from '@/app/overlay/OptimizerDialog';
import { useUiStore } from '@/stores/ui-store';
import { resetUiStore } from '../helpers/test-harness';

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
});
