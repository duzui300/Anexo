import { afterEach, describe, expect, it, vi } from 'vitest';
import { completeChat, testProvider } from '../../src/ai/client';
import { AiError } from '../../src/ai/errors';
import { AI_RUNTIME_LIMITS, type ProviderConfig } from '../../src/ai/types';

function makeConfig(patch: Partial<ProviderConfig> = {}): ProviderConfig {
  return {
    baseUrl: 'http://127.0.0.1:11435/v1',
    model: 'mock-ok',
    apiKey: 'test-key',
    temperature: 0.7,
    maxOutputTokens: 100,
    stream: true,
    reasoningEffort: 'default',
    thinkingBudget: 0,
    ...patch,
  };
}

function abortError(): Error {
  const error = new Error('Aborted');
  error.name = 'AbortError';
  return error;
}

function createSseResponse(chunks: string[], options: { cancelImpl?: () => Promise<void> } = {}) {
  const encoder = new TextEncoder();
  const cancel = vi.fn(options.cancelImpl ?? (async () => {}));
  const releaseLock = vi.fn();
  let index = 0;

  const response = {
    ok: true,
    status: 200,
    headers: {
      get: (name: string) => (name.toLowerCase() === 'content-type' ? 'text/event-stream' : null),
    },
    body: {
      getReader: () => ({
        read: async () => {
          if (index < chunks.length) {
            const value = encoder.encode(chunks[index]!);
            index += 1;
            return { done: false, value };
          }
          return { done: true, value: undefined };
        },
        cancel,
        releaseLock,
      }),
    },
  } as unknown as Response;

  return { response, cancel, releaseLock };
}

function createJsonResponse(
  payload: unknown,
  options: {
    status?: number;
    ok?: boolean;
    contentType?: string | null;
    jsonRejects?: boolean;
  } = {},
): Response {
  const status = options.status ?? 200;
  const ok = options.ok ?? (status >= 200 && status < 300);
  const contentType = options.contentType === undefined ? 'application/json' : options.contentType;
  return {
    ok,
    status,
    headers: {
      get: (name: string) => (name.toLowerCase() === 'content-type' ? contentType : null),
    },
    body: null,
    json: options.jsonRejects
      ? async () => Promise.reject(new SyntaxError('bad json'))
      : async () => payload,
    text: async () => (typeof payload === 'string' ? payload : JSON.stringify(payload)),
  } as unknown as Response;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('completeChat timeouts', () => {
  it('aborts connect attempts after 30 seconds even when the total timeout is longer', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn((_url: string, init: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(abortError()));
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const promise = completeChat(makeConfig(), {
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
    });
    const settled = vi.fn();
    void promise.then(settled, settled);

    await vi.advanceTimersByTimeAsync(29_999);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledTimes(1);
    await expect(promise).rejects.toMatchObject({ code: 'timeout' });
  });

  it('aborts an idle stream after 45 seconds even when the total timeout is longer', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn((_url: string, init: RequestInit) => {
      void init;
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: { get: () => 'text/event-stream' },
        body: {
          getReader() {
            let pendingReject: ((error: unknown) => void) | null = null;
            init.signal?.addEventListener('abort', () => {
              pendingReject?.(abortError());
            });
            return {
              read: () =>
                new Promise((_resolve, reject) => {
                  pendingReject = reject;
                }),
              cancel: async () => {},
              releaseLock: () => {},
            };
          },
        },
      } as unknown as Response);
    });
    vi.stubGlobal('fetch', fetchMock);

    const promise = completeChat(makeConfig(), {
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
    });
    const settled = vi.fn();
    void promise.then(settled, settled);

    await vi.advanceTimersByTimeAsync(44_999);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledTimes(1);
    await expect(promise).rejects.toMatchObject({ code: 'timeout' });
  });
});

