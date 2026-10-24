import { StrictMode, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { Download, KeyRound, Trash2, Upload } from 'lucide-react';
import { browser } from 'wxt/browser';
import {
  downloadText,
  exportFileName,
  parseDbFile,
  serializeDb,
} from '@/data/import-export';
import { dispatchDbCommand, fetchDbSnapshot } from '@/data/repository';
import type { AnexoDb, AiPreset, AiSettings, ReasoningEffort } from '@/data/schema';
import { setLocale, t, type MessageKey } from '@/i18n';
import { applyPageTheme, watchPageTheme } from '@/ui/page-theme';
import { Toggle } from '@/ui/primitives/Toggle';
import { AnexoMark } from '@/ui/AnexoMark';
import './style.css';

applyPageTheme();

type AiForm = Pick<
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
>;

const PRESETS: { value: AiPreset; labelKey: MessageKey; baseUrl: string }[] = [
  { value: 'openai', labelKey: 'options.presetOpenai', baseUrl: 'https://api.openai.com/v1' },
  {
    value: 'anthropic',
    labelKey: 'options.presetAnthropic',
    baseUrl: 'https://api.anthropic.com/v1',
  },
  {
    value: 'openrouter',
    labelKey: 'options.presetOpenrouter',
    baseUrl: 'https://openrouter.ai/api/v1',
  },
  { value: 'groq', labelKey: 'options.presetGroq', baseUrl: 'https://api.groq.com/openai/v1' },
  { value: 'ollama', labelKey: 'options.presetOllama', baseUrl: 'http://localhost:11434/v1' },
  { value: 'lmstudio', labelKey: 'options.presetLmstudio', baseUrl: 'http://localhost:1234/v1' },
  { value: 'custom', labelKey: 'options.presetCustom', baseUrl: '' },
];

function getVersion(): string {
  try {
    return browser.runtime.getManifest().version;
  } catch {
    return '0.0.0';
  }
}

function Options() {
  const [db, setDb] = useState<AnexoDb | null>(null);
  const [form, setForm] = useState<AiForm | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let live = true;
    let stopTheme = () => {};
    void fetchDbSnapshot()
      .then((value) => {
        if (!live) return;
        setDb(value);
        setForm({
          preset: value.settings.ai.preset,
          baseUrl: value.settings.ai.baseUrl,
          model: value.settings.ai.model,
          utilityModel: value.settings.ai.utilityModel,
          reasoningEffort: value.settings.ai.reasoningEffort,
          thinkingBudget: value.settings.ai.thinkingBudget,
          temperature: value.settings.ai.temperature,
          maxOutputTokens: value.settings.ai.maxOutputTokens,
          stream: value.settings.ai.stream,
        });
        setLocale(value.settings.locale);
        stopTheme = watchPageTheme(value.settings.theme);
      })
      .catch((loadError: unknown) => {
        if (live) setError(loadError instanceof Error ? loadError.message : String(loadError));
      });
    return () => {
      live = false;
      stopTheme();
    };
  }, []);

  const update = (patch: Partial<AiForm>) => {
    setForm((current) => (current ? { ...current, ...patch } : current));
    setSaved(false);
  };

  const save = async () => {
    if (!form) return;
    try {
      setError(null);
      const next = await dispatchDbCommand({
        kind: 'settings/patch',
        patch: { ai: { ...form, enabled: Boolean(form.baseUrl && form.model) } },
      });
      setDb(next);
      setSaved(true);
      applyPageTheme(next.settings.theme);
      window.setTimeout(() => setSaved(false), 1800);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : String(saveError));
    }
  };

  const onExport = () => {
    if (db) downloadText(exportFileName(), serializeDb(db));
  };

  const onImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      setError(null);
      const imported = parseDbFile(await file.text());
      const next = await dispatchDbCommand({ kind: 'db/replace', db: imported });
      setDb(next);
      setForm({
        preset: next.settings.ai.preset,
        baseUrl: next.settings.ai.baseUrl,
        model: next.settings.ai.model,
        utilityModel: next.settings.ai.utilityModel,
        reasoningEffort: next.settings.ai.reasoningEffort,
        thinkingBudget: next.settings.ai.thinkingBudget,
        temperature: next.settings.ai.temperature,
        maxOutputTokens: next.settings.ai.maxOutputTokens,
        stream: next.settings.ai.stream,
      });
    } catch (importError) {
      setError(importError instanceof Error ? importError.message : String(importError));
    } finally {
      event.target.value = '';
    }
  };

  const onReset = async () => {
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    try {
      setError(null);
      const next = await dispatchDbCommand({ kind: 'db/reset' });
      setDb(next);
      setConfirmReset(false);
    } catch (resetError) {
      setError(resetError instanceof Error ? resetError.message : String(resetError));
    }
  };

  return (
    <main className="ax-options">
      <header className="ax-options__header">
        <div className="ax-options__brand">
          <AnexoMark size={40} />
          <div>
            <h1>{t('options.title')}</h1>
            <p>{t('options.subtitle')}</p>
          </div>
        </div>
        <span className="ax-badge">{t('welcome.localFirst')}</span>
      </header>

      {error ? <div className="ax-error">{error}</div> : null}

      <section className="ax-card ax-options__card">
        <h2 className="ax-inline">
          <KeyRound size={16} />
          {t('options.aiTitle')}
        </h2>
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
                  const match = PRESETS.find((item) => item.value === preset);
                  update({
                    preset,
                    baseUrl: match && match.baseUrl ? match.baseUrl : form.baseUrl,
                  });
                }}
              >
                {PRESETS.map((preset) => (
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
                onChange={(event) => update({ baseUrl: event.target.value })}
                placeholder="https://api.openai.com/v1"
              />
            </label>

            <label className="ax-options__field">
              <span>{t('options.model')}</span>
              <input
                className="ax-input"
                value={form.model}
                onChange={(event) => update({ model: event.target.value })}
                placeholder="gpt-5"
              />
            </label>

            <label className="ax-options__field">
              <span>{t('options.utilityModel')}</span>
              <input
                className="ax-input"
                value={form.utilityModel}
                onChange={(event) => update({ utilityModel: event.target.value })}
                placeholder="gpt-5-mini"
              />
            </label>

            <label className="ax-options__field ax-options__field--half">
              <span>{t('options.reasoningEffort')}</span>
              <select
                className="ax-select"
                value={form.reasoningEffort}
                onChange={(event) =>
                  update({ reasoningEffort: event.target.value as ReasoningEffort })
                }
              >
                <option value="default">{t('options.reasoningDefault')}</option>
                <option value="none">{t('options.reasoningNone')}</option>
                <option value="low">{t('options.reasoningLow')}</option>
                <option value="medium">{t('options.reasoningMedium')}</option>
                <option value="high">{t('options.reasoningHigh')}</option>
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
                  update({
                    thinkingBudget: Math.max(
                      0,
                      Math.min(100_000, Number(event.target.value) || 0),
                    ),
                  })
                }
              />
              <small className="ax-options__hint">{t('options.thinkingBudgetHint')}</small>
            </label>

            <label className="ax-options__field">
              <span>{t('options.apiKey')}</span>
              <input
                className="ax-input"
                type="password"
                disabled
                placeholder={t('options.apiKeyHint')}
              />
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
                onChange={(event) => update({ temperature: Number(event.target.value) })}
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
                onChange={(event) => update({ maxOutputTokens: Number(event.target.value) })}
              />
            </label>

            <div className="ax-options__field ax-options__inline">
              <span>{t('options.stream')}</span>
              <Toggle
                label={t('options.stream')}
                checked={form.stream}
                onChange={(value) => update({ stream: value })}
              />
            </div>
          </div>
        ) : (
          <p>{t('popup.loading')}</p>
        )}

        <div className="ax-inline ax-options__actions">
          <button type="button" className="ax-btn ax-btn--primary" onClick={() => void save()}>
            {t('options.save')}
          </button>
          {saved ? <span className="ax-badge">{t('options.saved')}</span> : null}
          <button type="button" className="ax-btn" disabled>
            {t('options.test')}
          </button>
          <span className="ax-badge">{t('options.phase2')}</span>
        </div>
      </section>

      <section className="ax-card ax-options__card">
        <h2>{t('options.dataTitle')}</h2>
        <p>{t('options.dataDesc')}</p>
        <div className="ax-inline ax-options__actions" style={{ flexWrap: 'wrap' }}>
          <button type="button" className="ax-btn" onClick={onExport} disabled={!db}>
            <Download size={14} />
            {t('settings.exportData')}
          </button>
          <button type="button" className="ax-btn" onClick={() => importRef.current?.click()}>
            <Upload size={14} />
            {t('settings.importData')}
          </button>
          <input
            ref={importRef}
            type="file"
            accept="application/json"
            className="ax-visually-hidden"
            onChange={(event) => void onImport(event)}
          />
          {confirmReset ? (
            <>
              <button type="button" className="ax-btn ax-btn--danger" onClick={() => void onReset()}>
                <Trash2 size={14} />
                {t('common.confirm')}
              </button>
              <button type="button" className="ax-btn" onClick={() => setConfirmReset(false)}>
                {t('common.cancel')}
              </button>
            </>
          ) : (
            <button type="button" className="ax-btn ax-btn--danger" onClick={() => void onReset()}>
              <Trash2 size={14} />
              {t('settings.resetData')}
            </button>
          )}
        </div>
      </section>

      <section className="ax-card ax-options__card">
        <h2>{t('options.aboutTitle')}</h2>
        <p>{t('options.aboutDesc')}</p>
        <dl className="ax-kv">
          <dt>{t('options.version')}</dt>
          <dd>{getVersion()}</dd>
          <dt>License</dt>
          <dd>MIT</dd>
          <dt>{t('settings.privacyTitle')}</dt>
          <dd>{t('settings.privacyBody')}</dd>
        </dl>
      </section>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Options />
  </StrictMode>,
);
