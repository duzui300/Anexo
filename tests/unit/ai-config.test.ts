import { describe, expect, it } from 'vitest';
import { createDefaultDb } from '../../src/data/defaults';
import {
  baseUrlPath,
  buildProviderConfig,
  chatCompletionsUrl,
  normalizeBaseUrl,
  permissionPattern,
  providerOrigin,
} from '../../src/ai/config';

describe('normalizeBaseUrl', () => {
  it('accepts HTTPS providers and trims trailing slashes', () => {
    expect(baseUrlPath('https://api.openai.com/v1/')).toBe('https://api.openai.com/v1');
  });

  it('accepts HTTP only for local hosts', () => {
    expect(normalizeBaseUrl('http://127.0.0.1:11435/v1').port).toBe('11435');
    expect(normalizeBaseUrl('http://localhost:11434/v1').hostname).toBe('localhost');
    expect(() => normalizeBaseUrl('http://example.com/v1')).toThrow(/HTTPS/);
  });

  it('rejects credentials', () => {
    expect(() => normalizeBaseUrl('https://user:pass@example.com/v1')).toThrow(/credentials/);
  });
});

describe('provider URLs', () => {
  it('builds chat completion URLs with and without a path', () => {
    expect(chatCompletionsUrl('http://127.0.0.1:11435/v1')).toBe(
      'http://127.0.0.1:11435/v1/chat/completions',
    );
    expect(chatCompletionsUrl('https://api.openai.com')).toBe(
      'https://api.openai.com/chat/completions',
    );
  });

  it('uses host-only permission patterns because match patterns cannot contain ports', () => {
    expect(permissionPattern('http://127.0.0.1:11435/v1')).toBe('http://127.0.0.1/*');
    expect(permissionPattern('https://api.openai.com/v1')).toBe('https://api.openai.com/*');
  });

  it('normalizes provider origins consistently', () => {
    expect(providerOrigin('https://API.OPENAI.COM:443/v1/')).toBe('https://api.openai.com');
    expect(providerOrigin('http://localhost:11434/v1')).toBe('http://localhost:11434');
  });
});

describe('buildProviderConfig origin binding and local auth suppression', () => {
  it('suppresses apiKey on local providers unless explicitly bound to that local origin', () => {
    const db = createDefaultDb(1000);
    const ollamaAi = {
      ...db.settings.ai,
      preset: 'ollama' as const,
      baseUrl: 'http://localhost:11434/v1',
      model: 'llama3',
    };

    expect(buildProviderConfig(ollamaAi, 'sk-openai-key')).toMatchObject({
      apiKey: '',
      apiKeyOrigin: null,
    });
    expect(buildProviderConfig(ollamaAi, 'sk-openai-key', 'https://api.openai.com')).toMatchObject({
      apiKey: '',
      apiKeyOrigin: null,
    });
    expect(buildProviderConfig(ollamaAi, 'local-token', 'http://localhost:11434')).toMatchObject({
      apiKey: 'local-token',
      apiKeyOrigin: 'http://localhost:11434',
    });
  });

  it('fails closed for cloud providers when apiKey is missing or bound to a different origin', () => {
    const db = createDefaultDb(1000);
    const openrouterAi = {
      ...db.settings.ai,
      preset: 'openrouter' as const,
      baseUrl: 'https://openrouter.ai/api/v1',
      model: 'openai/gpt-5',
    };

    expect(() => buildProviderConfig(openrouterAi, '', null)).toThrow(/Add an API key/);
    expect(() =>
      buildProviderConfig(openrouterAi, 'sk-openai-key', 'https://api.openai.com'),
    ).toThrow(/Add an API key/);
    expect(buildProviderConfig(openrouterAi, 'sk-or-key', 'https://openrouter.ai')).toMatchObject({
      apiKey: 'sk-or-key',
      apiKeyOrigin: 'https://openrouter.ai',
    });
  });
});
