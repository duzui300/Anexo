import { afterEach, describe, expect, it, vi } from 'vitest';
import { completeChat, testProvider } from '@/ai/client';
import {
  AiError,
  errorPayload,
  isAiSettingsError,
  mapHttpStatus,
  redactSecrets,
} from '@/ai/errors';
import type { ProviderConfig } from '@/ai/types';

const errorBody = (message: string) => JSON.stringify({ error: { message } });

function makeConfig(patch: Partial<ProviderConfig> = {}): ProviderConfig {
  return {
    baseUrl: 'http://127.0.0.1:11435/v1',
    model: 'mock-ok',
    apiKey: 'my-secret-api-key-9876',
    temperature: 0.7,
    maxOutputTokens: 100,
    stream: true,
    reasoningEffort: 'default',
    thinkingBudget: 0,
    ...patch,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('isAiSettingsError', () => {
  it('returns true for settings-related AI error codes', () => {
    expect(isAiSettingsError('not_configured')).toBe(true);
    expect(isAiSettingsError('host_permission_required')).toBe(true);
  });

  it('returns false for other error codes and undefined', () => {
    expect(isAiSettingsError('unauthorized')).toBe(false);
    expect(isAiSettingsError('rate_limited')).toBe(false);
    expect(isAiSettingsError('network')).toBe(false);
    expect(isAiSettingsError('unknown')).toBe(false);
    expect(isAiSettingsError(undefined)).toBe(false);
  });
});

describe('redactSecrets', () => {
  it('redacts exact non-empty secrets of at least 4 characters', () => {
    const secret = 'custom-token-4242';
    expect(redactSecrets(`Key ${secret} failed (retry ${secret})`, secret)).toBe(
      'Key [redacted] failed (retry [redacted])',
    );
  });

  it('ignores empty, whitespace-only, or very short secrets', () => {
    expect(redactSecrets('Invalid key abc', '')).toBe('Invalid key abc');
    expect(redactSecrets('Invalid key abc', '   ')).toBe('Invalid key abc');
    expect(redactSecrets('Invalid key abc', 'abc')).toBe('Invalid key abc');
    expect(redactSecrets('Invalid key abc')).toBe('Invalid key abc');
  });

  it('handles secrets containing regex metacharacters literally without throwing', () => {
    const regexSecret = 'key.$+*?^()[]{}|\\';
    expect(redactSecrets(`Rejected ${regexSecret} at proxy`, regexSecret)).toBe(
      'Rejected [redacted] at proxy',
    );
  });

  it('redacts Authorization Bearer headers case-insensitively', () => {
    expect(redactSecrets('Failed with Authorization: Bearer eyJhbGci.OiJIUzI1.sig==')).toBe(
      'Failed with Authorization: Bearer [redacted]',
    );
    expect(redactSecrets('header bearer tok_abc-123 rejected')).toBe(
      'header Bearer [redacted] rejected',
    );
  });

  it('redacts sk-... tokens without mangling normal words', () => {
    expect(
      redactSecrets(
        'Invalid key sk-proj-abc_123-XYZ or sk-or-v1-deadbeef on disk-space task-1234.',
      ),
    ).toBe('Invalid key [redacted] or [redacted] on disk-space task-1234.');
  });

  it('preserves normal error text intact', () => {
    expect(redactSecrets('Rate limit reached. Please retry in 10 seconds.')).toBe(
      'Rate limit reached. Please retry in 10 seconds.',
    );
  });
});

describe('mapHttpStatus', () => {
  it('maps authentication and permission failures', () => {
    expect(mapHttpStatus(401, errorBody('Invalid API key')).code).toBe('unauthorized');
    expect(mapHttpStatus(403, errorBody('Forbidden')).code).toBe('forbidden');
  });

  it('maps missing models and rate limits', () => {
    expect(mapHttpStatus(404, errorBody('Model not found')).code).toBe('model_not_found');
    const limited = mapHttpStatus(429, errorBody('Rate limit reached'));
    expect(limited.code).toBe('rate_limited');
    expect(limited.message).toBe('Rate limit reached');
  });

  it('distinguishes context overflow from other invalid requests', () => {
    expect(
      mapHttpStatus(400, errorBody('This model maximum context length is 8192 tokens')).code,
    ).toBe('context_too_long');
    expect(mapHttpStatus(422, errorBody('Invalid field')).code).toBe('invalid_request');
  });

  it('falls back to provider errors for server failures', () => {
    const failure = mapHttpStatus(503, 'Service unavailable');
    expect(failure.code).toBe('provider_error');
    expect(failure.message).toContain('Service unavailable');
  });

  it('redacts exact API keys, Bearer headers, and sk- tokens in JSON error bodies', () => {
    const secret = 'custom-provider-key-xyz';
    const body = errorBody(
      `Invalid API key ${secret} (Authorization: Bearer tok_live_999, fallback sk-proj-12345678)`,
    );
    const error = mapHttpStatus(401, body, secret);
    expect(error.code).toBe('unauthorized');
    expect(error.message).toBe(
      'Invalid API key [redacted] (Authorization: Bearer [redacted], fallback [redacted])',
    );
    expect(error.message).not.toContain(secret);
    expect(error.message).not.toContain('tok_live_999');
    expect(error.message).not.toContain('sk-proj-12345678');
  });

  it('redacts secrets in plain-text error bodies and across truncation boundaries', () => {
    const secret = 'very-secret-boundary-key-12345';
    const plain = `Upstream rejected Authorization: Bearer ${secret} and sk-ant-abcdef12`;
    const error = mapHttpStatus(502, plain, secret);
    expect(error.code).toBe('provider_error');
    expect(error.message).not.toContain(secret);
    expect(error.message).not.toContain('sk-ant-abcdef12');
    expect(error.message).toContain('[redacted]');

    const padded = `${'x'.repeat(495)}${secret}`;
    const truncated = mapHttpStatus(500, padded, secret);
    expect(truncated.message).not.toContain('very-secret');
  });
});

describe('errorPayload', () => {
  it('redacts exact secrets, Bearer tokens, and sk- tokens from errors', () => {
    const secret = 'payload-secret-key';
    const err = new AiError(
      'unauthorized',
      `Denied ${secret} with Authorization: Bearer abc.def.ghi and sk-test-987654`,
      401,
    );
    const payload = errorPayload(err, secret);
    expect(payload.code).toBe('unauthorized');
    expect(payload.message).toBe(
      'Denied [redacted] with Authorization: Bearer [redacted] and [redacted]',
    );
  });

  it('redacts Bearer and sk- tokens even when no explicit secret is passed', () => {
    const payload = errorPayload(new Error('Failed: Bearer tok_12345 / sk-live-abcdef'));
    expect(payload.code).toBe('network');
    expect(payload.message).toBe('Failed: Bearer [redacted] / [redacted]');
  });
});

describe('client error redaction', () => {
  it('redacts config.apiKey from completeChat HTTP errors', async () => {
    const config = makeConfig({ apiKey: 'my-chat-secret-1234' });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        text: async () => errorBody(`Bad key: ${config.apiKey}`),
      } as unknown as Response),
    );

    await expect(
      completeChat(config, { messages: [{ role: 'user', content: 'hi' }], stream: false }),
    ).rejects.toMatchObject({
      code: 'unauthorized',
      message: 'Bad key: [redacted]',
    });
  });

  it('redacts config.apiKey from completeChat SSE stream errors', async () => {
    const config = makeConfig({ apiKey: 'my-stream-secret-5678' });
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({ error: { message: `Stream failed for ${config.apiKey} (sk-stream-9999)` } })}\n\n`,
          ),
        );
        controller.close();
      },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: { get: () => 'text/event-stream' },
        body: stream,
      } as unknown as Response),
    );

    await expect(
      completeChat(config, { messages: [{ role: 'user', content: 'hi' }], stream: true }),
    ).rejects.toMatchObject({
      code: 'provider_error',
      message: 'Stream failed for [redacted] ([redacted])',
    });
  });

  it('redacts config.apiKey from testProvider HTTP errors', async () => {
    const config = makeConfig({ apiKey: 'my-test-provider-key' });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 403,
        text: async () => `Forbidden for Authorization: Bearer ${config.apiKey}`,
      } as unknown as Response),
    );

    await expect(testProvider(config)).rejects.toMatchObject({
      code: 'forbidden',
      message: 'Forbidden for Authorization: Bearer [redacted]',
    });
  });
});