describe('completeChat request serialization and headers', () => {
  it('omits Authorization when apiKey is empty and serializes reasoningEffort and thinkingBudget', async () => {
    const fetchMock = vi.fn(async () =>
      createJsonResponse({
        choices: [{ message: { content: 'ok' } }],
        usage: { total_tokens: 5 },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await completeChat(
      makeConfig({
        apiKey: '',
        reasoningEffort: 'none',
        thinkingBudget: 2048,
      }),
      {
        messages: [{ role: 'user', content: 'hello' }],
        temperature: 0.2,
        maxTokens: 50,
      },
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:11435/v1/chat/completions');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('omit');
    expect(init.redirect).toBe('error');
    expect(init.headers).toEqual({
      'Content-Type': 'application/json',
      Accept: 'application/json',
    });
    expect(JSON.parse(init.body as string)).toEqual({
      model: 'mock-ok',
      messages: [{ role: 'user', content: 'hello' }],
      temperature: 0.2,
      max_tokens: 50,
      stream: false,
      reasoning_effort: 'minimal',
      thinking: { type: 'enabled', budget_tokens: 2048 },
    });
  });

  it('includes Authorization header, passes non-none reasoningEffort, and omits default reasoning/thinking', async () => {
    const fetchMock = vi.fn(async () =>
      createJsonResponse({
        choices: [{ message: { content: 'ok' } }],
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await completeChat(
      makeConfig({
        apiKey: 'secret-token-123',
        reasoningEffort: 'high',
        thinkingBudget: 0,
      }),
      {
        messages: [{ role: 'user', content: 'think' }],
        stream: true,
      },
    );

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.headers).toEqual({
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      Authorization: 'Bearer secret-token-123',
    });
    const parsed = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(parsed.reasoning_effort).toBe('high');
    expect(parsed.thinking).toBeUndefined();
    expect(parsed.temperature).toBe(0.7);
    expect(parsed.max_tokens).toBe(100);
    expect(parsed.stream).toBe(true);
  });
});

describe('completeChat SSE streaming', () => {
  it('aggregates multi-chunk deltas, skips non-JSON frames, extracts usage, and cancels reader on [DONE]', async () => {
    const { response, cancel, releaseLock } = createSseResponse([
      'data: not-json\n\n',
      'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"lo"}}],"usage":{"total_tokens":12}}\n\n',
      'data: [DONE]\n\n',
      'data: {"choices":[{"delta":{"content":"ignored"}}]}\n\n',
    ]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response),
    );

    const deltas: string[] = [];
    const result = await completeChat(makeConfig(), {
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
      onDelta: (text) => deltas.push(text),
    });

    expect(result).toEqual({ text: 'Hello', usage: { total_tokens: 12 } });
    expect(deltas).toEqual(['Hel', 'lo']);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(releaseLock).toHaveBeenCalledTimes(1);
  });

  it('stops on finish_reason and swallows reader.cancel() rejections', async () => {
    const { response, cancel, releaseLock } = createSseResponse(
      [
        'data: {"choices":[{"delta":{"content":"Done"},"finish_reason":"stop"}]}\n\n',
        'data: {"choices":[{"delta":{"content":"never"}}]}\n\n',
      ],
      { cancelImpl: async () => Promise.reject(new Error('cancel failed')) },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response),
    );

    const result = await completeChat(makeConfig(), {
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
    });

    expect(result).toEqual({ text: 'Done', usage: null });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(releaseLock).toHaveBeenCalledTimes(1);
  });

  it('flushes buffered SSE data at EOF without calling reader.cancel()', async () => {
    const { response, cancel, releaseLock } = createSseResponse([
      'data: {"choices":[{"delta":{"content":"EOF text"}}]}',
    ]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response),
    );

    const result = await completeChat(makeConfig(), {
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
    });

    expect(result).toEqual({ text: 'EOF text', usage: null });
    expect(cancel).not.toHaveBeenCalled();
    expect(releaseLock).toHaveBeenCalledTimes(1);
  });

  it('maps inline SSE record.error string, object message, and fallback variants with secret redaction', async () => {
    const secret = 'sk-secret-stream-key';

    // String error variant
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => createSseResponse([`data: {"error":"Bad key ${secret}"}\n\n`]).response),
    );
    await expect(
      completeChat(makeConfig({ apiKey: secret }), {
        messages: [{ role: 'user', content: 'hi' }],
        stream: true,
      }),
    ).rejects.toMatchObject({
      code: 'provider_error',
      message: 'Bad key [redacted]',
    });

    // Object { message } error variant
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          createSseResponse([`data: {"error":{"message":"Quota exceeded for ${secret}"}}\n\n`])
            .response,
      ),
    );
    await expect(
      completeChat(makeConfig({ apiKey: secret }), {
        messages: [{ role: 'user', content: 'hi' }],
        stream: true,
      }),
    ).rejects.toMatchObject({
      code: 'provider_error',
      message: 'Quota exceeded for [redacted]',
    });

    // Fallback variant when error has no string message
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => createSseResponse(['data: {"error":{"code":500}}\n\n']).response),
    );
    await expect(
      completeChat(makeConfig({ apiKey: secret }), {
        messages: [{ role: 'user', content: 'hi' }],
        stream: true,
      }),
    ).rejects.toMatchObject({
      code: 'provider_error',
      message: 'The provider returned an error.',
    });
  });

  it('throws parse_error when an SSE stream ends without any text', async () => {
    const { response } = createSseResponse(['data: [DONE]\n\n']);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response),
    );

    await expect(
      completeChat(makeConfig(), {
        messages: [{ role: 'user', content: 'hi' }],
        stream: true,
      }),
    ).rejects.toMatchObject({
      code: 'parse_error',
      message: 'The provider stream ended without text.',
    });
  });
});

