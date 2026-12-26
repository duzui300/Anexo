import { isLocalProvider } from '@/ai/config';
import type { AiPreset, AiSettings } from '@/data/schema';
import type { MessageKey } from '@/i18n';
import { apiKeyHint, normalizeSecretOrigin, type ApiKeyStatus } from '@/platform/secrets';

export type AiForm = Pick<
  AiSettings,
  | 'preset'
  | 'baseUrl'
  | 'model'
  | 'utilityModel'
  | 'reasoningEffort'
  | 'thinkingBudget'
  | 'temperature'
  | 'maxOutputTokens'
  | 'stream'
  | 'keyStorage'
>;

export interface AiPresetConfig {
  value: AiPreset;
  labelKey: MessageKey;
  baseUrl: string;
  modelExample: string;
  utilityModelExample: string;
}

export const AI_PRESETS: readonly AiPresetConfig[] = [
  {
    value: 'openai',
    labelKey: 'options.presetOpenai',
    baseUrl: 'https://api.openai.com/v1',
    modelExample: 'gpt-5',
    utilityModelExample: 'gpt-5-mini',
  },
  {
    value: 'anthropic',
    labelKey: 'options.presetAnthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    modelExample: 'claude-sonnet-4-5',
    utilityModelExample: 'claude-haiku-4-5',
  },
  {
    value: 'openrouter',
    labelKey: 'options.presetOpenrouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    modelExample: 'openai/gpt-5',
    utilityModelExample: 'openai/gpt-5-mini',
  },
  {
    value: 'groq',
    labelKey: 'options.presetGroq',
    baseUrl: 'https://api.groq.com/openai/v1',
    modelExample: 'llama-3.3-70b-versatile',
    utilityModelExample: 'llama-3.1-8b-instant',
  },
  {
    value: 'ollama',
    labelKey: 'options.presetOllama',
    baseUrl: 'http://localhost:11434/v1',
    modelExample: 'llama3.2',
    utilityModelExample: 'llama3.2:3b',
  },
  {
    value: 'lmstudio',
    labelKey: 'options.presetLmstudio',
    baseUrl: 'http://localhost:1234/v1',
    modelExample: 'local-model',
    utilityModelExample: 'local-model',
  },
  {
    value: 'custom',
    labelKey: 'options.presetCustom',
    baseUrl: '',
    modelExample: 'gpt-5',
    utilityModelExample: 'gpt-5-mini',
  },
];

export function getPresetConfig(preset: AiPreset): AiPresetConfig {
  return AI_PRESETS.find((item) => item.value === preset) ?? AI_PRESETS[AI_PRESETS.length - 1]!;
}

export function toAiForm(ai: AiSettings): AiForm {
  return {
    preset: ai.preset,
    baseUrl: ai.baseUrl,
    model: ai.model,
    utilityModel: ai.utilityModel,
    reasoningEffort: ai.reasoningEffort,
    thinkingBudget: ai.thinkingBudget,
    temperature: ai.temperature,
    maxOutputTokens: ai.maxOutputTokens,
    stream: ai.stream,
    keyStorage: ai.keyStorage,
  };
}

export const NONE_API_KEY_STATUS: ApiKeyStatus = { state: 'none', origin: null };

export type AiMissingField = 'baseUrl' | 'model' | 'apiKey';

export type AiSaveStatus =
  { kind: 'idle' } | { kind: 'saved' } | { kind: 'incomplete'; missing: AiMissingField[] };

export interface ApiKeyFlags {
  formOrigin: string | null;
  hasKey: boolean;
  hasLegacyKey: boolean;
  hasOriginMismatch: boolean;
}

export function deriveApiKeyFlags(keyStatus: ApiKeyStatus, baseUrl: string): ApiKeyFlags {
  const formOrigin = normalizeSecretOrigin(baseUrl);
  const hasKey = Boolean(
    keyStatus.state === 'bound' && formOrigin && keyStatus.origin === formOrigin,
  );
  const hasLegacyKey = keyStatus.state === 'legacy';
  const hasOriginMismatch = Boolean(
    (keyStatus.state === 'bound' && keyStatus.origin !== formOrigin) ||
    keyStatus.state === 'mismatch',
  );
  return { formOrigin, hasKey, hasLegacyKey, hasOriginMismatch };
}

