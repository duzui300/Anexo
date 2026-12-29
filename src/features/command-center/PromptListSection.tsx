import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Download, Pencil, Trash2, Upload } from 'lucide-react';
import type { Prompt } from '@/data/schema';
import { previewText } from '@/domain/preview-text';
import { t } from '@/i18n';

export interface PromptListSectionProps {
  promptsById: Record<string, Prompt>;
  insertedId: string | null;
  insertNotice: string | null;
  confirmId: string | null;
  onExport: () => void;
  onImport: (event: ChangeEvent<HTMLInputElement>) => void;
  onInsert: (prompt: Prompt) => void;
  onEdit: (prompt: Prompt) => void;
  onRemove: (id: string) => void;
  onCancelRemove: () => void;
}

export function PromptListSection({
  promptsById,
  insertedId,
  insertNotice,
  confirmId,
  onExport,
  onImport,
  onInsert,
  onEdit,
  onRemove,
  onCancelRemove,
}: PromptListSectionProps) {
  const [query, setQuery] = useState('');
  const importRef = useRef<HTMLInputElement>(null);

  const prompts = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return Object.values(promptsById)
      .filter(
        (prompt) =>
          !needle ||
          prompt.label.toLowerCase().includes(needle) ||
          prompt.content.toLowerCase().includes(needle),
      )
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [promptsById, query]);

  return (
    <>
      <div className="ax-inline ax-prompt-library__tools">
        <input
          className="ax-input"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('prompts.search')}
          aria-label={t('prompts.search')}
        />
        <button type="button" className="ax-btn" onClick={onExport}>
          <Download size={13} />
          {t('prompts.export')}
        </button>
        <button type="button" className="ax-btn" onClick={() => importRef.current?.click()}>
          <Upload size={13} />
          {t('prompts.import')}
        </button>
        <input
          ref={importRef}
          type="file"
          accept="application/json"
          tabIndex={-1}
          className="ax-visually-hidden"
          onChange={onImport}
        />
      </div>

      <p className="ax-prompt-library__hint">{t('prompts.paletteHint')}</p>

      {insertNotice ? (
        <div className="ax-error" role="alert">
          {insertNotice}
        </div>
      ) : null}

      {prompts.length === 0 ? <div className="ax-empty">{t('prompts.noResults')}</div> : null}

      <div className="ax-prompt-list">
        {prompts.map((prompt) => (
          <div key={prompt.id} className="ax-prompt-row">
            <div className="ax-prompt-row__main">
              <strong>{prompt.label}</strong>
              <span>{previewText(prompt.content)}</span>
            </div>
            <div className="ax-inline ax-prompt-row__actions">
              <button
                type="button"
                className="ax-btn ax-btn--primary"
                onClick={() => onInsert(prompt)}
              >
                {insertedId === prompt.id ? t('prompts.inserted') : t('prompts.insert')}
              </button>
              <button
                type="button"
                className="ax-icon-btn"
                title={t('prompts.edit')}
                aria-label={t('prompts.edit')}
                onClick={() => onEdit(prompt)}
              >
                <Pencil size={13} />
              </button>
              <button
                type="button"
                className={`ax-btn${confirmId === prompt.id ? ' ax-btn--danger' : ''}`}
                title={confirmId === prompt.id ? undefined : t('common.delete')}
                aria-label={confirmId === prompt.id ? undefined : t('common.delete')}
                onClick={() => onRemove(prompt.id)}
              >
                <Trash2 size={13} />
                {confirmId === prompt.id ? t('common.confirm') : ''}
              </button>
              {confirmId === prompt.id ? (
                <button type="button" className="ax-btn" onClick={onCancelRemove}>
                  {t('common.cancel')}
                </button>
              ) : null}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