describe('completeChat abort, HTTP errors, and non-streaming JSON paths', () => {
  it('immediately rejects with aborted when signal is already aborted', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const controller = new AbortController();
    controller.abort();

    await expect(
      completeChat(makeConfig(), {
        messages: [{ role: 'user', content: 'hi' }],
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({
      code: 'aborted',
      message: 'The request was aborted.',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects with aborted when signal aborts an in-flight request', async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn((_url: string, init: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(abortError()));
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const promise = completeChat(makeConfig(), {
      messages: [{ role: 'user', content: 'hi' }],
      signal: controller.signal,
    });
    controller.abort();

    await expect(promise).rejects.toMatchObject({
      code: 'aborted',
      message: 'The request was aborted.',
    });
  });

  it('maps non-OK HTTP statuses, redacts secrets, and handles response.text() rejection', async () => {
    const secret = 'my-secret-key-999';

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        createJsonResponse(
          { error: { message: `Invalid key ${secret}` } },
          { status: 401, ok: false },
        ),
      ),
    );
    await expect(
      completeChat(makeConfig({ apiKey: secret }), {
        messages: [{ role: 'user', content: 'hi' }],
      }),
    ).rejects.toMatchObject({
      code: 'unauthorized',
      status: 401,
      message: 'Invalid key [redacted]',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        status: 429,
        headers: { get: () => null },
        text: async () => Promise.reject(new Error('read failed')),
      })),
    );
    await expect(
      completeChat(makeConfig(), {
        messages: [{ role: 'user', content: 'hi' }],
      }),
    ).rejects.toMatchObject({
      code: 'rate_limited',
      status: 429,
      message: 'Provider returned HTTP 429.',
    });
  });

  it('returns non-streaming JSON completions and invokes onDelta', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        createJsonResponse(
          {
            choices: [{ message: { content: 'Non-stream reply' } }],
            usage: { prompt_tokens: 3, completion_tokens: 4 },
          },
          { contentType: null },
        ),
      ),
    );

    const onDelta = vi.fn();
    const result = await completeChat(makeConfig(), {
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
      onDelta,
    });

    expect(result).toEqual({
      text: 'Non-stream reply',
      usage: { prompt_tokens: 3, completion_tokens: 4 },
    });
    expect(onDelta).toHaveBeenCalledTimes(1);
    expect(onDelta).toHaveBeenCalledWith('Non-stream reply');
  });

  it('throws parse_error on invalid JSON or missing text in non-streaming responses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => createJsonResponse(null, { jsonRejects: true })),
    );
    await expect(
      completeChat(makeConfig(), {
        messages: [{ role: 'user', content: 'hi' }],
        stream: false,
      }),
    ).rejects.toMatchObject({
      code: 'parse_error',
      message: 'The provider returned an invalid JSON response.',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => createJsonResponse({ choices: [{ message: { content: '' } }] })),
    );
    await expect(
      completeChat(makeConfig(), {
        messages: [{ role: 'user', content: 'hi' }],
        stream: false,
      }),
    ).rejects.toMatchObject({
      code: 'parse_error',
      message: 'The provider response did not contain text.',
    });
  });

  it('redacts apiKey from unexpected network error messages', async () => {
    const secret = 'super-secret-value';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new Error(`Failed with ${secret}`))),
    );

    await expect(
      completeChat(makeConfig({ apiKey: secret }), {
        messages: [{ role: 'user', content: 'hi' }],
      }),
    ).rejects.toMatchObject({
      code: 'network',
      message: 'Failed with [redacted]',
    });
  });
});

