import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAiStream } from '@/ai/use-ai-stream';

const mocks = vi.hoisted(() => ({
  handlers: null as {
    onDelta: (text: string) => void;
    onDone: (text: string) => void;
    onError: (code: string, message: string) => void;
  } | null,
  cancel: vi.fn(),
}));

vi.mock('@/ai/transport', () => ({
  startAiRequest: (
    _request: unknown,
    handlers: {
      onDelta: (text: string) => void;
      onDone: (text: string) => void;
      onError: (code: string, message: string) => void;
    },
  ) => {
    mocks.handlers = handlers;
    return { cancel: mocks.cancel };
  },
}));

afterEach(() => {
  cleanup();
  mocks.handlers = null;
  mocks.cancel.mockClear();
});

describe('useAiStream cancel', () => {
  it('clears the previous request error and leaves the error state', () => {
    const { result } = renderHook(() => useAiStream());

    act(() => result.current.start({ kind: 'followups', context: 'hello' }));
    act(() => mocks.handlers?.onError('network', 'boom'));
    expect(result.current.status).toBe('error');
    expect(result.current.error).toEqual({ code: 'network', message: 'boom' });

    act(() => result.current.cancel());

    expect(result.current.error).toBeNull();
    expect(result.current.status).toBe('idle');
  });
});
