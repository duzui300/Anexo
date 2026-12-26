import { describe, expect, it } from 'vitest';
import { createDefaultDb } from '@/data/defaults';
import type { AiPreset } from '@/data/schema';
import {
  AI_PRESETS,
  deriveApiKeyFlags,
  getMissingAiFields,
  getPresetConfig,
  needsExistingKeyLookup,
  NONE_API_KEY_STATUS,
  resolveApiKeySavePlan,
  toAiForm,
} from '@/features/options/ai-key-binding';

describe('ai-key-binding', () => {
  it('resolves preset config and falls back to custom for unknown presets', () => {
    expect(getPresetConfig('openai').modelExample).toBe('gpt-5');
    expect(getPresetConfig('anthropic').modelExample).toBe('claude-sonnet-4-5');
    expect(getPresetConfig('ollama').baseUrl).toBe('http://localhost:11434/v1');
    expect(getPresetConfig('unknown' as AiPreset)).toEqual(AI_PRESETS[AI_PRESETS.length - 1]);
  });

  it('converts AiSettings to AiForm fields', () => {
    const db = createDefaultDb(1000);
    const form = toAiForm(db.settings.ai);
    expect(form).toEqual({
      preset: db.settings.ai.preset,
      baseUrl: db.settings.ai.baseUrl,
      model: db.settings.ai.model,
      utilityModel: db.settings.ai.utilityModel,
      reasoningEffort: db.settings.ai.reasoningEffort,
      thinkingBudget: db.settings.ai.thinkingBudget,
      temperature: db.settings.ai.temperature,
      maxOutputTokens: db.settings.ai.maxOutputTokens,
      stream: db.settings.ai.stream,
      keyStorage: db.settings.ai.keyStorage,
    });
  });

  it('derives key flags across bound, mismatched, legacy, and empty states', () => {
    expect(
      deriveApiKeyFlags(
        { state: 'bound', origin: 'https://api.openai.com' },
        'https://api.openai.com/v1',
      ),
    ).toEqual({
      formOrigin: 'https://api.openai.com',
      hasKey: true,
      hasLegacyKey: false,
      hasOriginMismatch: false,
    });

    expect(
      deriveApiKeyFlags(
        { state: 'bound', origin: 'https://api.openai.com' },
        'https://openrouter.ai/api/v1',
      ),
    ).toEqual({
      formOrigin: 'https://openrouter.ai',
      hasKey: false,
      hasLegacyKey: false,
      hasOriginMismatch: true,
    });

    expect(
      deriveApiKeyFlags(
        { state: 'mismatch', origin: 'https://api.openai.com' },
        'https://api.openai.com/v1',
      ),
    ).toEqual({
      formOrigin: 'https://api.openai.com',
      hasKey: false,
      hasLegacyKey: false,
      hasOriginMismatch: true,
    });

    expect(
      deriveApiKeyFlags({ state: 'legacy', origin: null }, 'https://api.openai.com/v1'),
    ).toEqual({
      formOrigin: 'https://api.openai.com',
      hasKey: false,
      hasLegacyKey: true,
      hasOriginMismatch: false,
    });

    expect(deriveApiKeyFlags(NONE_API_KEY_STATUS, '')).toEqual({
      formOrigin: null,
      hasKey: false,
      hasLegacyKey: false,
      hasOriginMismatch: false,
    });
  });

  it('determines when existing key lookup is needed', () => {
    expect(
      needsExistingKeyLookup({
        keyInput: '',
        targetOrigin: 'https://api.openai.com',
        savedOrigin: 'https://api.openai.com',
        hasKey: true,
        hasSavedDb: true,
      }),
    ).toBe(true);

    expect(
      needsExistingKeyLookup({
        keyInput: 'sk-new',
        targetOrigin: 'https://api.openai.com',
        savedOrigin: 'https://api.openai.com',
        hasKey: true,
        hasSavedDb: true,
      }),
    ).toBe(false);

    expect(
      needsExistingKeyLookup({
        keyInput: '',
        targetOrigin: 'https://openrouter.ai',
        savedOrigin: 'https://api.openai.com',
        hasKey: true,
        hasSavedDb: true,
      }),
    ).toBe(false);
  });

  it('plans save-new when user enters a new API key (with and without target origin)', () => {
    expect(
      resolveApiKeySavePlan({
        keyInput: '  sk-fresh-1234  ',
        targetOrigin: 'https://api.openai.com',
        savedOrigin: 'https://api.openai.com',
        keyStatus: NONE_API_KEY_STATUS,
        savedKeyHint: null,
        hasKey: false,
        hasSavedDb: true,
        targetStorage: 'device',
        savedStorage: 'device',
        existingKey: null,
      }),
    ).toEqual({
      action: 'save-new',
      apiKey: 'sk-fresh-1234',
      hint: '1234',
      hasBoundKey: true,
      nextStatus: { state: 'bound', origin: 'https://api.openai.com' },
      clearInput: true,
    });

    expect(
      resolveApiKeySavePlan({
        keyInput: 'sk-fresh-1234',
        targetOrigin: null,
        savedOrigin: null,
        keyStatus: NONE_API_KEY_STATUS,
        savedKeyHint: null,
        hasKey: false,
        hasSavedDb: true,
        targetStorage: 'device',
        savedStorage: 'device',
        existingKey: null,
      }).nextStatus,
    ).toEqual(NONE_API_KEY_STATUS);
  });

  it('plans clear or noop when origin changes without a new key', () => {
    expect(
      resolveApiKeySavePlan({
        keyInput: '',
        targetOrigin: 'https://openrouter.ai',
        savedOrigin: 'https://api.openai.com',
        keyStatus: { state: 'bound', origin: 'https://api.openai.com' },
        savedKeyHint: '9999',
        hasKey: false,
        hasSavedDb: true,
        targetStorage: 'device',
        savedStorage: 'device',
        existingKey: null,
      }),
    ).toEqual({
      action: 'clear',
      hint: null,
      hasBoundKey: false,
      nextStatus: NONE_API_KEY_STATUS,
      clearInput: false,
    });

    expect(
      resolveApiKeySavePlan({
        keyInput: '',
        targetOrigin: 'https://openrouter.ai',
        savedOrigin: 'https://api.openai.com',
        keyStatus: NONE_API_KEY_STATUS,
        savedKeyHint: null,
        hasKey: false,
        hasSavedDb: true,
        targetStorage: 'device',
        savedStorage: 'device',
        existingKey: null,
      }),
    ).toEqual({
      action: 'noop',
      hint: null,
      hasBoundKey: false,
      nextStatus: NONE_API_KEY_STATUS,
      clearInput: false,
    });
  });

  it('plans keep, migrate, and missing-key fallback on same origin', () => {
    // Keep in same storage
    expect(
      resolveApiKeySavePlan({
        keyInput: '',
        targetOrigin: 'https://api.openai.com',
        savedOrigin: 'https://api.openai.com',
        keyStatus: { state: 'bound', origin: 'https://api.openai.com' },
        savedKeyHint: '9999',
        hasKey: true,
        hasSavedDb: true,
        targetStorage: 'device',
        savedStorage: 'device',
        existingKey: 'sk-openai-9999',
      }),
    ).toEqual({
      action: 'noop',
      apiKey: 'sk-openai-9999',
      hint: '9999',
      hasBoundKey: true,
      nextStatus: { state: 'bound', origin: 'https://api.openai.com' },
      clearInput: false,
    });

    // Migrate to different storage
    expect(
      resolveApiKeySavePlan({
        keyInput: '',
        targetOrigin: 'https://api.openai.com',
        savedOrigin: 'https://api.openai.com',
        keyStatus: { state: 'bound', origin: 'https://api.openai.com' },
        savedKeyHint: '9999',
        hasKey: true,
        hasSavedDb: true,
        targetStorage: 'session',
        savedStorage: 'device',
        existingKey: 'sk-openai-9999',
      }),
    ).toEqual({
      action: 'migrate',
      apiKey: 'sk-openai-9999',
      hint: '9999',
      hasBoundKey: true,
      nextStatus: { state: 'bound', origin: 'https://api.openai.com' },
      clearInput: false,
    });

    // Missing existing key fallback clears stale binding
    expect(
      resolveApiKeySavePlan({
        keyInput: '',
        targetOrigin: 'https://api.openai.com',
        savedOrigin: 'https://api.openai.com',
        keyStatus: { state: 'bound', origin: 'https://api.openai.com' },
        savedKeyHint: '9999',
        hasKey: true,
        hasSavedDb: true,
        targetStorage: 'device',
        savedStorage: 'device',
        existingKey: null,
      }),
    ).toEqual({
      action: 'clear',
      hint: null,
      hasBoundKey: false,
      nextStatus: NONE_API_KEY_STATUS,
      clearInput: false,
    });
  });

  it('plans clear for legacy/mismatch keys and noop when clean', () => {
    expect(
      resolveApiKeySavePlan({
        keyInput: '',
        targetOrigin: 'https://api.openai.com',
        savedOrigin: 'https://api.openai.com',
        keyStatus: { state: 'legacy', origin: null },
        savedKeyHint: '9999',
        hasKey: false,
        hasSavedDb: true,
        targetStorage: 'device',
        savedStorage: 'device',
        existingKey: null,
      }),
    ).toEqual({
      action: 'clear',
      hint: null,
      hasBoundKey: false,
      nextStatus: NONE_API_KEY_STATUS,
      clearInput: false,
    });

    expect(
      resolveApiKeySavePlan({
        keyInput: '',
        targetOrigin: 'https://api.openai.com',
        savedOrigin: 'https://api.openai.com',
        keyStatus: NONE_API_KEY_STATUS,
        savedKeyHint: null,
        hasKey: false,
        hasSavedDb: true,
        targetStorage: 'device',
        savedStorage: 'device',
        existingKey: null,
      }),
    ).toEqual({
      action: 'noop',
      hint: null,
      hasBoundKey: false,
      nextStatus: NONE_API_KEY_STATUS,
      clearInput: false,
    });
  });

  it('computes missing required AI fields for hosted and local providers', () => {
    expect(getMissingAiFields({ preset: 'openai', baseUrl: '', model: '' }, false)).toEqual([
      'baseUrl',
      'model',
      'apiKey',
    ]);

    expect(
      getMissingAiFields(
        { preset: 'openai', baseUrl: 'https://api.openai.com/v1', model: '   ' },
        true,
      ),
    ).toEqual(['model']);

    expect(
      getMissingAiFields(
        { preset: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-5' },
        true,
      ),
    ).toEqual([]);

    expect(
      getMissingAiFields(
        { preset: 'ollama', baseUrl: 'http://localhost:11434/v1', model: 'llama3.2' },
        false,
      ),
    ).toEqual([]);

    expect(
      getMissingAiFields(
        { preset: 'lmstudio', baseUrl: 'http://localhost:1234/v1', model: 'local-model' },
        false,
      ),
    ).toEqual([]);

    expect(
      getMissingAiFields(
        { preset: 'custom', baseUrl: 'http://127.0.0.1:8080/v1', model: 'local-model' },
        false,
      ),
    ).toEqual([]);
  });
});