describe('testProvider', () => {
  it('returns model count when /models succeeds with an array data field', async () => {
    const fetchMock = vi.fn(async () =>
      createJsonResponse({ data: [{ id: 'm1' }, { id: 'm2' }, { id: 'm3' }] }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await testProvider(makeConfig({ apiKey: 'key-123' }));

    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:11435/v1/models',
      expect.objectContaining({
        method: 'GET',
        headers: {
          Accept: 'application/json',
          Authorization: 'Bearer key-123',
        },
        credentials: 'omit',
        redirect: 'error',
      }),
    );
    expect(result).toEqual({
      latencyMs: expect.any(Number),
      models: 3,
      reply: null,
    });
  });

  it('returns null models when /models has non-array data or invalid JSON and omits Authorization without apiKey', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(createJsonResponse({ data: 'not-an-array' }))
      .mockResolvedValueOnce(createJsonResponse(null, { jsonRejects: true }));
    vi.stubGlobal('fetch', fetchMock);

    const first = await testProvider(makeConfig({ apiKey: '' }));
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.headers).toEqual({ Accept: 'application/json' });
    expect(first).toEqual({ latencyMs: expect.any(Number), models: null, reply: null });

    const second = await testProvider(makeConfig({ apiKey: '' }));
    expect(second).toEqual({ latencyMs: expect.any(Number), models: null, reply: null });
  });

  it('throws mapped HTTP errors for non-404/405 /models failures', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        createJsonResponse({ error: { message: 'Forbidden key' } }, { status: 403, ok: false }),
      ),
    );

    await expect(testProvider(makeConfig())).rejects.toMatchObject({
      code: 'forbidden',
      status: 403,
      message: 'Forbidden key',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        status: 500,
        headers: { get: () => null },
        text: async () => Promise.reject(new Error('text failed')),
      })),
    );

    await expect(testProvider(makeConfig())).rejects.toMatchObject({
      code: 'provider_error',
      status: 500,
      message: 'Provider returned HTTP 500.',
    });
  });

  it('aborts /models after 30 seconds with a timeout error', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn((_url: string, init: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(abortError()));
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const promise = testProvider(makeConfig());
    const settled = vi.fn();
    void promise.then(settled, settled);

    await vi.advanceTimersByTimeAsync(29_999);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledTimes(1);
    await expect(promise).rejects.toMatchObject({
      code: 'timeout',
      message: 'The provider did not respond in time.',
    });
  });

  it('redacts secrets and maps network errors from /models', async () => {
    const secret = 'provider-secret-xyz';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new Error(`ECONNREFUSED ${secret}`))),
    );
    await expect(testProvider(makeConfig({ apiKey: secret }))).rejects.toMatchObject({
      code: 'network',
      message: 'ECONNREFUSED [redacted]',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new Error('DNS lookup failed'))),
    );
    await expect(testProvider(makeConfig({ apiKey: secret }))).rejects.toMatchObject({
      code: 'network',
      message: 'DNS lookup failed',
    });
  });

  it('falls back to completeChat on 404 or 405 and truncates reply to 40 characters', async () => {
    const longReply = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';

    for (const status of [404, 405]) {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(createJsonResponse({ error: 'Not found' }, { status, ok: false }))
        .mockResolvedValueOnce(
          createJsonResponse({
            choices: [{ message: { content: longReply } }],
          }),
        );
      vi.stubGlobal('fetch', fetchMock);

      const result = await testProvider(makeConfig());

      expect(fetchMock).toHaveBeenCalledTimes(2);
      const [chatUrl, chatInit] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
      expect(chatUrl).toBe('http://127.0.0.1:11435/v1/chat/completions');
      expect(JSON.parse(chatInit.body as string)).toMatchObject({
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 1,
        stream: false,
      });
      expect(result).toEqual({
        latencyMs: expect.any(Number),
        models: null,
        reply: longReply.slice(0, 40),
      });
    }
  });

  it('omits Authorization header when apiKeyOrigin is null or does not match baseUrl origin', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(createJsonResponse({ data: [{ id: 'llama3' }] }))
      .mockResolvedValueOnce(
        createJsonResponse({ choices: [{ message: { content: 'local reply' } }] }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const mismatchedLocal = makeConfig({
      baseUrl: 'http://localhost:11434/v1',
      apiKey: 'sk-openai-secret',
      apiKeyOrigin: 'https://api.openai.com',
    });

    await testProvider(mismatchedLocal);
    const [, testInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(testInit.headers).toEqual({ Accept: 'application/json' });

    await completeChat(
      { ...mismatchedLocal, apiKeyOrigin: null },
      { messages: [{ role: 'user', content: 'hi' }], stream: false },
    );
    const [, chatInit] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(chatInit.headers).toEqual({
      'Content-Type': 'application/json',
      Accept: 'application/json',
    });
  });

  it('sends Authorization header on local provider when apiKeyOrigin explicitly matches local origin', async () => {
    const fetchMock = vi.fn(async () => createJsonResponse({ data: [{ id: 'mock' }] }));
    vi.stubGlobal('fetch', fetchMock);

    await testProvider(
      makeConfig({
        baseUrl: 'http://127.0.0.1:11435/v1',
        apiKey: 'local-bound-key',
        apiKeyOrigin: 'http://127.0.0.1:11435',
      }),
    );

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.headers).toEqual({
      Accept: 'application/json',
      Authorization: 'Bearer local-bound-key',
    });
  });
});

