// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildChatGptBackendUrl,
  buildChatGptSessionUrl,
  buildConversationPath,
  buildConversationUrl,
  getChatGptOrigin,
  isAllowedChatGptOrigin,
} from '@/chatgpt/origin';

function stubOrigin(origin: string): void {
  vi.stubGlobal('location', { origin });
}

describe('chatgpt origin and path validation', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    document.head.querySelectorAll('base').forEach((el) => el.remove());
  });

  describe('origin allowlist', () => {
    it.each(['https://chatgpt.com', 'https://chat.openai.com'])(
      'allows production origin %s',
      (origin) => {
        expect(isAllowedChatGptOrigin(origin)).toBe(true);
        stubOrigin(origin);
        expect(getChatGptOrigin()).toBe(origin);
        expect(buildChatGptSessionUrl()).toBe(`${origin}/api/auth/session`);
      },
    );

    it.each([
      'http://chatgpt.com',
      'https://evil.example',
      'https://chatgpt.com.evil.example',
      'http://localhost:3000',
      'http://localhost:4173',
      'http://127.0.0.1:4173',
      'null',
      '',
    ])('rejects disallowed origin %s when __ANEXO_E2E__ is absent or false', (origin) => {
      expect(isAllowedChatGptOrigin(origin)).toBe(false);
      stubOrigin(origin);
      expect(() => getChatGptOrigin()).toThrow(/Disallowed ChatGPT origin/);
      expect(() => buildChatGptSessionUrl()).toThrow(/Disallowed ChatGPT origin/);
      expect(() => buildChatGptBackendUrl('/conversations')).toThrow(/Disallowed ChatGPT origin/);
    });

    it('allows E2E localhost origins only when __ANEXO_E2E__ is true', () => {
      vi.stubGlobal('__ANEXO_E2E__', true);
      expect(isAllowedChatGptOrigin('http://localhost:4173')).toBe(true);
      expect(isAllowedChatGptOrigin('http://127.0.0.1:4173')).toBe(true);
      expect(isAllowedChatGptOrigin('http://localhost:3000')).toBe(false);
      expect(isAllowedChatGptOrigin('https://evil.example')).toBe(false);

      stubOrigin('http://127.0.0.1:4173');
      expect(buildChatGptSessionUrl()).toBe('http://127.0.0.1:4173/api/auth/session');
      expect(buildChatGptBackendUrl('/conversations')).toBe(
        'http://127.0.0.1:4173/backend-api/conversations',
      );
    });

    it('ignores mutated document.baseURI when building absolute URLs', () => {
      stubOrigin('https://chatgpt.com');
      const base = document.createElement('base');
      base.href = 'https://evil.example/phish/';
      document.head.appendChild(base);

      expect(document.baseURI).toBe('https://evil.example/phish/');
      expect(buildChatGptSessionUrl()).toBe('https://chatgpt.com/api/auth/session');
      expect(buildChatGptBackendUrl('/conversations?offset=0')).toBe(
        'https://chatgpt.com/backend-api/conversations?offset=0',
      );
    });
  });

  describe('backend path validation', () => {
    it('builds absolute backend-api URLs for valid paths and preserves query params', () => {
      stubOrigin('https://chatgpt.com');
      expect(buildChatGptBackendUrl('/conversations?offset=0&limit=20')).toBe(
        'https://chatgpt.com/backend-api/conversations?offset=0&limit=20',
      );
      expect(buildChatGptBackendUrl('/conversation/id/conv-123')).toBe(
        'https://chatgpt.com/backend-api/conversation/id/conv-123',
      );
      expect(buildChatGptBackendUrl('/conversations/search?query=..')).toBe(
        'https://chatgpt.com/backend-api/conversations/search?query=..',
      );
    });

    it.each([
      '',
      'conversations',
      'https://evil.example/steal',
      '//evil.example/steal',
      '//chatgpt.com/api/auth/session',
      '/../api/auth/session',
      '/conversations/../secret',
      '/./conversations',
      '/%2e%2e/api/auth/session',
      '/%2E%2E/api/auth/session',
      '/conversations/%2e/foo',
      '/\\evil.example/steal',
      '/conversations\\..\\secret',
      '/%E0%A4%A',
    ])('rejects unsafe path %s', (path) => {
      stubOrigin('https://chatgpt.com');
      expect(() => buildChatGptBackendUrl(path)).toThrow(/Invalid ChatGPT API path/);
    });
  });

  describe('conversation path and URL builders', () => {
    it('builds validated encoded /c/ paths and origin URLs for legitimate IDs', () => {
      stubOrigin('https://chatgpt.com');
      expect(buildConversationPath('67a1b2c3-d4e5-4f67-89ab-cdef01234567')).toBe(
        '/c/67a1b2c3-d4e5-4f67-89ab-cdef01234567',
      );
      expect(buildConversationPath('conv_123')).toBe('/c/conv_123');
      expect(buildConversationPath('local-chatgpt:e74d477d-0c25-49d6-9809-4907a11171a4')).toBe(
        '/c/local-chatgpt%3Ae74d477d-0c25-49d6-9809-4907a11171a4',
      );

      expect(buildConversationUrl('conv-123')).toBe('https://chatgpt.com/c/conv-123');
      expect(buildConversationUrl('local-chatgpt:abc-123')).toBe(
        'https://chatgpt.com/c/local-chatgpt%3Aabc-123',
      );

      stubOrigin('https://chat.openai.com');
      expect(buildConversationUrl('conv-123')).toBe('https://chat.openai.com/c/conv-123');
    });

    it('rejects disallowed origins and ignores mutated document.baseURI in buildConversationUrl', () => {
      stubOrigin('https://evil.example');
      expect(() => buildConversationUrl('conv-123')).toThrow(/Disallowed ChatGPT origin/);

      stubOrigin('https://chatgpt.com');
      const base = document.createElement('base');
      base.href = 'https://evil.example/phish/';
      document.head.appendChild(base);

      expect(buildConversationPath('conv-123')).toBe('/c/conv-123');
      expect(buildConversationUrl('conv-123')).toBe('https://chatgpt.com/c/conv-123');
    });

    it.each([
      '',
      '.',
      '..',
      '../auth/logout',
      '/api/auth/session',
      'conv/sub',
      'conv\\sub',
      '%2e%2e',
      '%2E%2E',
      'conv%2fsub',
      'conv%252fsub',
      'conv%5csub',
      'conv?foo=1',
      'conv#bar',
      'conv%3ffoo=1',
      'conv%23bar',
      'conv with space',
      'conv\twith\ttab',
      'conv\u0000null',
      '__proto__',
      'constructor',
      'prototype',
      '%E0%A4%A',
      'a'.repeat(129),
    ])('rejects unsafe conversation ID %j', (badId) => {
      stubOrigin('https://chatgpt.com');
      expect(() => buildConversationPath(badId)).toThrow(/Invalid conversation ID/);
      expect(() => buildConversationUrl(badId)).toThrow(/Invalid conversation ID/);
    });
  });
});
