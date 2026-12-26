import { chatCompletionsUrl, modelsUrl, providerOrigin } from './config';
import { AiError, asAiError, mapHttpStatus, redactSecrets } from './errors';
import { extractChatChunk, parseSseJson, SSE_DONE, SseDecoder } from './sse';
import { AI_RUNTIME_LIMITS, type ChatMessage, type ProviderConfig } from './types';

export interface CompletionOptions {
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  stream?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
  onDelta?: (text: string) => void;
}

export interface CompletionResult {
  text: string;
  usage: unknown;
}

function authorizationHeader(config: ProviderConfig): Record<string, string> {
  const apiKey = config.apiKey.trim();
  if (!apiKey) return {};
  if (config.apiKeyOrigin !== undefined) {
    if (!config.apiKeyOrigin || config.apiKeyOrigin !== providerOrigin(config.baseUrl)) {
      return {};
    }
  }
  return { Authorization: `Bearer ${apiKey}` };
}

function authHeaders(config: ProviderConfig, accept: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Accept: accept,
    ...authorizationHeader(config),
  };
}

function requestBody(config: ProviderConfig, options: CompletionOptions): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: config.model,
    messages: options.messages,
    temperature: options.temperature ?? config.temperature,
    max_tokens: options.maxTokens ?? config.maxOutputTokens,
    stream: options.stream ?? false,
  };

  if (config.reasoningEffort !== 'default') {
    body.reasoning_effort = config.reasoningEffort === 'none' ? 'minimal' : config.reasoningEffort;
  }
  if (config.thinkingBudget > 0) {
    body.thinking = { type: 'enabled', budget_tokens: config.thinkingBudget };
  }

  return body;
}

function providerErrorMessage(value: unknown, secret?: string): string {
  if (typeof value === 'string') return redactSecrets(value, secret).slice(0, 500);
  if (value && typeof value === 'object') {
    const message = (value as { message?: unknown }).message;
    if (typeof message === 'string') return redactSecrets(message, secret).slice(0, 500);
  }
  return 'The provider returned an error.';
}

const CONNECT_TIMEOUT_MS = 30_000;
const IDLE_TIMEOUT_MS = 45_000;
const DEFAULT_TOTAL_TIMEOUT_MS = 60_000;

function parseContentLength(headers: Pick<Headers, 'get'> | undefined): number | null {
  const raw = headers?.get('content-length');
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.floor(parsed);
}

async function readBoundedText(
  response: Response,
  maxBytes: number,
  options: {
    truncateOnLimit: boolean;
    onLimitExceeded?: () => void;
    onActivity?: () => void;
  },
): Promise<string> {
  const contentLength = parseContentLength(response.headers);
  if (contentLength !== null && contentLength > maxBytes) {
    options.onLimitExceeded?.();
    await response.body?.cancel().catch(() => {});
    if (options.truncateOnLimit) return '';
    throw new AiError('parse_error', 'The provider response exceeded the maximum allowed size.');
  }

  if (!response.body) {
    const raw = await response.text();
    if (new TextEncoder().encode(raw).byteLength > maxBytes) {
      options.onLimitExceeded?.();
      if (options.truncateOnLimit) return raw.slice(0, maxBytes);
      throw new AiError('parse_error', 'The provider response exceeded the maximum allowed size.');
    }
    return raw;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let totalBytes = 0;
  let text = '';
  let reachedEof = false;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        reachedEof = true;
        break;
      }
      if (!value) continue;
      if (totalBytes + value.byteLength > maxBytes) {
        options.onLimitExceeded?.();
        if (options.truncateOnLimit) {
          const remaining = maxBytes - totalBytes;
          if (remaining > 0) {
            text += decoder.decode(value.subarray(0, remaining), { stream: false });
          } else {
            text += decoder.decode();
          }
          return text;
        }
        throw new AiError(
          'parse_error',
          'The provider response exceeded the maximum allowed size.',
        );
      }
      totalBytes += value.byteLength;
      options.onActivity?.();
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return text;
  } finally {
    if (!reachedEof) {
      await reader.cancel().catch(() => {});
    }
    reader.releaseLock();
  }
}

