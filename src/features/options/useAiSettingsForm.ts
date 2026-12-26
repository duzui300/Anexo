import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { browser } from 'wxt/browser';
import type { ConnectionTestResult } from '@/ai/client';
import { permissionPattern } from '@/ai/config';
import { dispatchDbCommand } from '@/data/repository';
import type { AnexoDb } from '@/data/schema';
import { t } from '@/i18n';
import { request } from '@/platform/messaging';
import {
  listGrantedOptionalHostPermissions,
  reconcileOptionalHostPermissions,
  revokeAllOptionalHostPermissions,
  revokeOptionalHostPermissions,
} from '@/platform/permissions';
import {
  clearApiKey,
  getApiKey,
  getApiKeyStatus,
  normalizeSecretOrigin,
  saveApiKey,
  type ApiKeyStatus,
} from '@/platform/secrets';
import { applyPageTheme } from '@/ui/page-theme';
import {
  deriveApiKeyFlags,
  getMissingAiFields,
  needsExistingKeyLookup,
  NONE_API_KEY_STATUS,
  resolveApiKeySavePlan,
  toAiForm,
  type AiForm,
  type AiSaveStatus,
} from './ai-key-binding';

export const SAVED_BANNER_DURATION_MS = 1800;

export interface UseAiSettingsFormOptions {
  db: AnexoDb | null;
  setDb: Dispatch<SetStateAction<AnexoDb | null>>;
  setError: Dispatch<SetStateAction<string | null>>;
}

export interface AiSettingsFormController {
  form: AiForm | null;
  saveStatus: AiSaveStatus;
  keyInput: string;
  hasKey: boolean;
  hasLegacyKey: boolean;
  hasOriginMismatch: boolean;
  testing: boolean;
  testResult: ConnectionTestResult | null;
  testError: string | null;
  grantedOrigins: string[];
  revokingOrigin: string | null;
  revokingAll: boolean;
  updateForm: (patch: Partial<AiForm>) => void;
  onKeyInputChange: (value: string) => void;
  onSave: () => Promise<void>;
  onTest: () => Promise<void>;
  onClearKey: () => Promise<void>;
  onRevokeOrigin: (origin: string) => Promise<void>;
  onRevokeAllOrigins: () => Promise<void>;
  hydrateFromSnapshot: (value: AnexoDb, isLive: () => boolean) => Promise<void>;
  syncFromDb: (next: AnexoDb) => Promise<void>;
  resetAfterFullReset: (next: AnexoDb) => Promise<void>;
}