function boundStatus(origin: string | null): ApiKeyStatus {
  return origin ? { state: 'bound', origin } : NONE_API_KEY_STATUS;
}

export interface ApiKeyLookupInput {
  keyInput: string;
  targetOrigin: string | null;
  savedOrigin: string | null;
  hasKey: boolean;
  hasSavedDb: boolean;
}

export function needsExistingKeyLookup({
  keyInput,
  targetOrigin,
  savedOrigin,
  hasKey,
  hasSavedDb,
}: ApiKeyLookupInput): boolean {
  return !keyInput.trim() && savedOrigin === targetOrigin && hasKey && hasSavedDb;
}

export interface ApiKeySavePlanInput {
  keyInput: string;
  targetOrigin: string | null;
  savedOrigin: string | null;
  keyStatus: ApiKeyStatus;
  savedKeyHint: string | null;
  hasKey: boolean;
  hasSavedDb: boolean;
  targetStorage: AiSettings['keyStorage'];
  savedStorage: AiSettings['keyStorage'] | null;
  existingKey: string | null;
}

export interface ApiKeySavePlan {
  action: 'save-new' | 'migrate' | 'clear' | 'noop';
  apiKey?: string;
  hint: string | null;
  hasBoundKey: boolean;
  nextStatus: ApiKeyStatus;
  clearInput: boolean;
}

export function resolveApiKeySavePlan({
  keyInput,
  targetOrigin,
  savedOrigin,
  keyStatus,
  savedKeyHint,
  hasKey,
  hasSavedDb,
  targetStorage,
  savedStorage,
  existingKey,
}: ApiKeySavePlanInput): ApiKeySavePlan {
  const trimmedKey = keyInput.trim();
  const originChanged = savedOrigin !== targetOrigin;
  const hasStaleCredential = keyStatus.state !== 'none' || Boolean(savedKeyHint);

  if (trimmedKey) {
    return {
      action: 'save-new',
      apiKey: trimmedKey,
      hint: apiKeyHint(trimmedKey),
      hasBoundKey: true,
      nextStatus: boundStatus(targetOrigin),
      clearInput: true,
    };
  }

  if (originChanged) {
    return {
      action: hasStaleCredential ? 'clear' : 'noop',
      hint: null,
      hasBoundKey: false,
      nextStatus: NONE_API_KEY_STATUS,
      clearInput: false,
    };
  }

  if (hasKey && hasSavedDb) {
    if (existingKey) {
      return {
        action: savedStorage !== null && targetStorage !== savedStorage ? 'migrate' : 'noop',
        apiKey: existingKey,
        hint: apiKeyHint(existingKey),
        hasBoundKey: true,
        nextStatus: boundStatus(targetOrigin),
        clearInput: false,
      };
    }
    return {
      action: 'clear',
      hint: null,
      hasBoundKey: false,
      nextStatus: NONE_API_KEY_STATUS,
      clearInput: false,
    };
  }

  if (hasStaleCredential) {
    return {
      action: 'clear',
      hint: null,
      hasBoundKey: false,
      nextStatus: NONE_API_KEY_STATUS,
      clearInput: false,
    };
  }

  return {
    action: 'noop',
    hint: null,
    hasBoundKey: false,
    nextStatus: NONE_API_KEY_STATUS,
    clearInput: false,
  };
}

export function getMissingAiFields(
  form: Pick<AiForm, 'preset' | 'baseUrl' | 'model'>,
  hasBoundKey: boolean,
): AiMissingField[] {
  const missing: AiMissingField[] = [];
  if (!form.baseUrl.trim()) missing.push('baseUrl');
  if (!form.model.trim()) missing.push('model');
  if (!hasBoundKey && !isLocalProvider(form)) missing.push('apiKey');
  return missing;
}
