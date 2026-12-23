import { StrictMode, useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { Download, KeyRound, Trash2, Upload } from 'lucide-react';
import { browser } from 'wxt/browser';
import type { ConnectionTestResult } from '@/ai/client';
import { isLocalProvider, permissionPattern } from '@/ai/config';
import type { BackupSummary } from '@/data/db-service';
import { downloadText, exportFileName, parseDbFile, serializeDb } from '@/data/import-export';
import {
  clearDbBackups,
  deleteDbBackup,
  dispatchDbCommand,
  fetchBackups,
  fetchDbSnapshot,
  restoreDbBackup,
  watchDb,
} from '@/data/repository';
import type { AnexoDb, AiPreset, AiSettings, ReasoningEffort } from '@/data/schema';
import { BackupList } from '@/features/data/BackupList';
import { ImportPreviewDialog, type ImportDecision } from '@/features/data/ImportPreviewDialog';
import { setLocale, t, type MessageKey } from '@/i18n';
import { request } from '@/platform/messaging';
import {
  getActiveOptionalHostOrigin,
  listGrantedOptionalHostPermissions,
  reconcileOptionalHostPermissions,
  revokeAllOptionalHostPermissions,
  revokeOptionalHostPermissions,
} from '@/platform/permissions';
import {
  apiKeyHint,
  clearApiKey,
  getApiKey,
  getApiKeyStatus,
  normalizeSecretOrigin,
  saveApiKey,
  type ApiKeyStatus,
} from '@/platform/secrets';
import { applyPageTheme, watchPageTheme } from '@/ui/page-theme';
import { Toggle } from '@/ui/primitives/Toggle';
import { AnexoMark } from '@/ui/AnexoMark';
import { HostPermissionsSection } from './HostPermissionsSection';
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
  | 'keyStorage'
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

function toAiForm(ai: AiSettings): AiForm {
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

export function Options() {
  const [db, setDb] = useState<AnexoDb | null>(null);
  const [form, setForm] = useState<AiForm | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [keyInput, setKeyInput] = useState('');
  const [keyStatus, setKeyStatus] = useState<ApiKeyStatus>({ state: 'none', origin: null });
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [pendingImport, setPendingImport] = useState<{ fileName: string; db: AnexoDb } | null>(
    null,
  );
  const [backups, setBackups] = useState<BackupSummary[]>([]);
  const [restoringKey, setRestoringKey] = useState<string | null>(null);
  const [deletingBackupKey, setDeletingBackupKey] = useState<string | null>(null);
  const [clearingBackups, setClearingBackups] = useState(false);
  const [grantedOrigins, setGrantedOrigins] = useState<string[]>([]);
  const [revokingOrigin, setRevokingOrigin] = useState<string | null>(null);
  const [revokingAll, setRevokingAll] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);

  const refreshBackups = async () => {
    try {
      setBackups(await fetchBackups());
    } catch {
      // Non-fatal: keep existing list if background is momentarily unavailable.
    }
  };

  const refreshGrantedOrigins = useCallback(async () => {
    const origins = await listGrantedOptionalHostPermissions();
    setGrantedOrigins(origins);
  }, []);

  useEffect(() => {
    let live = true;
    let stopTheme = () => {};
    const syncOrigins = () => {
      void listGrantedOptionalHostPermissions().then((origins) => {
        if (live) setGrantedOrigins(origins);
      });
    };
    const unsubscribe = watchDb((next) => {
      setLocale(next.settings.locale);
      setDb(next);
      stopTheme();
      stopTheme = watchPageTheme(next.settings.theme);
    });
    syncOrigins();
    browser.permissions?.onAdded?.addListener(syncOrigins);
    browser.permissions?.onRemoved?.addListener(syncOrigins);
    void fetchBackups()
      .then((list) => {
        if (live) setBackups(list);
      })
      .catch(() => {});
    void fetchDbSnapshot()
      .then(async (value) => {
        if (!live) return;
        setLocale(value.settings.locale);
        setDb(value);
        setForm(toAiForm(value.settings.ai));
        stopTheme();
        stopTheme = watchPageTheme(value.settings.theme);
        const status = await getApiKeyStatus(
          value.settings.ai.keyStorage,
          value.settings.ai.baseUrl,
        );
        if (live) setKeyStatus(status);
      })
      .catch((loadError: unknown) => {
        if (live) setError(loadError instanceof Error ? loadError.message : String(loadError));
      });
    return () => {
      live = false;
      unsubscribe();
      stopTheme();
      browser.permissions?.onAdded?.removeListener(syncOrigins);
      browser.permissions?.onRemoved?.removeListener(syncOrigins);
    };
  }, []);

  const formOrigin = form ? normalizeSecretOrigin(form.baseUrl) : null;
  const hasKey = Boolean(
    keyStatus.state === 'bound' && formOrigin && keyStatus.origin === formOrigin,
  );
  const hasLegacyKey = keyStatus.state === 'legacy';
  const hasOriginMismatch = Boolean(
    (keyStatus.state === 'bound' && keyStatus.origin !== formOrigin) ||
    keyStatus.state === 'mismatch',
  );

  const update = (patch: Partial<AiForm>) => {
    setForm((current) => (current ? { ...current, ...patch } : current));
    setSaved(false);
  };

  const save = async (): Promise<boolean> => {
    if (!form) return false;
    try {
      setError(null);
      setTestError(null);
      setTestResult(null);

      let hint: string | null = null;
      let hasBoundKey = false;
      const targetOrigin = normalizeSecretOrigin(form.baseUrl);
      const savedOrigin = db ? normalizeSecretOrigin(db.settings.ai.baseUrl) : null;
      const originChanged = savedOrigin !== targetOrigin;

      if (keyInput.trim()) {
        await saveApiKey(keyInput.trim(), form.keyStorage, form.baseUrl);
        hint = apiKeyHint(keyInput);
        hasBoundKey = true;
        setKeyStatus(
          targetOrigin ? { state: 'bound', origin: targetOrigin } : { state: 'none', origin: null },
        );
        setKeyInput('');
      } else if (originChanged) {
        if (keyStatus.state !== 'none' || db?.settings.ai.keyHint) {
          await clearApiKey();
        }
        hint = null;
        hasBoundKey = false;
        setKeyStatus({ state: 'none', origin: null });
      } else if (hasKey && db) {
        const existing = await getApiKey(db.settings.ai.keyStorage, form.baseUrl);
        if (existing) {
          if (form.keyStorage !== db.settings.ai.keyStorage) {
            await saveApiKey(existing, form.keyStorage, form.baseUrl);
          }
          hint = apiKeyHint(existing);
          hasBoundKey = true;
          setKeyStatus(
            targetOrigin
              ? { state: 'bound', origin: targetOrigin }
              : { state: 'none', origin: null },
          );
        } else {
          await clearApiKey();
          hint = null;
          hasBoundKey = false;
          setKeyStatus({ state: 'none', origin: null });
        }
      } else if (keyStatus.state !== 'none' || db?.settings.ai.keyHint) {
        await clearApiKey();
        hint = null;
        hasBoundKey = false;
        setKeyStatus({ state: 'none', origin: null });
      }

      const enabled = Boolean(
        form.baseUrl.trim() && form.model.trim() && (hasBoundKey || isLocalProvider(form)),
      );
      const next = await dispatchDbCommand({
        kind: 'settings/patch',
        patch: {
          ai: {
            ...form,
            enabled,
            keyHint: hint,
            consentAt: enabled ? (db?.settings.ai.consentAt ?? Date.now()) : null,
          },
        },
      });
      setDb(next);
      setSaved(true);
      applyPageTheme(next.settings.theme);
      await refreshGrantedOrigins();
      window.setTimeout(() => setSaved(false), 1800);
      return true;
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : String(saveError));
      return false;
    }
  };

  const ensurePermission = async (): Promise<'granted' | 'denied' | 'error'> => {
    if (!form?.baseUrl.trim()) return 'granted';
    try {
      const granted = await browser.permissions.request({
        origins: [permissionPattern(form.baseUrl)],
      });
      return granted ? 'granted' : 'denied';
    } catch (permissionError) {
      setError(
        permissionError instanceof Error ? permissionError.message : String(permissionError),
      );
      return 'error';
    }
  };

  const onSave = async () => {
    if (!form) return;
    const perm = await ensurePermission();
    if (perm === 'denied') {
      setError(t('options.permissionDenied'));
      return;
    }
    if (perm === 'error') return;
    await save();
  };

  const test = async () => {
    if (!form) return;
    const perm = await ensurePermission();
    if (perm === 'denied') {
      setTestError(t('options.permissionDenied'));
      return;
    }
    if (perm === 'error') return;
    if (!(await save())) return;

    setTesting(true);
    setTestError(null);
    try {
      const result = await request<ConnectionTestResult>({ type: 'ai:test' });
      setTestResult(result);
    } catch (testFailure) {
      setTestError(testFailure instanceof Error ? testFailure.message : String(testFailure));
    } finally {
      setTesting(false);
    }
  };

  const onClearKey = async () => {
    try {
      setError(null);
      setTestResult(null);
      setTestError(null);
      await clearApiKey();
      setKeyStatus({ state: 'none', origin: null });
      setKeyInput('');
      const next = await dispatchDbCommand({
        kind: 'settings/patch',
        patch: { ai: { enabled: false, keyHint: null } },
      });
      setDb(next);
      await reconcileOptionalHostPermissions(next.settings.ai);
      await refreshGrantedOrigins();
    } catch (clearError) {
      setError(clearError instanceof Error ? clearError.message : String(clearError));
    }
  };

  const onRevokeOrigin = async (origin: string) => {
    setRevokingOrigin(origin);
    try {
      await revokeOptionalHostPermissions([origin]);
      await refreshGrantedOrigins();
    } finally {
      setRevokingOrigin(null);
    }
  };

  const onRevokeAllOrigins = async () => {
    setRevokingAll(true);
    try {
      await revokeAllOptionalHostPermissions();
      await refreshGrantedOrigins();
    } finally {
      setRevokingAll(false);
    }
  };

  const onExport = () => {
    if (db) downloadText(exportFileName(), serializeDb(db));
  };

  const syncDbState = async (next: AnexoDb) => {
    setDb(next);
    setForm(toAiForm(next.settings.ai));
    const status = await getApiKeyStatus(next.settings.ai.keyStorage, next.settings.ai.baseUrl);
    setKeyStatus(status);
    await refreshBackups();
    await refreshGrantedOrigins();
  };

  const onImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      setError(null);
      const imported = parseDbFile(await file.text());
      setPendingImport({ fileName: file.name, db: imported });
    } catch (importError) {
      setError(importError instanceof Error ? importError.message : String(importError));
    } finally {
      event.target.value = '';
    }
  };

  const onConfirmImport = async (decision: ImportDecision) => {
    if (!pendingImport) return;
    try {
      setError(null);
      const next =
        decision.mode === 'merge'
          ? await dispatchDbCommand({
              kind: 'db/merge',
              db: pendingImport.db,
              options: decision.options,
            })
          : await dispatchDbCommand({ kind: 'db/replace', db: pendingImport.db });
      await syncDbState(next);
      setPendingImport(null);
    } catch (importError) {
      setError(importError instanceof Error ? importError.message : String(importError));
    }
  };

  const onRestoreBackup = async (key: string) => {
    setRestoringKey(key);
    try {
      setError(null);
      const next = await restoreDbBackup(key);
      await syncDbState(next);
    } catch (restoreError) {
      setError(restoreError instanceof Error ? restoreError.message : String(restoreError));
    } finally {
      setRestoringKey(null);
    }
  };

  const onDeleteBackup = async (key: string) => {
    setDeletingBackupKey(key);
    try {
      setError(null);
      await deleteDbBackup(key);
      await refreshBackups();
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : String(deleteError));
    } finally {
      setDeletingBackupKey(null);
    }
  };

  const onClearBackups = async () => {
    setClearingBackups(true);
    try {
      setError(null);
      await clearDbBackups();
      await refreshBackups();
    } catch (clearError) {
      setError(clearError instanceof Error ? clearError.message : String(clearError));
    } finally {
      setClearingBackups(false);
    }
  };

  const onReset = async () => {
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    try {
      setError(null);
      setTestResult(null);
      setTestError(null);
      const next = await dispatchDbCommand({ kind: 'db/reset' });
      setDb(next);
      setForm(toAiForm(next.settings.ai));
      setKeyStatus({ state: 'none', origin: null });
      setKeyInput('');
      setConfirmReset(false);
      await refreshBackups();
      await refreshGrantedOrigins();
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

      <div className="ax-options__layout">
        <aside className="ax-options__index" aria-label={t('options.onThisPage')}>
          <div className="ax-options__index-card">
            <div className="ax-options__index-title">{t('options.onThisPage')}</div>
            <nav className="ax-options__index-nav">
              <a className="ax-options__index-link" href="#ax-options-ai">
                {t('options.aiTitle')}
              </a>
              <a className="ax-options__index-link" href="#ax-options-data">
                {t('options.dataTitle')}
              </a>
              <a className="ax-options__index-link" href="#ax-options-about">
                {t('options.aboutTitle')}
              </a>
            </nav>
            <div className="ax-options__index-meta">
              <span>
                {t('options.version')} {getVersion()}
              </span>
              <span className="ax-badge">{t('options.byok')}</span>
              <span>{t('settings.privacyBody')}</span>
            </div>
          </div>
        </aside>

        <div className="ax-options__cards">
          <section id="ax-options-ai" className="ax-card ax-options__card">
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

                <label className="ax-options__field ax-options__field--full">
                  <span>{t('options.apiKey')}</span>
                  <div className="ax-inline ax-options__key-row">
                    <input
                      className="ax-input"
                      type="password"
                      value={keyInput}
                      autoComplete="off"
                      spellCheck={false}
                      onChange={(event) => setKeyInput(event.target.value)}
                      placeholder={hasKey ? t('options.apiKeyStored') : t('options.apiKeyHint')}
                    />
                    {hasKey || hasLegacyKey ? (
                      <button type="button" className="ax-btn" onClick={() => void onClearKey()}>
                        {t('options.clearKey')}
                      </button>
                    ) : null}
                  </div>
                  <small className="ax-options__hint">
                    {hasKey && db?.settings.ai.keyHint
                      ? t('options.apiKeyHintSaved', { hint: db.settings.ai.keyHint })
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
                      update({ keyStorage: event.target.value as AiSettings['keyStorage'] })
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
                      update({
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
                      update({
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
                    onChange={(value) => update({ stream: value })}
                  />
                </div>
              </div>
            ) : (
              <p>{t('popup.loading')}</p>
            )}

            <div className="ax-inline ax-options__actions">
              <button
                type="button"
                className="ax-btn ax-btn--primary"
                onClick={() => void onSave()}
              >
                {t('options.save')}
              </button>
              {saved ? <span className="ax-badge">{t('options.saved')}</span> : null}
              <button
                type="button"
                className="ax-btn"
                disabled={testing}
                onClick={() => void test()}
              >
                {testing ? t('options.testing') : t('options.test')}
              </button>
              {testResult ? (
                <span className="ax-badge">
                  {t('options.testSuccess', { ms: String(testResult.latencyMs) })}
                </span>
              ) : null}
              <span className="ax-badge">{t('options.byok')}</span>
              {testError ? (
                <div className="ax-error" style={{ width: '100%' }}>
                  {testError}
                </div>
              ) : null}
            </div>

            <HostPermissionsSection
              origins={grantedOrigins}
              activeOrigin={getActiveOptionalHostOrigin(db?.settings.ai)}
              revokingOrigin={revokingOrigin}
              revokingAll={revokingAll}
              onRevokeOrigin={(origin) => void onRevokeOrigin(origin)}
              onRevokeAll={() => void onRevokeAllOrigins()}
            />
          </section>

          <section id="ax-options-data" className="ax-card ax-options__card">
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
                  <button
                    type="button"
                    className="ax-btn ax-btn--danger"
                    onClick={() => void onReset()}
                  >
                    <Trash2 size={14} />
                    {t('common.confirm')}
                  </button>
                  <button type="button" className="ax-btn" onClick={() => setConfirmReset(false)}>
                    {t('common.cancel')}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="ax-btn ax-btn--danger"
                  onClick={() => void onReset()}
                >
                  <Trash2 size={14} />
                  {t('settings.resetData')}
                </button>
              )}
            </div>
            {confirmReset ? (
              <p className="ax-options__hint" role="alert" style={{ marginTop: 8 }}>
                {t('options.resetConfirm')}
              </p>
            ) : null}
            <BackupList
              backups={backups}
              restoringKey={restoringKey}
              deletingKey={deletingBackupKey}
              clearingBackups={clearingBackups}
              onRestore={onRestoreBackup}
              onDelete={onDeleteBackup}
              onClearAll={onClearBackups}
            />
          </section>

          <section id="ax-options-about" className="ax-card ax-options__card">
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
        </div>
      </div>

      {pendingImport && db ? (
        <ImportPreviewDialog
          currentDb={db}
          incomingDb={pendingImport.db}
          fileName={pendingImport.fileName}
          onConfirm={onConfirmImport}
          onCancel={() => setPendingImport(null)}
        />
      ) : null}
    </main>
  );
}

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <Options />
    </StrictMode>,
  );
}
