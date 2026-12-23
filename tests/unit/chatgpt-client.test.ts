// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getChatGptAccessToken, invalidateChatGptAccessToken } from '@/chatgpt/auth';
import { ChatGptApiError, chatGptFetch, chatGptJson } from '@/chatgpt/client';

vi.mock('@/chatgpt/auth', () => ({
  getChatGptAccessToken: vi.fn(),
  invalidateChatGptAccessToken: vi.fn(),
}));

const mockedGetToken = vi.mocked(getChatGptAccessToken);
const mockedInvalidateToken = vi.mocked(invalidateChatGptAccessToken);

function makeResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

describe('chatgpt HTTP client', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('location', { origin: 'https://chatgpt.com' });
  });

  afterEach(() => {
    document.head.querySelectorAll('base').forEach((el) => el.remove());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  describe('bearer header injection and chatGptJson', () => {
    it('injects Authorization bearer header, Accept header, and session fetch options', async () => {
      mockedGetToken.mockResolvedValueOnce('session-token-123');
      const response = makeResponse({ items: [1, 2] }, 200);
      const fetchMock = vi.fn().mockResolvedValueOnce(response);
      vi.stubGlobal('fetch', fetchMock);

      const result = await chatGptFetch('/conversations?offset=0');

      expect(result).toBe(response);
      expect(mockedGetToken).toHaveBeenCalledTimes(1);
      expect(mockedGetToken).toHaveBeenCalledWith(false);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toMatch(/\/backend-api\/conversations\?offset=0$/);
      expect(init.credentials).toBe('include');
      expect(init.redirect).toBe('error');
      expect(init.signal).toBeInstanceOf(AbortSignal);

      const headers = new Headers(init.headers);
      expect(headers.get('Authorization')).toBe('Bearer session-token-123');
      expect(headers.get('Accept')).toBe('application/json');
      expect(headers.has('Content-Type')).toBe(false);
    });

    it('omits Authorization header when no access token is available', async () => {
      mockedGetToken.mockResolvedValueOnce(null);
      const fetchMock = vi.fn().mockResolvedValueOnce(makeResponse({ ok: true }, 200));
      vi.stubGlobal('fetch', fetchMock);

      await chatGptFetch('/me');

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const headers = new Headers(init.headers);
      expect(headers.has('Authorization')).toBe(false);
      expect(headers.get('Accept')).toBe('application/json');
    });

    it('parses JSON response body via chatGptJson with bearer header injection', async () => {
      mockedGetToken.mockResolvedValueOnce('json-token');
      const payload = { id: 'conv-1', title: 'Test conversation' };
      const fetchMock = vi.fn().mockResolvedValueOnce(makeResponse(payload, 200));
      vi.stubGlobal('fetch', fetchMock);

      const data = await chatGptJson<typeof payload>('/conversation/conv-1');

      expect(data).toEqual(payload);
      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(new Headers(init.headers).get('Authorization')).toBe('Bearer json-token');
    });
  });

  describe('Content-Type header defaults', () => {
    it('sets Content-Type to application/json when a request body is provided without one', async () => {
      mockedGetToken.mockResolvedValueOnce('token-1');
      const fetchMock = vi.fn().mockResolvedValueOnce(makeResponse({ success: true }, 200));
      vi.stubGlobal('fetch', fetchMock);

      await chatGptFetch('/conversation/conv-1', {
        method: 'PATCH',
        body: JSON.stringify({ title: 'Renamed' }),
      });

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const headers = new Headers(init.headers);
      expect(headers.get('Content-Type')).toBe('application/json');
    });

    it('preserves caller-provided Content-Type header when body is present', async () => {
      mockedGetToken.mockResolvedValueOnce('token-1');
      const fetchMock = vi.fn().mockResolvedValueOnce(makeResponse({ ok: true }, 200));
      vi.stubGlobal('fetch', fetchMock);

      await chatGptFetch('/upload', {
        method: 'POST',
        headers: { 'content-type': 'text/plain; charset=utf-8' },
        body: 'raw-payload',
      });

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const headers = new Headers(init.headers);
      expect(headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
    });
  });

  describe('401 retry with token invalidation and forced refresh', () => {
    it('invalidates the stale token, forces refresh, and retries once on 401', async () => {
      mockedGetToken.mockResolvedValueOnce('stale-token').mockResolvedValueOnce('fresh-token');
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(makeResponse({ detail: 'expired' }, 401))
        .mockResolvedValueOnce(makeResponse({ items: ['ok'] }, 200));
      vi.stubGlobal('fetch', fetchMock);

      const data = await chatGptJson<{ items: string[] }>('/conversations');

      expect(data).toEqual({ items: ['ok'] });
      expect(mockedInvalidateToken).toHaveBeenCalledTimes(1);
      expect(mockedInvalidateToken).toHaveBeenCalledWith('stale-token');
      expect(mockedGetToken).toHaveBeenNthCalledWith(1, false);
      expect(mockedGetToken).toHaveBeenNthCalledWith(2, true);
      expect(fetchMock).toHaveBeenCalledTimes(2);

      const [, firstInit] = fetchMock.mock.calls[0] as [string, RequestInit];
      const [, secondInit] = fetchMock.mock.calls[1] as [string, RequestInit];
      expect(new Headers(firstInit.headers).get('Authorization')).toBe('Bearer stale-token');
      expect(new Headers(secondInit.headers).get('Authorization')).toBe('Bearer fresh-token');
    });

    it('retries only once and throws ChatGptApiError(401) if the retry also returns 401', async () => {
      mockedGetToken.mockResolvedValueOnce('stale-token').mockResolvedValueOnce('still-bad-token');
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(makeResponse({}, 401))
        .mockResolvedValueOnce(makeResponse({}, 401));
      vi.stubGlobal('fetch', fetchMock);

      await expect(chatGptFetch('/conversations')).rejects.toSatisfy((error: unknown) => {
        expect(error).toBeInstanceOf(ChatGptApiError);
        const apiError = error as ChatGptApiError;
        expect(apiError.status).toBe(401);
        expect(apiError.name).toBe('ChatGptApiError');
        expect(apiError.message).toBe('ChatGPT request failed (401)');
        return true;
      });

      expect(mockedInvalidateToken).toHaveBeenCalledTimes(2);
      expect(mockedInvalidateToken).toHaveBeenNthCalledWith(1, 'stale-token');
      expect(mockedInvalidateToken).toHaveBeenNthCalledWith(2, 'still-bad-token');
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });

  describe('non-OK ChatGptApiError status propagation', () => {
    it.each([403, 404, 429, 500])(
      'throws ChatGptApiError with status %i without retrying',
      async (status) => {
        mockedGetToken.mockResolvedValueOnce('valid-token');
        const fetchMock = vi.fn().mockResolvedValueOnce(makeResponse({ error: 'fail' }, status));
        vi.stubGlobal('fetch', fetchMock);

        let caught: unknown;
        try {
          await chatGptFetch('/conversations');
        } catch (error) {
          caught = error;
        }

        expect(caught).toBeInstanceOf(ChatGptApiError);
        expect(caught).toBeInstanceOf(Error);
        const apiError = caught as ChatGptApiError;
        expect(apiError.name).toBe('ChatGptApiError');
        expect(apiError.status).toBe(status);
        expect(apiError.message).toBe(`ChatGPT request failed (${status})`);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(mockedInvalidateToken).not.toHaveBeenCalled();
      },
    );

    it('propagates ChatGptApiError from chatGptJson', async () => {
      mockedGetToken.mockResolvedValueOnce('valid-token');
      const fetchMock = vi.fn().mockResolvedValueOnce(makeResponse({}, 503));
      vi.stubGlobal('fetch', fetchMock);

      await expect(chatGptJson('/conversations')).rejects.toMatchObject({
        name: 'ChatGptApiError',
        status: 503,
        message: 'ChatGPT request failed (503)',
      });
    });
  });

  describe('AbortSignal and timeout handling', () => {
    it('rejects immediately with AbortError for a pre-aborted AbortSignal without fetching', async () => {
      const controller = new AbortController();
      controller.abort();
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);

      let caught: unknown;
      try {
        await chatGptFetch('/conversations', {}, { signal: controller.signal });
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeInstanceOf(DOMException);
      expect((caught as DOMException).name).toBe('AbortError');
      expect(mockedGetToken).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('forwards mid-flight AbortSignal cancellation to the underlying fetch signal', async () => {
      mockedGetToken.mockResolvedValueOnce('valid-token');
      const externalController = new AbortController();
      let capturedSignal: AbortSignal | null | undefined;
      const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
        capturedSignal = init?.signal;
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted.', 'AbortError'));
          });
        });
      });
      vi.stubGlobal('fetch', fetchMock);

      const request = chatGptFetch('/conversations', {}, { signal: externalController.signal });
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

      expect(capturedSignal?.aborted).toBe(false);
      externalController.abort();

      await expect(request).rejects.toMatchObject({ name: 'AbortError' });
      expect(capturedSignal?.aborted).toBe(true);
    });

    it('aborts the request when timeoutMs elapses', async () => {
      vi.useFakeTimers();
      mockedGetToken.mockResolvedValueOnce('valid-token');
      const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Timed out', 'AbortError'));
          });
        });
      });
      vi.stubGlobal('fetch', fetchMock);

      const request = chatGptFetch('/conversations', {}, { timeoutMs: 250 });
      const rejection = expect(request).rejects.toMatchObject({ name: 'AbortError' });
      await vi.advanceTimersByTimeAsync(250);
      await rejection;
    });

    it('throws AbortError without calling fetch if aborted while resolving access token', async () => {
      let resolveToken!: (token: string | null) => void;
      mockedGetToken.mockImplementationOnce(
        () =>
          new Promise<string | null>((resolve) => {
            resolveToken = resolve;
          }),
      );
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);

      const controller = new AbortController();
      const request = chatGptFetch('/conversations', {}, { signal: controller.signal });
      controller.abort();
      resolveToken('late-token');

      await expect(request).rejects.toMatchObject({ name: 'AbortError' });
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('origin and path hardening', () => {
    it('resolves backend URLs from allowlisted location.origin and ignores mutated document.baseURI', async () => {
      vi.stubGlobal('location', { origin: 'https://chat.openai.com' });
      const base = document.createElement('base');
      base.href = 'https://evil.example/phish/';
      document.head.appendChild(base);

      mockedGetToken.mockResolvedValueOnce('token-1');
      const fetchMock = vi.fn().mockResolvedValueOnce(makeResponse({ ok: true }, 200));
      vi.stubGlobal('fetch', fetchMock);

      await chatGptFetch('/conversations?offset=0');

      const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('https://chat.openai.com/backend-api/conversations?offset=0');
    });

    it('rejects non-allowlisted origins without fetching or requesting a token', async () => {
      vi.stubGlobal('location', { origin: 'https://evil.example' });
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);

      await expect(chatGptFetch('/conversations')).rejects.toThrow(/Disallowed ChatGPT origin/);
      expect(mockedGetToken).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it.each([
      'conversations',
      '//evil.example/steal',
      '/../api/auth/session',
      '/conversations/../secret',
      '/%2e%2e/api/auth/session',
      '/\\evil.example/steal',
    ])('rejects invalid path %s without fetching or requesting a token', async (invalidPath) => {
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);

      await expect(chatGptFetch(invalidPath)).rejects.toThrow(/Invalid ChatGPT API path/);
      expect(mockedGetToken).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });
});