async function readBoundedJson(
  response: Response,
  maxBytes: number,
  options: {
    onLimitExceeded?: () => void;
    onActivity?: () => void;
  } = {},
): Promise<unknown> {
  const contentLength = parseContentLength(response.headers);
  if (contentLength !== null && contentLength > maxBytes) {
    options.onLimitExceeded?.();
    await response.body?.cancel().catch(() => {});
    throw new AiError('parse_error', 'The provider response exceeded the maximum allowed size.');
  }

  if (!response.body) {
    return await response.json().catch(() => null);
  }

  const raw = await readBoundedText(response, maxBytes, {
    truncateOnLimit: false,
    onLimitExceeded: options.onLimitExceeded,
    onActivity: options.onActivity,
  });
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

async function consumeStream(
  body: ReadableStream<Uint8Array>,
  onDelta: ((text: string) => void) | undefined,
  onActivity?: () => void,
  secret?: string,
  onAbortRequest?: () => void,
): Promise<CompletionResult> {
  const reader = body.getReader();
  const decoder = new SseDecoder(AI_RUNTIME_LIMITS.maxSseFrameChars);
  let text = '';
  let usage: unknown = null;
  let done = false;
  let totalBytes = 0;

  const handleEvents = (events: string[]) => {
    for (const data of events) {
      if (data === SSE_DONE) {
        done = true;
        return;
      }
      const parsed = parseSseJson(data);
      if (parsed === null) continue;

      const record = parsed as Record<string, unknown>;
      if (record.error) {
        throw new AiError('provider_error', providerErrorMessage(record.error, secret));
      }

      const chunk = extractChatChunk(parsed);
      if (chunk.usage) usage = chunk.usage;
      if (chunk.text) {
        if (text.length + chunk.text.length > AI_RUNTIME_LIMITS.maxStreamTextChars) {
          throw new AiError(
            'parse_error',
            'The provider response exceeded the maximum allowed length.',
          );
        }
        text += chunk.text;
        onDelta?.(chunk.text);
      }
      if (chunk.done) {
        done = true;
        return;
      }
    }
  };

  let reachedEof = false;
  try {
    while (!done) {
      const { done: finished, value } = await reader.read();
      if (finished) {
        reachedEof = true;
        break;
      }
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > AI_RUNTIME_LIMITS.maxStreamBytes) {
        throw new AiError(
          'parse_error',
          'The provider stream exceeded the maximum allowed response size.',
        );
      }
      onActivity?.();
      handleEvents(decoder.push(value));
    }
    if (!done) handleEvents(decoder.flush());
  } catch (error) {
    onAbortRequest?.();
    throw error;
  } finally {
    if (!reachedEof) {
      await reader.cancel().catch(() => {});
    }
    reader.releaseLock();
  }

  if (!text) throw new AiError('parse_error', 'The provider stream ended without text.');
  return { text, usage };
}

