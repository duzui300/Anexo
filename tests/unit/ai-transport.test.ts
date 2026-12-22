import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiClientMessage, AiSemanticRequest, AiServerMessage } from '../../src/ai/types';

interface MockPort {
  onMessage: { addListener: (listener: (message: AiServerMessage) => void) => void };
  onDisconnect: { addListener: (listener: () => void) => void };
  postMessage: ReturnType<typeof vi.fn<(message: AiClientMessage) => void>>;
  disconnect: ReturnType<typeof vi.fn<() => void>>;
}

const mocks = vi.hoisted(() => ({
  connect: vi.fn<(_info: { name: string }) => MockPort>(),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      connect: (info: { name: string }) => mocks.connect(info),
    },
  },
}));

import { startAiRequest } from '../../src/ai/transport';

const sampleRequest: AiSemanticRequest = {
  kind: 'optimizer',
  input: 'Improve this prompt',
  context: [],
};

function createPortHarness() {
  let onMessage: ((message: AiServerMessage) => void) | null = null;
  let onDisconnect: (() => void) | null = null;

  const port: MockPort = {
    onMessage: {
      addListener: (listener) => {
        onMessage = listener;
      },
    },
    onDisconnect: {
      addListener: (listener) => {
        onDisconnect = listener;
      },
    },
    postMessage: vi.fn<(message: AiClientMessage) => void>(),
    disconnect: vi.fn<() => void>(),
  };

  mocks.connect.mockReturnValue(port);

  return {
    port,
    emitMessage: (message: AiServerMessage) => onMessage?.(message),
    emitDisconnect: () => onDisconnect?.(),
  };
}

function createHandlers() {
  return {
    onDelta: vi.fn<(text: string) => void>(),
    onDone: vi.fn<(text: string) => void>(),
    onError: vi.fn<(code: string, message: string) => void>(),
  };
}

