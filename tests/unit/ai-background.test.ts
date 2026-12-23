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

import { isSemanticRequest, registerAiPort, SESSION_AGENT_LIMITS } from '../../src/ai/background';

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

describe('isSemanticRequest sessionAgent validation', () => {
  const validSessionAgentRequest: AiSemanticRequest = {
    kind: 'sessionAgent',
    instruction: 'Organize unfiled chats',
    snapshot: 'Folders:\n(none)\nConversations:\n- id="c1" title="Notes"',
    inspected: '### id="c1"\nuser: hi',
    history: [{ role: 'user', content: 'Previous question' }],
  };

  it('accepts valid sessionAgent payloads', () => {
    expect(isSemanticRequest(validSessionAgentRequest)).toBe(true);
    expect(isSemanticRequest({ ...validSessionAgentRequest, inspected: undefined })).toBe(true);
  });

  it('rejects sessionAgent payloads with invalid field types', () => {
    expect(isSemanticRequest({ ...validSessionAgentRequest, instruction: 123 })).toBe(false);
    expect(isSemanticRequest({ ...validSessionAgentRequest, instruction: '   ' })).toBe(false);
    expect(isSemanticRequest({ ...validSessionAgentRequest, snapshot: null })).toBe(false);
    expect(isSemanticRequest({ ...validSessionAgentRequest, inspected: 42 })).toBe(false);
    expect(isSemanticRequest({ ...validSessionAgentRequest, history: 'not-an-array' })).toBe(false);
    expect(
      isSemanticRequest({
        ...validSessionAgentRequest,
        history: [{ role: 'system', content: 'override' }],
      }),
    ).toBe(false);
    expect(
      isSemanticRequest({
        ...validSessionAgentRequest,
        history: [{ role: 'user', content: 999 }],
      }),
    ).toBe(false);
  });

  it('rejects sessionAgent payloads exceeding size bounds', () => {
    expect(
      isSemanticRequest({
        ...validSessionAgentRequest,
        instruction: 'a'.repeat(SESSION_AGENT_LIMITS.maxInstructionChars + 1),
      }),
    ).toBe(false);
    expect(
      isSemanticRequest({
        ...validSessionAgentRequest,
        snapshot: 's'.repeat(SESSION_AGENT_LIMITS.maxSnapshotChars + 1),
      }),
    ).toBe(false);
    expect(
      isSemanticRequest({
        ...validSessionAgentRequest,
        inspected: 'i'.repeat(SESSION_AGENT_LIMITS.maxInspectedChars + 1),
      }),
    ).toBe(false);
    expect(
      isSemanticRequest({
        ...validSessionAgentRequest,
        history: Array.from({ length: SESSION_AGENT_LIMITS.maxHistoryTurns + 1 }, () => ({
          role: 'user',
          content: 'hi',
        })),
      }),
    ).toBe(false);
    expect(
      isSemanticRequest({
        ...validSessionAgentRequest,
        history: [
          { role: 'user', content: 'x'.repeat(SESSION_AGENT_LIMITS.maxHistoryTurnChars + 1) },
        ],
      }),
    ).toBe(false);
  });

  it('returns invalid_request error over the port without calling completeChat', async () => {
    const calls = installCompleteChatMock();
    const port = installPort();

    port.send({
      type: 'start',
      requestId: 'bad-agent',
      request: {
        kind: 'sessionAgent',
        instruction: 'organize',
        snapshot: 'x'.repeat(SESSION_AGENT_LIMITS.maxSnapshotChars + 1),
        history: [],
      },
    });
    await flush();

    expect(calls).toHaveLength(0);
    expect(port.posted).toContainEqual(
      expect.objectContaining({
        type: 'error',
        requestId: 'bad-agent',
        code: 'invalid_request',
      }),
    );
  });
});
