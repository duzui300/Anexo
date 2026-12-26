import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { insertComposerText } from '@/chatgpt/composer';
import { downloadText } from '@/data/import-export';
import type { Prompt } from '@/data/schema';
import { newId } from '@/domain/id';
import { extractPromptVariables } from '@/domain/prompt-variables';
import { t } from '@/i18n';
import { dispatchAndCommit } from '@/stores/actions';
import { useDbStore, useSettings } from '@/stores/db-store';
import { useUiStore } from '@/stores/ui-store';
import { PromptEditorForm } from './PromptEditorForm';
import { PromptListSection } from './PromptListSection';
import { StarterPacksSection } from './StarterPacksSection';
import {
  buildPromptSaveCommand,
  createPromptRecord,
  readPromptImport,
  serializePromptExport,
} from './prompt-import-export';
import { usePromptPacks } from './usePromptPacks';

const EMPTY_FORM = { label: '', content: '', editingId: null as string | null };
const toError = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function PromptLibrary() {
  const db = useDbStore((state) => state.db);
  const settings = useSettings();
  const [form, setForm] = useState(EMPTY_FORM);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [insertedId, setInsertedId] = useState<string | null>(null);
  const [insertNotice, setInsertNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [resetToken, setResetToken] = useState(0);
  const insertedTimerRef = useRef<number | null>(null);
  const promptDraft = useUiStore((state) => state.promptDraft);
  const closePromptDraft = useUiStore((state) => state.closePromptDraft);
  const openPromptVariables = useUiStore((state) => state.openPromptVariables);

  useEffect(
    () => () => {
      if (insertedTimerRef.current !== null) window.clearTimeout(insertedTimerRef.current);
      insertedTimerRef.current = null;
    },
    [],
  );

  useEffect(() => {
    if (!promptDraft) return;
    setForm({ label: promptDraft.label, content: promptDraft.content, editingId: null });
    setError(null);
    closePromptDraft();
  }, [closePromptDraft, promptDraft]);

  const resetForm = () => {
    setResetToken((token) => token + 1);
    setForm(EMPTY_FORM);
  };

  const packs = usePromptPacks({
    installedPacks: db.installedPacks,
    prompts: db.prompts,
    onError: setError,
    onPromptsRemoved: (ids) => {
      if (form.editingId && ids.includes(form.editingId)) resetForm();
      if (confirmId && ids.includes(confirmId)) setConfirmId(null);
    },
  });

  const save = async () => {
    const command = buildPromptSaveCommand(
      form.editingId,
      form.label,
      form.content,
      newId('prompt'),
      Date.now(),
    );
    if (!command) return;
    try {
      setError(null);
      await dispatchAndCommit(command);
      resetForm();
    } catch (saveError) {
      setError(toError(saveError));
    }
  };

  const edit = (prompt: Prompt) => {
    setResetToken((token) => token + 1);
    setForm({ label: prompt.label, content: prompt.content, editingId: prompt.id });
  };

  const remove = async (id: string) => {
    if (confirmId !== id) return setConfirmId(id);
    try {
      setError(null);
      await dispatchAndCommit({ kind: 'prompt/remove', id });
      setConfirmId(null);
      if (form.editingId === id) resetForm();
    } catch (removeError) {
      setError(toError(removeError));
    }
  };

  const insert = (prompt: Prompt) => {
    if (extractPromptVariables(prompt.content).length > 0) {
      setInsertNotice(null);
      return openPromptVariables(prompt);
    }
    if (!insertComposerText(prompt.content)) return setInsertNotice(t('palette.noComposer'));
    setInsertNotice(null);
    setInsertedId(prompt.id);
    if (insertedTimerRef.current !== null) window.clearTimeout(insertedTimerRef.current);
    insertedTimerRef.current = window.setTimeout(() => {
      insertedTimerRef.current = null;
      setInsertedId(null);
    }, 1_800);
  };

  const onImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      setError(null);
      setImportNotice(null);
      const imported = readPromptImport(await file.text());
      if (!imported) throw new Error(t('prompts.importFailed'));
      for (const item of imported.prompts) {
        await dispatchAndCommit({
          kind: 'prompt/add',
          prompt: createPromptRecord(
            newId('prompt'),
            item.label,
            item.content,
            'import',
            Date.now(),
          ),
        });
      }
      if (imported.skipped > 0) {
        setImportNotice(
          t('prompts.importSkipped', { count: imported.prompts.length, skipped: imported.skipped }),
        );
      }
    } catch (importError) {
      setError(toError(importError));
    } finally {
      event.target.value = '';
    }
  };

  if (!settings.features.promptLibrary) {
    return (
      <div className="ax-prompt-library">
        <div className="ax-empty">{t('prompts.disabled')}</div>
      </div>
    );
  }

  return (
    <div className="ax-prompt-library">
      {error ? <div className="ax-error">{error}</div> : null}
      {importNotice ? <div className="ax-note ax-inline">{importNotice}</div> : null}
      <PromptEditorForm
        editingId={form.editingId}
        label={form.label}
        content={form.content}
        resetToken={resetToken}
        aiEnabled={settings.ai.enabled}
        showOptimizer={settings.features.promptOptimizer}
        onLabelChange={(label) => setForm((prev) => ({ ...prev, label }))}
        onContentChange={(content) => setForm((prev) => ({ ...prev, content }))}
        onError={setError}
        onSave={() => void save()}
        onCancel={resetForm}
      />
      <StarterPacksSection
        installedBySlug={packs.installedBySlug}
        busyPackSlug={packs.busyPackSlug}
        onInstallPack={(pack) => void packs.installPack(pack)}
        onRemovePack={(pack) => void packs.removePack(pack)}
      />
      <PromptListSection
        promptsById={db.prompts}
        insertedId={insertedId}
        insertNotice={insertNotice}
        confirmId={confirmId}
        onExport={() =>
          downloadText('anexo-prompts.json', serializePromptExport(Object.values(db.prompts)))
        }
        onImport={(event) => void onImport(event)}
        onInsert={insert}
        onEdit={edit}
        onRemove={(id) => void remove(id)}
        onCancelRemove={() => setConfirmId(null)}
      />
    </div>
  );
}
