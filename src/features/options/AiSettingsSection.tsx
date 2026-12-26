import { KeyRound } from 'lucide-react';
import type { AiPreset, AiSettings, ReasoningEffort } from '@/data/schema';
import { t, type MessageKey } from '@/i18n';
import { getActiveOptionalHostOrigin } from '@/platform/permissions';
import { Toggle } from '@/ui/primitives/Toggle';
import { AI_PRESETS, getPresetConfig, type AiMissingField } from './ai-key-binding';
import { HostPermissionsSection } from './HostPermissionsSection';
import type { AiSettingsFormController } from './useAiSettingsForm';

const MISSING_FIELD_KEYS: Record<AiMissingField, MessageKey> = {
  baseUrl: 'options.missingBaseUrl',
  model: 'options.missingModel',
  apiKey: 'options.missingApiKey',
};

export interface AiSettingsSectionProps {
  ai: AiSettingsFormController;
  savedAi: AiSettings | undefined;
}

export function AiSettingsSection({ ai, savedAi }: AiSettingsSectionProps) {
  const {
    form,
    saveStatus,
    keyInput,
    hasKey,
    hasLegacyKey,
    hasOriginMismatch,
    testing,
    testResult,
    testError,
    grantedOrigins,
    revokingOrigin,
    revokingAll,
    updateForm,
    onKeyInputChange,
    onSave,
    onTest,
    onClearKey,
    onRevokeOrigin,
    onRevokeAllOrigins,
  } = ai;

  const aiEnabled = Boolean(savedAi?.enabled);
  const activePreset = form ? getPresetConfig(form.preset) : AI_PRESETS[0]!;
  const missingFieldsText =
    saveStatus.kind === 'incomplete'
      ? saveStatus.missing
          .map((field) => t(MISSING_FIELD_KEYS[field]))
          .join(t('options.missingFieldsSeparator'))
      : '';

  return (
    <section id="ax-options-ai" className="ax-card ax-options__card">
      <div
        className="ax-inline"
        style={{ justifyContent: 'space-between', flexWrap: 'wrap', marginBottom: 8 }}
      >
        <h2 className="ax-inline" style={{ margin: 0 }}>
          <KeyRound size={16} />
          {t('options.aiTitle')}
        </h2>
        <span className="ax-badge" data-ai-ready={aiEnabled ? 'true' : 'false'}>
          {aiEnabled ? t('settings.aiReady') : t('settings.aiNotConfigured')}
        </span>
      </div>
      <p>{t('options.aiDesc')}</p>

      {form ? (
        <div className="ax-options__form">
          <label className="ax-options__field">
            <span>{t('options.preset')}</span>
            <select
              className="ax-select"
              value={form.preset}
              onChange={(event) => {
                const preset = event.target.value as AiPreset;
                const match = AI_PRESETS.find((item) => item.value === preset);
                updateForm({
                  preset,
                  baseUrl: match && match.baseUrl ? match.baseUrl : form.baseUrl,
                });
              }}
            >
              {AI_PRESETS.map((preset) => (
                <option key={preset.value} value={preset.value}>
                  {t(preset.labelKey)}
                </option>
              ))}
            </select>
          </label>

          <label className="ax-options__field">
            <span>{t('options.baseUrl')}</span>
            <input
              className="ax-input"
              value={form.baseUrl}
              onChange={(event) => updateForm({ baseUrl: event.target.value })}
              placeholder={activePreset.baseUrl || 'https://api.openai.com/v1'}
            />
          </label>

          <label className="ax-options__field">
            <span>{t('options.model')}</span>
            <input
              className="ax-input"
              value={form.model}
              onChange={(event) => updateForm({ model: event.target.value })}
              placeholder={t('options.modelPlaceholder', { example: activePreset.modelExample })}
            />
          </label>

          <label className="ax-options__field">
            <span>{t('options.utilityModel')}</span>
            <input
              className="ax-input"
              value={form.utilityModel}
              onChange={(event) => updateForm({ utilityModel: event.target.value })}
              placeholder={t('options.modelPlaceholder', {
                example: activePreset.utilityModelExample,
              })}
            />
          </label>

          <label className="ax-options__field ax-options__field--half">
            <span>{t('options.reasoningEffort')}</span>
            <select
              className="ax-select"
              value={form.reasoningEffort}
              onChange={(event) =>
                updateForm({ reasoningEffort: event.target.value as ReasoningEffort })
              }
            >
              <option value="default">{t('options.reasoningDefault')}</option>
              <option value="none">{t('options.reasoningNone')}</option>
              <option value="low">{t('options.reasoningLow')}</option>
              <option value="medium">{t('options.reasoningMedium')}</option>
              <option value="high">{t('options.reasoningHigh')}</option>
              <option value="max">{t('options.reasoningMax')}</option>
            </select>
          </label>

          <label className="ax-options__field ax-options__field--half">
            <span>{t('options.thinkingBudget')}</span>
            <input
              className="ax-input"
              type="number"
              min={0}
              max={100_000}
              step={256}
              value={form.thinkingBudget}
              onChange={(event) =>
                updateForm({
                  thinkingBudget: Math.max(0, Math.min(100_000, Number(event.target.value) || 0)),
                })
              }
            />
            <small className="ax-options__hint">{t('options.thinkingBudgetHint')}</small>
          </label>

          <label className="ax-options__field ax-options__field--full">
            <span>{t('options.apiKey')}</span>
            <div className="ax-inline ax-options__key-row">
              <input
                className="ax-input"
                type="password"
                value={keyInput}
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => onKeyInputChange(event.target.value)}
                placeholder={hasKey ? t('options.apiKeyStored') : t('options.apiKeyHint')}
              />
              {hasKey || hasLegacyKey ? (
                <button type="button" className="ax-btn" onClick={() => void onClearKey()}>
                  {t('options.clearKey')}
                </button>
              ) : null}
            </div>
            <small className="ax-options__hint">
              {hasKey && savedAi?.keyHint
                ? t('options.apiKeyHintSaved', { hint: savedAi.keyHint })
                : hasLegacyKey
                  ? t('options.apiKeyLegacy')
                  : hasOriginMismatch
                    ? t('options.apiKeyOriginChanged')
                    : t('options.apiKeyHint')}
            </small>
          </label>

          <label className="ax-options__field ax-options__field--half">
            <span>{t('options.keyStorage')}</span>
            <select
              className="ax-select"
              value={form.keyStorage}
              onChange={(event) =>
                updateForm({ keyStorage: event.target.value as AiSettings['keyStorage'] })
              }
            >
              <option value="device">{t('options.keyStorageDevice')}</option>
              <option value="session">{t('options.keyStorageSession')}</option>
            </select>
          </label>

          <label className="ax-options__field ax-options__field--half">
            <span>{t('options.temperature')}</span>
            <input
              className="ax-input"
              type="number"
              min={0}
              max={2}
              step={0.1}
              value={form.temperature}
              onChange={(event) =>
                updateForm({
                  temperature: Math.max(0, Math.min(2, Number(event.target.value) || 0)),
                })
              }
            />
          </label>

          <label className="ax-options__field ax-options__field--half">
            <span>{t('options.maxTokens')}</span>
            <input
              className="ax-input"
              type="number"
              min={1}
              max={32768}
              value={form.maxOutputTokens}
              onChange={(event) =>
                updateForm({
                  maxOutputTokens: Math.max(
                    1,
                    Math.min(32_768, Math.floor(Number(event.target.value)) || 1),
                  ),
                })
              }
            />
          </label>

          <div className="ax-options__field ax-options__inline">
            <span>{t('options.stream')}</span>
            <Toggle
              label={t('options.stream')}
              checked={form.stream}
              onChange={(value) => updateForm({ stream: value })}
            />
          </div>
        </div>
      ) : (
        <p>{t('popup.loading')}</p>
      )}

      <div className="ax-inline ax-options__actions">
        <button type="button" className="ax-btn ax-btn--primary" onClick={() => void onSave()}>
          {t('options.save')}
        </button>
        {saveStatus.kind === 'saved' ? (
          <span className="ax-badge">{t('options.saved')}</span>
        ) : null}
        <button type="button" className="ax-btn" disabled={testing} onClick={() => void onTest()}>
          {testing ? t('options.testing') : t('options.test')}
        </button>
        {testResult ? (
          <span className="ax-badge">
            {t('options.testSuccess', { ms: String(testResult.latencyMs) })}
          </span>
        ) : null}
        <span className="ax-badge">{t('options.byok')}</span>
        {saveStatus.kind === 'incomplete' ? (
          <div className="ax-error" role="status" style={{ width: '100%' }}>
            {t('options.savedIncomplete', { fields: missingFieldsText })}
          </div>
        ) : null}
        {testError ? (
          <div className="ax-error" style={{ width: '100%' }}>
            {testError}
          </div>
        ) : null}
      </div>

      <HostPermissionsSection
        origins={grantedOrigins}
        activeOrigin={getActiveOptionalHostOrigin(savedAi)}
        revokingOrigin={revokingOrigin}
        revokingAll={revokingAll}
        onRevokeOrigin={(origin) => void onRevokeOrigin(origin)}
        onRevokeAll={() => void onRevokeAllOrigins()}
      />
    </section>
  );
}