export async function completeChat(
  config: ProviderConfig,
  options: CompletionOptions,
): Promise<CompletionResult> {
  if (options.signal?.aborted) {
    throw new AiError('aborted', 'The request was aborted.');
  }

  const controller = new AbortController();
  let timedOut = false;
  type Timer = ReturnType<typeof globalThis.setTimeout>;
  const onTimeout = () => {
    timedOut = true;
    controller.abort();
  };
  const totalTimer = globalThis.setTimeout(
    onTimeout,
    options.timeoutMs ?? DEFAULT_TOTAL_TIMEOUT_MS,
  );
  let connectTimer: Timer | null = globalThis.setTimeout(onTimeout, CONNECT_TIMEOUT_MS);
  let idleTimer: Timer | null = null;
  const clearTimer = (timer: Timer | null) => {
    if (timer !== null) globalThis.clearTimeout(timer);
  };
  const armIdle = () => {
    clearTimer(idleTimer);
    idleTimer = globalThis.setTimeout(onTimeout, IDLE_TIMEOUT_MS);
  };
  const onAbort = () => controller.abort();
  options.signal?.addEventListener('abort', onAbort, { once: true });

  try {
    const wantsStream = options.stream ?? false;
    const response = await fetch(chatCompletionsUrl(config.baseUrl), {
      method: 'POST',
      headers: authHeaders(config, wantsStream ? 'text/event-stream' : 'application/json'),
      body: JSON.stringify(requestBody(config, { ...options, stream: wantsStream })),
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
    });
    clearTimer(connectTimer);
    connectTimer = null;
    armIdle();

    if (!response.ok) {
      const detail = await readBoundedText(response, AI_RUNTIME_LIMITS.maxErrorBodyBytes, {
        truncateOnLimit: true,
        onLimitExceeded: () => controller.abort(),
        onActivity: armIdle,
      }).catch(() => '');
      throw mapHttpStatus(response.status, detail, config.apiKey);
    }

    const contentType = response.headers.get('content-type') ?? '';
    if (!wantsStream || !contentType.includes('text/event-stream') || !response.body) {
      const json = await readBoundedJson(response, AI_RUNTIME_LIMITS.maxJsonResponseBytes, {
        onLimitExceeded: () => controller.abort(),
        onActivity: armIdle,
      });
      if (json === null) {
        throw new AiError('parse_error', 'The provider returned an invalid JSON response.');
      }
      const chunk = extractChatChunk(json);
      if (!chunk.text) {
        throw new AiError('parse_error', 'The provider response did not contain text.');
      }
      if (chunk.text.length > AI_RUNTIME_LIMITS.maxStreamTextChars) {
        throw new AiError(
          'parse_error',
          'The provider response exceeded the maximum allowed length.',
        );
      }
      options.onDelta?.(chunk.text);
      return { text: chunk.text, usage: chunk.usage };
    }

    return await consumeStream(response.body, options.onDelta, armIdle, config.apiKey, () =>
      controller.abort(),
    );
  } catch (error) {
    if (options.signal?.aborted) throw new AiError('aborted', 'The request was aborted.');
    if (timedOut) throw new AiError('timeout', 'The provider did not respond in time.');
    const aiError = asAiError(error);
    const redacted = redactSecrets(aiError.message, config.apiKey);
    throw redacted === aiError.message
      ? aiError
      : new AiError(aiError.code, redacted, aiError.status);
  } finally {
    clearTimer(totalTimer);
    clearTimer(connectTimer);
    clearTimer(idleTimer);
    options.signal?.removeEventListener('abort', onAbort);
  }
}

export interface ConnectionTestResult {
  latencyMs: number;
  models: number | null;
  reply: string | null;
}

export async function testProvider(config: ProviderConfig): Promise<ConnectionTestResult> {
  const started = performance.now();
  const controller = new AbortController();
  let timedOut = false;
  const timeout = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, CONNECT_TIMEOUT_MS);

  try {
    const response = await fetch(modelsUrl(config.baseUrl), {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        ...authorizationHeader(config),
      },
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
    });

    if (response.ok) {
      const json = (await readBoundedJson(response, AI_RUNTIME_LIMITS.maxJsonResponseBytes, {
        onLimitExceeded: () => controller.abort(),
      })) as { data?: unknown } | null;
      return {
        latencyMs: Math.round(performance.now() - started),
        models: Array.isArray(json?.data) ? json.data.length : null,
        reply: null,
      };
    }

    if (response.status !== 404 && response.status !== 405) {
      const detail = await readBoundedText(response, AI_RUNTIME_LIMITS.maxErrorBodyBytes, {
        truncateOnLimit: true,
        onLimitExceeded: () => controller.abort(),
      }).catch(() => '');
      throw mapHttpStatus(response.status, detail, config.apiKey);
    }
  } catch (error) {
    if (error instanceof AiError) throw error;
    if (timedOut) throw new AiError('timeout', 'The provider did not respond in time.');
    const aiError = asAiError(error);
    const redacted = redactSecrets(aiError.message, config.apiKey);
    throw redacted === aiError.message
      ? aiError
      : new AiError(aiError.code, redacted, aiError.status);
  } finally {
    globalThis.clearTimeout(timeout);
  }

  const result = await completeChat(config, {
    messages: [{ role: 'user', content: 'ping' }],
    maxTokens: 1,
    stream: false,
  });
  return {
    latencyMs: Math.round(performance.now() - started),
    models: null,
    reply: result.text.slice(0, 40),
  };
}