export function useAiSettingsForm({
  db,
  setDb,
  setError,
}: UseAiSettingsFormOptions): AiSettingsFormController {
  const [form, setForm] = useState<AiForm | null>(null);
  const [saveStatus, setSaveStatus] = useState<AiSaveStatus>({ kind: 'idle' });
  const [keyInput, setKeyInput] = useState('');
  const [keyStatus, setKeyStatus] = useState<ApiKeyStatus>(NONE_API_KEY_STATUS);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [grantedOrigins, setGrantedOrigins] = useState<string[]>([]);
  const [revokingOrigin, setRevokingOrigin] = useState<string | null>(null);
  const [revokingAll, setRevokingAll] = useState(false);

  const savedTimerRef = useRef<number | null>(null);

  const clearSavedTimer = useCallback(() => {
    if (savedTimerRef.current !== null) {
      window.clearTimeout(savedTimerRef.current);
      savedTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearSavedTimer, [clearSavedTimer]);

  const refreshGrantedOrigins = useCallback(async () => {
    const origins = await listGrantedOptionalHostPermissions();
    setGrantedOrigins(origins);
  }, []);

  useEffect(() => {
    let live = true;
    const syncOrigins = () => {
      void listGrantedOptionalHostPermissions().then((origins) => {
        if (live) setGrantedOrigins(origins);
      });
    };
    syncOrigins();
    browser.permissions?.onAdded?.addListener(syncOrigins);
    browser.permissions?.onRemoved?.addListener(syncOrigins);
    return () => {
      live = false;
      browser.permissions?.onAdded?.removeListener(syncOrigins);
      browser.permissions?.onRemoved?.removeListener(syncOrigins);
    };
  }, []);

  const hydrateFromSnapshot = useCallback(async (value: AnexoDb, isLive: () => boolean) => {
    setForm(toAiForm(value.settings.ai));
    const status = await getApiKeyStatus(value.settings.ai.keyStorage, value.settings.ai.baseUrl);
    if (isLive()) setKeyStatus(status);
  }, []);

  const syncFromDb = useCallback(
    async (next: AnexoDb) => {
      clearSavedTimer();
      setSaveStatus({ kind: 'idle' });
      setForm(toAiForm(next.settings.ai));
      const status = await getApiKeyStatus(next.settings.ai.keyStorage, next.settings.ai.baseUrl);
      setKeyStatus(status);
      await refreshGrantedOrigins();
    },
    [clearSavedTimer, refreshGrantedOrigins],
  );

  const resetAfterFullReset = useCallback(
    async (next: AnexoDb) => {
      clearSavedTimer();
      setSaveStatus({ kind: 'idle' });
      setTestResult(null);
      setTestError(null);
      setForm(toAiForm(next.settings.ai));
      setKeyStatus(NONE_API_KEY_STATUS);
      setKeyInput('');
      await refreshGrantedOrigins();
    },
    [clearSavedTimer, refreshGrantedOrigins],
  );

  const { hasKey, hasLegacyKey, hasOriginMismatch } = deriveApiKeyFlags(
    keyStatus,
    form?.baseUrl ?? '',
  );

  const updateForm = (patch: Partial<AiForm>) => {
    setForm((current) => (current ? { ...current, ...patch } : current));
    clearSavedTimer();
    setSaveStatus({ kind: 'idle' });
  };

  const onKeyInputChange = (value: string) => {
    setKeyInput(value);
    clearSavedTimer();
    setSaveStatus({ kind: 'idle' });
  };

  const save = async (): Promise<boolean> => {
    if (!form) return false;
    try {
      clearSavedTimer();
      setError(null);
      setTestError(null);
      setTestResult(null);

      const targetOrigin = normalizeSecretOrigin(form.baseUrl);
      const savedOrigin = db ? normalizeSecretOrigin(db.settings.ai.baseUrl) : null;
      const existingKey =
        db &&
        needsExistingKeyLookup({
          keyInput,
          targetOrigin,
          savedOrigin,
          hasKey,
          hasSavedDb: true,
        })
          ? await getApiKey(db.settings.ai.keyStorage, form.baseUrl)
          : null;

      const plan = resolveApiKeySavePlan({
        keyInput,
        targetOrigin,
        savedOrigin,
        keyStatus,
        savedKeyHint: db?.settings.ai.keyHint ?? null,
        hasKey,
        hasSavedDb: Boolean(db),
        targetStorage: form.keyStorage,
        savedStorage: db?.settings.ai.keyStorage ?? null,
        existingKey,
      });

      if (plan.action === 'save-new' || plan.action === 'migrate') {
        await saveApiKey(plan.apiKey!, form.keyStorage, form.baseUrl);
      } else if (plan.action === 'clear') {
        await clearApiKey();
      }

      setKeyStatus(plan.nextStatus);
      if (plan.clearInput) setKeyInput('');

      const missing = getMissingAiFields(form, plan.hasBoundKey);
      const enabled = missing.length === 0;
      const next = await dispatchDbCommand({
        kind: 'settings/patch',
        patch: {
          ai: {
            ...form,
            enabled,
            keyHint: plan.hint,
            consentAt: enabled ? (db?.settings.ai.consentAt ?? Date.now()) : null,
          },
        },
      });
      setDb(next);
      applyPageTheme(next.settings.theme);
      await refreshGrantedOrigins();

      if (enabled) {
        setSaveStatus({ kind: 'saved' });
        savedTimerRef.current = window.setTimeout(() => {
          savedTimerRef.current = null;
          setSaveStatus({ kind: 'idle' });
        }, SAVED_BANNER_DURATION_MS);
      } else {
        setSaveStatus({ kind: 'incomplete', missing });
      }
      return true;
    } catch (saveError) {
      setSaveStatus({ kind: 'idle' });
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

  const onTest = async () => {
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
      clearSavedTimer();
      setSaveStatus({ kind: 'idle' });
      setError(null);
      setTestResult(null);
      setTestError(null);
      await clearApiKey();
      setKeyStatus(NONE_API_KEY_STATUS);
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

  return {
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
    hydrateFromSnapshot,
    syncFromDb,
    resetAfterFullReset,
  };
}
