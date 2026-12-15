import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultDb } from '../../src/data/defaults';
import { AiError } from '../../src/ai/errors';
import type { AiServerMessage, AiSemanticRequest } from '../../src/ai/types';

const mocks = vi.hoisted(() => ({
  onConnect: null as ((port: unknown) => void) | null,
  completeChat: vi.fn(),
  testProvider: vi.fn(),
  getDb: vi.fn(),
  getApiKey: vi.fn(),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      onConnect: {
        addListener: (listener: (port: unknown) => void) => {
          mocks.onConnect = listener;
        },
      },
    },
    permissions: {
      contains: vi.fn(async () => true),
    },
  },
}));

vi.mock('@/data/db-service', () => ({
  getDb: (...args: unknown[]) => mocks.getDb(...args),
}));

vi.mock('@/platform/secrets', () => ({
  getApiKey: (...args: unknown[]) => mocks.getApiKey(...args),
}));

vi.mock('@/platform/messaging', () => ({
  isTrustedSender: () => true,
}));

vi.mock('@/ai/client', () => ({
  completeChat: (...args: unknown[]) => mocks.completeChat(...args),
  testProvider: (...args: unknown[]) => mocks.testProvider(...args),
}));

import { registerAiPort } from '../../src/ai/background';

interface PendingCall {
  options: {
    signal: AbortSignal;
    timeoutMs?: number;
  };
  resolve: (result: { text: string; usage: unknown }) => void;
  reject: (error: unknown) => void;
}

function installPort() {
  const posted: AiServerMessage[] = [];
  let onMessage: ((message: unknown) => void) | null = null;
  const port = {
    name: 'anexo-ai',
    sender: { id: 'test-extension', url: 'https://chatgpt.com/' },
    onMessage: { addListener: (listener: (message: unknown) => void) => (onMessage = listener) },
    onDisconnect: { addListener: vi.fn() },
    postMessage: (message: AiServerMessage) => posted.push(message),
    disconnect: vi.fn(),
  };
  mocks.onConnect?.(port);
  return {
    posted,
    send: (message: unknown) => onMessage?.(message),
  };
}

async function flush() {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

const optimizerRequest: AiSemanticRequest = {
  kind: 'optimizer',
  input: 'Rewrite this',
  context: [],
};

const sideChatRequest: AiSemanticRequest = {
  kind: 'sideChat',
  question: 'Why?',
  selection: '',
  context: 'Context',
  history: [],
};

beforeEach(() => {
  mocks.onConnect = null;
  mocks.completeChat.mockReset();
  mocks.testProvider.mockReset();
  mocks.getDb.mockReset();
  mocks.getApiKey.mockReset();
  const db = createDefaultDb(1000);
  db.settings.ai.enabled = true;
  db.settings.ai.baseUrl = 'http://127.0.0.1:11435/v1';
  db.settings.ai.model = 'mock-ok';
  mocks.getDb.mockResolvedValue(db);
  mocks.getApiKey.mockResolvedValue('test-key');
  registerAiPort();
});

afterEach(() => {
  vi.clearAllTimers();
});

function installCompleteChatMock(): PendingCall[] {
  const calls: PendingCall[] = [];
  mocks.completeChat.mockImplementation(
    (_config: unknown, options: PendingCall['options']) =>
      new Promise((resolve, reject) => {
        calls.push({ options, resolve, reject });
        options.signal.addEventListener('abort', () => {
          reject(new AiError('aborted', 'The request was aborted.'));
        });
      }),
  );
  return calls;
}

describe('registerAiPort duplicate request ids', () => {
  it('does not post an abort error from a superseded duplicate request', async () => {
    const calls = installCompleteChatMock();
    const port = installPort();

    port.send({ type: 'start', requestId: 'same', request: optimizerRequest });
    await flush();
    expect(calls).toHaveLength(1);

    port.send({ type: 'start', requestId: 'same', request: optimizerRequest });
    await flush();
    expect(calls).toHaveLength(2);
    expect(calls[0]!.options.signal.aborted).toBe(true);

    calls[1]!.resolve({ text: '<enhanced>ok</enhanced>', usage: null });
    await flush();

    expect(port.posted.filter((message) => message.type === 'error')).toEqual([]);
    expect(port.posted).toContainEqual({
      type: 'done',
      requestId: 'same',
      text: '<enhanced>ok</enhanced>',
    });
  });
});

describe('registerAiPort timeouts', () => {
  it('uses the documented total timeout per request kind', async () => {
    const calls = installCompleteChatMock();
    const port = installPort();

    port.send({ type: 'start', requestId: 'side', request: sideChatRequest });
    await flush();
    expect(calls[0]!.options.timeoutMs).toBe(180_000);

    port.send({ type: 'start', requestId: 'opt', request: optimizerRequest });
    await flush();
    expect(calls[1]!.options.timeoutMs).toBe(60_000);
  });
});