beforeEach(() => {
  mocks.connect.mockReset();
  vi.spyOn(crypto, 'randomUUID').mockReturnValue('00000000-0000-4000-8000-000000000001');
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('startAiRequest', () => {
  it('connects to the anexo-ai port, posts a start message, and routes delta and done messages', () => {
    const harness = createPortHarness();
    const handlers = createHandlers();

    startAiRequest(sampleRequest, handlers);

    expect(mocks.connect).toHaveBeenCalledWith({ name: 'anexo-ai' });
    expect(harness.port.postMessage).toHaveBeenCalledWith({
      type: 'start',
      requestId: '00000000-0000-4000-8000-000000000001',
      request: sampleRequest,
    });

    harness.emitMessage({
      type: 'delta',
      requestId: '00000000-0000-4000-8000-000000000001',
      text: 'Hello ',
    });
    harness.emitMessage({
      type: 'delta',
      requestId: '00000000-0000-4000-8000-000000000001',
      text: 'world',
    });
    expect(handlers.onDelta).toHaveBeenNthCalledWith(1, 'Hello ');
    expect(handlers.onDelta).toHaveBeenNthCalledWith(2, 'world');
    expect(harness.port.disconnect).not.toHaveBeenCalled();

    harness.emitMessage({
      type: 'done',
      requestId: '00000000-0000-4000-8000-000000000001',
      text: 'Hello world',
    });
    expect(handlers.onDone).toHaveBeenCalledTimes(1);
    expect(handlers.onDone).toHaveBeenCalledWith('Hello world');
    expect(handlers.onError).not.toHaveBeenCalled();
    expect(harness.port.disconnect).toHaveBeenCalledTimes(1);
  });

  it('routes error messages and disconnects the port', () => {
    const harness = createPortHarness();
    const handlers = createHandlers();

    startAiRequest(sampleRequest, handlers);

    harness.emitMessage({
      type: 'error',
      requestId: '00000000-0000-4000-8000-000000000001',
      code: 'rate_limited',
      message: 'Too many requests',
    });

    expect(handlers.onError).toHaveBeenCalledTimes(1);
    expect(handlers.onError).toHaveBeenCalledWith('rate_limited', 'Too many requests');
    expect(handlers.onDone).not.toHaveBeenCalled();
    expect(harness.port.disconnect).toHaveBeenCalledTimes(1);
  });

  it('ignores messages with mismatched requestId', () => {
    const harness = createPortHarness();
    const handlers = createHandlers();

    startAiRequest(sampleRequest, handlers);

    harness.emitMessage({ type: 'delta', requestId: 'other-id', text: 'ignored' });
    harness.emitMessage({ type: 'done', requestId: 'other-id', text: 'ignored' });
    harness.emitMessage({
      type: 'error',
      requestId: 'other-id',
      code: 'network',
      message: 'ignored',
    });

    expect(handlers.onDelta).not.toHaveBeenCalled();
    expect(handlers.onDone).not.toHaveBeenCalled();
    expect(handlers.onError).not.toHaveBeenCalled();
    expect(harness.port.disconnect).not.toHaveBeenCalled();
  });

  it('enforces single-settlement after done or error and ignores subsequent disconnect', () => {
    const harness = createPortHarness();
    const handlers = createHandlers();

    startAiRequest(sampleRequest, handlers);

    harness.emitMessage({
      type: 'done',
      requestId: '00000000-0000-4000-8000-000000000001',
      text: 'final',
    });
    harness.emitMessage({
      type: 'delta',
      requestId: '00000000-0000-4000-8000-000000000001',
      text: 'late',
    });
    harness.emitMessage({
      type: 'done',
      requestId: '00000000-0000-4000-8000-000000000001',
      text: 'duplicate',
    });
    harness.emitMessage({
      type: 'error',
      requestId: '00000000-0000-4000-8000-000000000001',
      code: 'provider_error',
      message: 'late error',
    });
    harness.emitDisconnect();

    expect(handlers.onDelta).not.toHaveBeenCalled();
    expect(handlers.onDone).toHaveBeenCalledTimes(1);
    expect(handlers.onError).not.toHaveBeenCalled();
    expect(harness.port.disconnect).toHaveBeenCalledTimes(1);
  });

  it('reports a network error on unexpected disconnect and settles the request', () => {
    const harness = createPortHarness();
    const handlers = createHandlers();

    startAiRequest(sampleRequest, handlers);

    harness.emitDisconnect();
    harness.emitDisconnect();
    harness.emitMessage({
      type: 'delta',
      requestId: '00000000-0000-4000-8000-000000000001',
      text: 'too late',
    });

    expect(handlers.onError).toHaveBeenCalledTimes(1);
    expect(handlers.onError).toHaveBeenCalledWith(
      'network',
      'The AI connection closed unexpectedly.',
    );
    expect(handlers.onDelta).not.toHaveBeenCalled();
  });

  it('reports Error.message when initial postMessage throws an Error and swallows disconnect throws', () => {
    const harness = createPortHarness();
    const handlers = createHandlers();
    harness.port.postMessage.mockImplementation(() => {
      throw new Error('Port disconnected before send');
    });
    harness.port.disconnect.mockImplementation(() => {
      throw new Error('Already disconnected');
    });

    expect(() => startAiRequest(sampleRequest, handlers)).not.toThrow();

    expect(handlers.onError).toHaveBeenCalledTimes(1);
    expect(handlers.onError).toHaveBeenCalledWith('network', 'Port disconnected before send');
    expect(harness.port.disconnect).toHaveBeenCalledTimes(1);
  });

  it('reports a fallback network message when initial postMessage throws a non-Error value', () => {
    const harness = createPortHarness();
    const handlers = createHandlers();
    harness.port.postMessage.mockImplementation(() => {
      throw 'non-error failure';
    });

    startAiRequest(sampleRequest, handlers);

    expect(handlers.onError).toHaveBeenCalledTimes(1);
    expect(handlers.onError).toHaveBeenCalledWith(
      'network',
      'Could not reach the Anexo background.',
    );
    expect(harness.port.disconnect).toHaveBeenCalledTimes(1);
  });

  it('guards finish when postMessage throws after an already-settled synchronous callback', () => {
    const harness = createPortHarness();
    const handlers = createHandlers();
    harness.port.postMessage.mockImplementation(() => {
      harness.emitMessage({
        type: 'done',
        requestId: '00000000-0000-4000-8000-000000000001',
        text: 'sync-done',
      });
      throw new Error('late throw');
    });

    startAiRequest(sampleRequest, handlers);

    expect(handlers.onDone).toHaveBeenCalledTimes(1);
    expect(handlers.onDone).toHaveBeenCalledWith('sync-done');
    expect(handlers.onError).not.toHaveBeenCalled();
  });

  it('cancels an active request idempotently and suppresses subsequent messages and disconnect', () => {
    const harness = createPortHarness();
    const handlers = createHandlers();

    const handle = startAiRequest(sampleRequest, handlers);
    handle.cancel();
    handle.cancel();

    expect(harness.port.postMessage).toHaveBeenCalledTimes(2);
    expect(harness.port.postMessage).toHaveBeenNthCalledWith(2, {
      type: 'cancel',
      requestId: '00000000-0000-4000-8000-000000000001',
    });
    expect(harness.port.disconnect).toHaveBeenCalledTimes(1);

    harness.emitMessage({
      type: 'delta',
      requestId: '00000000-0000-4000-8000-000000000001',
      text: 'ignored',
    });
    harness.emitMessage({
      type: 'done',
      requestId: '00000000-0000-4000-8000-000000000001',
      text: 'ignored',
    });
    harness.emitDisconnect();

    expect(handlers.onDelta).not.toHaveBeenCalled();
    expect(handlers.onDone).not.toHaveBeenCalled();
    expect(handlers.onError).not.toHaveBeenCalled();
  });

  it('ignores cancel after settlement and swallows postMessage or disconnect throws during cancel', () => {
    const settledHarness = createPortHarness();
    const settledHandlers = createHandlers();
    const settledHandle = startAiRequest(sampleRequest, settledHandlers);
    settledHarness.emitMessage({
      type: 'done',
      requestId: '00000000-0000-4000-8000-000000000001',
      text: 'done',
    });
    settledHandle.cancel();
    expect(settledHarness.port.postMessage).toHaveBeenCalledTimes(1);
    expect(settledHarness.port.disconnect).toHaveBeenCalledTimes(1);

    const throwingHarness = createPortHarness();
    const throwingHandlers = createHandlers();
    const throwingHandle = startAiRequest(sampleRequest, throwingHandlers);
    throwingHarness.port.postMessage.mockImplementation(() => {
      throw new Error('postMessage failed');
    });
    throwingHarness.port.disconnect.mockImplementation(() => {
      throw new Error('disconnect failed');
    });

    expect(() => throwingHandle.cancel()).not.toThrow();
    expect(throwingHarness.port.disconnect).toHaveBeenCalledTimes(1);
    expect(throwingHandlers.onError).not.toHaveBeenCalled();
  });
});