function createChunkedResponse(
  chunks: Uint8Array[],
  options: {
    status?: number;
    ok?: boolean;
    contentType?: string | null;
    contentLength?: string | null;
  } = {},
) {
  const status = options.status ?? 200;
  const ok = options.ok ?? (status >= 200 && status < 300);
  const contentType = options.contentType === undefined ? 'application/json' : options.contentType;
  const cancel = vi.fn(async () => {});
  const releaseLock = vi.fn();
  const bodyCancel = vi.fn(async () => {});
  let reads = 0;

  const response = {
    ok,
    status,
    headers: {
      get: (name: string) => {
        const lower = name.toLowerCase();
        if (lower === 'content-type') return contentType;
        if (lower === 'content-length') return options.contentLength ?? null;
        return null;
      },
    },
    body: {
      cancel: bodyCancel,
      getReader: () => ({
        read: async () => {
          if (reads < chunks.length) {
            const value = chunks[reads]!;
            reads += 1;
            return { done: false, value };
          }
          return { done: true, value: undefined };
        },
        cancel,
        releaseLock,
      }),
    },
  } as unknown as Response;

  return { response, cancel, releaseLock, bodyCancel, getReads: () => reads };
}

describe('completeChat and testProvider stream and response bounds', () => {
  it('aborts and cancels the reader when accumulated streamed text exceeds maxStreamTextChars', async () => {
    const encoder = new TextEncoder();
    const chunkText = 'a'.repeat(64 * 1024);
    const sseFrame = encoder.encode(
      `data: ${JSON.stringify({ choices: [{ delta: { content: chunkText } }] })}\n\n`,
    );
    // 9 chunks * 64 KiB = 576 KiB > 512 KiB (maxStreamTextChars)
    const chunks = Array.from({ length: 12 }, () => sseFrame);
    const { response, cancel, releaseLock, getReads } = createChunkedResponse(chunks, {
      contentType: 'text/event-stream',
    });

    let capturedSignal: AbortSignal | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        capturedSignal = init.signal ?? undefined;
        return response;
      }),
    );

    const deltas: string[] = [];
    const error = await completeChat(makeConfig(), {
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
      onDelta: (text) => deltas.push(text),
    }).catch((err: unknown) => err);

    expect(error).toBeInstanceOf(AiError);
    expect(error).toMatchObject({
      code: 'parse_error',
      message: 'The provider response exceeded the maximum allowed length.',
    });
    expect(capturedSignal?.aborted).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(releaseLock).toHaveBeenCalledTimes(1);
    expect(getReads()).toBeLessThan(chunks.length);
    expect(deltas.reduce((sum, part) => sum + part.length, 0)).toBeLessThanOrEqual(
      AI_RUNTIME_LIMITS.maxStreamTextChars,
    );
  });

  it('aborts and cancels the reader when raw SSE stream bytes (e.g. comment floods) exceed maxStreamBytes', async () => {
    const encoder = new TextEncoder();
    // Repeated small SSE comment frames that stay under maxSseFrameChars and produce zero text.
    const commentChunk = encoder.encode(': keep-alive\n\n'.repeat(32_768));
    const needed = Math.ceil(AI_RUNTIME_LIMITS.maxStreamBytes / commentChunk.byteLength) + 3;
    const chunks = Array.from({ length: needed }, () => commentChunk);
    const { response, cancel, releaseLock, getReads } = createChunkedResponse(chunks, {
      contentType: 'text/event-stream',
    });

    let capturedSignal: AbortSignal | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        capturedSignal = init.signal ?? undefined;
        return response;
      }),
    );

    const error = await completeChat(makeConfig(), {
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
    }).catch((err: unknown) => err);

    expect(error).toBeInstanceOf(AiError);
    expect(error).toMatchObject({
      code: 'parse_error',
      message: 'The provider stream exceeded the maximum allowed response size.',
    });
    expect(capturedSignal?.aborted).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(releaseLock).toHaveBeenCalledTimes(1);
    expect(getReads()).toBeLessThan(chunks.length);
  });

  it('aborts and cancels the reader when an incomplete SSE frame exceeds maxSseFrameChars', async () => {
    const encoder = new TextEncoder();
    const piece = encoder.encode('x'.repeat(64 * 1024));
    const chunks = Array.from({ length: 8 }, () => piece);
    const { response, cancel, releaseLock, getReads } = createChunkedResponse(chunks, {
      contentType: 'text/event-stream',
    });

    let capturedSignal: AbortSignal | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        capturedSignal = init.signal ?? undefined;
        return response;
      }),
    );

    const error = await completeChat(makeConfig(), {
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
    }).catch((err: unknown) => err);

    expect(error).toBeInstanceOf(AiError);
    expect(error).toMatchObject({
      code: 'parse_error',
      message: 'The provider stream exceeded the maximum SSE frame size.',
    });
    expect(capturedSignal?.aborted).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(releaseLock).toHaveBeenCalledTimes(1);
    expect(getReads()).toBeLessThan(chunks.length);
  });

  it('rejects oversized non-streaming JSON responses upfront via Content-Length without reading body', async () => {
    const encoder = new TextEncoder();
    const { response, bodyCancel, getReads } = createChunkedResponse([encoder.encode('{}')], {
      contentType: 'application/json',
      contentLength: String(AI_RUNTIME_LIMITS.maxJsonResponseBytes + 1),
    });

    let capturedSignal: AbortSignal | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        capturedSignal = init.signal ?? undefined;
        return response;
      }),
    );

    await expect(
      completeChat(makeConfig(), {
        messages: [{ role: 'user', content: 'hi' }],
        stream: false,
      }),
    ).rejects.toMatchObject({
      code: 'parse_error',
      message: 'The provider response exceeded the maximum allowed size.',
    });

    expect(capturedSignal?.aborted).toBe(true);
    expect(bodyCancel).toHaveBeenCalledTimes(1);
    expect(getReads()).toBe(0);
  });

  it('aborts chunked non-streaming JSON responses at maxJsonResponseBytes', async () => {
    const encoder = new TextEncoder();
    const chunk = encoder.encode('a'.repeat(512 * 1024));
    const needed = Math.ceil(AI_RUNTIME_LIMITS.maxJsonResponseBytes / chunk.byteLength) + 2;
    const chunks = Array.from({ length: needed }, () => chunk);
    const { response, cancel, releaseLock, getReads } = createChunkedResponse(chunks, {
      contentType: 'application/json',
    });

    let capturedSignal: AbortSignal | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        capturedSignal = init.signal ?? undefined;
        return response;
      }),
    );

    await expect(
      completeChat(makeConfig(), {
        messages: [{ role: 'user', content: 'hi' }],
        stream: false,
      }),
    ).rejects.toMatchObject({
      code: 'parse_error',
      message: 'The provider response exceeded the maximum allowed size.',
    });

    expect(capturedSignal?.aborted).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(releaseLock).toHaveBeenCalledTimes(1);
    expect(getReads()).toBeLessThan(chunks.length);
  });

  it('parses bounded chunked non-streaming JSON responses normally when under the limit', async () => {
    const encoder = new TextEncoder();
    const payload = JSON.stringify({
      choices: [{ message: { content: 'Chunked JSON ok' } }],
      usage: { total_tokens: 7 },
    });
    const midpoint = Math.floor(payload.length / 2);
    const { response, cancel, releaseLock } = createChunkedResponse([
      encoder.encode(payload.slice(0, midpoint)),
      encoder.encode(payload.slice(midpoint)),
    ]);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response),
    );

    const result = await completeChat(makeConfig(), {
      messages: [{ role: 'user', content: 'hi' }],
      stream: false,
    });

    expect(result).toEqual({ text: 'Chunked JSON ok', usage: { total_tokens: 7 } });
    expect(cancel).not.toHaveBeenCalled();
    expect(releaseLock).toHaveBeenCalledTimes(1);
  });

  it('caps oversized HTTP error bodies via Content-Length and chunked streams while redacting secrets', async () => {
    const secret = 'sk-error-body-secret-123';
    const encoder = new TextEncoder();

    // 1. Upfront Content-Length exceeds maxErrorBodyBytes in completeChat
    const oversizedHeader = createChunkedResponse([encoder.encode('should-not-read')], {
      status: 500,
      ok: false,
      contentLength: String(AI_RUNTIME_LIMITS.maxErrorBodyBytes + 1),
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => oversizedHeader.response),
    );

    await expect(
      completeChat(makeConfig({ apiKey: secret }), {
        messages: [{ role: 'user', content: 'hi' }],
      }),
    ).rejects.toMatchObject({
      code: 'provider_error',
      status: 500,
      message: 'Provider returned HTTP 500.',
    });
    expect(oversizedHeader.bodyCancel).toHaveBeenCalledTimes(1);
    expect(oversizedHeader.getReads()).toBe(0);

    // 2. Chunked error body exceeds maxErrorBodyBytes in completeChat
    const chunk1 = encoder.encode(`Error with ${secret}: ${'e'.repeat(32 * 1024)}`);
    const chunk2 = encoder.encode('f'.repeat(40 * 1024));
    const chunk3 = encoder.encode('g'.repeat(40 * 1024));
    const chunkedError = createChunkedResponse([chunk1, chunk2, chunk3], {
      status: 429,
      ok: false,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => chunkedError.response),
    );

    const err = await completeChat(makeConfig({ apiKey: secret }), {
      messages: [{ role: 'user', content: 'hi' }],
    }).catch((e: unknown) => e);

    expect(err).toMatchObject({
      code: 'rate_limited',
      status: 429,
    });
    expect((err as Error).message).toContain('[redacted]');
    expect((err as Error).message).not.toContain(secret);
    expect(chunkedError.cancel).toHaveBeenCalledTimes(1);
    expect(chunkedError.releaseLock).toHaveBeenCalledTimes(1);
    expect(chunkedError.getReads()).toBe(2);

    // 3. Oversized error body in testProvider
    const testProviderErr = createChunkedResponse([chunk1, chunk2, chunk3], {
      status: 502,
      ok: false,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => testProviderErr.response),
    );

    await expect(testProvider(makeConfig({ apiKey: secret }))).rejects.toMatchObject({
      code: 'provider_error',
      status: 502,
    });
    expect(testProviderErr.cancel).toHaveBeenCalledTimes(1);
    expect(testProviderErr.getReads()).toBe(2);
  });
});
